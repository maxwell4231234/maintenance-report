/* 验证 config-editor.html 的「本地 / Cloudflare R2」双存储能力：
 *   1) 存储抽屉的默认值、目标切换、设置持久化（令牌是否落盘的两种策略）
 *   2) 导入对话框：本地 / 粘贴 / R2 三种来源，R2 未配置时置灰
 *   3) 从 R2 导入：成功替换配置、内容无效时报错且不破坏现场
 *   4) 保存到 R2：PUT 的 URL / 方法 / 令牌头 / 正文；401、CORS、超时等失败提示
 *   5) 保存到本地：仍走下载，内容与预览一致
 * 运行：NODE_PATH=<node_modules> node verify_r2_storage.js
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = __dirname;
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const EDITOR_HTML = read('config-editor.html');
const REAL_CFG = read('config.js');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (detail ? '  → ' + detail : '')); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms) {
  const t = Date.now();
  while (Date.now() - t < (ms || 3000)) { if (fn()) return true; await sleep(20); }
  return false;
}
function fire(el, type, w) { el.dispatchEvent(new w.Event(type, { bubbles: true })); }

/* 可编程的 fetch 桩：记录每次请求，按队列返回响应 */
function installFetch(w, handler) {
  const calls = [];
  w.fetch = function (url, opt) {
    const req = {
      url: String(url),
      method: (opt && opt.method) || 'GET',
      headers: (opt && opt.headers) || {},
      body: opt && opt.body
    };
    calls.push(req);
    return Promise.resolve().then(() => handler(req, calls.length - 1));
  };
  return calls;
}
function jsonRes(status, obj) {
  return { ok: status >= 200 && status < 300, status, text: () => Promise.resolve(JSON.stringify(obj)) };
}
function textRes(status, body) {
  return { ok: status >= 200 && status < 300, status, text: () => Promise.resolve(body) };
}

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

(async function main() {
  const { w, errors } = mkDom(EDITOR_HTML);
  const ready = await waitFor(() => !!w.__WB_EDITOR__);
  const api = w.__WB_EDITOR__;
  const D = w.document;
  check('页面无 JS 运行时错误', errors.length === 0, errors.join(' | '));
  check('编辑器初始化完成', ready);
  if (!ready) { console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项'); process.exit(1); }

  console.log('\n[1] 存储抽屉：默认值与目标切换');
  check('顶栏有「存储」按钮', !!D.getElementById('btnStore'));
  check('默认目标是本地', api.getStore().target === 'local');
  check('默认 Worker 地址对齐现有部署',
    api.getStore().r2.endpoint === 'https://config.4231234.xyz', api.getStore().r2.endpoint);
  check('默认对象键为 maintenance-report/config.js',
    api.getStore().r2.key === 'maintenance-report/config.js', api.getStore().r2.key);
  check('顶栏徽标显示「本地」', D.getElementById('storeName').textContent === '本地');

  fire(D.getElementById('btnStore'), 'click', w);
  check('点「存储」打开抽屉', !D.getElementById('storeDrawer').classList.contains('hidden'));
  fire(D.getElementById('storeSeg').querySelector('[data-store="r2"]'), 'click', w);
  check('切到 R2 后目标变更', api.getStore().target === 'r2');
  check('R2 面板显示、本地面板隐藏',
    !D.getElementById('storePaneR2').classList.contains('hidden') &&
    D.getElementById('storePaneLocal').classList.contains('hidden'));
  check('顶栏徽标变为 R2', D.getElementById('storeName').textContent === 'R2');

  console.log('\n[2] 地址规范化（填根地址 / 填到 config.js 都能用）');
  api.setStore({ r2: { endpoint: 'https://cfg.example.com/', key: '/maintenance-report/config.js', publicBase: '' } });
  check('去掉尾部斜杠与键前导斜杠',
    api.r2WriteUrl() === 'https://cfg.example.com/config.js', api.r2WriteUrl());
  check('读取地址 = Worker + 对象键',
    api.r2ReadUrl() === 'https://cfg.example.com/maintenance-report/config.js', api.r2ReadUrl());
  api.setStore({ r2: { endpoint: 'https://cfg.example.com/config.js' } });
  check('端点填到 /config.js 也能规范成根',
    api.r2WriteUrl() === 'https://cfg.example.com/config.js', api.r2WriteUrl());
  api.setStore({ r2: { publicBase: 'https://config.4231234.xyz' } });
  check('填了公开地址后读取走公开域',
    api.r2ReadUrl() === 'https://config.4231234.xyz/maintenance-report/config.js', api.r2ReadUrl());
  check('写入仍走 Worker（公开域只读）',
    api.r2WriteUrl() === 'https://cfg.example.com/config.js', api.r2WriteUrl());
  api.setStore({ r2: { publicBase: '' } });

  console.log('\n[3] 设置持久化：令牌是否落盘');
  api.setStore({ r2: { token: 'secret-abc' }, rememberToken: false });
  let persisted = JSON.parse(w.localStorage.getItem('wb_config_editor_store_v1'));
  check('未勾选「记住令牌」时不写入 localStorage',
    persisted.r2.token === '', JSON.stringify(persisted.r2.token));
  api.setStore({ rememberToken: true });
  persisted = JSON.parse(w.localStorage.getItem('wb_config_editor_store_v1'));
  check('勾选后令牌写入 localStorage',
    persisted.r2.token === 'secret-abc', JSON.stringify(persisted.r2.token));
  check('未勾选时内存里仍保留令牌（本次会话可用）',
    api.getStore().r2.token === 'secret-abc');

  console.log('\n[4] 导入对话框：三种来源');
  api.setStore({ target: 'local', rememberToken: false, r2: { endpoint: '', token: '' } });
  fire(D.getElementById('btnImport'), 'click', w);
  check('点「导入 config.js」打开对话框',
    !D.getElementById('importDlg').classList.contains('hidden'));
  check('列出本地 / R2 / 粘贴三种来源',
    D.querySelectorAll('#importList .pick').length === 3);
  check('R2 未配置时该项置灰',
    D.querySelector('#importList [data-src="r2"]').getAttribute('aria-disabled') === 'true');
  check('R2 未配置时默认选本地',
    D.querySelector('#importList [data-src="local"]').classList.contains('sel'));
  fire(D.querySelector('#importList [data-src="paste"]'), 'click', w);
  check('可以切换选到「粘贴全文」',
    D.querySelector('#importList [data-src="paste"]').classList.contains('sel'));
  fire(D.getElementById('importCancel'), 'click', w);
  check('取消关闭对话框', D.getElementById('importDlg').classList.contains('hidden'));

  console.log('\n[5] 从 R2 导入（成功 / 内容无效）');
  api.setStore({ r2: { endpoint: 'https://cfg.example.com', token: '', key: 'maintenance-report/config.js' } });
  const fromR2 = REAL_CFG.replace('name:"电梯系统"', 'name:"R2电梯系统"');
  let calls = installFetch(w, () => textRes(200, fromR2));
  fire(D.getElementById('btnImport'), 'click', w);
  check('配置后 R2 项可点',
    D.querySelector('#importList [data-src="r2"]').getAttribute('aria-disabled') === 'false');
  check('useR2ForImport 打开时默认选 R2',
    D.querySelector('#importList [data-src="r2"]').classList.contains('sel'));
  fire(D.querySelector('#importList [data-src="r2"]'), 'click', w);
  fire(D.getElementById('importOk'), 'click', w);
  await waitFor(() => calls.length > 0 && api.getState().SYSTEMS.elevator.name === 'R2电梯系统');
  check('GET 打到 R2 读取地址',
    calls[0] && calls[0].method === 'GET' && calls[0].url.indexOf('https://cfg.example.com/maintenance-report/config.js') === 0,
    calls[0] && calls[0].url);
  check('带回版本号参数绕开 CDN 缓存',
    calls[0] && /[?&]t=\d+/.test(calls[0].url), calls[0] && calls[0].url);
  check('导入后配置被替换为 R2 版本',
    api.getState().SYSTEMS.elevator.name === 'R2电梯系统');
  check('导入成功有提示', D.getElementById('importNote').textContent.indexOf('已从 R2 导入') !== -1,
    D.getElementById('importNote').textContent);
  await waitFor(() => D.getElementById('importDlg').classList.contains('hidden'), 2000);

  let badCalls = installFetch(w, () => textRes(200, 'window.SYSTEMS = {};window.APP_CONFIG = {};'));
  fire(D.getElementById('btnImport'), 'click', w);
  fire(D.querySelector('#importList [data-src="r2"]'), 'click', w);
  fire(D.getElementById('importOk'), 'click', w);
  await waitFor(() => badCalls.length > 0 && D.getElementById('importNote').classList.contains('err'));
  check('R2 内容不含设备系统时报错',
    D.getElementById('importNote').textContent.indexOf('没有设备系统') !== -1,
    D.getElementById('importNote').textContent);
  check('导入失败不破坏当前编辑内容',
    api.getState().SYSTEMS.elevator.name === 'R2电梯系统');
  fire(D.getElementById('importCancel'), 'click', w);

  console.log('\n[6] 保存到 R2：请求正确性');
  api.setStore({ target: 'r2', r2: { token: 'secret-abc' }, rememberToken: false });
  let putCalls = installFetch(w, () => jsonRes(200, { ok: true, key: 'maintenance-report/config.js', size: 9999, etag: 'abc123def456' }));
  fire(D.getElementById('btnExport'), 'click', w);
  check('点「保存 / 导出」打开对话框',
    !D.getElementById('exportDlg').classList.contains('hidden'));
  check('列出本地 / R2 两个目标',
    D.querySelectorAll('#exportList .pick').length === 2);
  check('目标设为 R2 时默认选中 R2',
    D.querySelector('#exportList [data-dest="r2"]').classList.contains('sel'));
  fire(D.querySelector('#exportList [data-dest="r2"]'), 'click', w);
  const expectBody = api.buildConfigText();
  fire(D.getElementById('exportOk'), 'click', w);
  await waitFor(() => putCalls.length > 0, 3000);
  await waitFor(() => D.getElementById('exportNote').classList.contains('ok'), 3000);
  const put = putCalls[0];
  check('方法为 PUT', put && put.method === 'PUT', put && put.method);
  check('URL 为 Worker + /config.js',
    put && put.url === 'https://cfg.example.com/config.js', put && put.url);
  check('带 X-Editor-Token 头',
    put && put.headers['X-Editor-Token'] === 'secret-abc', put && JSON.stringify(put.headers));
  check('不带 Authorization 头（避免 file:// 下的预检失败）',
    put && !put.headers['Authorization'] && !put.headers['authorization']);
  check('Content-Type 为 text/javascript',
    put && /text\/javascript/.test(put.headers['Content-Type']), put && put.headers['Content-Type']);
  check('正文就是预览中的 config.js',
    put && put.body === expectBody);
  check('成功提示里带对象键',
    D.getElementById('exportNote').textContent.indexOf('maintenance-report/config.js') !== -1,
    D.getElementById('exportNote').textContent);
  check('成功后有 etag 摘要',
    /etag abc123def/.test(D.getElementById('exportNote').textContent),
    D.getElementById('exportNote').textContent);

  console.log('\n[7] 保存到 R2：失败分支');
  installFetch(w, () => textRes(401, 'unauthorized'));
  fire(D.getElementById('exportOk'), 'click', w);
  await waitFor(() => D.getElementById('exportNote').classList.contains('err'));
  check('401 时提示检查令牌',
    D.getElementById('exportNote').textContent.indexOf('EDITOR_TOKEN') !== -1,
    D.getElementById('exportNote').textContent);
  check('失败后按钮可重试',
    D.getElementById('exportOk').textContent === '重试' && D.getElementById('exportOk').disabled === false,
    D.getElementById('exportOk').textContent);

  installFetch(w, () => { throw new TypeError('Failed to fetch'); });
  fire(D.getElementById('exportOk'), 'click', w);
  await waitFor(() => /网络不可达|CORS/.test(D.getElementById('exportNote').textContent));
  check('网络/CORS 失败有明确提示',
    D.getElementById('exportNote').className.indexOf('err') !== -1,
    D.getElementById('exportNote').textContent);
  fire(D.getElementById('exportCancel'), 'click', w);

  console.log('\n[8] 未配置 R2 时的保护');
  api.setStore({ r2: { endpoint: '' } });
  fire(D.getElementById('btnExport'), 'click', w);
  check('R2 未配置时该项置灰',
    D.querySelector('#exportList [data-dest="r2"]').getAttribute('aria-disabled') === 'true');
  check('R2 未配置时默认回落到本地',
    D.querySelector('#exportList [data-dest="local"]').classList.contains('sel'));
  fire(D.querySelector('#exportList [data-dest="r2"]'), 'click', w);
  check('点置灰项给出提示而不是静默',
    D.getElementById('exportNote').textContent.indexOf('R2 还没配置') !== -1,
    D.getElementById('exportNote').textContent);

  console.log('\n[9] 保存到本地：仍走下载');
  let downloadName = null, downloadBody = null;
  const realCreate = D.createElement.bind(D);
  D.createElement = function (tag) {
    const el = realCreate(tag);
    if (tag === 'a') {
      el.click = function () { downloadName = el.download; };
    }
    return el;
  };
  const RealBlob = w.Blob;
  w.Blob = function (parts, opt) { downloadBody = String(parts[0]); return new RealBlob(parts, opt); };
  w.URL.createObjectURL = () => 'blob:mock';
  w.URL.revokeObjectURL = () => {};
  const beforeLocal = api.buildConfigText();
  api.openExport();
  fire(D.querySelector('#exportList [data-dest="local"]'), 'click', w);
  fire(D.getElementById('exportOk'), 'click', w);
  check('文件名为 config.js', downloadName === 'config.js', String(downloadName));
  check('下载内容与预览一致', downloadBody === beforeLocal,
    downloadBody === null ? '未捕获到 Blob' : ('长度 ' + downloadBody.length + ' vs ' + beforeLocal.length));
  check('本地保存后对话框给出已完成反馈（或关闭）',
    D.getElementById('exportOk').textContent === '已下载' || D.getElementById('exportDlg').classList.contains('hidden'),
    D.getElementById('exportOk').textContent);
  fire(D.getElementById('exportCancel'), 'click', w);

  console.log('\n[10] 页面自包含未被破坏');
  check('仍无外部 script src', !/<script\s+[^>]*\bsrc\s*=/i.test(EDITOR_HTML));
  check('仍无 CDN 引用', !/<link\s+[^>]*href\s*=\s*["']https?:/i.test(EDITOR_HTML));
  check('未引入 fetch 之外的网络依赖（无 new WebSocket）', EDITOR_HTML.indexOf('new WebSocket') === -1);

  console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('验证脚本异常：', e); process.exit(1); });
