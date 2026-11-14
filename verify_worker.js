/* 验证 cloudflare-worker/r2-config-worker.js 的路由与鉴权：
 *   1) OPTIONS 预检返回 CORS 头（自定义头 + file:// 的 Origin: null）
 *   2) GET /config.js 返回对象内容与 JS Content-Type
 *   3) PUT 无令牌 / 错误令牌被拒；正确令牌写入成功
 *   4) PUT 内容不像 config.js 时被拒（防劫持页 / 错误页入库）
 *   5) 健康检查不泄露令牌
 * 运行：node verify_worker.js
 */
const fs = require('fs');
const path = require('path');

const SRC = fs.readFileSync(path.join(__dirname, 'cloudflare-worker', 'r2-config-worker.js'), 'utf8')
  .replace(/^export default /m, 'module.exports = ');

const mod = { exports: {} };
new Function('module', 'exports', SRC)(mod, mod.exports);
const worker = mod.exports;

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (detail ? '  → ' + detail : '')); }
}

/* 假 bucket：内存里存一条对象 */
function fakeBucket(initial) {
  const data = new Map();
  if (initial) data.set(initial.key, initial.text);
  return {
    store: data,
    async get(key) {
      if (!data.has(key)) return null;
      const text = data.get(key);
      return { text: async () => text, httpEtag: '"etag-abc123"', uploaded: new Date('2026-11-07T06:00:00Z') };
    },
    async put(key, value) {
      data.set(key, value);
      return { httpEtag: '"etag-new456"' };
    }
  };
}

const KEY = 'maintenance-report/config.js';
const TOKEN = 'secret-token-123';
const VALID = 'window.APP_CONFIG = { logo: "logo.jpg" };\nwindow.SYSTEMS = { a: {} };\n';

function req(method, url, opts) {
  const o = opts || {};
  return new Request('https://config.example.com' + url, {
    method,
    headers: o.headers || {},
    body: o.body
  });
}
function env(over) {
  return Object.assign({ CONFIG_BUCKET: fakeBucket({ key: KEY, text: VALID }), EDITOR_TOKEN: TOKEN, CONFIG_KEY: KEY, ALLOWED_ORIGINS: '*' }, over || {});
}

(async function main() {
  console.log('\n[1] OPTIONS 预检');
  let r = await worker.fetch(req('OPTIONS', '/config.js', {
    headers: { Origin: 'http://localhost:8000', 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'x-editor-token,content-type' }
  }), env());
  check('预检返回 204', r.status === 204, String(r.status));
  check('允许 PUT 方法', /PUT/.test(r.headers.get('Access-Control-Allow-Methods') || ''));
  check('允许 X-Editor-Token 头', /X-Editor-Token/i.test(r.headers.get('Access-Control-Allow-Headers') || ''));
  check('允许任意来源（默认 *）', r.headers.get('Access-Control-Allow-Origin') === '*');

  r = await worker.fetch(req('OPTIONS', '/config.js', { headers: { Origin: 'null' } }), env());
  check('file:// 场景（Origin: null）也能通过', r.status === 204);

  console.log('\n[2] GET 读取');
  r = await worker.fetch(req('GET', '/config.js', { headers: { Origin: 'http://localhost:8000' } }), env());
  check('返回 200', r.status === 200, String(r.status));
  check('Content-Type 为 text/javascript', /text\/javascript/.test(r.headers.get('Content-Type') || ''),
    r.headers.get('Content-Type'));
  check('正文与对象一致', (await r.text()) === VALID);
  check('带 ETag', !!r.headers.get('ETag'));
  check('带 CORS 头', !!r.headers.get('Access-Control-Allow-Origin'));

  r = await worker.fetch(req('GET', '/config.js'), env({ CONFIG_KEY: 'other/path.js' }));
  check('对象不存在时返回 404', r.status === 404, String(r.status));

  console.log('\n[3] PUT 鉴权');
  const b = fakeBucket({ key: KEY, text: VALID });
  const e = env({ CONFIG_BUCKET: b });

  r = await worker.fetch(req('PUT', '/config.js', { body: VALID }), e);
  check('无令牌 → 401', r.status === 401, String(r.status));

  r = await worker.fetch(req('PUT', '/config.js', { headers: { 'X-Editor-Token': 'wrong' }, body: VALID }), e);
  check('错误令牌 → 401', r.status === 401, String(r.status));

  r = await worker.fetch(req('PUT', '/config.js', { headers: { 'X-Editor-Token': TOKEN }, body: VALID.replace('{}', '{ b: 1 }') }), e);
  check('正确令牌 → 200', r.status === 200, String(r.status));
  const body = JSON.parse(await r.text());
  check('回包带 key / size / etag', body.key === KEY && body.size > 0 && !!body.etag, JSON.stringify(body));
  check('内容确实写入 bucket', b.store.get(KEY).indexOf('b: 1') !== -1);

  console.log('\n[4] PUT 内容校验');
  r = await worker.fetch(req('PUT', '/config.js', {
    headers: { 'X-Editor-Token': TOKEN }, body: '<html>运营商劫持页</html>'
  }), e);
  check('HTML 内容 → 400', r.status === 400, String(r.status));

  r = await worker.fetch(req('PUT', '/config.js', {
    headers: { 'X-Editor-Token': TOKEN }, body: 'window.SYSTEMS = {};</script>'
  }), e);
  check('含 </script 的内容 → 400', r.status === 400, String(r.status));

  r = await worker.fetch(req('PUT', '/config.js', {
    headers: { 'X-Editor-Token': TOKEN }, body: VALID
  }), env({ CONFIG_BUCKET: b, EDITOR_TOKEN: '' }));
  check('服务端未配令牌 → 503（不让空令牌绕过）', r.status === 503, String(r.status));

  console.log('\n[5] 路由与健康检查');
  r = await worker.fetch(req('GET', '/'), env());
  check('根路径返回说明页', r.status === 200 && /text\/html/.test(r.headers.get('Content-Type') || ''));

  r = await worker.fetch(req('GET', '/?health=1'), env());
  const health = JSON.parse(await r.text());
  check('健康检查报告 bucket 与令牌状态',
    health.bucket === true && health.tokenSet === true && health.key === KEY, JSON.stringify(health));
  check('健康检查不泄露令牌明文', JSON.stringify(health).indexOf(TOKEN) === -1);

  r = await worker.fetch(req('GET', '/?health=1'), env({ CONFIG_BUCKET: undefined }));
  const health2 = JSON.parse(await r.text());
  check('缺 bucket 时健康检查能指出问题', health2.bucket === false && !!health2.hint, JSON.stringify(health2));

  r = await worker.fetch(req('GET', '/nope'), env());
  check('未知路径 → 404', r.status === 404, String(r.status));

  r = await worker.fetch(req('DELETE', '/config.js'), env());
  check('不支持的方法 → 405', r.status === 405, String(r.status));

  r = await worker.fetch(req('GET', '/config.js'), env({ CONFIG_BUCKET: undefined }));
  check('未绑定 bucket 时 GET → 500 并说明原因',
    r.status === 500 && /CONFIG_BUCKET/.test(await r.text()));

  console.log('\n[6] 限定来源模式');
  r = await worker.fetch(req('OPTIONS', '/config.js', { headers: { Origin: 'https://evil.example.com' } }),
    env({ ALLOWED_ORIGINS: 'https://config-manager.erliujian.workers.dev' }));
  check('不在白名单的来源拿不到自己的 ACAO',
    r.headers.get('Access-Control-Allow-Origin') !== 'https://evil.example.com',
    r.headers.get('Access-Control-Allow-Origin'));
  r = await worker.fetch(req('OPTIONS', '/config.js', { headers: { Origin: 'https://config-manager.erliujian.workers.dev' } }),
    env({ ALLOWED_ORIGINS: 'https://config-manager.erliujian.workers.dev' }));
  check('白名单内来源放行',
    r.headers.get('Access-Control-Allow-Origin') === 'https://config-manager.erliujian.workers.dev',
    r.headers.get('Access-Control-Allow-Origin'));

  console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('验证脚本异常：', e); process.exit(1); });
