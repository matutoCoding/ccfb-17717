// 合成训练案例生成器
// 物理模型:血滴从出血点 O 以初速度 v 出发,受重力做抛物线运动,
// 在墙面/地面等平面上撞击;按真实 BPA 关系生成椭圆长短轴与方向,
// 并加入可控噪声与离群血滴,用于培训与算法回归验证。

import { v3, type Vec3 } from './math/linalg.ts';
import { mulberry32 } from './reconstruction.ts';
import { sampleEllipseContour } from './ellipse.ts';
import type {
  BpaCase,
  Bloodstain,
  GroundTruth,
  PhotoImage,
  Surface,
} from './types.ts';

export interface GenerateOptions {
  seed: number;
  stainCount: number;
  /** 出血点(米) */
  origin: Vec3;
  /** 初速度大小(米/秒) */
  speed: number;
  gravity?: number;
  /** 速度方向散布(半角,弧度) */
  spreadRad: number;
  /** 椭圆长短轴测量噪声(相对比例,如 0.03 = 3%) */
  ellipseNoise: number;
  /** 像素中心噪声(像素) */
  centerNoisePx: number;
  /** 离群血滴比例(0~0.3) */
  outlierRatio: number;
  pixelsPerMeter: number;
}

let idCounter = 0;
const uid = (prefix: string): string =>
  `${prefix}-${Date.now().toString(36)}-${(idCounter++).toString(36)}`;

/** 标准培训现场:两面墙 + 地面 + 一件家具(柜面) */
export function buildRoom(): Surface[] {
  return [
    {
      id: 'wall-north',
      name: '北墙',
      type: 'wall',
      origin: [-3, 0, 3],
      uAxis: [1, 0, 0],
      vAxis: [0, 1, 0],
      width: 6,
      height: 3,
      color: 0xe8e4dc,
    },
    {
      id: 'wall-east',
      name: '东墙',
      type: 'wall',
      origin: [3, 0, -3],
      uAxis: [0, 0, 1],
      vAxis: [0, 1, 0],
      width: 6,
      height: 3,
      color: 0xddd8cf,
    },
    {
      id: 'floor',
      name: '地面',
      type: 'floor',
      origin: [-3, 0, 3],
      uAxis: [1, 0, 0],
      // v 轴取 -z,使 u×v = [0,1,0] 法向朝上
      vAxis: [0, 0, -1],
      width: 6,
      height: 6,
      color: 0x9aa0a6,
    },
    {
      id: 'cabinet-top',
      name: '柜面',
      type: 'furniture',
      origin: [0.6, 0.9, 0.4],
      uAxis: [1, 0, 0],
      // 法向朝上:u×v = [0,1,0]
      vAxis: [0, 0, -1],
      width: 1.2,
      height: 0.8,
      color: 0xb08968,
    },
  ];
}

interface SimulatedStain {
  surfaceId: string;
  local: Vec3;
  impactAngleDeg: number;
  /** 来血方向(撞击点->出血点)在平面局部系的完整方位角,弧度 [0,2π) */
  sourceAzimuthRad: number;
  /** 来血方向的法向分量符号 */
  normalSign: 1 | -1;
  isOutlier: boolean;
}

/**
 * 抛物线与平面求交。平面:过点 C、法向 n。
 * 轨迹 P(t) = O + v t - 0.5 g t² e_y
 * 解 (P(t) - C)·n = 0 的最小正根
 */
function intersectPlane(
  O: Vec3,
  vel: Vec3,
  g: number,
  C: Vec3,
  n: Vec3
): number | null {
  const a = -0.5 * g * n[1];
  const b = v3.dot(vel, n);
  const c = v3.dot(v3.sub(O, C), n);
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) < 1e-12) return null;
    const t = -c / b;
    return t > 0 ? t : null;
  }
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const t1 = (-b + sq) / (2 * a);
  const t2 = (-b - sq) / (2 * a);
  const roots = [t1, t2].filter((t) => t > 1e-4).sort((x, y) => x - y);
  return roots[0] ?? null;
}

function pointInSurface(local: Vec3, s: Surface, margin = 0.08): boolean {
  return (
    local[0] >= margin &&
    local[0] <= s.width - margin &&
    local[1] >= margin &&
    local[1] <= s.height - margin
  );
}

function worldToLocal(p: Vec3, s: Surface): Vec3 {
  const center = v3.add(
    s.origin,
    v3.add(v3.scale(s.uAxis, s.width / 2), v3.scale(s.vAxis, s.height / 2))
  );
  const d = v3.sub(p, center);
  return [v3.dot(d, s.uAxis), v3.dot(d, s.vAxis), 0];
}

function surfaceCenter(s: Surface): Vec3 {
  return v3.add(
    s.origin,
    v3.add(v3.scale(s.uAxis, s.width / 2), v3.scale(s.vAxis, s.height / 2))
  );
}

function surfaceNormal(s: Surface): Vec3 {
  return v3.normalize(v3.cross(s.uAxis, s.vAxis));
}

/**
 * 弹道瞄准:由起点 O、目标点 T、发射速率 speed 反解速度向量
 * 水平距离 R、高度差 h: h = R tanθ - g R² / (2 speed² cos²θ)
 * 取低伸弹道(较小仰角)解,符合被动血迹抛射特征
 */
function ballisticVelocity(
  O: Vec3,
  T: Vec3,
  speed: number,
  g: number,
  rand: () => number
): Vec3 {
  const horiz: Vec3 = [T[0] - O[0], 0, T[2] - O[2]];
  const R = Math.max(0.05, v3.norm(horiz));
  const horizDir = v3.scale(horiz, 1 / R);
  const h = T[1] - O[1];
  const u2 = speed * speed;
  // 射程方程判别式
  const disc = u2 * u2 - g * (g * R * R + 2 * h * u2);
  let theta: number;
  if (disc < 0) {
    // 速率不足以到达,取最大射程仰角 45°
    theta = Math.PI / 4;
  } else {
    const root = Math.sqrt(disc);
    const tanHigh = (u2 + root) / (g * R);
    const tanLow = (u2 - root) / (g * R);
    // 低伸弹道
    theta = Math.atan(Math.max(0.05, tanLow));
  }
  const vHoriz = speed * Math.cos(theta);
  const vVert = speed * Math.sin(theta);
  void rand;
  return [
    horizDir[0] * vHoriz,
    vVert,
    horizDir[2] * vHoriz,
  ];
}

/** 模拟一次血滴抛射,返回落在某个平面上的血滴 */
function simulateStain(
  opts: GenerateOptions,
  rand: () => number,
  surfaces: Surface[],
  isOutlier: boolean
): SimulatedStain | null {
  const g = opts.gravity ?? 9.81;

  let vel: Vec3;
  if (isOutlier) {
    // 离群滴:随机方向(常落地/落家具),模拟甩溅、二次飞溅
    const dir = v3.normalize([
      (rand() - 0.5) * 2,
      -0.2 + rand() * 1.4,
      (rand() - 0.5) * 2,
    ]);
    vel = v3.scale(dir, opts.speed * (1 + (rand() - 0.5) * 0.2));
  } else {
    // 正常血滴:用弹道方程瞄准北墙/东墙上的随机目标点,
    // 由目标水平距离与高度差反解发射仰角,保证先撞墙
    const aimWall = rand() < 0.6 ? 'wall-north' : 'wall-east';
    const target =
      aimWall === 'wall-north'
        ? ([ -2.4 + rand() * 4.8, 0.7 + rand() * 1.5, 3 ] as Vec3)
        : ([3, 0.7 + rand() * 1.5, -2.4 + rand() * 4.8] as Vec3);
    vel = ballisticVelocity(opts.origin, target, opts.speed, g, rand);
    // 速度大小散布
    vel = v3.scale(vel, 1 + (rand() - 0.5) * 0.15);
    // 方向散布扰动
    vel = v3.scale(
      v3.normalize(
        v3.add(v3.normalize(vel), [
          (rand() - 0.5) * 2 * opts.spreadRad,
          (rand() - 0.5) * 2 * opts.spreadRad,
          (rand() - 0.5) * 2 * opts.spreadRad,
        ])
      ),
      v3.norm(vel)
    );
  }

  // 找最早命中的平面
  let best: { t: number; surface: Surface; point: Vec3 } | null = null;
  for (const s of surfaces) {
    const t = intersectPlane(opts.origin, vel, g, surfaceCenter(s), surfaceNormal(s));
    if (t == null) continue;
    const point = [
      opts.origin[0] + vel[0] * t,
      opts.origin[1] + vel[1] * t - 0.5 * g * t * t,
      opts.origin[2] + vel[2] * t,
    ] as Vec3;
    const local = worldToLocal(point, s);
    if (!pointInSurface(local, s)) continue;
    if (!best || t < best.t) best = { t, surface: s, point };
  }
  if (!best) return null;

  // BPA 椭圆记录的是出血点 -> 撞击点的"弦方向"(轨迹割线),
  // 而非撞击瞬间的速度切线(抛物线是曲线,二者不同)。
  // 来血方向 = 撞击点指向出血点的弦向量
  const sourceward = v3.normalize(v3.sub(opts.origin, best.point));
  const n = surfaceNormal(best.surface);
  const normalComp = v3.dot(sourceward, n);
  const normalSign: 1 | -1 = normalComp >= 0 ? 1 : -1;
  // 撞击角:弦方向与平面的夹角,sin = |法向分量|
  const sinAlpha = Math.abs(normalComp);
  const impactAngleDeg = (Math.asin(Math.min(1, sinAlpha)) * 180) / Math.PI;
  // 带方向的来源方位角:弦方向在平面上的投影,完整 [0,2π)
  const planar = v3.sub(sourceward, v3.scale(n, normalComp));
  const azX = v3.dot(planar, best.surface.uAxis);
  const azY = v3.dot(planar, best.surface.vAxis);
  const sourceAzimuthRad = (Math.atan2(azY, azX) + 2 * Math.PI) % (2 * Math.PI);

  return {
    surfaceId: best.surface.id,
    local: worldToLocal(best.point, best.surface),
    impactAngleDeg,
    sourceAzimuthRad,
    normalSign,
    isOutlier,
  };
}

export function generateCase(
  code: string,
  name: string,
  opts: GenerateOptions
): BpaCase {
  const rand = mulberry32(opts.seed);
  const surfaces = buildRoom();

  // 每个平面一张图
  const images: PhotoImage[] = surfaces.map((s) => ({
    id: uid('img'),
    name: `${s.name}照片`,
    surfaceId: s.id,
    widthPx: Math.round(s.width * opts.pixelsPerMeter),
    heightPx: Math.round(s.height * opts.pixelsPerMeter),
    pixelsPerMeter: opts.pixelsPerMeter,
    offsetXPx: 0,
    offsetYPx: 0,
  }));
  const imageBySurface = new Map(images.map((i) => [i.surfaceId, i]));

  const stains: Bloodstain[] = [];
  let attempts = 0;
  while (stains.length < opts.stainCount && attempts < opts.stainCount * 30) {
    attempts++;
    const isOutlier = rand() < opts.outlierRatio;
    const sim = simulateStain(opts, rand, surfaces, isOutlier);
    if (!sim) continue;
    const img = imageBySurface.get(sim.surfaceId)!;
    const s = surfaces.find((x) => x.id === sim.surfaceId)!;

    // 局部坐标 -> 像素
    const cx =
      img.widthPx / 2 +
      sim.local[0] * opts.pixelsPerMeter +
      gaussian(rand) * opts.centerNoisePx;
    const cy =
      img.heightPx / 2 +
      sim.local[1] * opts.pixelsPerMeter +
      gaussian(rand) * opts.centerNoisePx;

    // 椭圆整体尺寸(物理半径 1~3.5mm),尺寸噪声只影响大小
    const sizeScale = (0.002 + rand() * 0.003) * opts.pixelsPerMeter;
    const semiMajor = Math.max(4, sizeScale * (1 + gaussian(rand) * opts.ellipseNoise));
    // 长短轴比 = sin(撞击角):形状由物理决定。角度噪声独立施加,
    // 绝不把乘性噪声或独立钳制作用于比值,否则系统性扭曲撞击角
    const angleNoiseRad = gaussian(rand) * opts.ellipseNoise * 0.5;
    const noisyImpactRad = Math.max(
      0.08,
      (sim.impactAngleDeg * Math.PI) / 180 + angleNoiseRad
    );
    const ratio = Math.min(0.98, Math.sin(noisyImpactRad));
    // 短轴按真实比例生成,与长轴同尺度(不单独钳制,保持比值)
    const semiMinor = semiMajor * ratio;
    // 带方向的来源方位角(弧度),叠加方向噪声;离群滴额外大角度旋转破坏一致性
    let directedAz = sim.sourceAzimuthRad + gaussian(rand) * 0.02;
    if (isOutlier) directedAz += (rand() - 0.5) * Math.PI * 0.8;
    // 椭圆长轴无向:theta 与带方向方位角相差 π 的整数倍即可,这里直接取同值
    const theta = directedAz;

    const ellipse = {
      cx,
      cy,
      semiMajor,
      semiMinor,
      theta,
      rmse: 0.6 + rand() * 0.5,
    };
    const contour = sampleEllipseContour(ellipse, 36).map((p) => ({
      x: p.x + gaussian(rand) * 0.8,
      y: p.y + gaussian(rand) * 0.8,
    }));

    const impactAngle =
      (Math.asin(Math.min(1, ellipse.semiMinor / ellipse.semiMajor)) * 180) /
      Math.PI;
    // 带方向方位角(度,[0,360)),与椭圆长轴保持 mod 180 一致
    const azimuth = ((directedAz * 180) / Math.PI % 360 + 360) % 360;

    stains.push({
      id: uid('stain'),
      imageId: img.id,
      surfaceId: s.id,
      centerPx: { x: cx, y: cy },
      contour,
      ellipse,
      impactAngle,
      azimuth,
      directionSign: sim.normalSign,
      excluded: false,
      manual: false,
      createdAt: Date.now(),
    });
  }

  const groundTruth: GroundTruth = {
    origin: opts.origin,
    speed: opts.speed,
    gravity: opts.gravity ?? 9.81,
    note: `合成案例 seed=${opts.seed},离群比例 ${opts.outlierRatio * 100}%`,
  };

  return {
    id: uid('case'),
    code,
    name,
    description:
      '脱敏合成训练案例:抛物线抛射模型生成,出血点与初速度已知,用于重建精度验证与新人培训。',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    surfaces,
    images,
    stains,
    groundTruth,
  };
}

/** Box-Muller 高斯噪声 */
function gaussian(rand: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
