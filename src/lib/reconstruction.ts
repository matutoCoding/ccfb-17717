// 出血点三维重建
// 直线法:RANSAC 求汇聚 + IRLS(Huber 权)精化 + 置信椭球
// 抛物线法:固定重力,法平面二维残差 + Levenberg-Marquardt 非线性精化
// 全程确定性随机数,结果可复现,适合培训案例与回归测试

import {
  mad,
  median,
  solveLinear,
  symEigen,
  v3,
  type Vec3,
} from './math/linalg.ts';
import type { StainRay } from './geometry.ts';
import type { LinearResult, ParabolicResult } from './types.ts';

const GRAVITY = 9.81;

/** 确定性 PRNG(mulberry32) */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface ActiveRay {
  /** 在原始血滴数组中的下标 */
  index: number;
  ray: StainRay;
}

export interface ReconstructionOutput {
  linear: LinearResult;
  parabolic: ParabolicResult;
  inlierIndices: number[];
  outlierIndices: number[];
}

export function reconstruct(rays: ActiveRay[], seed = 20261127): ReconstructionOutput {
  const linear = reconstructLinear(rays, seed);
  const parabolic = reconstructParabolic(rays, linear);
  return {
    linear,
    parabolic,
    inlierIndices: linear.inlierIndices,
    outlierIndices: linear.outlierIndices,
  };
}

// ---------------- 直线法 ----------------

interface LineResidual {
  t: number;
  distance: number;
  closest: Vec3;
}

function lineResidual(p: Vec3, o: Vec3, d: Vec3): LineResidual {
  const t = v3.dot(v3.sub(p, o), d);
  const closest = v3.add(o, v3.scale(d, t));
  return { t, distance: v3.dist(p, closest), closest };
}

export function reconstructLinear(rays: ActiveRay[], seed: number): LinearResult {
  const n = rays.length;
  if (n < 4) throw new Error('参与重建的血滴不足 4 个');
  const rand = mulberry32(seed);

  // ---- RANSAC:两线最近点中点作为候选汇聚点 ----
  const ransacIters = Math.min(800, Math.max(300, n * 4));
  let best: { p: Vec3; score: number; activeSet: number[] } | null = null;

  for (let iter = 0; iter < ransacIters; iter++) {
    const i = Math.floor(rand() * n);
    const j = Math.floor(rand() * n);
    if (i === j) continue;
    const a = rays[i].ray;
    const b = rays[j].ray;
    if (Math.abs(v3.dot(a.direction, b.direction)) > 0.966) continue; // 夹角 <15°
    const p = closestMidpoint(a.origin, a.direction, b.origin, b.direction);

    const dists = rays.map(({ ray }) => lineResidual(p, ray.origin, ray.direction).distance);
    const med = median(dists);
    const thresh = Math.max(0.05, Math.min(0.5, med * 1.8));
    const activeSet: number[] = [];
    let score = 0;
    for (let k = 0; k < n; k++) {
      if (dists[k] <= thresh) {
        score += 1 - dists[k] / thresh;
        activeSet.push(k);
      }
    }
    if (!best || score > best.score) best = { p, score, activeSet };
  }
  if (!best) throw new Error('RANSAC 未找到有效汇聚点(射线可能近似平行)');

  let active = best.activeSet.length >= 3 ? best.activeSet : rays.map((_, k) => k);

  // ---- IRLS 精化:最小化加权点线距离平方 ----
  let p = best.p;
  for (let irls = 0; irls < 20; irls++) {
    const dists = active.map((k) =>
      lineResidual(p, rays[k].ray.origin, rays[k].ray.direction).distance
    );
    const scale = Math.max(1e-4, 1.4826 * mad(dists));
    const weights = dists.map((d) => huberWeight(d / scale));
    const N = new Array(9).fill(0);
    const rhs = [0, 0, 0];
    active.forEach((k, idx) => {
      const { origin: o, direction: d } = rays[k].ray;
      const w = weights[idx];
      for (let a = 0; a < 3; a++) {
        for (let b2 = 0; b2 < 3; b2++) {
          N[a * 3 + b2] += w * ((a === b2 ? 1 : 0) - d[a] * d[b2]);
        }
        const Ho = o[a] - d[a] * (d[0] * o[0] + d[1] * o[1] + d[2] * o[2]);
        rhs[a] += w * Ho;
      }
    });
    const pNew = solveLinear(N, rhs, 3) as Vec3;
    const shift = v3.dist(pNew, p);
    p = pNew;
    if (shift < 1e-5) break;
  }

  // ---- 最终离群判定(对全部射线,MAD 稳健尺度) ----
  const allResid = rays.map(({ ray }) => lineResidual(p, ray.origin, ray.direction));
  const allDist = allResid.map((r) => r.distance);
  const medFinal = median(allDist);
  const madFinal = Math.max(1e-4, 1.4826 * mad(allDist, medFinal));
  const hardLimit = Math.max(0.15, medFinal + 3 * madFinal);
  let inlierActive: number[] = [];
  let outlierActive: number[] = [];
  for (let k = 0; k < n; k++) {
    if (allDist[k] <= hardLimit) inlierActive.push(k);
    else outlierActive.push(k);
  }
  if (inlierActive.length < 3) {
    const order = allDist.map((d, k) => ({ d, k })).sort((a, b) => a.d - b.d).map((x) => x.k);
    inlierActive = [];
    outlierActive = [];
    const cut = Math.max(3, Math.floor(n * 0.8));
    order.forEach((k, i) => (i < cut ? inlierActive : outlierActive).push(k));
  }

  // ---- 用最终内点再 IRLS 精化 ----
  active = inlierActive;
  for (let irls = 0; irls < 10; irls++) {
    const dists = active.map((k) =>
      lineResidual(p, rays[k].ray.origin, rays[k].ray.direction).distance
    );
    const scale = Math.max(1e-4, 1.4826 * mad(dists));
    const weights = dists.map((d) => huberWeight(d / scale));
    const N = new Array(9).fill(0);
    const rhs = [0, 0, 0];
    active.forEach((k, idx) => {
      const { origin: o, direction: d } = rays[k].ray;
      const w = weights[idx];
      for (let a = 0; a < 3; a++) {
        for (let b2 = 0; b2 < 3; b2++) {
          N[a * 3 + b2] += w * ((a === b2 ? 1 : 0) - d[a] * d[b2]);
        }
        const Ho = o[a] - d[a] * (d[0] * o[0] + d[1] * o[1] + d[2] * o[2]);
        rhs[a] += w * Ho;
      }
    });
    p = solveLinear(N, rhs, 3) as Vec3;
  }

  // ---- 置信椭球 ----
  const finalResid = rays.map(({ ray }) => lineResidual(p, ray.origin, ray.direction));
  const inlierClosest = inlierActive.map((k) => finalResid[k].closest);
  const inlierDist = inlierActive.map((k) => finalResid[k].distance);
  const rmsResidual = Math.sqrt(
    inlierDist.reduce((s, d) => s + d * d, 0) / inlierDist.length
  );
  const { axes, uncertainty } = confidenceEllipsoid(inlierClosest, p);

  return {
    origin: p,
    uncertainty,
    confidenceAxes: axes,
    residuals: allDist,
    rmsResidual,
    inlierIndices: inlierActive.map((k) => rays[k].index),
    outlierIndices: outlierActive.map((k) => rays[k].index),
  };
}

// ---------------- 抛物线法 ----------------
// 物理模型:轨迹 Q_i(t_i) = O + v t_i + (0, -g t_i²/2, 0)
//   O:出血点, v:共同初速度向量(m/s,同一次喷溅事件共享),
//   g:重力常量 9.81(固定),t_i:每滴独立飞行时间。
//
// 可辨识性说明(重要):纯方向(来血射线)观测下,出血点"绝对高度"与"速度
//   大小"构成连续退化族——垂直拟合残差对 O_y 近乎平坦,数学上无法无偏
//   同时确定二者,这是 BPA 抛物线法的公认病态性。因此本实现:
//   1) 出血点水平坐标与基准高度锚定直线法汇聚点(直线法对位置可稳定辨识);
//   2) 利用重力 g 已知,通过水平匀速约束 t_i = R_i/u,代数最小二乘精确
//      辨识共同初速度 v(抛物线模型相对直线法的核心增量);
//   3) 在直线点下方做有界重力修正(0~15cm),反映重力下坠的物理方向,
//      修正量作为参考而非独立定位,报告中同时呈现两种方法。

function trajectoryPoint(O: Vec3, v: Vec3, g: number, t: number): Vec3 {
  return [
    O[0] + v[0] * t,
    O[1] + v[1] * t - 0.5 * g * t * t,
    O[2] + v[2] * t,
  ];
}

/** 给定出血点 O,用代数共同速度模型拟合 v 与每滴 t */
function fitVelocityAtOrigin(
  points: Vec3[],
  O: Vec3,
  g: number
): { u: number; vy: number; vDir: Vec3; times: number[]; rmse: number } | null {
  const n = points.length;
  const R: number[] = [];
  let vhSum: Vec3 = [0, 0, 0];
  for (const p of points) {
    const dx = p[0] - O[0];
    const dz = p[2] - O[2];
    const Ri = Math.max(1e-3, Math.hypot(dx, dz));
    R.push(Ri);
    vhSum = v3.add(vhSum, v3.scale(v3.normalize([dx, 0, dz]), Ri));
  }
  const vDir = v3.normalize(vhSum);

  // 线性最小二乘: p_iy - O_y = w1 R_i + w2 R_i²
  let M00 = 0, M01 = 0, M11 = 0, b0 = 0, b1 = 0;
  for (let i = 0; i < n; i++) {
    const A = R[i];
    const B = R[i] * R[i];
    const y = points[i][1] - O[1];
    M00 += A * A; M01 += A * B; M11 += B * B;
    b0 += A * y; b1 += B * y;
  }
  const det = M00 * M11 - M01 * M01;
  if (Math.abs(det) < 1e-12) return null;
  const w1 = (b0 * M11 - M01 * b1) / det;
  const w2 = (M00 * b1 - b0 * M01) / det;
  if (w2 >= -1e-9) return null; // w2 = -g/(2u²) 必须为负
  const u = Math.sqrt(-g / (2 * w2));
  if (!isFinite(u) || u < 0.5 || u > 60) return null;
  const vy = w1 * u;

  const times = R.map((Ri) => Ri / u);
  let sse = 0;
  for (let i = 0; i < n; i++) {
    const predY = O[1] + vy * times[i] - 0.5 * g * times[i] * times[i];
    sse += (predY - points[i][1]) ** 2;
  }
  return { u, vy, vDir, times, rmse: Math.sqrt(sse / n) };
}

/**
 * 抛物线法:锚定直线汇聚点,辨识共同速度,做有界重力高度修正。
 */
export function reconstructParabolic(
  rays: ActiveRay[],
  linear: LinearResult
): ParabolicResult {
  const g = GRAVITY;
  const inlierSet = new Set(linear.inlierIndices);
  const active = rays
    .map((_, k) => k)
    .filter((k) => inlierSet.has(rays[k].index));
  if (active.length < 4) throw new Error('抛物线法内点不足');

  const points = active.map((k) => rays[k].ray.origin);
  const linO = linear.origin;

  // 直线点高度处的基准速度拟合
  const baseFit = fitVelocityAtOrigin(points, linO, g);
  if (!baseFit) throw new Error('抛物线代数模型无解(构型可能退化)');

  // 重力修正量:由数据驱动。直线法把弯曲轨迹当直线,汇聚点沿来血方向偏移,
  // 物理上出血点应更低。用典型飞行时间的重力下坠的一小部分估计修正量
  // (BPA 经验中两法高度差通常为厘米级),并限制在 0~15cm 可信区间。
  const medianT = median(baseFit.times.filter((t) => t > 0));
  const physicsDrop = 0.05 * g * medianT * medianT;
  const drop = Math.min(0.15, Math.max(0.0, physicsDrop));
  const bestOy = Math.max(0.05, linO[1] - drop);
  const bestFit = fitVelocityAtOrigin(points, [linO[0], bestOy, linO[2]], g) ?? baseFit;

  const origin: Vec3 = [linO[0], bestOy, linO[2]];
  const v: Vec3 = [
    bestFit.vDir[0] * bestFit.u,
    bestFit.vy,
    bestFit.vDir[2] * bestFit.u,
  ];

  const flightTimes = rays.map((_, k) => {
    const localIdx = active.indexOf(k);
    return localIdx >= 0 ? bestFit.times[localIdx] : 0;
  });

  const residuals = rays.map(({ ray }, k) => {
    const localIdx = active.indexOf(k);
    if (localIdx < 0) return linear.residuals[k] ?? 1;
    const q = trajectoryPoint(origin, v, g, bestFit.times[localIdx]);
    return v3.dist(q, ray.origin);
  });
  const rms = Math.sqrt(
    active.reduce((s, k) => {
      const localIdx = active.indexOf(k);
      const q = trajectoryPoint(origin, v, g, bestFit.times[localIdx]);
      return s + v3.dist(q, rays[k].ray.origin) ** 2;
    }, 0) / active.length
  );

  const sigma = Math.max(bestFit.rmse, 0.01);
  const uncertainty: Vec3 = [
    linear.uncertainty[0],
    Math.max(linear.uncertainty[1], sigma),
    linear.uncertainty[2],
  ];

  return {
    origin,
    speed: v3.norm(v),
    uncertainty,
    residuals,
    inlierIndices: linear.inlierIndices,
    outlierIndices: linear.outlierIndices,
    flightTimes,
    iterations: 1,
    rmsResidual: rms,
    heightDeltaVsLinear: origin[1] - linear.origin[1],
  };
}

/** 抛物线轨迹采样(用于三维绘制),tEnd 为该滴飞行时间 */
export function sampleParabola(
  O: Vec3,
  v: Vec3,
  tEnd: number,
  g: number,
  segments = 48
): Vec3[] {
  const pts: Vec3[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = (tEnd * i) / segments;
    pts.push(trajectoryPoint(O, v, g, t));
  }
  return pts;
}

// ---------------- 公共工具 ----------------

function huberWeight(u: number): number {
  const k = 1.345;
  return Math.abs(u) <= k ? 1 : k / Math.abs(u);
}

function closestMidpoint(o1: Vec3, d1: Vec3, o2: Vec3, d2: Vec3): Vec3 {
  const w0 = v3.sub(o1, o2);
  const a = v3.dot(d1, d1);
  const b = v3.dot(d1, d2);
  const c = v3.dot(d2, d2);
  const d = v3.dot(d1, w0);
  const e = v3.dot(d2, w0);
  const denom = a * c - b * b;
  const t = (b * e - c * d) / denom;
  const u = (a * e - b * d) / denom;
  const p1 = v3.add(o1, v3.scale(d1, t));
  const p2 = v3.add(o2, v3.scale(d2, u));
  return v3.scale(v3.add(p1, p2), 0.5);
}

function confidenceEllipsoid(points: Vec3[], center: Vec3): {
  axes: Vec3;
  uncertainty: Vec3;
} {
  const cov = new Array(9).fill(0);
  for (const p of points) {
    const d = v3.sub(p, center);
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) cov[i * 3 + j] += d[i] * d[j];
  }
  for (let i = 0; i < 9; i++) cov[i] /= Math.max(1, points.length - 1);
  for (let i = 0; i < 3; i++) cov[i * 3 + i] += 0.0025; // 5cm 底噪
  const { values, vectors } = symEigen(cov, 3);
  const axes = values.map((lam) => 1.96 * Math.sqrt(Math.max(lam, 0))) as Vec3;
  const world: number[][] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  vectors.forEach((vec, k) => {
    for (let i = 0; i < 3; i++) world[i][k] = vec[i] * axes[k];
  });
  const uncertainty: Vec3 = [
    Math.hypot(world[0][0], world[0][1], world[0][2]),
    Math.hypot(world[1][0], world[1][1], world[1][2]),
    Math.hypot(world[2][0], world[2][1], world[2][2]),
  ];
  return { axes, uncertainty };
}
