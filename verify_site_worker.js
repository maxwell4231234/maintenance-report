/* 验证 cloudflare-worker/site-worker.js（站点读取端）：
 *   1) 部署配置：run_worker_first 必须包含 /config.js，否则资产优先会吃掉请求
 *   2) R2 有对象 → 直出 JS + X-Config-Source: r2 + __CONFIG_SOURCE__ 标记
 *   3) HEAD / 无绑定 / 无对象 / 读异常 → 一律回落静态资产，页面不白屏
 *   4) 追加的来源标记不破坏原配置的解析
 * 运行：node verify_site_worker.js
 */
const fs = require('fs');
const path = require('path');

const SRC = fs.readFileSync(path.join(__dirname, 'cloudflare-worker', 'site-worker.js'), 'utf8')
  .replace(/^export default /m, 'module.exports = ');
const TOML = fs.readFileSync(path.join(__dirname, 'cloudflare-worker', 'wrangler.site.toml'), 'utf8');
const ASSETS_IGNORE = fs.readFileSync(path.join(__dirname, '.assetsignore'), 'utf8');
const REAL_CFG = fs.readFileSync(path.join(__dirname, 'config.js'), 'utf8');

const mod = { exports: {} };
new Function('module', 'exports', SRC)(mod, mod.exports);
const worker = mod.exports;

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (detail ? '  → ' + detail : '')); }
}

function fakeBucket(text, opts) {
  opts = opts || {};
  return {
    async get(key) {
      if (opts.throw) throw new Error('R2 down');
      if (text === null) return null;
      return { text: async () => text, httpEtag: '"e1"', uploaded: new Date('2026-11-14T12:00:00Z'), key };
    }
  };
}
function fakeAssets(tag) {
  return {
    async fetch(req) {
      return new Response('ASSETS:' + (tag || 'fallback') + ':' + new URL(req.url).pathname, { status: 200 });
    }
  };
}
function req(pathname, method) {
  return new Request('https://maintenance-report.erliujian.workers.dev' + pathname, { method: method || 'GET' });
}

(async function () {
  console.log('\n[1] 部署配置');
  check('wrangler.site.toml 存在并指向 site-worker.js', /main\s*=\s*"site-worker\.js"/.test(TOML));
  check('run_worker_first 包含 /config.js（否则资产优先，读不到 R2）',
    /run_worker_first\s*=\s*\[[^\]]*"\/config\.js"/.test(TOML));
  check('绑定了 CONFIG_BUCKET → config-server',
    /binding\s*=\s*"CONFIG_BUCKET"/.test(TOML) && /bucket_name\s*=\s*"config-server"/.test(TOML));
  check('ASSETS 绑定存在', /binding\s*=\s*"ASSETS"/.test(TOML));
  check('CONFIG_KEY 与编辑端一致（maintenance-report/config.js）',
    /CONFIG_KEY\s*=\s*"maintenance-report\/config\.js"/.test(TOML));
  check('.assetsignore 排除 android/ 与源码脚本',
    /android\//.test(ASSETS_IGNORE) && /verify_\*\.js/.test(ASSETS_IGNORE));

  console.log('\n[2] R2 有对象 → 直出');
  {
    const env = { CONFIG_BUCKET: fakeBucket(REAL_CFG), ASSETS: fakeAssets() };
    const res = await worker.fetch(req('/config.js'), env);
    const body = await res.text();
    check('状态 200', res.status === 200, String(res.status));
    check('Content-Type 是 JS', /text\/javascript/.test(res.headers.get('Content-Type') || ''),
      res.headers.get('Content-Type'));
    check('带 X-Config-Source: r2', res.headers.get('X-Config-Source') === 'r2');
    check('带 X-Config-Key', res.headers.get('X-Config-Key') === 'maintenance-report/config.js',
      res.headers.get('X-Config-Key'));
    check('带 no-store（避免拿旧模板）', /no-store/.test(res.headers.get('Cache-Control') || ''));
    check('内容里追加了 __CONFIG_SOURCE__ 标记', body.indexOf('window.__CONFIG_SOURCE__="r2"') !== -1);
    check('保留了原配置内容', body.indexOf('window.SYSTEMS') !== -1 && body.indexOf('remoteConfig') !== -1);

    /* 标记不能破坏解析 */
    const w = {};
    new Function('window', body)(w);
    check('拼接后仍是合法 JS 且 SYSTEMS 可读', !!w.SYSTEMS && Object.keys(w.SYSTEMS).length >= 10,
      w.SYSTEMS ? Object.keys(w.SYSTEMS).length + ' 个' : 'SYSTEMS 缺失');
    check('拼接后 APP_CONFIG 仍可读', !!w.APP_CONFIG && !!w.APP_CONFIG.remoteConfig);
  }

  console.log('\n[3] 回落静态资产');
  {
    const env = { CONFIG_BUCKET: fakeBucket(null), ASSETS: fakeAssets('noobj') };
    const res = await worker.fetch(req('/config.js'), env);
    const body = await res.text();
    check('R2 无对象 → 回落 ASSETS', body.indexOf('ASSETS:noobj') !== -1, body.slice(0, 40));
    check('回落时没有 r2 标记头', res.headers.get('X-Config-Source') === null);
  }
  {
    const env = { ASSETS: fakeAssets('nobind') };
    const body = await (await worker.fetch(req('/config.js'), env)).text();
    check('未绑定 CONFIG_BUCKET → 回落 ASSETS', body.indexOf('ASSETS:nobind') !== -1, body.slice(0, 40));
  }
  {
    const env = { CONFIG_BUCKET: fakeBucket(null, { throw: true }), ASSETS: fakeAssets('err') };
    const body = await (await worker.fetch(req('/config.js'), env)).text();
    check('R2 抛异常 → 回落 ASSETS 而不是 500', body.indexOf('ASSETS:err') !== -1, body.slice(0, 40));
  }
  {
    const env = { CONFIG_BUCKET: fakeBucket(REAL_CFG), ASSETS: fakeAssets() };
    const res = await worker.fetch(req('/config.js', 'HEAD'), env);
    check('HEAD 不返回 body', (await res.text()) === '');
    check('HEAD 仍带 R2 标记头', res.headers.get('X-Config-Source') === 'r2');
  }

  console.log('\n[4] 其它路径');
  {
    const env = { CONFIG_BUCKET: fakeBucket(REAL_CFG), ASSETS: fakeAssets('static') };
    for (const p of ['/', '/app.js', '/style.css', '/diagnose.html']) {
      const body = await (await worker.fetch(req(p), env)).text();
      check('GET ' + p + ' → 交给 ASSETS', body.indexOf('ASSETS:static') !== -1, body.slice(0, 30));
    }
    const res = await worker.fetch(req('/config.js', 'PUT'), env);
    const body = await res.text();
    check('PUT /config.js → 不拦（交给 ASSETS）', body.indexOf('ASSETS:static') !== -1, body.slice(0, 30));
  }

  console.log('\n[5] 缺 ASSETS 绑定');
  {
    const res = await worker.fetch(req('/index.html'), { CONFIG_BUCKET: fakeBucket(null) });
    check('没有 ASSETS 绑定时返回 500 并给出提示', res.status === 500, String(res.status));
    check('提示文案指明 wrangler.toml', (await res.text()).indexOf('wrangler.toml') !== -1);
  }

  console.log('\n[6] CONFIG_KEY 可覆盖');
  {
    const env = { CONFIG_BUCKET: fakeBucket(REAL_CFG), ASSETS: fakeAssets(), CONFIG_KEY: '/custom/other.js' };
    const res = await worker.fetch(req('/config.js'), env);
    check('自定义 CONFIG_KEY 生效（去前导斜杠）',
      res.headers.get('X-Config-Key') === 'custom/other.js', res.headers.get('X-Config-Key'));
  }
  {
    const env = { CONFIG_BUCKET: fakeBucket(REAL_CFG), ASSETS: fakeAssets(), CONFIG_KEY: '   ' };
    const res = await worker.fetch(req('/config.js'), env);
    check('CONFIG_KEY 为空白 → 用默认键',
      res.headers.get('X-Config-Key') === 'maintenance-report/config.js', res.headers.get('X-Config-Key'));
  }

  console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
})();
