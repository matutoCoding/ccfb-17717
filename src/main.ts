// 应用入口:标签路由 + 全局忙碌/错误状态

import './styles.css';
import { app, type PageKey } from './store.ts';
import { h, clear } from './dom.ts';
import { renderCasesPage } from './pages/cases.ts';
import { renderScenePage } from './pages/scene.ts';
import { renderAnnotationPage } from './pages/annotation.ts';
import { renderTrajectoryPage } from './pages/trajectory.ts';
import { renderAnalysisPage } from './pages/analysis.ts';
import { renderReportPage } from './pages/report.ts';

const TABS: { key: PageKey; label: string; needCase: boolean }[] = [
  { key: 'cases', label: '案例列表', needCase: false },
  { key: 'scene', label: '现场建模', needCase: true },
  { key: 'annotation', label: '血迹标注', needCase: true },
  { key: 'trajectory', label: '轨迹重建', needCase: true },
  { key: 'analysis', label: '出血点分析', needCase: true },
  { key: 'report', label: '报告', needCase: true },
];

const renderers: Record<PageKey, (root: HTMLElement) => void> = {
  cases: renderCasesPage,
  scene: renderScenePage,
  annotation: renderAnnotationPage,
  trajectory: renderTrajectoryPage,
  analysis: renderAnalysisPage,
  report: renderReportPage,
};

const appEl = document.getElementById('app')!;
let overlayEl: HTMLElement | null = null;

function render() {
  const s = app.getState();
  clear(appEl);

  const tabs = TABS.map((t) =>
    h('button', {
      class: `tab ${s.page === t.key ? 'active' : ''}`,
      disabled: t.needCase && !s.currentId,
      onclick: () => app.go(t.key),
    }, t.label),
  );

  const current = app.current();
  const topbar = h('div', { class: 'topbar' },
    h('div', { class: 'brand' }, '血迹形态分析 · 出血点三维重建'),
    h('div', { class: 'tabs' }, ...tabs),
    current
      ? h('div', { class: 'case-chip' }, `${current.code} · ${current.stains.length} 滴`)
      : h('div', { class: 'case-chip' }, '未选择案例'),
  );

  const main = document.createElement('main');
  appEl.append(topbar, main);

  const renderer = renderers[s.page];
  if (renderer) {
    try {
      renderer(main);
    } catch (err) {
      main.append(h('div', { class: 'card', style: 'color:var(--danger)' },
        `页面渲染失败:${err instanceof Error ? err.message : String(err)}`));
    }
  }

  if (overlayEl) { overlayEl.remove(); overlayEl = null; }
  if (s.busy) {
    overlayEl = h('div', { class: 'busy-mask' },
      h('div', { class: 'spinner' }),
      h('div', {}, s.busyText || '处理中…'),
    );
    appEl.append(overlayEl);
  } else if (s.error) {
    overlayEl = h('div', { class: 'toast' }, s.error);
    appEl.append(overlayEl);
    setTimeout(() => { if (overlayEl) { overlayEl.remove(); overlayEl = null; } }, 4000);
  }
}

app.subscribe(render);

async function bootstrap() {
  await app.loadCases();
  render();
}
bootstrap();
