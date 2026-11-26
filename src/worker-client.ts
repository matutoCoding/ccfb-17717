// Worker 客户端:Promise 化封装,单例复用

import type { EllipseParams, Point2D } from './lib/types.ts';
import type { AnalysisResult, BpaCase } from './lib/types.ts';
import type { WorkerResponse } from './worker-protocol.ts';

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, (res: WorkerResponse) => void>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./compute.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (ev: MessageEvent<WorkerResponse & { seq?: number }>) => {
      const s = ev.data.seq;
      if (s != null) {
        pending.get(s)?.(ev.data);
        pending.delete(s);
      }
    };
  }
  return worker;
}

function call(kind: 'fitEllipse' | 'reconstruct', payload: unknown): Promise<WorkerResponse> {
  const w = getWorker();
  const id = ++seq;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    w.postMessage({ kind, seq: id, payload });
  });
}

export const compute = {
  async fitEllipse(points: Point2D[]): Promise<EllipseParams> {
    const res = await call('fitEllipse', { points });
    if (res.kind !== 'fitEllipse' || !res.ok) throw new Error(res.kind === 'fitEllipse' ? res.error : '响应类型错误');
    return res.ellipse;
  },

  async reconstruct(c: BpaCase): Promise<AnalysisResult> {
    const res = await call('reconstruct', {
      caseId: c.id, stains: c.stains, surfaces: c.surfaces, images: c.images,
    });
    if (res.kind !== 'reconstruct' || !res.ok) throw new Error(res.kind === 'reconstruct' ? res.error : '响应类型错误');
    return res.result;
  },
};
