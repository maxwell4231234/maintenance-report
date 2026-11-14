/* ==========================================================================
 *  site-worker.js —— maintenance-report 站点 Worker 的入口
 *
 *  这个 Worker 有两个职责：
 *    1) 托管网页版静态资源（index.html / app.js / style.css …）
 *    2) 让 /config.js 直接由 R2 提供，成为「模板读取端」
 *
 *  为什么不让页面跨域去读 config-manager？
 *    - 同源请求没有 CORS / CSP / CORP 的任何不确定性，最稳
 *    - 页面首次加载的 <script src="config.js"> 拿到的就是 R2 里的最新模板，
 *      不存在「站点上那份 config.js 过时了」这类问题
 *
 *  两个 Worker 的分工：
 *    POST/PUT  https://config-manager.<子域>.workers.dev/config.js   ← 编辑端（带令牌）
 *    GET       https://maintenance-report.<子域>.workers.dev/config.js ← 读取端（本文件）
 *    两者读写的是同一个 R2 对象：CONFIG_KEY（默认 maintenance-report/config.js）
 *
 *  需要的绑定（Settings → Bindings）：
 *    R2 bucket   CONFIG_BUCKET   → config-server
 *    可选 CONFIG_KEY（纯文本）    → 默认 maintenance-report/config.js
 *
 *  行为约定：
 *    - R2 有对象 → 直接返回，并在末尾追加 window.__CONFIG_SOURCE__="r2"
 *      （前端据此判断「真的读到了服务器」还是「回落到了站点里的本地副本」）
 *    - R2 未绑定 / 对象不存在 / 读取异常 → 交给静态资源，返回站点自带的 config.js
 *      这样 Worker 配置不完整时页面不会白屏，只是拿不到最新模板
 * ========================================================================== */

const DEFAULT_KEY = 'maintenance-report/config.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();

    if (url.pathname === '/config.js' && (method === 'GET' || method === 'HEAD')) {
      const bucket = env && env.CONFIG_BUCKET;
      const key = String((env && env.CONFIG_KEY) || '').trim().replace(/^\/+/, '') || DEFAULT_KEY;

      if (bucket) {
        try {
          const obj = await bucket.get(key);
          if (obj) {
            const text = await obj.text();
            /* 追加来源标记：前端读到它就是「服务器模板」，读不到就是「本地副本」。
             * 前面补 \n; 防止上游文件末尾没有分号时拼接出语法错误。 */
            const body = method === 'HEAD' ? null
              : text + '\n;window.__CONFIG_SOURCE__="r2";window.__CONFIG_ETAG__='
                + JSON.stringify(obj.httpEtag || '') + ';';

            return new Response(body, {
              status: 200,
              headers: {
                'Content-Type': 'text/javascript;charset=utf-8',
                'Cache-Control': 'no-store',
                'X-Config-Source': 'r2',
                'X-Config-Key': key,
                ...(obj.httpEtag ? { ETag: obj.httpEtag } : {}),
                ...(obj.uploaded ? { 'Last-Modified': obj.uploaded.toUTCString() } : {})
              }
            });
          }
        } catch (e) {
          /* 读失败就落回静态资源，不让页面挂掉 */
        }
      }
    }

    /* 其余请求（含 /config.js 的回落）交给静态资产绑定 */
    if (env && env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('ASSETS 绑定缺失：请在 wrangler.toml 里配置 [assets]', { status: 500 });
  }
};
