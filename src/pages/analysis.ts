// 页面 5:出血点分析(Worker 重建、直线/抛物线对比、真值误差、离群明细)

import { app } from '../store.ts';
import { h, clear, fmt, fmtVec } from '../dom.ts';
import { v3 } from '../lib/math/linalg.ts';
import { mountViewport } from './viewport.ts';

export function renderAnalysisPage(root: HTMLElement): void {
  clear(root);
  const c = app.current()!;
  if (!c) return;

  const vpHost = h('div', {});
  const vp = mountViewport(vpHost, c, { showRays: true, showParab: true });
  const detailHost = h('div', {});

  async function run() {
    const result = await app.runAnalysis();
    if (result) {
      vp.refresh();
      renderDetail();
    }
  }

  function renderDetail() {
    clear(detailHost);
    const r = c.lastAnalysis;
    if (!r) {
      detailHost.append(h('div', { class: 'card muted' }, '点击上方"运行三维重建",计算在 Web Worker 中执行,不阻塞界面。'));
      return;
    }
    const gt = c.groundTruth;
    const linErr = gt ? v3.dist(r.linear.origin, gt.origin) : null;
    const parErr = gt ? v3.dist(r.parabolic.origin, gt.origin) : null;
    const speedErr = gt ? (Math.abs(r.parabolic.speed - gt.speed) / gt.speed) * 100 : null;

    detailHost.append(
      // KPI 区
      h('div', { class: 'kpi-grid' },
        kpi('参与血滴 / 内点', `${r.stainCount} / ${r.inlierCount}`),
        kpi('重建耗时', `${r.elapsedMs.toFixed(0)} ms`, r.elapsedMs < 5000),
        kpi('直线法误差', linErr != null ? `${(linErr * 100).toFixed(1)} cm` : '无真值', linErr != null && linErr < 0.1),
        kpi('抛物线法误差', parErr != null ? `${(parErr * 100).toFixed(1)} cm` : '无真值'),
        kpi('初速度估计', `${r.parabolic.speed.toFixed(2)} m/s`, speedErr != null && speedErr < 15),
        kpi('速度误差', speedErr != null ? `${speedErr.toFixed(1)} %` : '无真值'),
      ),

      // 两模型对比
      h('div', { class: 'grid', style: 'grid-template-columns:1fr 1fr;margin-top:16px' },
        modelCard('直线法(拉线汇聚)', '#00e5ff', {
          '出血点坐标 (m)': fmtVec(r.linear.origin),
          'RMS 残差': `${(r.linear.rmsResidual * 100).toFixed(2)} cm`,
          '不确定度 (m)': fmtVec(r.linear.uncertainty, 3),
          '内点 / 离群': `${r.linear.inlierIndices.length} / ${r.linear.outlierIndices.length}`,
        }, linErr),
        modelCard('抛物线法(重力-速度模型)', '#ffb02e', {
          '出血点坐标 (m)': fmtVec(r.parabolic.origin),
          '初速度': `${r.parabolic.speed.toFixed(2)} m/s`,
          '相对直线高度差': `${(r.parabolic.heightDeltaVsLinear * 100).toFixed(1)} cm`,
          'RMS 残差': `${(r.parabolic.rmsResidual * 100).toFixed(2)} cm`,
          'LM/网格迭代': `${r.parabolic.iterations} 次`,
        }, parErr),
      ),

      h('div', { class: 'card', style: 'margin-top:16px' },
        h('div', { class: 'muted', style: 'font-size:12.5px;line-height:1.8' },
          '说明:直线法对出血点位置可稳定辨识,是主定位结果;纯方向观测下出血点绝对高度与速度大小存在物理退化,',
          '抛物线法锚定直线汇聚点并以已知重力辨识初速度,出血点在直线点下方做有界重力修正(0~15cm),其高度依赖速度先验,两结果应结合判读。'),
      ),

      // 血滴明细表
      h('div', { class: 'card', style: 'margin-top:16px' },
        h('h2', {}, '血滴计算明细'),
        stainTable(r),
      ),
    );
  }

  function stainTable(r: NonNullable<typeof c.lastAnalysis>): HTMLElement {
    const outlierSet = new Set(r.linear.outlierIndices);
    const wrap = h('div', { style: 'max-height:380px;overflow:auto' });
    const rows = c.stains.map((s, idx) => {
      const isOut = outlierSet.has(idx) || s.excluded;
      const linRes = r.linear.residuals[idx];
      const parRes = r.parabolic.residuals[idx];
      return h('tr', {},
        h('td', {}, String(idx + 1)),
        h('td', {}, s.surfaceId.replace('wall-', '墙·').replace('floor', '地面').replace('cabinet-top', '柜面')),
        h('td', { class: 'num' }, s.impactAngle?.toFixed(1) ?? '—'),
        h('td', { class: 'num' }, s.azimuth?.toFixed(1) ?? '—'),
        h('td', { class: 'num' }, linRes != null ? `${(linRes * 100).toFixed(1)}` : '—'),
        h('td', { class: 'num' }, parRes != null ? `${(parRes * 100).toFixed(1)}` : '—'),
        h('td', {}, h('span', { class: `badge ${isOut ? 'out' : 'in'}` }, isOut ? '离群' : '内点')),
        h('td', {}, s.manual ? '手动' : '自动'),
      );
    });
    wrap.append(
      h('table', {},
        h('thead', {}, h('tr', {},
          h('th', {}, '#'), h('th', {}, '所在面'),
          h('th', { class: 'num' }, '撞击角°'), h('th', { class: 'num' }, '方位角°'),
          h('th', { class: 'num' }, '直线残差cm'), h('th', { class: 'num' }, '抛物线残差cm'),
          h('th', {}, '状态'), h('th', {}, '来源'),
        )),
        h('tbody', {}, ...rows),
      ),
    );
    return wrap;
  }

  root.append(
    h('div', { class: 'toolbar' },
      h('h2', { style: 'margin:0' }, '出血点分析'),
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn warn', onclick: run }, '运行三维重建 (Web Worker)'),
      h('button', { class: 'btn primary', onclick: () => app.go('report') }, '生成分析报告 →'),
    ),
    h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start' },
      vpHost,
      h('div', { style: 'max-height:calc(100vh - 150px);overflow:auto' }, detailHost),
    ),
  );
  renderDetail();
}

function kpi(label: string, value: string, ok?: boolean): HTMLElement {
  return h('div', { class: 'kpi' },
    h('div', { class: 'label' }, label),
    h('div', { class: `value ${ok === undefined ? '' : ok ? 'ok' : 'bad'}` }, value),
  );
}

function modelCard(title: string, color: string, kv: Record<string, string>, err: number | null): HTMLElement {
  return h('div', { class: 'card' },
    h('div', { class: 'row', style: 'margin-bottom:10px' },
      h('span', { class: 'legend-dot', style: `background:${color}` }),
      h('strong', {}, title),
      h('div', { class: 'spacer' }),
      err != null
        ? h('span', { class: `badge ${err < 0.1 ? 'in' : 'out'}` }, `误差 ${(err * 100).toFixed(1)} cm`)
        : null,
    ),
    h('table', {},
      h('tbody', {},
        ...Object.entries(kv).map(([k, v]) =>
          h('tr', {}, h('td', { class: 'muted', style: 'white-space:nowrap' }, k), h('td', { class: 'num' }, v)),
        ),
      ),
    ),
  );
}

void fmt;
