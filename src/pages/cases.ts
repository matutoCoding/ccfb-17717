// 页面 1:案例列表

import { app } from '../store.ts';
import { caseDb } from '../db.ts';
import { h, clear } from '../dom.ts';
import type { BpaCase } from '../lib/types.ts';

export function renderCasesPage(root: HTMLElement): void {
  clear(root);
  const s = app.getState();

  const form = buildGenerateForm();

  const listWrap = h('div', { class: 'case-grid' });
  const renderList = () => {
    clear(listWrap);
    if (s.cases.length === 0) {
      listWrap.append(
        h('div', { class: 'card muted' }, '暂无案例。使用左侧表单生成一个脱敏训练案例开始。')
      );
      return;
    }
    for (const c of s.cases) listWrap.append(caseCard(c));
  };
  renderList();

  root.append(
    h('div', { style: 'display:grid;grid-template-columns:340px 1fr;gap:20px;align-items:start' },
      h('div', { class: 'card' },
        h('h2', {}, '生成训练案例'),
        form,
      ),
      h('div', {},
        h('div', { class: 'toolbar' },
          h('h2', { style: 'margin:0' }, `案例列表 (${s.cases.length})`),
          h('div', { class: 'spacer' }),
          h('button', {
            class: 'btn danger sm',
            onclick: async () => {
              if (confirm('确定清空所有本地案例?此操作不可恢复。')) {
                await caseDb.clear();
                await app.loadCases();
                renderList();
              }
            },
          }, '清空全部'),
        ),
        listWrap,
      ),
    ),
  );
}

function caseCard(c: BpaCase): HTMLElement {
  const gt = c.groundTruth;
  return h('div', {
    class: 'card case-card',
    onclick: () => app.openCase(c.id),
  },
    h('div', { class: 'code' }, c.code),
    h('div', { class: 'muted', style: 'margin-top:4px;font-size:13px' }, c.name),
    h('div', { class: 'meta' },
      h('div', {}, `血滴:${c.stains.length} 个 · 平面:${c.surfaces.length} 个`),
      h('div', {}, `更新:${new Date(c.updatedAt).toLocaleString('zh-CN')}`),
      gt
        ? h('div', { style: 'color:var(--accent-2);margin-top:4px' },
            `真值出血点 (${gt.origin.map((x) => x.toFixed(2)).join(', ')}),初速 ${gt.speed} m/s`)
        : null,
      c.lastAnalysis
        ? h('div', { style: 'color:var(--ok);margin-top:4px' },
            `已重建 · 内点 ${c.lastAnalysis.inlierCount}/${c.lastAnalysis.stainCount} · ${c.lastAnalysis.elapsedMs.toFixed(0)}ms`)
        : h('div', { class: 'muted', style: 'margin-top:4px' }, '尚未重建'),
    ),
    h('div', { class: 'row', style: 'margin-top:12px' },
      h('button', {
        class: 'btn danger sm',
        onclick: async (e: Event) => {
          e.stopPropagation();
          if (confirm(`删除案例 ${c.code}?`)) {
            await app.deleteCase(c.id);
          }
        },
      }, '删除'),
    ),
  );
}

function buildGenerateForm(): HTMLElement {
  const code = h('input', { value: `BPA-${Date.now().toString().slice(-6)}` }) as HTMLInputElement;
  const name = h('input', { value: '标准室内喷溅训练案例' }) as HTMLInputElement;
  const count = h('select', {},
    h('option', { value: '80' }, '80 滴'),
    h('option', { value: '120' }, '120 滴'),
    h('option', { value: '200', selected: true }, '200 滴(性能验收)'),
  ) as HTMLSelectElement;
  const noise = h('select', {},
    h('option', { value: '0.02' }, '低噪声 2%'),
    h('option', { value: '0.03', selected: true }, '标准 3%'),
    h('option', { value: '0.06' }, '高噪声 6%'),
  ) as HTMLSelectElement;
  const outlier = h('select', {},
    h('option', { value: '0.05' }, '5% 离群'),
    h('option', { value: '0.1', selected: true }, '10% 离群'),
    h('option', { value: '0.2' }, '20% 离群(困难)'),
  ) as HTMLSelectElement;
  const speed = h('input', { type: 'number', value: '10', min: '4', max: '20', step: '0.5' }) as HTMLInputElement;
  const seed = h('input', { type: 'number', value: String(Math.floor(Math.random() * 9000) + 1000) }) as HTMLInputElement;

  const field = (label: string, input: HTMLElement) =>
    h('label', { class: 'field' }, h('span', {}, label), input);

  const errBox = h('div', { style: 'color:var(--danger);font-size:12.5px;min-height:18px' });

  const btn = h('button', { class: 'btn primary', style: 'width:100%' }, '生成并打开案例');
  btn.addEventListener('click', async () => {
    errBox.textContent = '';
    try {
      const c = await app.createSyntheticCase(code.value || `BPA-${seed.value}`, name.value, {
        seed: Number(seed.value),
        stainCount: Number(count.value),
        origin: [-0.6 + (Number(seed.value) % 7) * 0.05, 1.3, -1.8],
        speed: Number(speed.value),
        gravity: 9.81,
        spreadRad: 0.12,
        ellipseNoise: Number(noise.value),
        centerNoisePx: 2,
        outlierRatio: Number(outlier.value),
        pixelsPerMeter: 200,
      });
      await app.openCase(c.id);
    } catch (e) {
      errBox.textContent = e instanceof Error ? e.message : String(e);
    }
  });

  return h('div', {},
    field('案例编号', code),
    field('案例名称', name),
    field('血滴数量', count),
    field('测量噪声', noise),
    field('离群比例', outlier),
    field('初速度 (m/s)', speed),
    field('随机种子(可复现)', seed),
    btn,
    errBox,
    h('div', { class: 'muted', style: 'font-size:12px;margin-top:10px;line-height:1.6' },
      '合成案例基于抛物线抛射物理模型,出血点与初速度已知,仅用于教学训练与算法验证,不含真实案件信息。'),
  );
}
