// 二维图像坐标与三维现场坐标的映射、血滴轨迹反推

import { v3, type Vec3 } from './math/linalg.ts';
import type { Bloodstain, PhotoImage, Surface } from './types.ts';

export function surfaceNormal(s: Surface): Vec3 {
  return v3.normalize(v3.cross(s.uAxis, s.vAxis));
}

/** 图像像素坐标 -> 平面局部坐标(米,以平面中心为原点) */
export function pixelToLocal(px: { x: number; y: number }, img: PhotoImage): Vec3 {
  const lx = (px.x - img.widthPx / 2 - img.offsetXPx) / img.pixelsPerMeter;
  const ly = (px.y - img.heightPx / 2 - img.offsetYPx) / img.pixelsPerMeter;
  return [lx, ly, 0];
}

/** 平面局部坐标 -> 世界坐标(米) */
export function localToWorld(local: Vec3, s: Surface): Vec3 {
  const center = v3.add(
    s.origin,
    v3.add(v3.scale(s.uAxis, s.width / 2), v3.scale(s.vAxis, s.height / 2))
  );
  return v3.add(
    center,
    v3.add(v3.scale(s.uAxis, local[0]), v3.scale(s.vAxis, local[1]))
  );
}

/** 血滴撞击点世界坐标 */
export function stainWorldPosition(stain: Bloodstain, img: PhotoImage, s: Surface): Vec3 {
  return localToWorld(pixelToLocal(stain.centerPx, img), s);
}

export interface StainRay {
  stainId: string;
  origin: Vec3; // 撞击点
  direction: Vec3; // 指向来血方向的单位向量
  impactAngleDeg: number;
  azimuthDeg: number;
  sign: 1 | -1;
}

/**
 * 由撞击角与方位角反推三维"来血方向"(撞击点 -> 出血点)
 * azimuth:带方向的完整方位角(度,[0,360)),编码平面内来源端
 * impactAngle alpha:来血方向与平面的夹角,90° 时垂直
 * directionSign:法向分量符号(来血侧在平面的哪一面),仅控制法向部分
 */
export function stainRay(stain: Bloodstain, img: PhotoImage, s: Surface): StainRay {
  if (stain.impactAngle == null || stain.azimuth == null || !stain.ellipse) {
    throw new Error('血滴尚未完成椭圆拟合与角度计算');
  }
  const alpha = (stain.impactAngle * Math.PI) / 180;
  const az = ((stain.azimuth * Math.PI) / 180) % (2 * Math.PI);
  const n = surfaceNormal(s);
  const planar = v3.add(
    v3.scale(s.uAxis, Math.cos(az)),
    v3.scale(s.vAxis, Math.sin(az))
  );
  const planarUnit = v3.normalize(planar);
  // 平面分量由带方向的 azimuth 确定;法向分量由 sign 确定
  const dir = v3.normalize(
    v3.add(
      v3.scale(planarUnit, Math.cos(alpha)),
      v3.scale(n, stain.directionSign * Math.sin(alpha))
    )
  );
  return {
    stainId: stain.id,
    origin: stainWorldPosition(stain, img, s),
    direction: dir,
    impactAngleDeg: stain.impactAngle,
    azimuthDeg: stain.azimuth,
    sign: stain.directionSign,
  };
}

/** 点到直线距离 */
export function pointLineDistance(p: Vec3, o: Vec3, d: Vec3): number {
  const w = v3.sub(p, o);
  const proj = v3.dot(w, d);
  const closest = v3.add(o, v3.scale(d, proj));
  return v3.dist(p, closest);
}

/** 直线上距 p 最近的点参数 t */
export function closestPointOnLine(p: Vec3, o: Vec3, d: Vec3): { t: number; point: Vec3 } {
  const t = v3.dot(v3.sub(p, o), d);
  return { t, point: v3.add(o, v3.scale(d, t)) };
}
