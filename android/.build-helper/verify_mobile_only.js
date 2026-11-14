/* 验证 Android 版「固定手机填报界面」补丁（jsdom 模拟 WebView）
 * 三组：网页版对照组 / assets 固化版（主方案）/ 运行时兜底注入版
 * 运行：NODE_PATH=<node_modules> node android/.build-helper/verify_mobile_only.js
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '../..');
const WEB_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const ASSET_HTML = fs.readFileSync(
  path.join(ROOT, 'android/app/src/main/assets/index.html'), 'utf8');

// ==== 与 MainActivity.java 的三个常量保持逐字一致（运行时兜底用）====
const STYLE = '<style id="wb-android-mobile">.mode-switch{display:none !important}</style>\n';
const PRE = '<script id="wb-android-mobile-pre">'
  + "(function(){try{localStorage.setItem('wb_mode','mobile');}catch(e){}})();</script>\n";
const TAIL = '<script id="wb-android-mobile-post">(function(){'
  + "var sw=document.querySelector('.mode-switch');if(sw)sw.style.display='none';"
  + "try{localStorage.setItem('wb_mode','mobile');}catch(e){}"
  + "try{if(typeof CFG!=='undefined'&&CFG.storageKeys&&CFG.storageKeys.mode)"
  + "localStorage.setItem(CFG.storageKeys.mode,'mobile');}catch(e){}"
  + "try{if(typeof window.setMode==='function'){var orig=window.setMode;"
  + "window.setMode=function(){return orig('mobile');};}"
  + "setMode('mobile');}catch(e){}"
  + '})();</script>\n';

/** MainActivity.injectMobileOnly 的等价实现，含幂等 guard */
function inject(html) {
  if (html.indexOf('wb-android-mobile') !== -1) return html;
  if (html.includes('</head>')) html = html.replace('</head>', STYLE + '</head>');
  const cfgTag = '<script src="config.js"></script>';
  const appTag = '<script src="app.js"></script>';
  html = html.includes(cfgTag)
    ? html.replace(cfgTag, PRE + cfgTag)
    : html.replace('</head>', PRE + '</head>');
  html = html.includes(appTag)
    ? html.replace(appTag, appTag + '\n' + TAIL)
    : html.replace('</body>', TAIL + '</body>');
  return html;
}

/** 把外部资源内联，jsdom 不加载 file:// 子资源 */
function inline(html) {
  const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  const cfg = fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  return html
    .replace('<link rel="stylesheet" href="style.css">', '<style>' + css + '</style>')
    .replace('<script src="config.js"></script>', '<script>' + cfg + '</script>')
    .replace('<script src="app.js"></script>', '<script>' + app + '</script>');
}

function load(html) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(inline(html), {
    url: 'http://localhost/', runScripts: 'dangerously',
    pretendToBeVisual: true, virtualConsole: vc
  });
  dom.window.confirm = () => true;
  return { w: dom.window, errors };
}

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (detail ? '  → ' + detail : '')); }
}

/** 手机模式必须满足的全部断言 */
function assertMobile(label, html) {
  console.log('\n[' + label + '] 应当固定手机版');
  const { w, errors } = load(html);
  const sw = w.document.querySelector('.mode-switch');

  check('无 JS 运行时错误', errors.length === 0, errors.join(' | '));
  check('默认 state.mode === mobile', w.eval('state.mode') === 'mobile', w.eval('state.mode'));
  check('body 带 mobile class（render 走了 renderMobile）',
    w.document.body.classList.contains('mobile'));
  check("localStorage wb_mode === 'mobile'",
    w.localStorage.getItem('wb_mode') === 'mobile', w.localStorage.getItem('wb_mode'));
  check('.mode-switch 内联 display:none（电脑按钮不可见）',
    !!sw && sw.style.display === 'none');
  check('隐藏用的 !important CSS 规则存在',
    w.document.head.innerHTML.indexOf('.mode-switch{display:none !important}') !== -1);
  check('#modePC / #modeMB DOM 仍保留（render 不会抛错）',
    !!w.document.getElementById('modePC') && !!w.document.getElementById('modeMB'));
  check('#modeMB 处于选中态', w.document.getElementById('modeMB').classList.contains('on'));
  check('#modePC 未处于选中态', !w.document.getElementById('modePC').classList.contains('on'));

  w.eval("setMode('pc')");
  check("调用 setMode('pc') 后仍是 mobile（劫持生效）",
    w.eval('state.mode') === 'mobile', w.eval('state.mode'));
  check("setMode('pc') 后 body 仍是 mobile", w.document.body.classList.contains('mobile'));

  const sys = w.document.getElementById('sysSelect');
  sys.value = 'fire';
  sys.dispatchEvent(new w.Event('change'));
  const tpl = w.document.getElementById('tplSelect');
  tpl.value = 'month';
  tpl.dispatchEvent(new w.Event('change'));
  const editor = w.document.getElementById('editor').innerHTML;
  check('填报界面渲染为手机版 .mform', editor.indexOf('class="mform"') !== -1);
  check('填报界面没有电脑版 .page', editor.indexOf('class="page"') === -1);
  check('选完模板后仍是 mobile',
    w.eval('state.mode') === 'mobile' && w.document.body.classList.contains('mobile'));
  check('交互后仍无 JS 错误', errors.length === 0, errors.join(' | '));
}

// ---------- 对照组：网页版原样 ----------
console.log('\n[对照组] 网页版原样，应当仍是电脑 + 手机双模式');
{
  const { w, errors } = load(WEB_HTML);
  check('网页版默认 state.mode === pc', w.eval('state.mode') === 'pc', w.eval('state.mode'));
  check('网页版 body 无 mobile class', !w.document.body.classList.contains('mobile'));
  const sw = w.document.querySelector('.mode-switch');
  check('网页版模式切换按钮可见', !!sw && sw.style.display !== 'none');
  check('对照组无 JS 错误', errors.length === 0, errors.join(' | '));
}

// ---------- 主方案：assets 固化版 ----------
assertMobile('主方案 · assets/index.html 固化补丁', ASSET_HTML);

// ---------- 兜底：运行时注入（assets 被覆盖丢失补丁时） ----------
assertMobile('兜底 · 运行时注入', inject(WEB_HTML));

// ---------- 幂等 & 源码 / 版本检查 ----------
console.log('\n[源码] 补丁标记、幂等与版本规则');
{
  check('网页版 index.html 不含 Android 补丁标记',
    WEB_HTML.indexOf('wb-android-mobile') === -1);
  check('assets/index.html 含三段补丁标记',
    ASSET_HTML.indexOf('id="wb-android-mobile"') !== -1
    && ASSET_HTML.indexOf('id="wb-android-mobile-pre"') !== -1
    && ASSET_HTML.indexOf('id="wb-android-mobile-post"') !== -1);
  check('assets/index.html 与网页版不再逐字一致（预期：多了 Android 补丁）',
    ASSET_HTML !== WEB_HTML);
  check('inject() 对已打补丁的 HTML 幂等', inject(ASSET_HTML) === ASSET_HTML);

  const gradle = fs.readFileSync(path.join(ROOT, 'android/app/build.gradle'), 'utf8');
  check('build.gradle versionCode 9', /versionCode\s+9\b/.test(gradle));
  check('build.gradle versionName "1.8"', /versionName\s+"1\.8"/.test(gradle));
  check('build.gradle 写明 +0.1 版本规则', gradle.indexOf('+0.1') !== -1);

  const main = fs.readFileSync(path.join(ROOT,
    'android/app/src/main/java/com/crmixc/maintenance/MainActivity.java'), 'utf8');
  check('MainActivity 有 MOBILE_MARK 幂等判断',
    main.indexOf('MOBILE_MARK') !== -1 && main.indexOf('html.indexOf(MOBILE_MARK) == -1') !== -1);
  check('「关于」版本名动态读取，不写死 1.0',
    main.indexOf('appVersion()') !== -1 && main.indexOf('"版本 1.0') === -1);
}

console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
process.exit(fail === 0 ? 0 : 1);
