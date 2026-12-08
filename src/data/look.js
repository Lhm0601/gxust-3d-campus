// 建筑外观表 · 广西科技大学文昌校区（非官方个人作品）
//
// 由 campus.js 的 buildingLook() 读取：一栋一条，查不到就用 DEFAULT_LOOK。
// 改外观只改这张表，不碰几何代码。字段：
//   style  'grid' 窗格立面 | 'band' 横向带窗（玻璃带 + 壁柱）
//   wall   墙面主色（HEX）
//   roof   屋顶色块 tone：brown / blue / grey / red
//   glass  玻璃色（可选，默认走 PALETTE.glass）
//   pier   竖向壁柱道数（仅 band 有效，可选）
//   ring   回字形内院的边梁宽度（米；填了才挖内院，可选）
//   bay    柱距（米；留空 = 全局 BAY，可选）
//
// 来源：层数与体量见 data/layout.js；外观取 .tmp/VR/ground/cards/ 的参考卡与官网照片。
// 尚未核实的楼保持「像但未确认」，核实后改这一行即可。

export const BUILDING_LOOK = {
  'shangli-n1': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 尚理园 1 栋
  'shangli-n2': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 尚理园 2 栋
  'shangli-n3': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 尚理园 3 栋
  'shangli-n4': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 尚理园 4 栋
  'shangli-n5': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 尚理园 5 栋
  'shangli-n6': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 尚理园 6 栋
  'shangli-n7': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 尚理园 7 栋
  'shangli-n8': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 尚理园 8 栋
  'shangli-n9': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 尚理园 9 栋
  'shangli-n10': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 尚理园 10 栋
  'shangli-n11': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 尚理园 11 栋
  'shangli-n12': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 尚理园 12 栋
  'south-grad': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 南区研究生楼
  'canteen3-a1': { style: "band", wall: "#e9e1d2", roof: "blue", pier: 3, },   // 第 3 食堂（北块西）
  'canteen3-a2': { style: "band", wall: "#e9e1d2", roof: "blue", pier: 3, },   // 第 3 食堂（北块中）
  'canteen3-a3': { style: "band", wall: "#e9e1d2", roof: "blue", pier: 3, },   // 第 3 食堂（北块东）
  'canteen3-b': { style: "band", wall: "#e9e1d2", roof: "blue", pier: 3, },   // 第 3 食堂（中块）
  'canteen3-c': { style: "band", wall: "#e9e1d2", roof: "blue", pier: 3, },   // 第 3 食堂（南块）
  'gym': { style: "band", wall: "#ecebe6", roof: "blue", glass: "#5b7893", pier: 4, },   // 东环校区体育馆
  'chongwen-1': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 崇文园 1 栋
  'chongwen-2': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 崇文园 2 栋
  'chongwen-3': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 崇文园 3 栋
  'chongwen-4': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 崇文园 4 栋
  'chongwen-5': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 崇文园 5 栋
  'chongwen-7': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 崇文园 7 栋
  'chongwen-8': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 崇文园 8 栋
  'chongwen-9': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 崇文园 9 栋
  'chongwen-10': { style: "grid", wall: "#e9e1d2", roof: "brown", ring: 12, },   // 崇文园 10 栋
  'chongwen-11': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 崇文园 11 栋
  'chongwen-12': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 崇文园 12 栋
  'chongwen-13': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 崇文园 13 栋
  'library': { style: "band", wall: "#ecebe6", roof: "grey", glass: "#5b7893", pier: 4, },   // 图书馆
  'library-n': { style: "band", wall: "#ecebe6", roof: "grey", glass: "#5b7893", pier: 4, },   // 图书馆北翼
  'auditorium': { style: "band", wall: "#e9e1d2", roof: "red", pier: 4, },   // 大礼堂
  'canteen2': { style: "band", wall: "#e9e1d2", roof: "blue", pier: 3, },   // 第二食堂
  'jiangong': { style: "grid", wall: "#ecebe6", roof: "grey", },   // 建工楼
  'canteen1': { style: "band", wall: "#e9e1d2", roof: "blue", pier: 3, },   // 第一食堂
  'kindergarten': { style: "grid", wall: "#f3e4d2", roof: "red", },   // 幼儿园
  'clinic': { style: "band", wall: "#ecebe6", roof: "grey", pier: 3, },   // 卫生所
  'office-old': { style: "band", wall: "#ecebe6", roof: "grey", pier: 3, },   // 办公楼
  'mech': { style: "grid", wall: "#ecebe6", roof: "grey", },   // 机械工程学院
  'civil-biochem': { style: "grid", wall: "#ecebe6", roof: "grey", },   // 土木建筑工程学院 / 生物与化学工程学院
  'continuing': { style: "band", wall: "#ecebe6", roof: "grey", pier: 3, },   // 继续教育学院
  'grad-office': { style: "band", wall: "#ecebe6", roof: "grey", pier: 3, },   // 研究生处
  'grad-n': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 研究生公寓北区
  'grad-dorm-n': { style: "grid", wall: "#e9e1d2", roof: "brown", },   // 北区研究生宿舍
  'student-service': { style: "band", wall: "#ecebe6", roof: "grey", pier: 3, },   // 学生服务中心
  'science': { style: "grid", wall: "#ecebe6", roof: "brown", ring: 7, },   // 理学院
  'science-s1': { style: "grid", wall: "#ecebe6", roof: "grey", },   // 理学院（南翼西）
  'science-s2': { style: "grid", wall: "#ecebe6", roof: "grey", },   // 理学院（南翼东）
  'teach-a': { style: "grid", wall: "#ecebe6", roof: "grey", },   // 教学楼（名称待核）A
  'teach-b': { style: "grid", wall: "#ecebe6", roof: "grey", },   // 电气与信息工程学院（西段）
  'teach-b-east': { style: "grid", wall: "#ecebe6", roof: "grey", },   // 电气与信息工程学院（东段）
  'teach3': { style: "grid", wall: "#ecebe6", roof: "grey", },   // 第 3 教学楼
  'micro': { style: "grid", wall: "#ecebe6", roof: "grey", },   // 微电子与先进材料产业学院
  'gongxun-1': { style: "band", wall: "#ecebe6", roof: "blue", pier: 4, },   // 工程训练中心 1 号楼
  'gongxun-2': { style: "band", wall: "#ecebe6", roof: "blue", pier: 4, },   // 工程训练中心 2 号楼
  'kejiao': { style: "grid", wall: "#ecebe6", roof: "grey", },   // 科教中心大楼（1 号楼）
  'kejiao-west': { style: "grid", wall: "#ecebe6", roof: "grey", },   // 第六教学楼 / 基础实验楼（主楼西翼）
  'east-wing': { style: "grid", wall: "#ecebe6", roof: "grey", },   // 第五教学楼 / 办公楼（主楼东翼）
  'innovation': { style: "grid", wall: "#ecebe6", roof: "grey", },   // 大学创新创业中心
};

export const DEFAULT_LOOK = { style: 'grid', wall: '#ecebe6', roof: 'grey' };
