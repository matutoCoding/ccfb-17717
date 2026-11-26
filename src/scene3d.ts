// three.js 三维现场渲染
// 房间面、血迹标记、直线/抛物线轨迹、汇聚点与置信椭球、真实/高亮两种模式

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { v3, type Vec3 } from './lib/math/linalg.ts';
import { sampleParabola } from './lib/reconstruction.ts';
import { localToWorld } from './lib/geometry.ts';
import type {
  AnalysisResult,
  BpaCase,
  Surface,
  ViewMode,
} from './lib/types.ts';

const toV3 = (p: Vec3): THREE.Vector3 => new THREE.Vector3(p[0], p[1], p[2]);

export class Scene3D {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private surfaceGroup = new THREE.Group();
  private stainGroup = new THREE.Group();
  private rayGroup = new THREE.Group();
  private parabGroup = new THREE.Group();
  private resultGroup = new THREE.Group();
  private hemi: THREE.HemisphereLight;
  private dir: THREE.DirectionalLight;
  private ambient: THREE.AmbientLight;
  private mode: ViewMode = 'realistic';
  private rafId = 0;
  private disposed = false;
  private onResize: () => void;

  constructor(container: HTMLElement) {
    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'default' });
    } catch (err) {
      throw new Error('当前环境不支持 WebGL,无法启动三维视图: ' + (err instanceof Error ? err.message : String(err)));
    }
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1a1d24);

    this.camera = new THREE.PerspectiveCamera(50, w / h, 0.05, 100);
    this.camera.position.set(5.5, 4.5, 6.5);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.target.set(0, 1.2, 0);

    // 真实光照:半球光 + 平行光(带阴影)+ 弱环境光
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444455, 0.7);
    this.dir = new THREE.DirectionalLight(0xfff2dd, 1.1);
    this.dir.position.set(4, 8, 5);
    this.dir.castShadow = true;
    this.dir.shadow.mapSize.set(1024, 1024);
    this.ambient = new THREE.AmbientLight(0xffffff, 0.25);
    this.scene.add(this.hemi, this.dir, this.ambient);

    // 参考网格
    const grid = new THREE.GridHelper(6, 12, 0x445566, 0x2a3340);
    grid.position.y = 0.001;
    this.scene.add(grid);

    this.scene.add(this.surfaceGroup, this.stainGroup, this.rayGroup, this.parabGroup, this.resultGroup);

    this.onResize = () => this.resize(container.clientWidth, container.clientHeight);
    window.addEventListener('resize', this.onResize);
    this.animate();
  }

  private animate = () => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  resize(w: number, h: number) {
    if (w <= 0 || h <= 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  setViewMode(mode: ViewMode) {
    this.mode = mode;
    if (mode === 'highlight') {
      this.scene.background = new THREE.Color(0x0a0c10);
      this.hemi.intensity = 0.25;
      this.dir.intensity = 0.3;
      this.ambient.intensity = 0.5;
      this.surfaceGroup.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          (o.material as THREE.MeshStandardMaterial).emissive = new THREE.Color(0x112033);
          (o.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.6;
        }
      });
    } else {
      this.scene.background = new THREE.Color(0x1a1d24);
      this.hemi.intensity = 0.7;
      this.dir.intensity = 1.1;
      this.ambient.intensity = 0.25;
      this.surfaceGroup.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          (o.material as THREE.MeshStandardMaterial).emissive = new THREE.Color(0x000000);
          (o.material as THREE.MeshStandardMaterial).emissiveIntensity = 0;
        }
      });
    }
  }

  /** 渲染房间各平面 */
  renderSurfaces(surfaces: Surface[]) {
    this.clearGroup(this.surfaceGroup);
    for (const s of surfaces) {
      const geo = new THREE.PlaneGeometry(s.width, s.height);
      const mat = new THREE.MeshStandardMaterial({
        color: s.color,
        side: THREE.DoubleSide,
        roughness: 0.85,
        metalness: 0.05,
        transparent: true,
        opacity: 0.92,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      const center = v3.add(
        s.origin,
        v3.add(v3.scale(s.uAxis, s.width / 2), v3.scale(s.vAxis, s.height / 2))
      );
      mesh.position.copy(toV3(center));
      // 由 u、v 轴构造朝向矩阵
      const n = v3.normalize(v3.cross(s.uAxis, s.vAxis));
      const basis = new THREE.Matrix4().makeBasis(
        toV3(s.uAxis),
        toV3(s.vAxis),
        toV3(n)
      );
      mesh.quaternion.setFromRotationMatrix(basis);
      mesh.userData.surfaceId = s.id;
      this.surfaceGroup.add(mesh);
    }
  }

  /** 渲染血迹标记(按撞击点世界坐标) */
  renderStains(c: BpaCase) {
    this.clearGroup(this.stainGroup);
    const excluded = new Set(
      c.lastAnalysis?.linear.outlierIndices ?? []
    );
    c.stains.forEach((stain, idx) => {
      const img = c.images.find((i) => i.id === stain.imageId);
      const surf = c.surfaces.find((s) => s.id === stain.surfaceId);
      if (!img || !surf || !stain.ellipse) return;
      const p = localToWorld(
        [
          (stain.centerPx.x - img.widthPx / 2 - img.offsetXPx) / img.pixelsPerMeter,
          (stain.centerPx.y - img.heightPx / 2 - img.offsetYPx) / img.pixelsPerMeter,
          0,
        ],
        surf
      );
      const isOut = excluded.has(idx) || stain.excluded;
      const geo = new THREE.SphereGeometry(isOut ? 0.035 : 0.045, 12, 12);
      const mat = new THREE.MeshStandardMaterial({
        color: isOut ? 0x555555 : 0xb30000,
        emissive: isOut ? 0x000000 : 0x550000,
        emissiveIntensity: this.mode === 'highlight' ? 1.2 : 0.4,
        roughness: 0.4,
      });
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(toV3(p));
      m.userData.stainId = stain.id;
      this.stainGroup.add(m);
    });
  }

  /** 渲染直线法轨迹线 */
  renderRays(result: AnalysisResult) {
    this.clearGroup(this.rayGroup);
    const inliers = new Set(result.linear.inlierIndices);
    result.rays.forEach((ray, idx) => {
      const isIn = inliers.has(idx);
      const len = 3.5;
      const end = v3.add(ray.origin, v3.scale(ray.direction, len));
      const geo = new THREE.BufferGeometry().setFromPoints([
        toV3(ray.origin),
        toV3(end),
      ]);
      const mat = new THREE.LineBasicMaterial({
        color: isIn ? 0x39d0ff : 0x665050,
        transparent: true,
        opacity: isIn ? 0.55 : 0.2,
      });
      this.rayGroup.add(new THREE.Line(geo, mat));
    });
  }

  /** 渲染抛物线轨迹(抽样,避免线条过密) */
  renderParabolas(c: BpaCase, result: AnalysisResult, maxCurves = 24) {
    this.clearGroup(this.parabGroup);
    const g = c.groundTruth?.gravity ?? 9.81;
    const inliers = result.linear.inlierIndices;
    const step = Math.max(1, Math.floor(inliers.length / maxCurves));
    const O = result.parabolic.origin;
    // 由速度模与各滴飞行时间反推速度方向:用首条射线近似重建速度向量
    const speed = result.parabolic.speed;
    inliers.forEach((stainIdx, n) => {
      if (n % step !== 0) return;
      const ray = result.rays[stainIdx];
      if (!ray) return;
      const tEnd = result.parabolic.flightTimes[stainIdx] ?? 0.3;
      // 速度方向:沿射线水平分量,垂直分量取拟合 vy(用射线近似)
      const v: Vec3 = v3.scale(ray.direction, speed);
      const pts = sampleParabola(O, v, tEnd, g, 32).map(toV3);
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: 0xffb02e,
        transparent: true,
        opacity: 0.7,
      });
      this.parabGroup.add(new THREE.Line(geo, mat));
    });
  }

  /** 渲染汇聚点与置信椭球 */
  renderResult(result: AnalysisResult) {
    this.clearGroup(this.resultGroup);

    // 直线法汇聚点(青色)+ 置信椭球
    const lin = result.linear.origin;
    const linMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 20, 20),
      new THREE.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x006677, emissiveIntensity: 0.8 })
    );
    linMesh.position.copy(toV3(lin));
    this.resultGroup.add(linMesh);
    this.resultGroup.add(this.confidenceEllipsoid(lin, result.linear.confidenceAxes, 0x00e5ff));

    // 抛物线法出血点(橙色)
    const par = result.parabolic.origin;
    const parMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.08, 20, 20),
      new THREE.MeshStandardMaterial({ color: 0xffb02e, emissive: 0x774400, emissiveIntensity: 0.8 })
    );
    parMesh.position.copy(toV3(par));
    this.resultGroup.add(parMesh);

    // 两点高度差虚线
    const geo = new THREE.BufferGeometry().setFromPoints([toV3(lin), toV3(par)]);
    const dashed = new THREE.Line(
      geo,
      new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.08, gapSize: 0.05 })
    );
    dashed.computeLineDistances();
    this.resultGroup.add(dashed);
  }

  private confidenceEllipsoid(center: Vec3, axes: Vec3, color: number): THREE.Mesh {
    const geo = new THREE.SphereGeometry(1, 24, 18);
    const mat = new THREE.MeshBasicMaterial({
      color,
      wireframe: true,
      transparent: true,
      opacity: 0.35,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(toV3(center));
    m.scale.set(
      Math.max(0.02, axes[0]),
      Math.max(0.02, axes[1]),
      Math.max(0.02, axes[2])
    );
    return m;
  }

  /** 真值标记(仅训练案例) */
  renderGroundTruth(c: BpaCase) {
    if (!c.groundTruth) return;
    const geo = new THREE.RingGeometry(0.12, 0.16, 28);
    const mat = new THREE.MeshBasicMaterial({ color: 0x39ff88, side: THREE.DoubleSide });
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(toV3(c.groundTruth.origin));
    m.lookAt(this.camera.position);
    this.resultGroup.add(m);
  }

  screenshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  private clearGroup(g: THREE.Group) {
    while (g.children.length) {
      const child = g.children.pop()!;
      child.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Line) {
          o.geometry?.dispose();
          const m = o.material;
          if (Array.isArray(m)) m.forEach((x) => x.dispose());
          else m?.dispose();
        }
      });
    }
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    [this.surfaceGroup, this.stainGroup, this.rayGroup, this.parabGroup, this.resultGroup].forEach(
      (g) => this.clearGroup(g)
    );
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
