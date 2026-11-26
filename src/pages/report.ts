// 页面 6:分析报告(血滴表 + 汇聚区 + 三维截图,支持打印与导出 JSON)

import { app } from '../store.ts';
import { h, clear, fmtVec, downloadText } from '../dom.ts';
import { v3 } from '../lib/math/linalg.ts';
import { mountViewport } from './viewport.ts';
import type { AnalysisResult, BpaCase } from '../lib/types.ts';

export function renderReportPage(root: HTMLElement): void {
  clear(root);
  const c = app.current()!;
  if (!c) return;
  const r = c.lastAnalysis;

  if (!r) {
    root.append(h('div', { class: 'card muted' }, '尚无分析结果。请先到"出血点分析"页运行三维重建。'));
    return;
  }
  const analysis = r;

  const vpHost = h('div', { style: 'height:420px' });
  const vp = mountViewport(vpHost, c, { showRays: true, showParab: true });

  const gt = c.groundTruth;
  const linErr = gt ? v3.dist(analysis.linear.origin, gt.origin) : null;
  const parErr = gt ? v3.dist(analysis.parabolic.origin, gt.origin) : null;
  const shot = vp.scene.screenshot();

  const report = h('div', { class: 'report' },
    h('h1', {}, '血迹形态分析与出血点重建报告'),
    h('div', { class: 'muted', style: 'line-height:1.9' },
      h('div', {}, `案例编号:${c.code}　　案例名称:${c.name}`),
      h('div', {}, `生成时间:${new Date(analysis.computedAt).toLocaleString('zh-CN')}`),
      h('div', {}, `血滴总数:${analysis.stainCount}　参与重建内点:${analysis.inlierCount}　自动识别离群:${analysis.linear.outlierIndices.length}`),
      h('div', {}, `计算耗时:${analysis.elapsedMs.toFixed(0)} ms(Web Worker 后台计算)`),
    ),

    h('div', { class: 'section-title' }, '一、出血点重建结果'),
    h('div', { class: 'kpi-grid' },
      kpi('直线法出血点 (m)', fmtVec(analysis.linear.origin, 3)),
      kpi('抛物线法出血点 (m)', fmtVec(analysis.parabolic.origin, 3)),
      kpi('初速度估计', `${analysis.parabolic.speed.toFixed(2)} m/s`),
      kpi('两法高度差', `${(analysis.parabolic.heightDeltaVsLinear * 100).toFixed(1)} cm`),
      kpi('直线 RMS 残差', `${(analysis.linear.rmsResidual * 100).toFixed(2)} cm`),
      kpi('抛物线 RMS 残差', `${(analysis.parabolic.rmsResidual * 100).toFixed(2)} cm`),
    ),
    gt
      ? h('div', { class: 'card', style: 'background:var(--panel-2)' },
          h('div', { style: 'font-weight:700;margin-bottom:8px;color:var(--ok)' }, '训练案例真值对照'),
          h('div', { class: 'muted', style: 'line-height:1.9' },
            h('div', {}, `真值出血点:${fmtVec(gt.origin, 3)}　真值初速度:${gt.speed} m/s`),
            h('div', {},
              `直线法三维误差:${linErr != null ? (linErr * 100).toFixed(1) : '—'} cm　`,
              `抛物线法三维误差:${parErr != null ? (parErr * 100).toFixed(1) : '—'} cm`),
          ),
        )
      : null,

    h('div', { class: 'section-title' }, '二、汇聚区(置信范围)'),
    h('div', { class: 'muted', style: 'line-height:1.9' },
      h('div', {}, `直线法汇聚点不确定度(各轴半宽,m):${fmtVec(analysis.linear.uncertainty, 3)}`),
      h('div', {}, `置信椭球半轴(m):${fmtVec(analysis.linear.confidenceAxes, 3)}　(95% 置信近似,1.96σ)`),
      h('div', {}, `抛物线法不确定度(m):${fmtVec(analysis.parabolic.uncertainty, 3)}`),
    ),

    h('div', { class: 'section-title' }, '三、三维现场与轨迹截图'),
    h('img', { class: 'shot', src: shot, alt: '三维重建截图' }),

    h('div', { class: 'section-title' }, '四、血滴计算表'),
    stainTable(c, r),

    h('div', { class: 'section-title' }, '方法学说明'),
    h('div', { class: 'muted', style: 'font-size:12.5px;line-height:1.9' },
      '1. 椭圆采用 Fitzgibbon 直接最小二乘拟合,撞击角 α=asin(短轴/长轴),方位角由长轴方向结合来源侧确定。',
      h('br', {}),
      '2. 直线法以 RANSAC 求汇聚、Huber 加权 IRLS 精化,MAD 稳健准则自动识别离群血滴。',
      h('br', {}),
      '3. 抛物线法以已知重力 g=9.81 m/s² 与水平匀速约束代数辨识共同初速度;纯方向观测下高度与速度存在物理退化,抛物线出血点在直线点基础上做有界重力修正,两法结果应结合判读。',
      h('br', {}),
      '4. 本报告基于脱敏训练数据自动生成,仅供教学培训,不构成真实案件鉴定意见。'),
  );

  function exportJson() {
    const payload = {
      caseCode: c.code, caseName: c.name, computedAt: analysis.computedAt,
      summary: {
        stainCount: analysis.stainCount, inlierCount: analysis.inlierCount,
        outlierCount: analysis.linear.outlierIndices.length, elapsedMs: analysis.elapsedMs,
        linearOrigin: analysis.linear.origin, parabolicOrigin: analysis.parabolic.origin,
        speed: analysis.parabolic.speed,
        groundTruth: gt ?? null, linearErrorM: linErr, parabolicErrorM: parErr,
      },
      stains: c.stains.map((s, i) => ({
        index: i + 1, surface: s.surfaceId,
        impactAngle: s.impactAngle, azimuth: s.azimuth,
        linearResidualCm: analysis.linear.residuals[i] != null ? +(analysis.linear.residuals[i] * 100).toFixed(2) : null,
        parabolicResidualCm: analysis.parabolic.residuals[i] != null ? +(analysis.parabolic.residuals[i] * 100).toFixed(2) : null,
        excluded: analysis.linear.outlierIndices.includes(i) || s.excluded,
        manual: s.manual,
      })),
    };
    downloadText(`${c.code}-分析报告.json`, JSON.stringify(payload, null, 2), 'application/json');
  }

  root.append(
    h('div', { class: 'toolbar no-print' },
      h('h2', { style: 'margin:0' }, '分析报告'),
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: exportJson }, '导出 JSON'),
      h('button', { class: 'btn primary', onclick: () => window.print() }, '打印 / 另存 PDF'),
    ),
    report,
  );
}

function kpi(label: string, value: string): HTMLElement {
  return h('div', { class: 'kpi' },
    h('div', { class: 'label' }, label),
    h('div', { class: 'value', style: 'font-size:16px' }, value),
  );
}

function stainTable(c: BpaCase, r: AnalysisResult): HTMLElement {
  const outlierSet = new Set(r.linear.outlierIndices);
  const wrap = h('div', { style: 'max-height:420px;overflow:auto' });
  wrap.append(
    h('table', {},
      h('thead', {}, h('tr', {},
        h('th', {}, '#'), h('th', {}, '所在面'),
        h('th', { class: 'num' }, '撞击角°'), h('th', { class: 'num' }, '方位角°'),
        h('th', { class: 'num' }, '半长轴px'), h('th', { class: 'num' }, '半短轴px'),
        h('th', { class: 'num' }, '直线残差cm'), h('th', { class: 'num' }, '抛物线残差cm'),
        h('th', {}, '状态'),
      )),
      h('tbody', {},
        ...c.stains.map((s, i) => {
          const isOut = outlierSet.has(i) || s.excluded;
          return h('tr', {},
            h('td', {}, String(i + 1)),
            h('td', {}, s.surfaceId),
            h('td', { class: 'num' }, s.impactAngle?.toFixed(1) ?? '—'),
            h('td', { class: 'num' }, s.azimuth?.toFixed(1) ?? '—'),
            h('td', { class: 'num' }, s.ellipse?.semiMajor.toFixed(1) ?? '—'),
            h('td', { class: 'num' }, s.ellipse?.semiMinor.toFixed(1) ?? '—'),
            h('td', { class: 'num' }, r.linear.residuals[i] != null ? (r.linear.residuals[i] * 100).toFixed(1) : '—'),
            h('td', { class: 'num' }, r.parabolic.residuals[i] != null ? (r.parabolic.residuals[i] * 100).toFixed(1) : '—'),
            h('td', {}, h('span', { class: `badge ${isOut ? 'out' : 'in'}` }, isOut ? '离群' : '内点')),
          );
        }),
      ),
    ),
  );
  return wrap;
}
