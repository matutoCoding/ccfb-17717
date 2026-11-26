// Web Worker:后台执行椭圆拟合与三维重建,避免阻塞 UI

import { fitEllipse, impactAngleDegrees, azimuthDegrees } from './lib/ellipse.ts';
import { stainRay } from './lib/geometry.ts';
import { reconstruct, type ActiveRay } from './lib/reconstruction.ts';
import type { AnalysisResult, Bloodstain } from './lib/types.ts';
import type { WorkerRequest, WorkerResponse } from './worker-protocol.ts';

function doReconstruct(
  caseId: string,
  stains: Bloodstain[],
  surfaces: import('./lib/types.ts').Surface[],
  images: import('./lib/types.ts').PhotoImage[]
): AnalysisResult {
  const activeStains = stains.filter((s) => !s.excluded && s.ellipse);
  const rays: ActiveRay[] = activeStains.map((s) => {
    const index = stains.indexOf(s);
    const img = images.find((i) => i.id === s.imageId)!;
    const surf = surfaces.find((x) => x.id === s.surfaceId)!;
    return { index, ray: stainRay(s, img, surf) };
  });

  const t0 = performance.now();
  const out = reconstruct(rays);
  const elapsedMs = performance.now() - t0;

  return {
    caseId,
    computedAt: Date.now(),
    stainCount: stains.length,
    inlierCount: out.linear.inlierIndices.length,
    elapsedMs,
    linear: out.linear,
    parabolic: out.parabolic,
    rays: rays.map((r) => ({
      stainId: stains[r.index].id,
      origin: r.ray.origin,
      direction: r.ray.direction,
    })),
  };
}

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  const seq = msg.seq;
  let res: WorkerResponse;
  try {
    if (msg.kind === 'fitEllipse') {
      const ellipse = fitEllipse(msg.payload.points);
      res = { kind: 'fitEllipse', seq, ok: true, ellipse };
    } else {
      const { caseId, stains, surfaces, images } = msg.payload;
      const result = doReconstruct(caseId, stains, surfaces, images);
      res = { kind: 'reconstruct', seq, ok: true, result };
    }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    res =
      msg.kind === 'fitEllipse'
        ? { kind: 'fitEllipse', seq, ok: false, error }
        : { kind: 'reconstruct', seq, ok: false, error };
  }
  (self as unknown as Worker).postMessage(res);
};
