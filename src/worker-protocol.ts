// Worker 消息协议:椭圆拟合、角度计算、三维重建均在后台线程执行

import type {
  AnalysisResult,
  BpaCase,
  Bloodstain,
  EllipseParams,
  Point2D,
} from './lib/types.ts';
import type { ActiveRay } from './lib/reconstruction.ts';

export type WorkerRequest =
  | { kind: 'fitEllipse'; seq: number; payload: { points: Point2D[] } }
  | {
      kind: 'reconstruct';
      seq: number;
      payload: { caseId: string; stains: Bloodstain[]; surfaces: BpaCase['surfaces']; images: BpaCase['images'] };
    };

export type WorkerResponse =
  | { kind: 'fitEllipse'; seq: number; ok: true; ellipse: EllipseParams }
  | { kind: 'fitEllipse'; seq: number; ok: false; error: string }
  | { kind: 'reconstruct'; seq: number; ok: true; result: AnalysisResult }
  | { kind: 'reconstruct'; seq: number; ok: false; error: string };

export type { ActiveRay };
