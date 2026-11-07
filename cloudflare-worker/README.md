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
wrangler r2 bucket create maintenance-configs
wrangler secret put EDITOR_TOKEN          # 粘贴一个足够长的随机串
cd cloudflare-worker && wrangler deploy
```

部署完用浏览器打开 Worker 域名，首页会直接显示 **R2 绑定 / 写入令牌** 是否就位。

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

## 和现有域名怎么共存

现在 App 拉的是 `https://config.4231234.xyz/maintenance-report/config.js`，这个域名已经能正常返回配置（**没有 CORS 头**，所以只有 App 能拉，网页读不到）。

按目标选择：

| 你想要 | 做法 |
|---|---|
| 只让**编辑器**能读写，App 保持现状 | Worker 绑一个新子域（如 `editor.4231234.xyz`），编辑器「Worker 地址」填它；`config.4231234.xyz` 不动 |
| 让**编辑器和 App 都吃 Worker** | 把 `config.4231234.xyz/*` 路由给 Worker（`wrangler.toml` 里 `routes` 已注释好），并在 R2 对象上加 CORS 规则允许网页域，或直接让编辑器把「公开读取地址」留空走 Worker |

## 验证

```bash
node verify_worker.js      # 仓库根目录，28 项：预检 / 读取 / 鉴权 / 内容校验 / 白名单
```

用假 bucket 跑，不需要真连 Cloudflare。
