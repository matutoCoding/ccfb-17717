// 领域模型类型定义

import type { Vec3 } from './math/linalg.ts';

export type SurfaceType = 'wall' | 'floor' | 'furniture';

/** 三维平面(墙面/地面/家具面),以 origin + u/v 张成的矩形描述 */
export interface Surface {
  id: string;
  name: string;
  type: SurfaceType;
  /** 平面一角(局部坐标原点),世界坐标(米) */
  origin: Vec3;
  /** 局部 U 轴单位向量(对应图像 x 方向) */
  uAxis: Vec3;
  /** 局部 V 轴单位向量(对应图像 y 方向,通常向下) */
  vAxis: Vec3;
  /** 平面尺寸(米) */
  width: number;
  height: number;
  color: number;
}

export interface PhotoImage {
  id: string;
  name: string;
  surfaceId: string;
  /** 像素尺寸 */
  widthPx: number;
  heightPx: number;
  /** 每米对应的像素数(图像 -> 物理尺度) */
  pixelsPerMeter: number;
  /** 图像中心相对平面中心的偏移(像素) */
  offsetXPx: number;
  offsetYPx: number;
  /** 缩略图数据(合成场景为 dataURL;真实导入为压缩后的 dataURL) */
  dataUrl?: string;
}

export interface Point2D {
  x: number;
  y: number;
}

/** 椭圆几何参数(像素坐标) */
export interface EllipseParams {
  cx: number;
  cy: number;
  /** 半长轴(像素) */
  semiMajor: number;
  /** 半短轴(像素) */
  semiMinor: number;
  /** 长轴方向角(弧度,图像坐标系,x 向右 y 向下) */
  theta: number;
  /** 拟合残差(RMSE,像素) */
  rmse: number;
}

export interface Bloodstain {
  id: string;
  imageId: string;
  surfaceId: string;
  /** 图像像素坐标 */
  centerPx: Point2D;
  /** 轮廓点(像素) */
  contour: Point2D[];
  ellipse: EllipseParams | null;
  /** 撞击角(度):sin^-1(短轴/长轴) */
  impactAngle: number | null;
  /**
   * 带方向的轨迹方位角(度),范围 [0,360)。
   * 椭圆长轴本身无向(180° 周期),此角度额外编码"来源端"方向,
   * 与 directionSign 共同唯一确定三维来血方向。
   * 翻转平面来源方向 = (azimuth + 180) % 360。
   */
  azimuth: number | null;
  /** 轨迹方向翻转:1 或 -1 */
  directionSign: 1 | -1;
  /** 是否被标记为离群(不参与重建) */
  excluded: boolean;
  /** 是否经过人工修正 */
  manual: boolean;
  createdAt: number;
}

/** 直线法重建结果 */
export interface LinearResult {
  /** 汇聚点(出血点估计),世界坐标米 */
  origin: Vec3;
  /** 汇聚点不确定度(米),各轴半宽 */
  uncertainty: Vec3;
  /** 每条轨迹到汇聚点的距离(米) */
  residuals: number[];
  /** 参与计算的血滴索引 */
  inlierIndices: number[];
  outlierIndices: number[];
  /** 汇聚区椭球半轴(米) */
  confidenceAxes: Vec3;
  rmsResidual: number;
}

/** 抛物线法重建结果 */
export interface ParabolicResult {
  origin: Vec3;
  /** 初速度大小(米/秒) */
  speed: number;
  /** 汇聚不确定度(米) */
  uncertainty: Vec3;
  residuals: number[];
  inlierIndices: number[];
  outlierIndices: number[];
  /** 每条轨迹的飞行时间(秒) */
  flightTimes: number[];
  /** LM 迭代次数 */
  iterations: number;
  rmsResidual: number;
  /** 与直线法的高度差(米) */
  heightDeltaVsLinear: number;
}

export interface AnalysisResult {
  caseId: string;
  computedAt: number;
  stainCount: number;
  inlierCount: number;
  elapsedMs: number;
  linear: LinearResult;
  parabolic: ParabolicResult;
  /** 每条血滴反推的三维射线起点与方向 */
  rays: { origin: Vec3; direction: Vec3; stainId: string }[];
}

export interface GroundTruth {
  origin: Vec3;
  speed: number;
  gravity: number;
  note: string;
}

export interface BpaCase {
  id: string;
  /** 案件编号 */
  code: string;
  name: string;
  description: string;
  createdAt: number;
  updatedAt: number;
  surfaces: Surface[];
  images: PhotoImage[];
  stains: Bloodstain[];
  groundTruth?: GroundTruth;
  lastAnalysis?: AnalysisResult;
}

export type ViewMode = 'realistic' | 'highlight';
