/* ==========================================================================
 *  r2-config-worker.js —— config.js 的 R2 读写中转
 *
 *  作用：让「维保模板可视化编辑器」(config-editor.html) 能直接读写 R2 上的
 *        config.js：浏览器不能持有 R2 密钥，由本 Worker 代持。
 *
 *  路由（默认，可用环境变量覆盖）：
 *    GET  /                简单说明页（浏览器直接打开看到，不影响读写）
 *    GET  /config.js       读对象 → 返回 JS 文本（公开，供 App / 网页 / 编辑器）
 *    PUT  /config.js       写对象（需 X-Editor-Token，内容必须是合法 config.js）
 *    GET  /?health=1       健康检查，返回绑定与配置检查结果（不泄露令牌）
 *
 *  绑定（wrangler.toml / 控制台 Settings → Bindings）：
 *    R2 bucket    变量名 CONFIG_BUCKET
 *    Plain text   CONFIG_KEY      对象键，默认 maintenance-report/config.js
 *    Secret       EDITOR_TOKEN    写入令牌，务必用 secret 方式，不要写进代码
 *    Plain text   ALLOWED_ORIGINS 允许的来源，逗号分隔，默认 *
 *
 *  部署：
 *    npm i -g wrangler && wrangler login
 *    wrangler r2 bucket create config-server
 *    wrangler secret put EDITOR_TOKEN
 *    cd cloudflare-worker && wrangler deploy
 *    # wrangler.toml 里已把 config.4231234.xyz 作为 custom_domain 绑到本 Worker，
 *    # 部署即在 Cloudflare 侧建好 DNS + 路由，取代原先的 R2 自定义域。
 *
 *  注意 GET /maintenance-report/config.js 与 GET /config.js 等价（都指向 CONFIG_KEY），
 *  所以 App 沿用的旧地址 https://config.4231234.xyz/maintenance-report/config.js 无需改动。
 *
 *  为什么写令牌放 X-Editor-Token 而不是 Authorization：
 *    编辑器可能用 file:// 打开，此时请求带 Origin: null；带 Authorization 头会
 *    触发需要「允许凭据」的预检，被浏览器的安全策略直接拦掉。自定义头只要求
 *    普通的 「Access-Control-Allow-Headers: *」，file:// 下也能通过。
 * ========================================================================== */

const DEFAULT_KEY = 'maintenance-report/config.js';
const MAX_BYTES = 2 * 1024 * 1024; // config.js 正常 10KB 左右，2MB 足够防误写

function corsHeaders(env, request) {
  const allow = String((env && env.ALLOWED_ORIGINS) || '*').trim();
  const origin = request.headers.get('Origin') || '';
  let acao = '*';
  if (allow !== '*') {
    const list = allow.split(',').map(s => s.trim()).filter(Boolean);
    // file:// 页面发的是 Origin: null，允许它（本地编辑器要能用）
    acao = (list.includes(origin) || origin === 'null') ? (origin || 'null') : list[0] || 'null';
  }
  return {
    'Access-Control-Allow-Origin': acao,
    'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Editor-Token',
    'Access-Control-Max-Age': '86400',
    'Access-Control-Expose-Headers': 'ETag, X-Config-Written-At',
    Vary: 'Origin'
  };
}

function withCors(env, request, body, init) {
  const h = new Headers(init && init.headers ? init.headers : {});
  const c = corsHeaders(env, request);
  Object.keys(c).forEach(k => h.set(k, c[k]));
  return new Response(body, Object.assign({}, init, { headers: h }));
}

function json(env, request, status, obj) {
  return withCors(env, request, JSON.stringify(obj), {
    status: status,
    headers: { 'Content-Type': 'application/json;charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

/* 防止把 HTML 错误页 / 劫持页写进配置对象：内容必须是含两个赋值的 JS */
function looksLikeConfig(text) {
  return typeof text === 'string'
    && text.indexOf('window.SYSTEMS') !== -1
    && text.indexOf('window.APP_CONFIG') !== -1
    && text.toLowerCase().indexOf('</script') === -1;
}

function objectKey(env) {
  const k = String((env && env.CONFIG_KEY) || '').trim().replace(/^\/+/, '');
  return k || DEFAULT_KEY;
}

function landingPage(bucketBound, tokenSet) {
  const ok = bucketBound && tokenSet;
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>config.js 存储服务</title>
<style>body{margin:0;padding:32px 20px;background:#f5f6f8;color:#1f2329;
font:14px/1.75 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
.c{max-width:640px;margin:0 auto;background:#fff;border:1px solid #dfe1e6;border-radius:12px;padding:22px 24px}
h1{margin:0 0 6px;font-size:18px}p{margin:0 0 10px;color:#4a4f57}
code{font-family:ui-monospace,Consolas,monospace;background:#f1f3f5;padding:1px 6px;border-radius:4px}
.ok{color:#1e8e3e}.bad{color:#d93025}
table{border-collapse:collapse;margin:12px 0;width:100%;font-size:13px}
td{padding:6px 10px;border-bottom:1px solid #eee}td:first-child{color:#6b7280;white-space:nowrap}</style>
<div class=c><h1>config.js 存储服务</h1>
<p>这是维保模板的 R2 读写中转，仅用于 <code>config.js</code>。不要直接在浏览器里改它。</p>
<table>
<tr><td>R2 绑定</td><td class="${bucketBound ? 'ok' : 'bad'}">${bucketBound ? '已绑定 CONFIG_BUCKET' : '缺少 CONFIG_BUCKET 绑定'}</td></tr>
<tr><td>写入令牌</td><td class="${tokenSet ? 'ok' : 'bad'}">${tokenSet ? '已配置 EDITOR_TOKEN' : '未配置 EDITOR_TOKEN（PUT 会被拒绝）'}</td></tr>
</table>
<p>在编辑器里把「存储 → Worker 地址」填成当前域名即可。</p>
</div></html>`;
  return html;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    const bucket = env && env.CONFIG_BUCKET;
    const token = String((env && env.EDITOR_TOKEN) || '');

    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env, request) });
    }

    // 健康检查：不返回任何密钥内容，只看绑定是否就位
    if (method === 'GET' && url.searchParams.get('health') === '1') {
      return json(env, request, 200, {
        ok: !!bucket,
        bucket: !!bucket,
        tokenSet: !!token,
        key: objectKey(env),
        hint: bucket ? undefined : '在 Worker 设置里绑定 R2 bucket，变量名 CONFIG_BUCKET'
      });
    }

    const key = objectKey(env);
    const isConfigPath = url.pathname === '/config.js' || url.pathname === '/' + key.replace(/^\/+/, '');

    if (!isConfigPath) {
      if (method === 'GET' && (url.pathname === '/' || url.pathname === '')) {
        return withCors(env, request, landingPage(!!bucket, !!token), {
          status: 200,
          headers: {
            'Content-Type': 'text/html;charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff'
          }
        });
      }
      return json(env, request, 404, { error: 'not found', expect: '/config.js' });
    }

    if (!bucket) {
      return json(env, request, 500, { error: 'CONFIG_BUCKET 未绑定：在 Worker 设置里添加 R2 bucket 绑定' });
    }

    /* ---------------- GET：公开读 ---------------- */
    if (method === 'GET' || method === 'HEAD') {
      const obj = await bucket.get(key);
      if (!obj) {
        return json(env, request, 404, { error: '对象不存在', key: key });
      }
      const text = await obj.text();
      const h = {
        'Content-Type': 'text/javascript;charset=utf-8',
        // 编辑器会带 ?t= 时间戳，带参数时才能拿到新内容；不带参数给 5 分钟短缓存
        'Cache-Control': 'public, max-age=300, must-revalidate',
        'X-Config-Key': key,
        'X-Content-Type-Options': 'nosniff',
        'Access-Control-Expose-Headers': 'ETag, X-Config-Key'
      };
      if (obj.httpEtag) h.ETag = obj.httpEtag;
      if (obj.uploaded) h['Last-Modified'] = obj.uploaded.toUTCString();
      return withCors(env, request, method === 'HEAD' ? null : text, { status: 200, headers: h });
    }

    /* ---------------- PUT：凭令牌写入 ---------------- */
    if (method === 'PUT') {
      if (!token) {
        return json(env, request, 503, { error: '服务端未配置 EDITOR_TOKEN，拒绝写入' });
      }
      const got = request.headers.get('X-Editor-Token') || '';
      // 定长比较，避免通过响应时间猜令牌
      if (got.length !== token.length || !timingSafeEqual(got, token)) {
        return json(env, request, 401, { error: 'unauthorized：X-Editor-Token 不匹配' });
      }

      const len = Number(request.headers.get('Content-Length') || '0');
      if (len > MAX_BYTES) {
        return json(env, request, 413, { error: '内容过大', limit: MAX_BYTES });
      }

      let text;
      try {
        text = await request.text();
      } catch (e) {
        return json(env, request, 400, { error: '读取请求正文失败' });
      }
      if (text.length > MAX_BYTES) {
        return json(env, request, 413, { error: '内容过大', limit: MAX_BYTES });
      }
      if (!looksLikeConfig(text)) {
        return json(env, request, 400, {
          error: '内容不像有效 config.js（必须同时包含 window.SYSTEMS 与 window.APP_CONFIG，且不含 </script）'
        });
      }

      const put = await bucket.put(key, text, {
        httpMetadata: {
          contentType: 'text/javascript;charset=utf-8',
          cacheControl: 'public, max-age=300, must-revalidate'
        }
      });

      return json(env, request, 200, {
        ok: true,
        key: key,
        size: text.length,
        etag: (put && put.httpEtag) ? put.httpEtag.replace(/"/g, '') : undefined,
        writtenAt: new Date().toISOString()
      });
    }

    return json(env, request, 405, { error: 'method not allowed', allow: 'GET, PUT, OPTIONS' });
  }
};

/* 定长字符串比较（不依赖 crypto，够用且无副作用） */
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
