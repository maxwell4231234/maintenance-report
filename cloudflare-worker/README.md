# Cloudflare Worker：config.js 的 R2 读写中转

让 [`config-editor.html`](../config-editor.html) 能直接读写 R2 上的 `config.js`。
浏览器不能持有 R2 密钥，所以由这个 Worker 代持：公开的 GET 给人读，需要令牌的 PUT 给人写。

## 为什么需要它

| 现实约束 | 结论 |
|---|---|
| 浏览器里放 R2 Access Key / Secret 等于公开泄露 | 密钥只能放服务端 → 需要 Worker |
| R2 自定义域默认**不带 CORS 头** | 网页版直接 fetch 会被拦，读也得走 Worker |
| 编辑器可能用 `file://` 打开（双击即用），请求会带 `Origin: null` | 令牌不能放 `Authorization`（会触发需要凭据的预检被拦），改用 `X-Editor-Token` |

## 一条命令部署

```bash
npm i -g wrangler
wrangler login
wrangler r2 bucket create config-server   # 桶名（2026-11-14 起用这个）
wrangler secret put EDITOR_TOKEN          # 粘贴一个足够长的随机串
cd cloudflare-worker && wrangler deploy
```

部署完用浏览器打开 `https://config-manager.erliujian.workers.dev/?health=1`，返回里 `bucket` / `tokenSet`
都为 `true` 就说明绑定与令牌都就位。

## 路由

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| `GET` | `/` | 无 | 说明页，人看的；不影响读写 |
| `GET` | `/config.js` | 无 | 读对象，返回 `text/javascript` |
| `PUT` | `/config.js` | `X-Editor-Token` | 写对象，内容必须是合法 config.js |
| `GET` | `/?health=1` | 无 | 健康检查，只报绑定状态，不返回令牌 |

## 环境变量

| 变量 | 方式 | 默认 | 说明 |
|---|---|---|---|
| `CONFIG_BUCKET` | R2 绑定 | — | **必需**，bucket 绑定名 |
| `EDITOR_TOKEN` | secret | — | **必需**，写入令牌；未配置时 PUT 一律 503 |
| `CONFIG_KEY` | vars | `maintenance-report/config.js` | 对象键 |
| `ALLOWED_ORIGINS` | vars | `*` | 逗号分隔的白名单；`file://`（`Origin: null`）始终放行 |

## 写入前的校验

Worker 不会什么都往 bucket 里写：

- 内容必须**同时**包含 `window.SYSTEMS` 和 `window.APP_CONFIG`
- 不含 `</script`（否则内联进页面会提前闭合标签）
- 上限 2 MB（正常 `config.js` 约 10 KB）
- 令牌比较用定长比较，避免时序侧信道

这样运营商劫持页、Cloudflare 错误页都不会被当成模板写进去——和 App 端
`MainActivity` 的校验规则一致。

## 线上拓扑（2026-11-14 起）

**变更背景**：原来的 `config.4231234.xyz` 是 R2 桶的自定义域，该域已被删除；
随后用户决定**彻底不再使用 `4231234.xyz`**，所以任何依赖该域名的方案都作废。

**现在的拓扑**：Worker 不绑自有域名，直接用 Cloudflare 免费给的 workers.dev 地址：

```
App / 网页 / 编辑器
      │  https://config-manager.erliujian.workers.dev/maintenance-report/config.js
      ▼
  Worker（config-manager）  ← 加 CORS、校验、PUT 鉴权
      ▼
  R2 桶 config-server : maintenance-report/config.js
```

一个好处：**编辑器终于能在线读写了**。以前直连 R2 自定义域没有 CORS 头，
只能靠 `<script>` 注入读、写不了；现在 Worker 带 `Access-Control-Allow-Origin`，
`file://` 打开（`Origin: null`）也能 PUT。

代价：workers.dev 地址与旧域名不同，`config.js`、`app.js`、编辑器默认值、
`MainActivity.CONFIG_URL` 都要改，**APK 需要重新打包并覆盖安装**。

> 以后如果再买新域名，只在 `wrangler.toml` 里加一条
> `routes = [{ pattern = "config.example.com", custom_domain = true }]` 重新 deploy 即可，
> Worker 代码不用改；但 App 里的地址是硬编码的，换域名仍要重发 APK。
> 想避免这个麻烦，就把 App 端的地址改成**可配置**（目前没做）。

## 验证

```bash
node verify_worker.js      # 仓库根目录，28 项：预检 / 读取 / 鉴权 / 内容校验 / 白名单
```

用假 bucket 跑，不需要真连 Cloudflare。
