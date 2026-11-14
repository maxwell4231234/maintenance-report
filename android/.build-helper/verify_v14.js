/* Android 1.4 专项验证：
 *   1) assets 与网页版可覆盖资产一致（style/config/app/sw）
 *   2) assets/index.html 保留 4 段手机版补丁，且按钮按 Android 要求排列
 *   3) 运行时：手机版界面、月份下拉、批量照片函数、项目文件函数都可用
 *   4) MainActivity：项目文件保存桥接、json 文件选择、多选照片
 * 运行：NODE_PATH=<jsdom 的 node_modules> node android/.build-helper/verify_v14.js
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const A = path.join(ROOT, 'android/app/src/main/assets');
const read = p => fs.readFileSync(p, 'utf8');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (detail !== undefined ? '  → ' + detail : '')); }
}

const ASSETS = read(path.join(A, 'index.html'));
const CSS = read(path.join(A, 'style.css'));
const CFG = read(path.join(A, 'config.js'));
const APP = read(path.join(A, 'app.js'));
const MAIN = read(path.join(ROOT, 'android/app/src/main/java/com/crmixc/maintenance/MainActivity.java'));
const GRADLE = read(path.join(ROOT, 'android/app/build.gradle'));

console.log('\n[1] assets 与网页版一致（index.html 除外，它带 Android 补丁）');
['style.css', 'config.js', 'app.js', 'sw.js'].forEach(f => {
  check(f + ' 与网页版逐字一致',
    read(path.join(A, f)) === read(path.join(ROOT, f)));
});

console.log('\n[2] 4 段手机版补丁完整');
['wb-android-mobile"', 'wb-android-mobile-pre', 'wb-android-mobile-post', 'wb-android-mobile-extra']
  .forEach(m => check('含补丁 ' + m.replace('"', ''), ASSETS.indexOf(m) !== -1));

console.log('\n[3] Android 工具栏按钮（需求 3/4/1）');
check('没有「存草稿」按钮', ASSETS.indexOf('saveLocal()') === -1);
check('有批量六宫格按钮', ASSETS.indexOf("batchPickPhotos('grid6')") !== -1);
check('有批量单张按钮', ASSETS.indexOf("batchPickPhotos('single')") !== -1);
check('有「📦 存项目」按钮', ASSETS.indexOf('exportProject()') !== -1);
check('有「📂 打开项目」按钮', ASSETS.indexOf('importProject()') !== -1);
check('「☁ 同步模板」在「👁 预览」之前',
  ASSETS.indexOf('syncRemoteConfig()') !== -1 &&
  ASSETS.indexOf('syncRemoteConfig()') < ASSETS.indexOf('openPreview()'));
check('syncStatus 在按钮组之后且独占一行',
  /id="syncStatus"[^>]*style="[^"]*width:100%/.test(ASSETS));
check('有 toast 容器', ASSETS.indexOf('id="toast"') !== -1);
check('extra 样式兜底隐藏 saveLocal 按钮', /\.btn\[onclick\*="saveLocal"\]/.test(ASSETS));

console.log('\n[4] MainActivity：项目文件与文件选择');
check('Bridge 暴露 saveProject', /@JavascriptInterface[\s\S]{0,200}void saveProject\(/.test(MAIN));
check('saveProject 用 Base64 解码', MAIN.indexOf('Base64.decode') !== -1);
check('Android 10+ 走 MediaStore.Downloads', MAIN.indexOf('MediaStore.Downloads.EXTERNAL_CONTENT_URI') !== -1);
check('Android 9- 写公共下载目录', MAIN.indexOf('DIRECTORY_DOWNLOADS') !== -1);
check('文件名做路径穿越过滤', /safeFileName\(/.test(MAIN) && MAIN.indexOf('replaceAll') !== -1);
check('文件选择器读取 accept 判断 json', MAIN.indexOf('getAcceptTypes') !== -1 && MAIN.indexOf('contains("json")') !== -1);
check('json 模式用 */* + EXTRA_MIME_TYPES', MAIN.indexOf('EXTRA_MIME_TYPES') !== -1);
check('支持多选照片（EXTRA_ALLOW_MULTIPLE）', MAIN.indexOf('EXTRA_ALLOW_MULTIPLE') !== -1);
check('按 MODE_OPEN_MULTIPLE 判断是否多选', MAIN.indexOf('MODE_OPEN_MULTIPLE') !== -1);
check('onShowFileChooser 传入 params', /startFileChooser\(callback,\s*params\)/.test(MAIN));

console.log('\n[5] 版本规则');
check('versionCode 7', /versionCode\s+7\b/.test(GRADLE));
check('versionName "1.6"', /versionName\s+"1\.6"/.test(GRADLE));

console.log('\n[6] 运行时（内联渲染 assets）');
const page = ASSETS
  .replace('<link rel="stylesheet" href="style.css">', '<style>' + CSS + '</style>')
  .replace('<script src="config.js"></script>', '<script>' + CFG + '</script>')
  .replace('<script src="app.js"></script>', '<script>' + APP + '</script>');
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', e => errors.push(e.message));
const dom = new JSDOM(page, {
  url: 'http://localhost/', runScripts: 'dangerously',
  pretendToBeVisual: true, virtualConsole: vc
});
const w = dom.window;
w.confirm = () => true;
w.eval('sysSelect.value="elevator";sysSelect.dispatchEvent(new Event("change"));');
w.eval('tplSelect.value="quarter";tplSelect.dispatchEvent(new Event("change"));');

check('默认手机版界面', w.eval('state.mode') === 'mobile');
check('渲染 .mform 而非 .page', !!w.document.querySelector('.mform') && !w.document.querySelector('.page'));
check('手机模式有月份下拉', !!w.document.querySelector('.mform select[data-bind="cover.month"]'));
check('batchPickPhotos 可用', typeof w.batchPickPhotos === 'function');
check('exportProject 可用', typeof w.exportProject === 'function');
check('importProject 可用', typeof w.importProject === 'function');
check('syncRemoteConfig 可用', typeof w.syncRemoteConfig === 'function');
check('字体为仿宋', /FangSong/.test(CSS));
check('切换系统会清空照片', (function () {
  w.eval('state.photoPages[0].slots[0].img="data:image/jpeg;base64,GGGG"');
  w.eval('sysSelect.value="fire";sysSelect.dispatchEvent(new Event("change"));');
  return w.eval('state.photoPages.reduce(function(a,p){return a+p.slots.filter(function(s){return !!s.img}).length},0)') === 0;
})());
check('批量槽位分配 9 张 → 2 页', (function () {
  w.eval('state.photoPages=[]');
  w.eval('allocateSlots("grid6",9)');
  return w.eval('state.photoPages.length') === 2;
})());
check('无 JS 运行时错误', errors.filter(e => !/Not implemented|Could not parse CSS/.test(e)).length === 0,
  errors.slice(0, 2).join(' | '));

console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
