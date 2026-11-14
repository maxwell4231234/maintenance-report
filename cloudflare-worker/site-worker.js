/* ==========================================================================
 *  site-worker.js —— maintenance-report 站点 Worker 的入口
 *
 *  这个 Worker 有两个职责：
 *    1) 托管网页版静态资源（index.html / app.js / style.css …）
 *    2) 让 /config.remote.js 直接由 R2 提供，成为「模板读取端」
 *
 *  ⚠️ 为什么不直接拦 /config.js（历史踩坑，务必看）
 *    /config.js 是页面启动时加载的那份配置文件，里面既有外观（logo / 页脚 / 默认值），
 *    也有 remoteConfig（告诉「☁ 同步模板」去哪儿读远程模板）。
 *    一旦把 /config.js 改成 R2 直出，就形成自举死循环：
 *      R2 里那份若缺 remoteConfig 或 enabled:false  →  页面认为「同步已关闭」；
 *      R2 里那份若地址写错                        →  页面去读错误的地址。
 *    即「定义同步地址的文件，本身被同步内容覆盖」。
 *    因此远程模板放在独立路径 /config.remote.js：
 *      页面启动 → /config.js（随包发布的站点资产，完整且可信）
 *      同步按钮 → /config.remote.js（R2 最新模板，同源，无跨域）
 *    这样也符合原设计：远程只覆盖 window.SYSTEMS，不动本地外观 / 默认值。
 *
 *  两个 Worker 的分工：
 *    PUT       https://config-manager.<子域>.workers.dev/config.js        ← 编辑端（带令牌）
 *    GET       https://maintenance-report.<子域>.workers.dev/config.remote.js ← 读取端（本文件）
 *    两者读写的是同一个 R2 对象：CONFIG_KEY（默认 maintenance-report/config.js）
 *
 *  需要的绑定（Settings → Bindings）：
 *    R2 bucket   CONFIG_BUCKET   → config-server
 *    可选 CONFIG_KEY（纯文本）    → 默认 maintenance-report/config.js
 *
 *  行为约定：
 *    - R2 有对象 → 直接返回，并在末尾追加 window.__CONFIG_SOURCE__="r2"
 *      （前端据此判断「真的读到了服务器」还是「回落到了站点里的本地副本」）
 *    - R2 未绑定 / 对象不存在 / 读取异常 → 交给静态资源
 *      站点上没有 config.remote.js，于是 404 —— 前端据此提示「R2 未接通」
 *      （不再静默返回本地副本冒充成功）
 * ========================================================================== */

const DEFAULT_KEY = 'maintenance-report/config.js';

/* 远程模板的固定入口路径。改这里必须同步改 config.js 的 remoteConfig.url */
const REMOTE_PATH = '/config.remote.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();

    if (url.pathname === REMOTE_PATH && (method === 'GET' || method === 'HEAD')) {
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
          /* 对象不存在：给一个明确的 404，别让前端误以为拿到了配置 */
          return new Response(
            '/* R2 里没有 ' + key + '（对象不存在）。用编辑端保存一次即可。 */\n'
              + 'window.__CONFIG_SOURCE__="missing";',
            {
              status: 404,
              headers: {
                'Content-Type': 'text/javascript;charset=utf-8',
                'Cache-Control': 'no-store',
                'X-Config-Source': 'missing',
                'X-Config-Key': key
              }
            }
          );
        } catch (e) {
          return new Response(
            '/* 读取 R2 失败：' + String(e && e.message || e) + ' */\n'
              + 'window.__CONFIG_SOURCE__="error";',
            {
              status: 502,
              headers: {
                'Content-Type': 'text/javascript;charset=utf-8',
                'Cache-Control': 'no-store',
                'X-Config-Source': 'error'
              }
            }
          );
        }
      }

      /* 没绑定 CONFIG_BUCKET：明确报错，让 diagnose.html 一眼看出是绑定问题 */
      return new Response(
        '/* 站点 Worker 未绑定 R2：请添加 [[r2_buckets]] binding = "CONFIG_BUCKET" */\n'
          + 'window.__CONFIG_SOURCE__="no-binding";',
        {
          status: 503,
          headers: {
            'Content-Type': 'text/javascript;charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Config-Source': 'no-binding'
          }
        }
      );
    }

    /* 其余请求交给静态资产绑定（/config.js 就是这里出去的站点资产） */
    if (env && env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('ASSETS 绑定缺失：请在 wrangler.toml 里配置 [assets]', { status: 500 });
  }
};
