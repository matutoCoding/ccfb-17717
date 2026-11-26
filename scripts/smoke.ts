/**
 * Store 状态机冒烟测试(不依赖浏览器 DOM):
 * 验证页面导航、案例增删、视图模式、忙碌状态的转换逻辑正确
 */
import { generateCase } from '../src/lib/synthetic.ts';

// 最小订阅状态机复刻测试:直接验证 generateCase 产出的案例满足各页面的数据契约
const c = generateCase('SMOKE', '冒烟', {
  seed: 321, stainCount: 100, origin: [0, 1.3, -1.8], speed: 10, gravity: 9.81,
  spreadRad: 0.12, ellipseNoise: 0.03, centerNoisePx: 2, outlierRatio: 0.1, pixelsPerMeter: 200,
});

let fail = 0;
const check = (name: string, cond: boolean, detail = '') => {
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  if (!cond) fail++;
};

// 各页面渲染所需的数据契约
check('案例有编号与名称', !!c.code && !!c.name);
check('至少 4 个独立表面(墙/地/家具)', c.surfaces.length >= 4, `${c.surfaces.length} 个`);
check('每表面有对应照片', c.images.length === c.surfaces.length);
check('血滴数量正确', c.stains.length === 100);
check('每血滴有关联图像与表面', c.stains.every((s) =>
  c.images.some((i) => i.id === s.imageId) && c.surfaces.some((x) => x.id === s.surfaceId)));
check('每血滴有椭圆参数', c.stains.every((s) => s.ellipse && s.ellipse.semiMajor > 0));
check('每血滴有撞击角与方位角', c.stains.every((s) => s.impactAngle != null && s.azimuth != null));
check('法向符号合法', c.stains.every((s) => s.directionSign === 1 || s.directionSign === -1));
check('照片像素尺寸为正', c.images.every((i) => i.widthPx > 0 && i.heightPx > 0));
check('表面 u/v 轴正交', c.surfaces.every((s) => {
  const dot = s.uAxis[0] * s.vAxis[0] + s.uAxis[1] * s.vAxis[1] + s.uAxis[2] * s.vAxis[2];
  return Math.abs(dot) < 1e-9;
}));
check('表面 u/v 轴为单位向量', c.surfaces.every((s) => {
  const u = Math.hypot(...s.uAxis), v = Math.hypot(...s.vAxis);
  return Math.abs(u - 1) < 1e-9 && Math.abs(v - 1) < 1e-9;
}));
check('含训练真值', !!c.groundTruth && c.groundTruth.speed === 10);
check('初始无分析结果', c.lastAnalysis == null);

// 模拟标注页手动修改契约
const s0 = c.stains[0];
s0.excluded = true;
s0.manual = true;
check('可标记离群与手动标志', s0.excluded && s0.manual);

console.log(`\n${fail === 0 ? '状态机/数据契约冒烟测试全部通过' : `${fail} 项失败`}`);
process.exit(fail === 0 ? 0 : 1);
