// 线性代数基础:向量运算、Jacobi 对称特征分解、一般矩阵求解
// 全部针对小规模矩阵(<=6x6),避免引入重型依赖,便于在 Worker 中运行

export type Vec3 = [number, number, number];

export const v3 = {
  add: (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a: Vec3, b: Vec3): Vec3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ],
  norm: (a: Vec3): number => Math.hypot(a[0], a[1], a[2]),
  normalize(a: Vec3): Vec3 {
    const n = Math.hypot(a[0], a[1], a[2]);
    return n < 1e-12 ? [0, 0, 0] : [a[0] / n, a[1] / n, a[2] / n];
  },
  dist: (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
};

/** 3x3 矩阵,行优先 */
export type Mat3 = number[]; // 长度 9

export const m3 = {
  identity: (): Mat3 => [1, 0, 0, 0, 1, 0, 0, 0, 1],
  mul(a: Mat3, b: Mat3): Mat3 {
    const r = new Array(9).fill(0);
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++)
        for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
    return r;
  },
  mulVec(a: Mat3, x: number[]): number[] {
    const r = new Array(3).fill(0);
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) r[i] += a[i * 3 + j] * x[j];
    return r;
  },
  det(a: Mat3): number {
    return (
      a[0] * (a[4] * a[8] - a[5] * a[7]) -
      a[1] * (a[3] * a[8] - a[5] * a[6]) +
      a[2] * (a[3] * a[7] - a[4] * a[6])
    );
  },
  inverse(a: Mat3): Mat3 {
    const d = m3.det(a);
    if (Math.abs(d) < 1e-15) throw new Error('奇异矩阵无法求逆');
    const inv = [
      a[4] * a[8] - a[5] * a[7], a[2] * a[7] - a[1] * a[8], a[1] * a[5] - a[2] * a[4],
      a[5] * a[6] - a[3] * a[8], a[0] * a[8] - a[2] * a[6], a[2] * a[3] - a[0] * a[5],
      a[3] * a[7] - a[4] * a[6], a[1] * a[6] - a[0] * a[7], a[0] * a[4] - a[1] * a[3],
    ];
    return inv.map((v) => v / d);
  },
};

export interface SymEigenResult {
  values: number[]; // 升序
  vectors: number[][]; // 对应列向量
}

/** 对称矩阵 Jacobi 特征分解,n<=6 */
export function symEigen(aIn: number[], n: number, maxSweeps = 60): SymEigenResult {
  const a = aIn.slice();
  const v: number[] = Array.from({ length: n * n }, (_, i) =>
    i % (n + 1) === 0 ? 1 : 0
  );
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) off += a[p * n + q] * a[p * n + q];
    if (off < 1e-24) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p * n + q];
        if (Math.abs(apq) < 1e-18) continue;
        const app = a[p * n + p];
        const aqq = a[q * n + q];
        const phi = (0.5 * Math.atan2(2 * apq, aqq - app));
        const c = Math.cos(phi);
        const s = Math.sin(phi);
        for (let k = 0; k < n; k++) {
          const akp = a[k * n + p];
          const akq = a[k * n + q];
          a[k * n + p] = c * akp - s * akq;
          a[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p * n + k];
          const aqk = a[q * n + k];
          a[p * n + k] = c * apk - s * aqk;
          a[q * n + k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k * n + p];
          const vkq = v[k * n + q];
          v[k * n + p] = c * vkp - s * vkq;
          v[k * n + q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const idx = Array.from({ length: n }, (_, i) => i).sort(
    (i, j) => a[i * n + i] - a[j * n + j]
  );
  return {
    values: idx.map((i) => a[i * n + i]),
    vectors: idx.map((i) => Array.from({ length: n }, (_, k) => v[k * n + i])),
  };
}

/** Gauss-Jordan 求解 A x = b,A 为 n x n (n<=6),返回 x */
export function solveLinear(Ain: number[], bIn: number[], n: number): number[] {
  const aug: number[][] = [];
  for (let i = 0; i < n; i++) {
    aug.push([...Ain.slice(i * n, (i + 1) * n), bIn[i]]);
  }
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++)
      if (Math.abs(aug[r][col]) > Math.abs(aug[piv][col])) piv = r;
    if (Math.abs(aug[piv][col]) < 1e-14) throw new Error('线性方程组奇异');
    [aug[col], aug[piv]] = [aug[piv], aug[col]];
    const d = aug[col][col];
    for (let j = col; j <= n; j++) aug[col][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = aug[r][col];
      for (let j = col; j <= n; j++) aug[r][j] -= f * aug[col][j];
    }
  }
  return aug.map((row) => row[n]);
}

/** 加权均值/方差 */
export function weightedMean(x: number[], w: number[]): number {
  let sw = 0;
  let sx = 0;
  for (let i = 0; i < x.length; i++) {
    sw += w[i];
    sx += x[i] * w[i];
  }
  return sx / Math.max(sw, 1e-12);
}

export function median(x: number[]): number {
  const s = x.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** 中位数绝对偏差(稳健尺度) */
export function mad(x: number[], med?: number): number {
  const m = med ?? median(x);
  return median(x.map((v) => Math.abs(v - m)));
}
