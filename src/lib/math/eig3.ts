// 一般(非对称)3x3 实矩阵特征分解
// 用于 Fitzgibbon 椭圆拟合的广义特征值问题 C^-1 S v = lambda v
// 特征值用 Cardano 公式求三次方程,特征向量用带位移的逆迭代

import { m3 } from './linalg.ts';

export interface Eig3Result {
  values: number[]; // 实特征值
  vectors: number[][]; // 单位特征向量(列)
}

/** 3x3 实矩阵全部实特征值 + 对应单位特征向量 */
export function eig3(A: number[]): Eig3Result {
  const [a, b, c, d, e, f, g, h, i] = A;
  const p1 = b * b + c * c + d * d + f * f + g * g + h * h;
  const tr = a + e + i;
  const q = tr / 3;
  const p2 =
    (a - q) * (a - q) +
    (e - q) * (e - q) +
    (i - q) * (i - q) +
    2 * p1;
  const p = Math.sqrt(p2 / 6);

  // 单位相似变换(数值稳定): B = (1/p) (A - qI)
  let B: number[];
  if (p < 1e-14) {
    return { values: [q, q, q], vectors: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] };
  }
  B = A.map((v, idx) => (v - (idx % 4 === 0 ? q : 0)) / p);

  const r = m3.det(B) / 2;
  let phi: number;
  if (r <= -1) phi = Math.PI / 3;
  else if (r >= 1) phi = 0;
  else phi = Math.acos(r) / 3;

  const eig1 = q + 2 * p * Math.cos(phi);
  const eig3v = q + 2 * p * Math.cos(phi + (2 * Math.PI) / 3);
  const eig2 = tr - eig1 - eig3v;
  const lambdas = [eig1, eig2, eig3v];

  const vectors: number[][] = [];
  const values: number[] = [];
  for (const lambda of lambdas) {
    const v = inverseIteration(A, lambda);
    if (v) {
      values.push(lambda);
      vectors.push(v);
    }
  }
  return { values, vectors };
}

/** 逆迭代求指定特征值的特征向量 */
function inverseIteration(A: number[], lambda: number): number[] | null {
  // M = A - lambda I
  const M = A.slice();
  M[0] -= lambda;
  M[4] -= lambda;
  M[8] -= lambda;

  // 确定性初始向量(不依赖随机数)
  const starts: number[][] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [1, 1, 0.2],
  ];
  for (const x0 of starts) {
    let x = normalize3(x0);
    let ok = true;
    for (let iter = 0; iter < 40; iter++) {
      // 解 M y = x,带微小位移避免奇异
      const shifted = M.slice();
      shifted[0] += 1e-12;
      shifted[4] += 1e-12;
      shifted[8] += 1e-12;
      let y: number[];
      try {
        y = m3.mulVec(m3.inverse(shifted), x);
      } catch {
        ok = false;
        break;
      }
      const ny = Math.hypot(y[0], y[1], y[2]);
      if (!isFinite(ny) || ny < 1e-14) {
        ok = false;
        break;
      }
      x = normalize3(y);
    }
    if (ok) {
      // 验证残差
      const rv = m3.mulVec(A, x);
      const resid = Math.hypot(
        rv[0] - lambda * x[0],
        rv[1] - lambda * x[1],
        rv[2] - lambda * x[2]
      );
      if (resid < 1e-6 * (1 + Math.abs(lambda))) return x;
    }
  }
  return null;
}

function normalize3(x: number[]): number[] {
  const n = Math.hypot(x[0], x[1], x[2]) || 1;
  return [x[0] / n, x[1] / n, x[2] / n];
}
