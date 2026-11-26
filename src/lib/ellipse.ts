// 椭圆拟合与角度计算
// Fitzgibbon (1999) 直接最小二乘椭圆拟合:保证解为椭圆的广义特征值方法

import { eig3 } from './math/eig3.ts';
import { solveLinear, symEigen } from './math/linalg.ts';
import type { EllipseParams, Point2D } from './types.ts';

const C11_INV = [0, 0, 0.5, 0, -1, 0, 0.5, 0, 0];

/**
 * Fitzgibbon 椭圆拟合
 * 约束 4AC - B^2 = 1 下最小化代数距离平方和
 */
export function fitEllipse(points: Point2D[]): EllipseParams {
  const n = points.length;
  if (n < 5) throw new Error('椭圆拟合至少需要 5 个轮廓点');

  // 设计矩阵 D,行 = [x², xy, y², x, y, 1]
  const D: number[][] = points.map((p) => [
    p.x * p.x, p.x * p.y, p.y * p.y, p.x, p.y, 1,
  ]);

  // S = D^T D (6x6)
  const S = new Array(36).fill(0);
  for (const row of D) {
    for (let i = 0; i < 6; i++)
      for (let j = 0; j < 6; j++) S[i * 6 + j] += row[i] * row[j];
  }

  // 分块: S11(3x3) S12(3x3) / S21 S22
  const S11 = block(S, 0, 0, 3);
  const S12 = block(S, 0, 3, 3);
  const S21 = block(S, 3, 0, 3);
  const S22 = block(S, 3, 3, 3);

  // T = S11 - S12 S22^-1 S21
  const S22inv = inv3(S22);
  const T = sub3(S11, mul3(S12, mul3(S22inv, S21)));

  // M = C11^-1 T
  const M = mul3(C11_INV, T);
  const { values, vectors } = eig3(M);

  // 对每个特征向量补全 a2 = -S22^-1 S21 a1,选椭圆解中残差最小的
  let best: { a: number[]; rmse: number } | null = null;
  for (let k = 0; k < values.length; k++) {
    const a1 = vectors[k];
    const a2 = neg(matVec(S22inv, matVec(S21, a1)));
    const a = [...a1, ...a2];
    const [A, B, C] = a;
    if (4 * A * C - B * B <= 0) continue; // 非椭圆解
    const rmse = conicRmse(a, points);
    if (!best || rmse < best.rmse) best = { a, rmse };
  }
  if (!best) {
    // 兜底:Fitzgibbon 在严重退化/近共线轮廓上可能无椭圆解,回退到二阶矩估计
    return momentEllipse(points);
  }
  return conicToEllipse(best.a, best.rmse);
}

/** 二阶矩椭圆估计(稳健兜底,始终返回结果) */
export function momentEllipse(points: Point2D[]): EllipseParams {
  const n = points.length;
  const cx = points.reduce((s, p) => s + p.x, 0) / n;
  const cy = points.reduce((s, p) => s + p.y, 0) / n;
  let mxx = 0, myy = 0, mxy = 0;
  for (const p of points) {
    const dx = p.x - cx;
    const dy = p.y - cy;
    mxx += dx * dx; myy += dy * dy; mxy += dx * dy;
  }
  mxx /= n; myy /= n; mxy /= n;
  const common = Math.sqrt((mxx - myy) ** 2 + 4 * mxy * mxy);
  const a = Math.sqrt(Math.max(1e-6, 0.5 * (mxx + myy + common))) * 1.2;
  const b = Math.sqrt(Math.max(1e-6, 0.5 * (mxx + myy - common))) * 1.2;
  const theta = 0.5 * Math.atan2(2 * mxy, mxx - myy);
  const semiMajor = Math.max(2, Math.max(a, b));
  const semiMinor = Math.max(1.5, Math.min(a, b));
  // 矩估计的近似残差
  const rmse = Math.sqrt(
    points.reduce((s, p) => {
      const dx = p.x - cx, dy = p.y - cy;
      const ct = Math.cos(theta), st = Math.sin(theta);
      const lx = dx * ct + dy * st;
      const ly = -dx * st + dy * ct;
      const e = (lx * lx) / (semiMajor * semiMajor) + (ly * ly) / (semiMinor * semiMinor) - 1;
      return s + e * e;
    }, 0) / n
  );
  return { cx, cy, semiMajor, semiMinor, theta, rmse };
}

/** 由人工设定的几何参数直接构造椭圆(同时生成采样轮廓) */
export function ellipseFromManual(
  cx: number,
  cy: number,
  semiMajor: number,
  semiMinor: number,
  theta: number
): EllipseParams {
  return { cx, cy, semiMajor, semiMinor, theta: normalizeTheta(theta), rmse: 0 };
}

/** 沿椭圆边界均匀采样轮廓点 */
export function sampleEllipseContour(e: EllipseParams, count = 40): Point2D[] {
  const pts: Point2D[] = [];
  const ct = Math.cos(e.theta);
  const st = Math.sin(e.theta);
  for (let i = 0; i < count; i++) {
    const t = (i / count) * Math.PI * 2;
    const lx = e.semiMajor * Math.cos(t);
    const ly = e.semiMinor * Math.sin(t);
    pts.push({
      x: e.cx + lx * ct - ly * st,
      y: e.cy + lx * st + ly * ct,
    });
  }
  return pts;
}

/** 撞击角(度):alpha = asin(短轴/长轴),90°=垂直落下 */
export function impactAngleDegrees(e: EllipseParams): number {
  const ratio = Math.min(1, Math.max(0.02, e.semiMinor / e.semiMajor));
  return (Math.asin(ratio) * 180) / Math.PI;
}

/** 方位角(度):长轴在平面局部坐标系中的方向,[-90, 90) */
export function azimuthDegrees(e: EllipseParams): number {
  return (normalizeTheta(e.theta) * 180) / Math.PI;
}

function normalizeTheta(t: number): number {
  let theta = t % Math.PI;
  if (theta > Math.PI / 2) theta -= Math.PI;
  if (theta <= -Math.PI / 2) theta += Math.PI;
  return theta;
}

// ---------- 内部工具 ----------

function conicToEllipse(a: number[], rmse: number): EllipseParams {
  const [A, B, C, D, E, F] = a;
  const Q = [A, B / 2, B / 2, C];
  const Qinv = inv2(Q);
  const center = neg(matVec(Qinv, [D / 2, E / 2]));
  const K = F + (D / 2) * center[0] + (E / 2) * center[1];
  // M = Q / K,其特征值满足 λ1 > λ2 > 0 时:长半轴 = 1/sqrt(λ2)
  const Mq = Q.map((v) => v / K);
  const { values, vectors } = symEigen(Mq, 2);
  // symEigen 返回升序,values[0] 小 -> 对应长轴
  const lambdaMajor = values[0];
  const lambdaMinor = values[1];
  const vMajor = vectors[0];
  let theta = Math.atan2(vMajor[1], vMajor[0]);
  theta = normalizeTheta(theta);
  return {
    cx: center[0],
    cy: center[1],
    semiMajor: 1 / Math.sqrt(Math.max(lambdaMajor, 1e-12)),
    semiMinor: 1 / Math.sqrt(Math.max(lambdaMinor, 1e-12)),
    theta,
    rmse,
  };
}

function conicRmse(a: number[], pts: Point2D[]): number {
  let sum = 0;
  const [A, B, C, D, E] = a;
  for (const p of pts) {
    const f =
      A * p.x * p.x + B * p.x * p.y + C * p.y * p.y + D * p.x + E * p.y + a[5];
    const gx = 2 * A * p.x + B * p.y + D;
    const gy = B * p.x + 2 * C * p.y + E;
    const g = Math.hypot(gx, gy) || 1;
    sum += (f / g) * (f / g);
  }
  return Math.sqrt(sum / pts.length);
}

function block(S: number[], r0: number, c0: number, k: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < k; i++)
    for (let j = 0; j < k; j++) out.push(S[(r0 + i) * 6 + (c0 + j)]);
  return out;
}

function matVec(m: number[], x: number[]): number[] {
  const n = x.length;
  const r = new Array(n).fill(0);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) r[i] += m[i * n + j] * x[j];
  return r;
}

function neg(v: number[]): number[] {
  return v.map((x) => -x);
}

function sub3(a: number[], b: number[]): number[] {
  return a.map((v, i) => v - b[i]);
}

function mul3(a: number[], b: number[]): number[] {
  const r = new Array(9).fill(0);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return r;
}

function inv3(m: number[]): number[] {
  const d =
    m[0] * (m[4] * m[8] - m[5] * m[7]) -
    m[1] * (m[3] * m[8] - m[5] * m[6]) +
    m[2] * (m[3] * m[7] - m[4] * m[6]);
  if (Math.abs(d) < 1e-15) throw new Error('3x3 矩阵奇异');
  const inv = [
    m[4] * m[8] - m[5] * m[7], m[2] * m[7] - m[1] * m[8], m[1] * m[5] - m[2] * m[4],
    m[5] * m[6] - m[3] * m[8], m[0] * m[8] - m[2] * m[6], m[2] * m[3] - m[0] * m[5],
    m[3] * m[7] - m[4] * m[6], m[1] * m[6] - m[0] * m[7], m[0] * m[4] - m[1] * m[3],
  ];
  return inv.map((v) => v / d);
}

function inv2(m: number[]): number[] {
  const d = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(d) < 1e-15) throw new Error('2x2 矩阵奇异');
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d];
}

// 保持 solveLinear 的引用(后续扩展使用)
void solveLinear;
