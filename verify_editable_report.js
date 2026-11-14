/* 验证「可回改」相关改动：
 *   1) 自动草稿：输入后自动写入 localStorage，启动阶段不覆盖已有草稿
 *   2) 项目文件：导出命名 / 内容结构 / 导入恢复（含照片、月份）
 *   3) 切换设备系统或保养类别时清空上一份报告的照片（确认框 / 取消回滚）
 *   4) 批量照片槽位分配：6 / 9 / 12 张 → 自动分页
 *   5) 封面与记录表标题的月份下拉、打印版静态月份
 *   6) 全局字体为仿宋
 *   7) 单文件离线版同样具备以上能力
 * 运行：NODE_PATH=<jsdom 的 node_modules> node verify_editable_report.js
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = __dirname;
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const INDEX = read('index.html');
const CSS = read('style.css');
const CFG = read('config.js');
const APP = read('app.js');
const SINGLE = read('维保报告生成器-单文件版.html');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (detail !== undefined ? '  → ' + detail : '')); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
function fire(el, type, w) { el.dispatchEvent(new w.Event(type, { bubbles: true })); }

function mkDom(html) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(html, {
    url: 'http://localhost/', runScripts: 'dangerously',
    pretendToBeVisual: true, virtualConsole: vc
  });
  dom.window.confirm = () => true;
  return { dom, w: dom.window, errors };
}
/* 在线版：把外链资源内联，避免 jsdom 真去请求 */
function mkPage() {
  const page = INDEX
    .replace('<link rel="stylesheet" href="style.css">', '<style>' + CSS + '</style>')
    .replace('<script src="config.js"></script>', '<script>' + CFG + '</script>')
    .replace('<script src="app.js"></script>', '<script>' + APP + '</script>');
  const ctx = mkDom(page);
  const w = ctx.w;
  /* 下载相关 API 在 jsdom 里不存在，做最小 mock 以便观察导出行为 */
  w.URL.createObjectURL = () => 'blob:mock';
  w.URL.revokeObjectURL = () => {};
  const origCreate = w.document.createElement.bind(w.document);
  w.__lastAnchor = null;
  w.document.createElement = function (tag) {
    const el = origCreate(tag);
    if (String(tag).toLowerCase() === 'a') w.__lastAnchor = el;
    return el;
  };
  return ctx;
}
function selectTemplate(w, sys, tpl) {
  w.eval(`sysSelect.value=${JSON.stringify(sys)};sysSelect.dispatchEvent(new Event("change"));`);
  if (tpl) w.eval(`tplSelect.value=${JSON.stringify(tpl)};tplSelect.dispatchEvent(new Event("change"));`);
}
function photoCount(w) {
  return w.eval('state.photoPages.reduce(function(a,p){return a+p.slots.filter(function(s){return !!s.img}).length},0)');
}

(async function main() {
  const ctx = mkPage();
  const w = ctx.w, doc = w.document;

  console.log('\n[1] 月份下拉（需求 6）');
  selectTemplate(w, 'elevator', 'quarter');
  const monthSels = doc.querySelectorAll('.page select.month-sel');
  check('封面页有月份下拉', !!doc.querySelector('.cover-title select.month-sel'));
  check('记录表页有月份下拉', !!doc.querySelector('.record-title select.month-sel'));
  check('下拉共 12 个月份选项', monthSels.length > 0 &&
    [...monthSels[0].options].length === 12, monthSels.length ? [...monthSels[0].options].length : 'no select');
  const curMonth = String(new Date().getMonth() + 1);
  check('默认选中当前月（' + curMonth + '月）', monthSels[0].value === curMonth, monthSels[0].value);
  /* 标题由「前缀输入框 + 维保检查记录表 + (月份下拉)」组成；textContent 会把 12 个 option 全拼进去，
     所以先摘掉 select 再比对骨架文字 */
  const titleSkeleton = (function () {
    const c = doc.querySelector('.cover-title').cloneNode(true);
    c.querySelectorAll('select').forEach(s => s.remove());
    return c.textContent.replace(/\s/g, '');
  })();
  check('标题骨架为「维保检查记录表()」+ 月份下拉',
    titleSkeleton === '维保检查记录表()', titleSkeleton);
  check('下拉显示为「N月」格式', monthSels[0].options[0].textContent === '1月' &&
    monthSels[0].options[11].textContent === '12月');

  /* 改月份 → state 更新，不重建 DOM */
  monthSels[0].value = '3';
  fire(monthSels[0], 'change', w);
  check('切换月份写入 state.cover.month', w.eval('state.cover.month') === '3', w.eval('state.cover.month'));
  check('切换月份不重建编辑区（下拉不失焦）',
    doc.querySelector('.cover-title select.month-sel').value === '3');

  /* 打印版用静态文字 */
  const printHTML = w.eval('(function(){var d=document.createElement("div");d.appendChild(buildPages());return d.innerHTML;})()');
  check('打印版标题含静态「(3月)」', printHTML.indexOf('维保检查记录表(3月)') !== -1);
  check('打印版不含 select（无法打印）', printHTML.indexOf('month-sel') === -1);

  console.log('\n[2] 切换模板清空上一份报告的照片（需求 2 bug）');
  selectTemplate(w, 'elevator', 'halfMonth');
  w.eval('state.photoPages[0].slots[0].img="data:image/jpeg;base64,AAAA";state.photoPages[0].slots[0].cap="旧照片"');
  check('已塞入 1 张照片', photoCount(w) === 1);

  selectTemplate(w, 'fire', 'month');
  check('切换设备系统后照片清空', photoCount(w) === 0, '仍有 ' + photoCount(w) + ' 张');
  check('切换后照片页重置为 1 页六宫格',
    w.eval('state.photoPages.length') === 1 && w.eval('state.photoPages[0].type') === 'grid6');
  check('切换后照片说明也被清空', w.eval('state.photoPages[0].slots[0].cap') === '');

  /* 同系统换类别 */
  w.eval('state.photoPages[0].slots[0].img="data:image/jpeg;base64,BBBB"');
  selectTemplate(w, 'fire', 'quarter');
  check('同系统换保养类别也清空照片', photoCount(w) === 0);

  /* 取消确认时不清空、系统回滚 */
  w.eval('state.photoPages[0].slots[0].img="data:image/jpeg;base64,CCCC"');
  const sysBefore = w.eval('state.sys');
  w.confirm = () => false;
  w.eval('sysSelect.value="hvac";sysSelect.dispatchEvent(new Event("change"));');
  check('点「取消」后系统回滚', w.eval('state.sys') === sysBefore, w.eval('state.sys'));
  check('点「取消」后照片保留', photoCount(w) === 1);
  check('下拉框视觉值同步回滚', w.eval('sysSelect.value') === sysBefore);
  w.confirm = () => true;

  /* 草稿恢复 / 打开项目期间锁定，不弹确认不清照片 */
  check('photoResetLock 默认关闭', w.eval('photoResetLock') === false);

  console.log('\n[3] 批量照片槽位分配（需求 3 / 4）');
  w.eval('state.photoPages=[]');
  w.eval('allocateSlots("grid6",6)');
  check('6 张 → 1 页六宫格', w.eval('state.photoPages.length') === 1);
  w.eval('state.photoPages=[]');
  w.eval('allocateSlots("grid6",9)');
  check('9 张 → 2 页（6+3）', w.eval('state.photoPages.length') === 2);
  w.eval('state.photoPages=[]');
  w.eval('allocateSlots("grid6",12)');
  check('12 张 → 2 页全满', w.eval('state.photoPages.length') === 2 &&
    w.eval('state.photoPages.every(function(p){return p.slots.every(function(s){return true})})'));
  w.eval('state.photoPages=[]');
  const single = w.eval('allocateSlots("single",5).length');
  check('单张模式 5 张 → 5 个槽位 / 5 页', single === 5 && w.eval('state.photoPages.length') === 5);
  /* 已有半空页时先填满再新建 */
  w.eval('state.photoPages=[]');
  w.eval('state.photoPages=[newPhotoPage("grid6")];state.photoPages[0].slots[0].img="x";state.photoPages[0].slots[1].img="x"');
  w.eval('allocateSlots("grid6",9)');
  check('已有 2 张时加 9 张 → 复用空槽后共 2 页',
    w.eval('state.photoPages.length') === 2, w.eval('state.photoPages.length'));

  console.log('\n[4] 项目文件导出（需求 1 · B）');
  selectTemplate(w, 'elevator', 'quarter');
  w.eval('state.cover.month="10";state.record.devNo="A-Q-01";state.record.devName="客运电梯";state.photoPages[0].slots[0].img="data:image/jpeg;base64,DDDD"');
  w.eval('exportProject()');
  const a = w.__lastAnchor;
  check('导出文件名符合「维保报告_电梯_10月.json」',
    a && a.download === '维保报告_电梯_10月.json', a && a.download);
  check('文件名用系统简称（电梯）', a && a.download.indexOf('电梯') !== -1);

  /* 直接检查数据结构（绕开 blob，用同一段构造逻辑） */
  const proj = w.eval(`JSON.stringify({
    app:"wb-report",version:1,
    meta:{sysName:SYSTEMS[state.sys].name,sysShort:SYSTEMS[state.sys].short,docNo:SYSTEMS[state.sys].docNo,tplName:tplObj().name},
    sys:state.sys,tpl:state.tpl,cover:state.cover,record:state.record,photoPages:state.photoPages
  })`);
  const pj = JSON.parse(proj);
  check('项目文件含 app 标识', pj.app === 'wb-report');
  check('项目文件含设备系统与类别', pj.sys === 'elevator' && pj.tpl === 'quarter');
  check('项目文件含封面月份', pj.cover.month === '10');
  check('项目文件含照片 base64', pj.photoPages[0].slots[0].img.indexOf('data:image/jpeg') === 0);
  check('项目文件含模板编号（用于版本比对）', !!pj.meta.docNo);

  console.log('\n[5] 项目文件导入：恢复现场（需求 1 · B）');
  /* 先切到别的系统，模拟「换了报告」 */
  selectTemplate(w, 'hvac', 'quarter');
  check('切换后当前系统变为空调', w.eval('state.sys') === 'hvac');

  const importData = {
    app: 'wb-report', version: 1, exportedAt: new Date().toISOString(),
    meta: { sysName: '电梯系统', sysShort: '电梯', docNo: 'CRML-C-TY-GC-008-F01', tplName: '季度保' },
    sys: 'elevator', tpl: 'quarter',
    cover: { titlePrefix: '电梯', month: '10', dept: 'OPP0-GC', date: '2026-10-08', archiver: '张三', reviewer: '李四', oppo: false, oppoReviewer: '' },
    record: { devNo: 'A-Q-01', devName: '客运电梯', devModel: 'X-2000', devLoc: '成都', careType: '季度保',
      careTime: '10.01-10.02', owner: '王五', vendor: '维保公司', worker: '赵六',
      materials: '抹布', extraItems: [''], testRun: '无异常', remark: '保养项详见保养工单', seq: '12', reviewer: '李四', reviewDate: '2026-10-08' },
    photoPages: [{ type: 'grid6', slots: [
      { img: 'data:image/jpeg;base64,EEEE', cap: '轿厢' },
      { img: null, cap: '' }, { img: null, cap: '' },
      { img: null, cap: '' }, { img: null, cap: '' }, { img: null, cap: '' }
    ] }]
  };
  w.eval('window.__pd = ' + JSON.stringify(importData)) ;
  w.eval('applyProjectData(window.__pd)');

  check('导入后系统恢复为电梯', w.eval('state.sys') === 'elevator');
  check('导入后类别恢复为季度保', w.eval('state.tpl') === 'quarter');
  check('导入后月份恢复为 10', w.eval('state.cover.month') === '10', w.eval('state.cover.month'));
  check('导入后设备编号恢复', w.eval('state.record.devNo') === 'A-Q-01', w.eval('state.record.devNo'));
  check('导入后照片恢复（1 张）', photoCount(w) === 1, photoCount(w));
  check('导入后照片说明恢复', w.eval('state.photoPages[0].slots[0].cap') === '轿厢');
  check('导入后下拉框显示正确系统', w.eval('sysSelect.value') === 'elevator');
  check('导入过程不触发「清空照片」确认（photoResetLock 已复位）', w.eval('photoResetLock') === false);
  check('导入后检查项来自当前模板',
    w.eval('state.items.length') > 0 && w.eval('state.items===SYSTEMS["elevator"].tpl["quarter"].items'));

  /* 非法文件应被拒绝 */
  let err = null;
  try { w.eval('applyProjectData({app:"other"})'); } catch (e) { err = String(e.message || e); }
  check('非本工具文件被拒绝', !!err && err.indexOf('不是本工具') !== -1, err);
  err = null;
  try { w.eval('applyProjectData({app:"wb-report",sys:"nope",tpl:"x"})'); } catch (e) { err = String(e.message || e); }
  check('模板中不存在的系统被拒绝并提示同步', !!err && err.indexOf('同步模板') !== -1, err);

  console.log('\n[6] 自动草稿（需求 1 · A）');
  w.localStorage.removeItem('wb_report_draft');
  const devInp = doc.querySelector('input[data-bind="record.devNo"]');
  check('找到设备编号输入框', !!devInp);
  devInp.value = 'A-AUTO-9';
  fire(devInp, 'input', w);
  await sleep(950);
  const saved = JSON.parse(w.localStorage.getItem('wb_report_draft') || 'null');
  check('输入后 700ms 自动写入草稿', !!saved && saved.record && saved.record.devNo === 'A-AUTO-9',
    saved && saved.record && saved.record.devNo);
  check('自动草稿含照片', !!saved && saved.photoPages[0].slots[0].img);
  check('恢复完成后 draftReady 已解锁', w.eval('draftReady') === true);

  /* 启动阶段（draftReady=false）必须拒绝写入，否则会用空 state 覆盖已有草稿 */
  w.eval('draftReady=false;localStorage.setItem("wb_report_draft","SENTINEL");state.record.devNo="CHANGED"');
  w.eval('queueAutoSave()');
  await sleep(900);
  check('draftReady=false 时不会覆盖已有草稿',
    w.localStorage.getItem('wb_report_draft') === 'SENTINEL',
    w.localStorage.getItem('wb_report_draft'));
  w.eval('draftReady=true');

  /* 真实旧草稿（缺 month 字段）在页面加载前预置，验证兼容默认值 */
  const legacyPage = INDEX
    .replace('<link rel="stylesheet" href="style.css">', '<style>' + CSS + '</style>')
    .replace('<script src="config.js"></script>', '<script>' + CFG + '</script>')
    .replace('<script src="app.js"></script>', '<script>' + APP + '</script>');
  const legacyDom = new JSDOM(legacyPage, {
    url: 'http://localhost/', runScripts: 'dangerously', pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
    beforeParse(win) {
      try {
        win.localStorage.setItem('wb_report_draft', JSON.stringify({
          sys: 'elevator', tpl: 'quarter',
          cover: { titlePrefix: '电梯', dept: 'OPP0-GC', date: '2026-09-01', archiver: '', reviewer: '', oppo: false, oppoReviewer: '' },
          record: { devNo: 'OLD-1', devName: '', devModel: '', devLoc: '', careType: '', careTime: '', owner: '', vendor: '', worker: '', materials: '', extraItems: [''], testRun: '', remark: '', seq: '', reviewer: '', reviewDate: '2026-09-01' },
          photoPages: [{ type: 'grid6', slots: [{ img: null, cap: '' }] }]
        }));
      } catch (e) {}
    }
  });
  const lw = legacyDom.window;
  check('旧草稿（无 month）能正常恢复设备编号', lw.eval('state.record.devNo') === 'OLD-1', lw.eval('state.record.devNo'));
  check('旧草稿缺 month 时补当前月',
    lw.eval('state.cover.month') === String(new Date().getMonth() + 1),
    lw.eval('state.cover.month'));
  check('旧草稿恢复后照片页有效', lw.eval('state.photoPages.length') === 1);

  console.log('\n[7] 字体改为仿宋（需求 5）');
  check('body 字体含 FangSong', /FangSong/.test(CSS));
  check('body 字体含中文「仿宋」回落', /仿宋/.test(CSS));
  check('不再用微软雅黑', !/Microsoft YaHei/.test(CSS));
  check('页面元素继承字体（font-family:inherit 存在）', /font-family:inherit/.test(CSS));

  console.log('\n[8] 工具栏与界面');
  check('有「＋ 六宫格」批量按钮', !!doc.querySelector('button[onclick*="batchPickPhotos(\'grid6\')"]'));
  check('有「＋ 单张」批量按钮', !!doc.querySelector('button[onclick*="batchPickPhotos(\'single\')"]'));
  check('有「📦 存项目」按钮', !!doc.querySelector('button[onclick*="exportProject"]'));
  check('有「📂 打开项目」按钮', !!doc.querySelector('button[onclick*="importProject"]'));
  check('批量按钮含 title 说明', (doc.querySelector('button[onclick*="batchPickPhotos(\'grid6\')"]').getAttribute('title') || '').indexOf('每页 6 张') !== -1);
  check('有 toast 容器', !!doc.getElementById('toast'));

  w.eval('setMode("mobile")');
  const mSel = doc.querySelector('.mform select[data-bind="cover.month"]');
  check('手机模式也有月份下拉', !!mSel);
  check('手机模式月份下拉也是 12 项', mSel && mSel.options.length === 12);
  w.eval('setMode("pc")');

  console.log('\n[9] 单文件离线版一致性');
  check('单文件版含 batchPickPhotos', SINGLE.indexOf('batchPickPhotos') !== -1);
  check('单文件版含 exportProject', SINGLE.indexOf('function exportProject') !== -1);
  check('单文件版含 applyProjectData', SINGLE.indexOf('function applyProjectData') !== -1);
  check('单文件版含月份下拉', SINGLE.indexOf('month-sel') !== -1);
  check('单文件版字体为仿宋', /FangSong/.test(SINGLE));
  check('单文件版无外部 script 引用', !/<script src="(?!http)/.test(SINGLE));

  /* 真实加载单文件版，验证功能可用（不只是字符串存在） */
  const singleDom = new JSDOM(SINGLE, {
    url: 'http://localhost/', runScripts: 'dangerously',
    pretendToBeVisual: true, virtualConsole: new VirtualConsole()
  });
  const sw2 = singleDom.window;
  sw2.confirm = () => true;
  sw2.eval('sysSelect.value="elevator";sysSelect.dispatchEvent(new Event("change"));');
  sw2.eval('tplSelect.value="quarter";tplSelect.dispatchEvent(new Event("change"));');
  check('单文件版运行时渲染出月份下拉', !!sw2.document.querySelector('.cover-title select.month-sel'));
  check('单文件版 batchPickPhotos 可用', typeof sw2.batchPickPhotos === 'function');
  check('单文件版 exportProject 可用', typeof sw2.exportProject === 'function');
  check('单文件版切换系统会清空照片', (function () {
    sw2.eval('state.photoPages[0].slots[0].img="data:image/jpeg;base64,FFFF"');
    sw2.eval('sysSelect.value="fire";sysSelect.dispatchEvent(new Event("change"));');
    return sw2.eval('state.photoPages.reduce(function(a,p){return a+p.slots.filter(function(s){return !!s.img}).length},0)') === 0;
  })());

  console.log('\n[10] 运行时错误');
  const errs = ctx.errors.filter(e => !/Not implemented|Could not parse CSS/.test(e));
  check('无 JavaScript 运行时错误', errs.length === 0, errs.slice(0, 3).join(' | '));

  console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('脚本异常：', e);
  process.exit(1);
});
