/**
 * 应用层集成测试:验证 UI 之外的完整数据链
 * 合成案例 -> 血滴角度 -> 三维射线 -> Worker 同款重建 -> 结果结构完整性
 */
import { generateCase } from '../src/lib/synthetic.ts';
import { stainRay } from '../src/lib/geometry.ts';
import { reconstruct } from '../src/lib/reconstruction.ts';
import { fitEllipse, impactAngleDegrees, azimuthDegrees } from '../src/lib/ellipse.ts';
import { v3 } from '../src/lib/math/linalg.ts';

let failures = 0;
const check = (name: string, cond: boolean, detail = '') => {
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  if (!cond) failures++;
};

// 1. 椭圆拟合往返:对已知椭圆采样再拟合,参数应恢复
{
  const c = generateCase('E2E', '集成', {
    seed: 555, stainCount: 50, origin: [0, 1.4, -2], speed: 10, gravity: 9.81,
    spreadRad: 0.1, ellipseNoise: 0.02, centerNoisePx: 1, outlierRatio: 0.05, pixelsPerMeter: 200,
  });
  const s = c.stains[0];
  const refit = fitEllipse(s.contour);
  check('椭圆拟合中心恢复', v3.dist(
    [refit.cx, refit.cy, 0], [s.ellipse!.cx, s.ellipse!.cy, 0]) < 3,
    `Δ=${v3.dist([refit.cx, refit.cy, 0], [s.ellipse!.cx, s.ellipse!.cy, 0]).toFixed(2)}px`);
  check('撞击角在物理范围 5-90°', s.impactAngle! > 5 && s.impactAngle! <= 90, `${s.impactAngle?.toFixed(1)}°`);
  check('方位角在 0-360°', s.azimuth! >= 0 && s.azimuth! < 360, `${s.azimuth?.toFixed(1)}°`);
  // 小撞击角下椭圆很扁,重拟合角度对噪声敏感,8° 为合理容差
  check('角度函数一致(重拟合容差 8°)', Math.abs(impactAngleDegrees(refit) - impactAngleDegrees(s.ellipse!)) < 8,
    `Δ=${Math.abs(impactAngleDegrees(refit) - impactAngleDegrees(s.ellipse!)).toFixed(2)}°`);
  void azimuthDegrees;
}

// 2. 完整重建链
{
  const c = generateCase('E2E2', '集成', {
    seed: 777, stainCount: 200, origin: [0.3, 1.5, -2.0], speed: 11, gravity: 9.81,
    spreadRad: 0.1, ellipseNoise: 0.02, centerNoisePx: 1.5, outlierRatio: 0.08, pixelsPerMeter: 200,
  });
  const rays = c.stains.map((st, index) => {
    const img = c.images.find((i) => i.id === st.imageId)!;
    const surf = c.surfaces.find((x) => x.id === st.surfaceId)!;
    return { index, ray: stainRay(st, img, surf) };
  });
  const t0 = performance.now();
  const out = reconstruct(rays);
  const elapsed = performance.now() - t0;
  const truth = c.groundTruth!;

  check('200 滴重建 < 5s', elapsed < 5000, `${elapsed.toFixed(0)}ms`);
  check('直线误差 < 10cm', v3.dist(out.linear.origin, truth.origin) < 0.1,
    `${(v3.dist(out.linear.origin, truth.origin) * 100).toFixed(1)}cm`);
  check('识别出离群', out.linear.outlierIndices.length > 0, `${out.linear.outlierIndices.length} 个`);
  check('内点占多数', out.linear.inlierIndices.length > c.stains.length * 0.7);
  check('抛物线速度合理 3-25 m/s', out.parabolic.speed > 3 && out.parabolic.speed < 25,
    `${out.parabolic.speed.toFixed(2)}`);
  check('抛物线点不高于直线点', out.parabolic.heightDeltaVsLinear <= 0.001);
  check('飞行时间数组完整', out.parabolic.flightTimes.length === c.stains.length);
  check('每条射线有三维方向', out.linear.residuals.length === c.stains.length);
  check('置信椭球半轴为正', out.linear.confidenceAxes.every((a) => a > 0));
}

// 3. 数据结构可序列化(IndexedDB 存储要求)
{
  const c = generateCase('E2E3', '序列化', {
    seed: 999, stainCount: 30, origin: [0, 1.2, -1.5], speed: 9, gravity: 9.81,
    spreadRad: 0.1, ellipseNoise: 0.03, centerNoisePx: 2, outlierRatio: 0.1, pixelsPerMeter: 200,
  });
  const json = JSON.stringify(c);
  const back = JSON.parse(json);
  check('案例可 JSON 序列化往返', back.id === c.id && back.stains.length === c.stains.length);
  check('含真值字段', !!back.groundTruth.origin && back.groundTruth.speed === 9);
  check('平面为独立对象', new Set(back.stains.map((x: { surfaceId: string }) => x.surfaceId)).size >= 1);
}

console.log(`\n${failures === 0 ? '集成测试全部通过' : `${failures} 项失败`}`);
process.exit(failures === 0 ? 0 : 1);
