/* 验证网页版「☁ 同步模板」远程配置加载逻辑：
 *   1) 初始状态、动态 <script> 注入（绕过 CORS）
 *   2) 成功同步：SYSTEMS 原地替换、下拉重建、检查项刷新、已填内容保留
 *   3) 服务器不得覆盖本地 APP_CONFIG / logo（单文件版是 base64）
 *   4) 兜底：结构非法 / 网络失败 / 超时 / enabled=false
 *   5) 单文件离线版同样包含该功能
 * 运行：NODE_PATH=<node_modules> node verify_remote_sync.js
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

/* 不再在这里维护一份服务器地址：从 config.js 里解析，改地址只改 config.js 一处 */
const _urlMatch = CFG.match(/remoteConfig\s*:\s*\{[\s\S]*?url\s*:\s*"([^"]+)"/);
if (!_urlMatch) { console.error('config.js 里找不到 remoteConfig.url'); process.exit(1); }
const SERVER_HOST = _urlMatch[1].replace(/^https?:\/\//, "").split("/")[0];
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (detail ? '  → ' + detail : '')); }
}
function fire(el, type, w) { el.dispatchEvent(new w.Event(type, { bubbles: true })); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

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

/* 组装「在线版」页面，并劫持动态 <script> 注入，避免 jsdom 真的去联网 */
function mkPage(cfgText) {
  const page = INDEX
    .replace('<link rel="stylesheet" href="style.css">', '<style>' + CSS + '</style>')
    .replace('<script src="config.js"></script>', '<script>' + (cfgText || CFG) + '</script>')
    .replace('<script src="app.js"></script>', '<script>' + APP + '</script>');
  const ctx = mkDom(page);
  const w = ctx.w;
  const orig = w.document.head.appendChild.bind(w.document.head);
  const cap = { node: null, count: 0 };
  w.document.head.appendChild = function (node) {
    if (node && node.tagName === 'SCRIPT' && node.getAttribute('src')) {
      cap.node = node; cap.count++;
      return node;                       // 不真正插入 DOM，阻止外部请求
    }
    return orig(node);
  };
  ctx.cap = cap;
  return ctx;
}

/* 构造一份「服务器版 config.js」：新增系统 + 修改现有系统的检查项 + 故意篡改 APP_CONFIG */
function serverConfigText(newSystems) {
  /* 模拟站点 Worker 从 R2 直出：末尾追加来源标记 */
  return 'window.APP_CONFIG = { logo: "HACKED.jpg", defaults: { dept: "HACK", remark: "HACK" } };\n'
    + 'window.SYSTEMS = ' + JSON.stringify(newSystems) + ';\n'
    + ';window.__CONFIG_SOURCE__="r2";\n';
}
function realSystems() {
  return Function('"use strict"; var window = {}; ' + CFG + '; return window.SYSTEMS;')();
}
function successSystems() {
  const s = JSON.parse(JSON.stringify(realSystems()));
  s.serverOnly = {
    name: '服务器新增系统', short: '服务器', docNo: 'SRV-001',
    version: '01', effDate: '2026-01-01', titleSuffix: '记录',
    tpl: { month: { name: '服务器月度保', items: ['服务器检查项甲', '服务器检查项乙'], materials: '服务器工具' } }
  };
  const first = Object.keys(s.elevator.tpl)[0];
  s.elevator.tpl[first].items = ['服务器检查项甲', '服务器检查项乙'];
  return s;
}
function respond(ctx, text) {
  ctx.w.eval(text);                     // 模拟远程 config.js 执行
  ctx.cap.node.onload();                // 模拟浏览器加载完成
}

(async function main() {
  console.log('\n[1] 页面加载与初始状态');
  const ctx = mkPage();
  const w = ctx.w;
  const doc = w.document;
  const btn = doc.getElementById('btnSyncRemote');
  const status = doc.getElementById('syncStatus');
  check('页面无 JS 运行时错误', ctx.errors.length === 0, ctx.errors.join(' | '));
  check('工具栏存在「☁ 同步模板」按钮', !!btn && btn.textContent.indexOf('同步模板') !== -1);
  check('存在状态显示元素', !!status);
  check('初始状态为「本地模板」且为 idle 样式',
    status.textContent === '本地模板' && status.className.indexOf('sync-idle') !== -1,
    status.textContent + ' / ' + status.className);
  check('初始下拉为 10 个系统 + 1 个占位', doc.getElementById('sysSelect').options.length === 11,
    String(doc.getElementById('sysSelect').options.length));

  console.log('\n[2] 点击按钮 → 动态 <script> 注入（绕过 CORS）');
  // 先选一个系统 / 类别，并写入用户数据，验证同步后不丢
  const sysSel = doc.getElementById('sysSelect');
  sysSel.value = 'elevator'; fire(sysSel, 'change', w);
  const tplSel = doc.getElementById('tplSelect');
  const firstTpl = Array.from(tplSel.options).find(o => o.value).value;
  tplSel.value = firstTpl; fire(tplSel, 'change', w);
  w.eval('state.cover.dept = "用户填的部门"; state.record.devName = "用户填的设备名";');

  fire(btn, 'click', w);
  check('按钮进入禁用 + 「⏳ 同步中…」', btn.disabled === true && btn.textContent.indexOf('同步中') !== -1);
  check('状态切换为 loading', status.className.indexOf('sync-loading') !== -1, status.className);
  check('创建了 1 个动态 script', ctx.cap.count === 1, String(ctx.cap.count));
  const script = ctx.cap.node;
  check('script src 指向配置服务器',
    !!script && script.getAttribute('src').indexOf(SERVER_HOST) !== -1,
    script && script.getAttribute('src'));
  check('script src 带 _t= 时间戳（禁用缓存）',
    !!script && /_t=\d+/.test(script.getAttribute('src')));
  check('script 未设置 crossOrigin（普通 script 不受 CORS 限制）',
    !!script && !script.getAttribute('crossorigin'));
  check('同步期间不发第二次请求', (fire(btn, 'click', w), ctx.cap.count === 1));

  console.log('\n[3] 成功同步：结构校验 + 原地替换 + 保留填报数据');
  const remote = successSystems();
  respond(ctx, serverConfigText(remote));
  check('状态变为「服务器模板」(ok)',
    status.textContent.indexOf('服务器模板') !== -1 && status.className.indexOf('sync-ok') !== -1,
    status.textContent + ' / ' + status.className);
  check('按钮恢复可用', btn.disabled === false && btn.textContent.indexOf('同步模板') !== -1);
  check('临时 script 节点已清理', !script.parentNode);
  check('下拉重建为 11 个系统 + 1 个占位', sysSel.options.length === 12, String(sysSel.options.length));
  check('下拉含服务器新增系统',
    Array.from(sysSel.options).some(o => o.textContent === '服务器新增系统'));
  check('SYSTEMS 常量被原地替换（window.SYSTEMS === SYSTEMS）',
    w.eval('window.SYSTEMS === SYSTEMS'));
  check('SYSTEMS 含服务器新增系统', w.eval("!!SYSTEMS['serverOnly']"));
  check('SYSTEMS 原地替换后系统数与服务器一致',
    w.eval('Object.keys(SYSTEMS).length') === Object.keys(remote).length,
    String(w.eval('Object.keys(SYSTEMS).length')));
  check('服务器不得覆盖本地 APP_CONFIG（CFG 仍指向原对象）',
    w.eval('CFG === window.APP_CONFIG'));
  check('本地 logo 未被服务器改成 HACKED.jpg',
    w.eval('CFG.logo') === 'logo.jpg', w.eval('CFG.logo'));
  check('本地默认值未被服务器篡改',
    w.eval('CFG.defaults.dept') === 'OPP0-GC', w.eval('CFG.defaults.dept'));
  check('用户已填的部门保留', w.eval('state.cover.dept') === '用户填的部门');
  check('用户已填的设备名保留', w.eval('state.record.devName') === '用户填的设备名');
  check('当前系统/类别选择保留',
    w.eval('state.sys') === 'elevator' && w.eval('state.tpl') === firstTpl,
    w.eval('state.sys') + '/' + w.eval('state.tpl'));
  check('检查项刷新为服务器版本',
    doc.getElementById('editor').innerHTML.indexOf('服务器检查项甲') !== -1 &&
    doc.getElementById('editor').innerHTML.indexOf('服务器检查项乙') !== -1);
  check('同步后仍无 JS 运行时错误', ctx.errors.length === 0, ctx.errors.join(' | '));

  console.log('\n[4] 兜底路径（每个场景用独立页面）');
  // 4.1 结构非法
  {
    const c = mkPage();
    fire(c.w.document.getElementById('btnSyncRemote'), 'click', c.w);
    c.w.eval('window.SYSTEMS = {}; window.APP_CONFIG = { logo: "BAD.jpg" };');
    c.cap.node.onload();
    check('空 SYSTEMS → 提示「结构不完整」并回落本地',
      c.w.document.getElementById('syncStatus').textContent.indexOf('结构不完整') !== -1);
    check('结构非法时本地 10 个系统未被破坏',
      c.w.document.getElementById('sysSelect').options.length === 11);
    check('结构非法时 APP_CONFIG 仍被恢复', c.w.eval('CFG === window.APP_CONFIG'));
  }
  // 4.1b 拿到了配置但没有 R2 标记：说明是站点自带的本地副本，不是服务器版本
  {
    const c = mkPage();
    fire(c.w.document.getElementById('btnSyncRemote'), 'click', c.w);
    c.w.eval('window.APP_CONFIG = {}; window.SYSTEMS = ' + JSON.stringify(realSystems()) + ';');
    c.cap.node.onload();
    const txt = c.w.document.getElementById('syncStatus').textContent;
    check('无 R2 标记 → 提示「站点本地副本」而不是假报成功',
      txt.indexOf('站点本地副本') !== -1, txt);
    check('无 R2 标记时状态是 warn 而非 ok',
      c.w.document.getElementById('syncStatus').className.indexOf('sync-warn') !== -1,
      c.w.document.getElementById('syncStatus').className);
    check('无 R2 标记时模板仍被应用（不阻断本地使用）',
      c.w.document.getElementById('sysSelect').options.length === 11);
  }
  // 4.2 网络失败
  {
    const c = mkPage();
    fire(c.w.document.getElementById('btnSyncRemote'), 'click', c.w);
    c.cap.node.onerror();
    check('script.onerror → 提示「服务器不可达，仍用本地模板」',
      c.w.document.getElementById('syncStatus').textContent.indexOf('服务器不可达') !== -1);
    check('失败后按钮恢复可用', c.w.document.getElementById('btnSyncRemote').disabled === false);
  }
  // 4.3 超时
  {
    const c = mkPage();
    c.w.eval('REMOTE_CFG.timeoutMs = 60;');
    fire(c.w.document.getElementById('btnSyncRemote'), 'click', c.w);
    await sleep(140);
    check('超时 → 提示「读取超时，仍用本地模板」',
      c.w.document.getElementById('syncStatus').textContent.indexOf('读取超时') !== -1);
    check('超时提示带具体秒数',
      /读取超时（\d+s）/.test(c.w.document.getElementById('syncStatus').textContent),
      c.w.document.getElementById('syncStatus').textContent);
    check('状态 title 带实际请求地址（悬停可见）',
      (c.w.document.getElementById('syncStatus').title || '').indexOf(SERVER_HOST) !== -1,
      c.w.document.getElementById('syncStatus').title);
    check('超时后按钮恢复可用', c.w.document.getElementById('btnSyncRemote').disabled === false);
    check('超时后临时 script 已清理', !c.cap.node.parentNode);
  }
  // 4.4 关闭开关
  {
    const c = mkPage();
    c.w.eval('REMOTE_CFG.enabled = false;');
    fire(c.w.document.getElementById('btnSyncRemote'), 'click', c.w);
    check('enabled=false 时不发请求、只提示',
      c.cap.count === 0 && c.w.document.getElementById('syncStatus').textContent.indexOf('关闭') !== -1,
      '请求数=' + c.cap.count + ' 文案=' + c.w.document.getElementById('syncStatus').textContent);
  }
  // 4.4b config.js 缺 remoteConfig（典型：线上站点还是旧版）→ 明确说「缺少配置段」
  {
    const noRc = CFG.replace(/remoteConfig\s*:\s*\{[\s\S]*?\}/, '');
    const c = mkPage(noRc);
    check('缺 remoteConfig 时页面仍能正常渲染（不崩）', c.errors.length === 0, c.errors.join(' | '));
    fire(c.w.document.getElementById('btnSyncRemote'), 'click', c.w);
    const txt = c.w.document.getElementById('syncStatus').textContent;
    check('缺 remoteConfig → 提示「缺少 remoteConfig」而不是笼统「已关闭」',
      txt.indexOf('缺少 remoteConfig') !== -1, txt);
    check('缺 remoteConfig → 不发请求', c.cap.count === 0, '请求数=' + c.cap.count);
  }
  // 4.4c enabled 被写成字符串 "true"（编辑器手改常见）→ 仍应可用
  {
    const strTrue = CFG.replace(/(remoteConfig\s*:\s*\{[\s\S]*?enabled\s*:\s*)true/, '$1"true"');
    const c = mkPage(strTrue);
    fire(c.w.document.getElementById('btnSyncRemote'), 'click', c.w);
    check('enabled 是字符串 "true" 时照常发起请求', c.cap.count === 1, '请求数=' + c.cap.count);
    if (c.cap.node) respond(c, serverConfigText(successSystems()));
    check('字符串 "true" 也能同步成功', c.w.document.getElementById('syncStatus').className.indexOf('sync-ok') !== -1,
      c.w.document.getElementById('syncStatus').textContent);
  }

  // 4.5 服务器删掉了当前所选系统
  {
    const c = mkPage();
    const ss = c.w.document.getElementById('sysSelect');
    ss.value = 'elevator'; fire(ss, 'change', c.w);
    fire(c.w.document.getElementById('btnSyncRemote'), 'click', c.w);
    const only = { newOne: { name: '仅剩的系统', short: '仅剩', docNo: 'N-1', version: '01', effDate: 'E', titleSuffix: '记录', tpl: { c: { name: '保', items: ['A'], materials: 'M' } } } };
    respond(c, serverConfigText(only));
    check('当前系统在新模板中不存在 → 自动清空选择', c.w.eval('state.sys') === '' && c.w.eval('state.tpl') === '');
    check('清空后类别下拉被禁用', c.w.document.getElementById('tplSelect').disabled === true);
    check('清空后 render 不报错（显示「请先选择」）',
      c.w.document.getElementById('editor').innerHTML.indexOf('请先') !== -1);
  }

  console.log('\n[5] 单文件离线版');
  {
    const sdom = mkDom(SINGLE);
    const sw = sdom.w;
    const sbtn = sw.document.getElementById('btnSyncRemote');
    check('单文件版包含同步按钮与状态元素',
      !!sbtn && !!sw.document.getElementById('syncStatus'));
    check('单文件版含 syncRemoteConfig 函数', sw.eval('typeof syncRemoteConfig') === 'function');
    check('单文件版含 remoteConfig 配置', sw.eval('!!CFG.remoteConfig'));
    check('单文件版 logo 为 base64（未被远程配置影响）',
      String(sw.eval('CFG.logo')).indexOf('data:image/jpeg;base64,') === 0);
    check('单文件版加载无 JS 错误', sdom.errors.length === 0, sdom.errors.join(' | '));
  }

  console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('验证脚本异常：', e); process.exit(1); });
