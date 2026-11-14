/* 验证 diagnose.html（远程模板同步诊断页）：
 *   1) 结构：单文件、零外部依赖、关键流程齐全
 *   2) 本站 config.js 地址解析（含单文件版内联回退）
 *   3) 七类场景的结论判定：旧域名 / 缺地址 / 已关闭 / 正常 / 404 / 不可达 / 结构不完整
 *   4) app.js 页面加载时对「已弃用域名」的初始提示
 * 运行：NODE_PATH=<node_modules> node verify_diagnose.js
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = __dirname;
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const DIAG = read('diagnose.html');
const INDEX = read('index.html');
const CSS = read('style.css');
const CFG = read('config.js');
const APP = read('app.js');

const REAL_URL = (CFG.match(/remoteConfig\s*:\s*\{[\s\S]*?url\s*:\s*"([^"]+)"/) || [])[1];
if (!REAL_URL) { console.error('config.js 里找不到 remoteConfig.url'); process.exit(1); }
const HOST = REAL_URL.replace(/^https?:\/\//, '').split('/')[0];

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (detail ? '  → ' + detail : '')); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- 1. 静态检查 ---------- */
console.log('\n[1] 诊断页结构');
check('diagnose.html 存在且非空', DIAG.length > 3000, DIAG.length + ' 字节');
check('无外部脚本依赖（单文件、可双击打开）',
  !/<script[^>]+src=/i.test(DIAG) && !/<link[^>]+href=["']https?:/i.test(DIAG));
check('页面内出现旧域名会给出明确结论', DIAG.indexOf('4231234.xyz') !== -1);
check('含「本站 config.js 地址」检查项', DIAG.indexOf('remoteConfig') !== -1);
check('含 script 注入检测（与 App 行为一致）', /createElement\(["']script["']\)/.test(DIAG));
check('含手动测试输入框', DIAG.indexOf('manualUrl') !== -1);

/* ---------- 工具：响应对象 ---------- */
function mkResp(body, status, hdrs) {
  const h = new Map(Object.entries(hdrs || {}).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: status >= 200 && status < 300,
    status: status,
    type: 'basic',
    headers: { get: k => (h.has(String(k).toLowerCase()) ? h.get(String(k).toLowerCase()) : null) },
    text: () => Promise.resolve(String(body))
  };
}

function systemsJson(n) {
  const out = {};
  for (let i = 0; i < n; i++) {
    out['sys' + i] = { name: '系统' + i, short: 'x', docNo: 'D', version: '01', effDate: '2026-01-01',
      titleSuffix: '记录', tpl: { month: { name: '月度', items: ['检查项'], materials: '工具' } } };
  }
  return out;
}

/* ---------- 2. 诊断页行为 ---------- */
function mkDiag(opts) {
  opts = opts || {};
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(DIAG, {
    url: 'http://localhost/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(w) {
      w.fetch = function (u) {
        const s = String(u);
        /* 相对路径 = 本站 config.js */
        if (/^config\.js/.test(s)) {
          if (opts.localFail) return Promise.reject(new TypeError('Failed to fetch'));
          return Promise.resolve(mkResp(opts.localText !== undefined ? opts.localText : CFG, 200,
            { 'content-type': 'text/javascript' }));
        }
        /* 远端地址 */
        if (/\?health=1/.test(s)) {
          const h = opts.health || { ok: true, bucket: true, tokenSet: true, key: 'maintenance-report/config.js' };
          return Promise.resolve(mkResp(JSON.stringify(h), opts.healthStatus || 200,
            { 'content-type': 'application/json' }));
        }
        if (opts.remoteThrow) return Promise.reject(new TypeError('Failed to fetch'));
        if (opts.remoteStatus && opts.remoteStatus !== 200) {
          return Promise.resolve(mkResp('{"error":"对象不存在"}', opts.remoteStatus,
            { 'content-type': 'application/json' }));
        }
        return Promise.resolve(mkResp(opts.remoteText !== undefined ? opts.remoteText : CFG, 200, {
          'content-type': 'text/javascript;charset=utf-8',
          'access-control-allow-origin': '*',
          'x-config-key': 'maintenance-report/config.js'
        }));
      };
      w.AbortController = w.AbortController || function () { this.abort = function () {}; this.signal = null; };
    }
  });
  const w = dom.window;
  const orig = w.document.head.appendChild.bind(w.document.head);
  w.document.head.appendChild = function (node) {
    if (node && node.tagName === 'SCRIPT' && node.getAttribute('src')) {
      setTimeout(() => {
        try {
          if (opts.scriptMode === 'error') {
            if (node.onerror) node.onerror();
          } else {
            if (opts.scriptMode === 'ok' && opts.scriptCode) w.eval(opts.scriptCode);
            if (node.onload) node.onload();
          }
        } catch (e) { errors.push(e.message); }
      }, 0);
      return node;
    }
    return orig(node);
  };
  return { w, dom, errors };
}

async function verdictOf(opts) {
  const c = mkDiag(opts);
  for (let i = 0; i < 60; i++) {
    await sleep(25);
    const t = c.w.document.getElementById('sVerdict').textContent;
    if (t && t.indexOf('正在诊断') === -1 && t.indexOf('等待') === -1) break;
  }
  return {
    badge: c.w.document.getElementById('bVerdict').textContent,
    kind: c.w.document.getElementById('bVerdict').className,
    text: c.w.document.getElementById('sVerdict').textContent,
    addrBadge: c.w.document.getElementById('bAddr').textContent,
    fetchBadge: c.w.document.getElementById('bFetch').textContent,
    healthBadge: c.w.document.getElementById('bHealth').textContent,
    scriptBadge: c.w.document.getElementById('bScript').textContent,
    errors: c.errors
  };
}

(async function () {
  console.log('\n[2] 场景判定');

  /* 2.1 旧域名：这是本轮最可能出现的情况 */
  const r1 = await verdictOf({
    localText: CFG.replace(REAL_URL, 'https://config.4231234.xyz/maintenance-report/config.js'),
    remoteThrow: true
  });
  check('本站还是旧域名 → 判定「旧地址」', r1.badge === '旧地址', r1.badge + ' | ' + r1.text.slice(0, 60));
  check('旧域名时给出「重新上传 config.js」的解决建议',
    r1.text.indexOf('重新上传') !== -1 || r1.text.indexOf('覆盖') !== -1);
  check('地址徽标标红为「旧地址」', r1.addrBadge === '旧地址', r1.addrBadge);

  /* 2.2 正常 */
  const okSys = JSON.stringify(systemsJson(3));
  const r2 = await verdictOf({ localText: CFG, scriptMode: 'ok',
    scriptCode: 'window.__CONFIG_SOURCE__="r2";window.SYSTEMS=' + okSys + ';' });
  check('地址对 + 可达 + 结构完整 → 判定「正常」', r2.badge === '正常', r2.badge + ' | ' + r2.text.slice(0, 70));
  check('正常时报告系统数量', r2.text.indexOf('3 个系统') !== -1, r2.text.slice(0, 80));
  check('script 加载徽标为「正常」', r2.scriptBadge === '正常', r2.scriptBadge);

  /* 2.2b 读到的是站点本地副本（Worker 没接 R2） */
  const r2b = await verdictOf({ localText: CFG, scriptMode: 'ok',
    scriptCode: 'window.SYSTEMS=' + okSys + ';' });
  check('读到本地副本（无 R2 标记）→ 判定「没走 R2」', r2b.badge === '没走 R2', r2b.badge);
  check('提示绑定 CONFIG_BUCKET 或部署读取脚本',
    r2b.text.indexOf('CONFIG_BUCKET') !== -1 || r2b.text.indexOf('site-worker') !== -1);

  /* 2.3 404（桶里没对象） */
  const r3 = await verdictOf({ localText: CFG, remoteStatus: 404, scriptMode: 'error' });
  check('HTTP 404 → 判定「404」并提示对象不存在', r3.badge === '404', r3.badge);
  check('404 时提示去编辑器保存一次', r3.text.indexOf('保存') !== -1);

  /* 2.4 不可达 */
  const r4 = await verdictOf({ localText: CFG, remoteThrow: true, scriptMode: 'error' });
  check('两端都失败 → 判定「连不上」', r4.badge === '连不上' || r4.badge === '可能被 CORS 挡', r4.badge);
  check('不可达时 script 徽标为「失败」', r4.scriptBadge === '失败', r4.scriptBadge);

  /* 2.5 结构不完整 */
  const bad = JSON.stringify({ foo: { name: 'X' } });
  const r5 = await verdictOf({ localText: CFG, scriptMode: 'ok', scriptCode: 'window.SYSTEMS=' + bad + ';' });
  check('系统缺 tpl → 判定「结构问题」', r5.badge === '结构问题', r5.badge + ' | ' + r5.text.slice(0, 60));
  check('结构问题指出具体字段', /tpl/.test(r5.text), r5.text.slice(0, 80));

  /* 2.6 缺少 remoteConfig.url */
  const r6 = await verdictOf({ localText: 'window.APP_CONFIG = { logo: "logo.jpg" };', remoteThrow: true });
  check('config.js 无 remoteConfig.url → 判定「缺地址」', r6.badge === '缺地址', r6.badge);

  /* 2.7 enabled=false */
  const r7 = await verdictOf({
    localText: CFG.replace(/(remoteConfig\s*:\s*\{\s*)enabled\s*:\s*true/, '$1enabled: false')
  });
  check('enabled=false → 判定「已关闭」', r7.badge === '已关闭', r7.badge);

  /* 2.7b 对象键不一致：能保存、读不到（本轮新怀疑点） */
  const r7b = await verdictOf({
    localText: CFG.replace(REAL_URL, 'https://config-manager.erliujian.workers.dev/maintenance-report/config.js'),
    health: { ok: true, bucket: true, tokenSet: true, key: 'config.js' },
    remoteStatus: 404,
    scriptMode: 'error'
  });
  check('CONFIG_KEY 与请求路径不一致 → 判定「键不匹配」', r7b.badge === '键不匹配', r7b.badge);
  check('键不匹配时点明「能保存却读不到」', r7b.text.indexOf('能保存') !== -1, r7b.text.slice(0, 80));
  check('键不匹配时给出改 CONFIG_KEY 的修复提示', r7b.text.indexOf('CONFIG_KEY') !== -1);
  check('健康检查卡片标红为「键不匹配」', r7b.healthBadge === '键不匹配', r7b.healthBadge);

  /* 2.7c 未绑定 R2 */
  const r7c = await verdictOf({
    localText: CFG,
    health: { ok: false, bucket: false, tokenSet: false, key: 'maintenance-report/config.js' },
    remoteThrow: true,
    scriptMode: 'error'
  });
  check('Worker 未绑定 R2 → 判定「未绑定桶」', r7c.badge === '未绑定桶', r7c.badge);
  check('未绑定时提示绑定 CONFIG_BUCKET', r7c.text.indexOf('CONFIG_BUCKET') !== -1);

  /* 2.7d 健康检查读不到（Worker 不是 config-manager）时不影响主判定 */
  const r7d = await verdictOf({
    localText: CFG, healthStatus: 404, scriptMode: 'ok',
    scriptCode: 'window.__CONFIG_SOURCE__="r2";window.SYSTEMS=' + JSON.stringify(systemsJson(2)) + ';'
  });
  check('健康检查不可用时不干扰结论', r7d.badge === '正常', r7d.badge + ' | ' + r7d.text.slice(0, 50));

  /* 2.8 本站 config.js 读不到且无内联配置 */
  const r8 = await verdictOf({ localFail: true });
  check('本站 config.js 读不到 → 兜底为「缺地址」而不是崩溃',
    r8.badge === '缺地址', r8.badge + ' | ' + r8.text.slice(0, 60));
  check('诊断页自身未抛未捕获异常', r8.errors.length === 0, r8.errors.join(' | '));

  /* ---------- 3. app.js 初始状态对旧域名的提示 ---------- */
  console.log('\n[3] 页面初始状态（app.js）');
  function mkPage(cfgText) {
    const errors = [];
    const vc = new VirtualConsole();
    vc.on('jsdomError', e => errors.push(e.message));
    const html = INDEX
      .replace('<link rel="stylesheet" href="style.css">', '<style>' + CSS + '</style>')
      .replace('<script src="config.js"></script>', '<script>' + cfgText + '</script>')
      .replace('<script src="app.js"></script>', '<script>' + APP + '</script>');
    const dom = new JSDOM(html, {
      url: 'http://localhost/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc
    });
    dom.window.confirm = () => true;
    return { w: dom.window, errors };
  }
  {
    const c = mkPage(CFG.replace(REAL_URL, 'https://config.4231234.xyz/maintenance-report/config.js'));
    const st = c.w.document.getElementById('syncStatus');
    check('旧域名时初始状态提示「地址已过期」', st.textContent.indexOf('地址已过期') !== -1, st.textContent);
    check('初始 title 里给出旧地址与修复提示',
      (st.title || '').indexOf('4231234.xyz') !== -1 && (st.title || '').indexOf('remoteConfig.url') !== -1,
      st.title);
  }
  {
    const c = mkPage(CFG);
    const st = c.w.document.getElementById('syncStatus');
    check('正常域名时初始状态仍是「本地模板」', st.textContent === '本地模板', st.textContent);
    check('初始 title 带当前请求地址', (st.title || '').indexOf(HOST) !== -1, st.title);
  }

  console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
})();
