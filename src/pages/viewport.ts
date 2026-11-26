// 三维视口挂载辅助:管理 Scene3D 生命周期与模式切换

import { Scene3D } from '../scene3d.ts';
import { app } from '../store.ts';
import type { BpaCase } from '../lib/types.ts';

export interface Viewport {
  container: HTMLElement;
  scene: Scene3D;
  refresh: () => void;
}

export function mountViewport(root: HTMLElement, c: BpaCase, opts: { showRays?: boolean; showParab?: boolean } = {}): Viewport {
  const container = document.createElement('div');
  container.className = 'viewport';
  root.append(container);

  const scene = new Scene3D(container);
  scene.renderSurfaces(c.surfaces);
  scene.renderStains(c);
  if (c.groundTruth) scene.renderGroundTruth(c);
  scene.setViewMode(app.getState().viewMode);

  const refresh = () => {
    scene.setViewMode(app.getState().viewMode);
    scene.renderStains(c);
    if (c.lastAnalysis) {
      if (opts.showRays !== false) scene.renderRays(c.lastAnalysis);
      if (opts.showParab) scene.renderParabolas(c, c.lastAnalysis);
      scene.renderResult(c.lastAnalysis);
    }
  };
  refresh();

  const unsub = app.subscribe(() => scene.setViewMode(app.getState().viewMode));
  // 用 ResizeObserver 监听容器尺寸,避免 MutationObserver 被 three.js 频繁属性更新触发循环
  const ro = new ResizeObserver(() => {
    scene.resize(container.clientWidth, container.clientHeight);
  });
  ro.observe(container);

  const origRemove = container.remove.bind(container);
  container.remove = () => {
    unsub();
    ro.disconnect();
    scene.dispose();
    origRemove();
  };

  return { container, scene, refresh };
}
