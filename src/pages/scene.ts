// 页面 2:现场建模(三维房间、独立墙面/地面/家具面、光照模式切换)

import { app } from '../store.ts';
import { h, clear, fmtVec } from '../dom.ts';
import { mountViewport } from './viewport.ts';
import type { Surface } from '../lib/types.ts';

export function renderScenePage(root: HTMLElement): void {
  clear(root);
  const c = app.current()!;
  if (!c) return;

  const vpHost = h('div', {});
  const vp = mountViewport(vpHost, c);

  const typeName: Record<Surface['type'], string> = {
    wall: '墙面', floor: '地面', furniture: '家具面',
  };
  const typeColor: Record<Surface['type'], string> = {
    wall: '#39d0ff', floor: '#9aa0a6', furniture: '#ffb02e',
  };

  const surfaceRows = c.surfaces.map((s) =>
    h('div', {
      style: 'padding:10px;border:1px solid var(--border);border-radius:8px;margin-bottom:8px;background:var(--panel-2)',
    },
      h('div', { class: 'row' },
        h('span', { class: 'legend-dot', style: `background:${typeColor[s.type]}` }),
        h('strong', {}, s.name),
        h('div', { class: 'spacer' }),
        h('span', { class: 'muted', style: 'font-size:12px' }, typeName[s.type]),
      ),
      h('div', { class: 'muted', style: 'font-size:12px;margin-top:6px;line-height:1.7' },
        h('div', {}, `尺寸 ${s.width} × ${s.height} m`),
        h('div', {}, `原点 ${fmtVec(s.origin, 2)}`),
      ),
    ),
  );

  const modeToggle = h('div', { class: 'overlay-panel' },
    h('div', { style: 'font-weight:700;margin-bottom:8px' }, '光照模式'),
    h('div', { class: 'row' },
      modeButton('真实光照', 'realistic'),
      modeButton('血迹高亮', 'highlight'),
    ),
    h('div', { class: 'muted', style: 'font-size:11.5px;margin-top:8px;line-height:1.6' },
      '鼠标左键旋转 / 右键平移 / 滚轮缩放'),
  );

  function modeButton(label: string, mode: 'realistic' | 'highlight'): HTMLElement {
    return h('button', {
      class: `btn sm ${app.getState().viewMode === mode ? 'primary' : ''}`,
      onclick: () => {
        app.setViewMode(mode);
        vp.refresh();
      },
    }, label);
  }

  vp.container.append(modeToggle);

  root.append(
    h('div', { class: 'toolbar' },
      h('h2', { style: 'margin:0' }, `现场建模 · ${c.code}`),
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: () => app.go('annotation') }, '前往血迹标注 →'),
    ),
    h('div', { style: 'display:grid;grid-template-columns:1fr 300px;gap:16px;align-items:start' },
      vpHost,
      h('div', { class: 'card' },
        h('h2', {}, `独立表面 (${c.surfaces.length})`),
        h('div', {}, ...surfaceRows),
        h('div', { class: 'muted', style: 'font-size:12px;margin-top:10px;line-height:1.7' },
          '每个墙面、地面、家具面均为独立可标定平面,照片与血迹按面归属,平面几何决定三维反推的坐标系。'),
      ),
    ),
  );
}
