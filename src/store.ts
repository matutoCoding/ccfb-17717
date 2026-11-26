// 轻量响应式应用状态:页面导航、当前案例、视图模式、计算状态

import { caseDb } from './db.ts';
import { generateCase, type GenerateOptions } from './lib/synthetic.ts';
import { compute } from './worker-client.ts';
import type { AnalysisResult, BpaCase, ViewMode } from './lib/types.ts';

export type PageKey =
  | 'cases'
  | 'scene'
  | 'annotation'
  | 'trajectory'
  | 'analysis'
  | 'report';

interface AppState {
  page: PageKey;
  cases: BpaCase[];
  currentId: string | null;
  viewMode: ViewMode;
  busy: boolean;
  busyText: string;
  error: string | null;
}

const listeners = new Set<() => void>();
const state: AppState = {
  page: 'cases',
  cases: [],
  currentId: null,
  viewMode: 'realistic',
  busy: false,
  busyText: '',
  error: null,
};

// 微任务批处理:一次事件循环内的多次状态变更只触发一次渲染,避免同步重入死循环
let scheduled = false;
function emit(): void {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    listeners.forEach((l) => l());
  });
}

export const app = {
  getState(): Readonly<AppState> {
    return state;
  },

  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },

  go(page: PageKey) {
    state.page = page;
    emit();
  },

  setViewMode(mode: ViewMode) {
    state.viewMode = mode;
    emit();
  },

  current(): BpaCase | undefined {
    return state.cases.find((c) => c.id === state.currentId);
  },

  async loadCases() {
    state.cases = await caseDb.getAll();
    emit();
  },

  async openCase(id: string) {
    const c = await caseDb.get(id);
    if (!c) throw new Error('案例不存在');
    state.currentId = id;
    state.page = 'scene';
    emit();
  },

  async saveCase(c: BpaCase) {
    c.updatedAt = Date.now();
    await caseDb.put(c);
    const idx = state.cases.findIndex((x) => x.id === c.id);
    if (idx >= 0) state.cases[idx] = c;
    else state.cases.unshift(c);
    if (state.currentId === c.id) state.currentId = c.id;
    emit();
  },

  async deleteCase(id: string) {
    await caseDb.delete(id);
    state.cases = state.cases.filter((c) => c.id !== id);
    if (state.currentId === id) state.currentId = null;
    emit();
  },

  /** 生成脱敏训练案例并入库 */
  async createSyntheticCase(code: string, name: string, opts: GenerateOptions): Promise<BpaCase> {
    state.busy = true;
    state.busyText = '正在生成训练案例…';
    state.error = null;
    emit();
    try {
      const c = generateCase(code, name, opts);
      await caseDb.put(c);
      state.cases.unshift(c);
      state.currentId = c.id;
      return c;
    } catch (err) {
      state.error = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      state.busy = false;
      state.busyText = '';
      emit();
    }
  },

  /** 在 Worker 中执行三维重建并保存结果 */
  async runAnalysis(): Promise<AnalysisResult | null> {
    const c = this.current();
    if (!c) return null;
    state.busy = true;
    state.busyText = 'Web Worker 三维重建中…';
    state.error = null;
    emit();
    try {
      const result = await compute.reconstruct(c);
      c.lastAnalysis = result;
      await this.saveCase(c);
      return result;
    } catch (err) {
      state.error = err instanceof Error ? err.message : String(err);
      return null;
    } finally {
      state.busy = false;
      state.busyText = '';
      emit();
    }
  },
};
