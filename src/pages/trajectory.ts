// 页面 4:轨迹重建(每滴血反推的三维轨迹线 + 抛物线模型)

import { app } from '../store.ts';
import { h, clear, fmtVec } from '../dom.ts';
import { mountViewport } from './viewport.ts';

export function renderTrajectoryPage(root: HTMLElement): void {
  clear(root);
  const c = app.current()!;
  if (!c) return;

  const vpHost = h('div', {});
  const vp = mountViewport(vpHost, c, { showRays: true, showParab: true });

  const r = c.lastAnalysis;
  const info = h('div', { class: 'overlay-panel right' });

  function renderInfo() {
    clear(info);
    if (!r) {
      info.append(h('div', { class: 'muted' }, '尚未运行重建。请先在"出血点分析"页执行重建。'));
      return;
    }
    info.append(
      h('div', { style: 'font-weight:700;margin-bottom:8px' }, '轨迹图例'),
      legend('#39d0ff', '直线法反推轨迹(内点)'),
      legend('#665050', '离群血滴轨迹'),
      legend('#ffb02e', '抛物线轨迹(重力模型)'),
      legend('#00e5ff', '直线法汇聚点'),
      ...(c.groundTruth ? [legend('#39ff88', '真值出血点(训练用)')] : []),
      h('hr', { style: 'border-color:var(--border);margin:12px 0' }),
      h('div', { class: 'muted', style: 'font-size:12px;line-height:1.8' },
        h('div', {}, `射线总数:${r.rays.length}`),
        h('div', {}, `参与汇聚内点:${r.linear.inlierIndices.length}`),
        h('div', {}, `识别离群:${r.linear.outlierIndices.length}`),
        h('div', {}, `直线 RMS 残差:${(r.linear.rmsResidual * 100).toFixed(1)} cm`),
        h('div', {}, `抛物线 RMS:${(r.parabolic.rmsResidual * 100).toFixed(1)} cm`),
        h('div', {}, `直线汇聚点:${fmtVec(r.linear.origin, 3)}`),
        h('div', {}, `抛物线出血点:${fmtVec(r.parabolic.origin, 3)}`),
      ),
    );
  }
  renderInfo();
  vp.container.append(info);

  root.append(
    h('div', { class: 'toolbar' },
      h('h2', { style: 'margin:0' }, '轨迹重建'),
      h('div', { class: 'spacer' }),
      h('button', {
        class: 'btn',
        onclick: () => { vp.refresh(); renderInfo(); },
      }, '刷新视图'),
      h('button', { class: 'btn primary', onclick: () => app.go('analysis') }, '前往出血点分析 →'),
    ),
    vpHost,
  );
}

function legend(color: string, label: string): HTMLElement {
  return h('div', { style: 'display:flex;align-items:center;margin:5px 0;font-size:12.5px' },
    h('span', { class: 'legend-dot', style: `background:${color}` }), label);
}
