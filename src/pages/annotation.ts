// 页面 3:血迹标注
// 照片画布上点击采集轮廓点 -> Worker 椭圆拟合 -> 自动算长短轴/撞击角/方位角,支持手动修改

import { app } from '../store.ts';
import { h, clear } from '../dom.ts';
import { compute } from '../worker-client.ts';
import { impactAngleDegrees, azimuthDegrees, sampleEllipseContour } from '../lib/ellipse.ts';
import type { Bloodstain, EllipseParams, PhotoImage, Point2D, Surface } from '../lib/types.ts';

let uidN = 0;
const newId = (p: string) => `${p}-manual-${Date.now().toString(36)}-${uidN++}`;

export function renderAnnotationPage(root: HTMLElement): void {
  clear(root);
  const c = app.current()!;
  if (!c) return;

  const imageSelect = h('select', {},
    ...c.images.map((img) => h('option', { value: img.id }, img.name))
  ) as HTMLSelectElement;

  let currentImageId = c.images[0]?.id ?? '';
  imageSelect.value = currentImageId;

  const canvas = document.createElement('canvas');
  canvas.className = 'annot';
  const ctx = canvas.getContext('2d')!;
  let draftPoints: Point2D[] = [];
  let selectedStainId: string | null = null;

  const canvasScroll = h('div', { class: 'canvas-scroll' }, canvas);
  const sideHost = h('div', { class: 'side-panel' });

  function currentImage(): PhotoImage {
    return c.images.find((i) => i.id === currentImageId)!;
  }
  function currentSurface(): Surface {
    return c.surfaces.find((s) => s.id === currentImage().surfaceId)!;
  }
  function stainsOnImage(): Bloodstain[] {
    return c.stains.filter((s) => s.imageId === currentImageId);
  }

  function setupCanvas() {
    const img = currentImage();
    canvas.width = img.widthPx;
    canvas.height = img.heightPx;
    canvas.style.maxWidth = '100%';
    draw();
  }

  function draw() {
    const img = currentImage();
    // 背景:合成"照片"底纹
    ctx.fillStyle = '#20242d';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#2c333f';
    for (let x = 0; x < canvas.width; x += 50) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
    }
    for (let y = 0; y < canvas.height; y += 50) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
    }

    // 已确认血滴
    for (const s of stainsOnImage()) {
      if (!s.ellipse) continue;
      drawEllipse(s.ellipse, s.excluded ? '#777' : s.id === selectedStainId ? '#39d0ff' : '#ff4d5e', s.manual);
    }
    // 草稿轮廓点
    ctx.fillStyle = '#ffb02e';
    for (const p of draftPoints) {
      ctx.beginPath(); ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2); ctx.fill();
    }
    // 草稿实时拟合
    if (draftPoints.length >= 5) {
      try {
        const e = quickFit(draftPoints);
        if (e) drawEllipse(e, '#ffb02e', false, true);
      } catch { /* 拟合失败忽略 */ }
    }
    ctx.fillStyle = '#8b94a3';
    ctx.font = '13px sans-serif';
    ctx.fillText(`${img.name}  ${img.widthPx}×${img.heightPx}px`, 10, 18);
  }

  function drawEllipse(e: EllipseParams, color: string, manual: boolean, dashed = false) {
    ctx.save();
    ctx.translate(e.cx, e.cy);
    ctx.rotate(e.theta);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    if (dashed) ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.ellipse(0, 0, e.semiMajor, e.semiMinor, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // 长轴方向线
    ctx.beginPath(); ctx.moveTo(-e.semiMajor, 0); ctx.lineTo(e.semiMajor, 0);
    ctx.strokeStyle = color; ctx.globalAlpha = 0.6; ctx.stroke(); ctx.globalAlpha = 1;
    ctx.restore();
    if (manual) {
      ctx.fillStyle = '#ffb02e';
      ctx.font = 'bold 11px sans-serif';
      ctx.fillText('手', e.cx + e.semiMajor + 3, e.cy);
    }
  }

  // 同步轻量拟合(主线程,仅用于草稿预览)
  function quickFit(pts: Point2D[]): EllipseParams | null {
    try {
      // 复用 Worker 会有异步开销,草稿用简化的矩估计
      return momentFit(pts);
    } catch {
      return null;
    }
  }

  canvas.addEventListener('click', (ev) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    draftPoints.push({
      x: (ev.clientX - rect.left) * scaleX,
      y: (ev.clientY - rect.top) * scaleY,
    });
    draw();
  });

  async function confirmStain() {
    if (draftPoints.length < 5) {
      alert('至少点击 5 个轮廓点才能拟合椭圆');
      return;
    }
    let ellipse: EllipseParams;
    try {
      ellipse = await compute.fitEllipse(draftPoints);
    } catch (e) {
      alert(`椭圆拟合失败:${e instanceof Error ? e.message : e}`);
      return;
    }
    const img = currentImage();
    const surf = currentSurface();
    const cx = draftPoints.reduce((s, p) => s + p.x, 0) / draftPoints.length;
    const cy = draftPoints.reduce((s, p) => s + p.y, 0) / draftPoints.length;
    const stain: Bloodstain = {
      id: newId('stain'),
      imageId: img.id,
      surfaceId: surf.id,
      centerPx: { x: cx, y: cy },
      contour: draftPoints.slice(),
      ellipse,
      impactAngle: impactAngleDegrees(ellipse),
      azimuth: normalizeAz(azimuthDegrees(ellipse)),
      directionSign: surf.type === 'wall' ? -1 : 1,
      excluded: false,
      manual: false,
      createdAt: Date.now(),
    };
    c.stains.push(stain);
    selectedStainId = stain.id;
    draftPoints = [];
    await app.saveCase(c);
    draw();
    renderSide();
  }

  function renderSide() {
    clear(sideHost);
    const list = stainsOnImage();
    const selected = list.find((s) => s.id === selectedStainId) ?? null;

    sideHost.append(
      h('div', { class: 'card' },
        h('h2', {}, `本面血滴 ${list.length}`),
        h('div', { class: 'stain-list' },
          ...list.map((s) =>
            h('div', {
              class: 'row',
              style: `padding:7px 8px;border-radius:7px;cursor:pointer;margin-bottom:4px;background:${s.id === selectedStainId ? 'var(--panel)' : 'transparent'}`,
              onclick: () => { selectedStainId = s.id; draw(); renderSide(); },
            },
              h('span', { style: `color:${s.excluded ? '#888' : '#ff4d5e'}` }, '●'),
              h('span', { class: 'spacer', style: 'font-size:12.5px' },
                `${s.impactAngle?.toFixed(1)}° · ${s.manual ? '手动' : '自动'}`),
              h('span', { class: `badge ${s.excluded ? 'out' : 'in'}` }, s.excluded ? '剔除' : '内点'),
            ),
          ),
        ),
      ),
    );

    if (selected) sideHost.append(editorCard(selected));
    else sideHost.append(h('div', { class: 'card muted', style: 'font-size:12.5px' }, '在左侧血滴上点击可查看与手动修正。'));
  }

  function editorCard(s: Bloodstain): HTMLElement {
    const e = s.ellipse!;
    const maj = numInput(e.semiMajor, '半长轴 px');
    const min = numInput(e.semiMinor, '半短轴 px');
    const thetaDeg = numInput((e.theta * 180) / Math.PI, '长轴方向 °');
    const az = numInput(s.azimuth ?? 0, '方位角 °');
    const sign = h('select', {},
      h('option', { value: '1' }, '法向 +1'),
      h('option', { value: '-1' }, '法向 -1'),
    ) as HTMLSelectElement;
    sign.value = String(s.directionSign);

    async function applyManual() {
      const newTheta = (Number(thetaDeg.value) * Math.PI) / 180;
      const ne: EllipseParams = {
        ...e,
        semiMajor: Number(maj.value),
        semiMinor: Number(min.value),
        theta: newTheta,
      };
      s.ellipse = ne;
      s.contour = sampleEllipseContour(ne, 36);
      s.azimuth = normalizeAz(Number(az.value));
      s.impactAngle = impactAngleDegrees(ne);
      s.directionSign = Number(sign.value) as 1 | -1;
      s.manual = true;
      await app.saveCase(c);
      draw();
      renderSide();
    }

    return h('div', { class: 'card' },
      h('h2', {}, '血滴参数 / 手动修正'),
      field('半长轴 (px)', maj),
      field('半短轴 (px)', min),
      field('长轴方向 (度)', thetaDeg),
      field('方位角 (度,0-360)', az),
      field('法向符号(决定来源侧)', sign),
      h('div', { class: 'kpi-grid', style: 'grid-template-columns:1fr 1fr' },
        kpi('撞击角', `${s.impactAngle?.toFixed(1)}°`),
        kpi('长短轴比', (e.semiMinor / e.semiMajor).toFixed(3)),
      ),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary sm', onclick: applyManual }, '应用修正'),
        h('button', {
          class: 'btn sm',
          onclick: async () => { s.excluded = !s.excluded; await app.saveCase(c); draw(); renderSide(); },
        }, s.excluded ? '恢复参与' : '标记离群'),
        h('button', {
          class: 'btn danger sm',
          onclick: async () => {
            c.stains = c.stains.filter((x) => x.id !== s.id);
            selectedStainId = null;
            await app.saveCase(c); draw(); renderSide();
          },
        }, '删除'),
      ),
    );
  }

  const undoBtn = h('button', { class: 'btn sm', onclick: () => { draftPoints.pop(); draw(); } }, '撤销点');
  const clearBtn = h('button', { class: 'btn sm', onclick: () => { draftPoints = []; draw(); } }, '清空草稿');
  const fitBtn = h('button', { class: 'btn primary sm', onclick: confirmStain }, '拟合并保存');
  const pointCount = h('span', { class: 'muted', style: 'font-size:12.5px' }, '0 个点');
  const refreshCount = () => { pointCount.textContent = `${draftPoints.length} 个点(≥5 可拟合)`; };
  canvas.addEventListener('click', refreshCount);
  undoBtn.addEventListener('click', refreshCount);
  clearBtn.addEventListener('click', refreshCount);

  imageSelect.addEventListener('change', () => {
    currentImageId = imageSelect.value;
    selectedStainId = null;
    draftPoints = [];
    setupCanvas();
    renderSide();
    refreshCount();
  });

  root.append(
    h('div', { class: 'toolbar' },
      h('h2', { style: 'margin:0' }, '血迹标注'),
      h('span', { class: 'muted', style: 'font-size:13px' }, '在照片上沿血滴边缘点击采集轮廓点'),
      h('div', { class: 'spacer' }),
      h('label', { class: 'muted', style: 'font-size:12.5px;display:flex;align-items:center;gap:8px' }, '选择照片', imageSelect),
    ),
    h('div', { class: 'annot-wrap' },
      h('div', {},
        h('div', { class: 'toolbar', style: 'margin-bottom:10px' }, fitBtn, undoBtn, clearBtn, pointCount),
        canvasScroll,
      ),
      sideHost,
    ),
  );

  setupCanvas();
  renderSide();
}

function field(label: string, input: HTMLElement): HTMLElement {
  return h('label', { class: 'field' }, h('span', {}, label), input);
}
function numInput(value: number, _label: string): HTMLInputElement {
  return h('input', { type: 'number', step: '0.1', value: String(Number(value.toFixed(2))) }) as HTMLInputElement;
}
function kpi(label: string, value: string): HTMLElement {
  return h('div', { class: 'kpi' }, h('div', { class: 'label' }, label), h('div', { class: 'value', style: 'font-size:16px' }, value));
}
function normalizeAz(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** 草稿用二阶矩椭圆估计(主线程快速预览,正式拟合走 Worker 的 Fitzgibbon) */
function momentFit(pts: Point2D[]): EllipseParams {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  let mxx = 0, myy = 0, mxy = 0;
  for (const p of pts) {
    const dx = p.x - cx, dy = p.y - cy;
    mxx += dx * dx; myy += dy * dy; mxy += dx * dy;
  }
  const n = pts.length;
  mxx /= n; myy /= n; mxy /= n;
  const common = Math.sqrt((mxx - myy) ** 2 + 4 * mxy * mxy);
  const a = Math.sqrt(0.5 * (mxx + myy + common)) * 1.2;
  const b = Math.sqrt(Math.max(0.01, 0.5 * (mxx + myy - common))) * 1.2;
  const theta = 0.5 * Math.atan2(2 * mxy, mxx - myy);
  return { cx, cy, semiMajor: Math.max(2, a), semiMinor: Math.max(1.5, Math.min(a, b)), theta, rmse: 0 };
}
