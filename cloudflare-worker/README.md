# Cloudflare Worker：config.js 的读取端与编辑端

R2 里存一份 `config.js`（对象键 `maintenance-report/config.js`），由**两个 Worker** 分工：

| Worker | 地址 | 职责 | 代码 |
|---|---|---|---|
| **读取端** | `maintenance-report.<子域>.workers.dev` | 同时托管网页，并让 `/config.js` 由 R2 直出 | `site-worker.js` |
| **编辑端** | `config-manager.<子域>.workers.dev` | 给编辑器提供带令牌的写入（`PUT`），也支持公开读 | `r2-config-worker.js` |

```
浏览器 / App
   │  GET  https://maintenance-report…/config.js      ← 同源，无 CORS 问题
   ▼
站点 Worker（site-worker.js）  run_worker_first=["/config.js"]
   │  R2 get("maintenance-report/config.js")
   ▼
R2 桶 config-server
   ▲
   │  PUT（X-Editor-Token）
编辑器 config-editor.html  →  https://config-manager…/config.js
```

**为什么读取走站点 Worker 而不是让页面跨域读 config-manager**
同源请求没有任何 CORS / CSP / CORP 的不确定性；而且页面首次加载的
`<script src="config.js">` 拿到的就是 R2 里的最新模板，不存在「站点上那份 `config.js` 过期了」
这类问题——这正是之前「同步一直失败」的根源。

## 部署

### 1. 读取端（站点 Worker）

```bash
cd cloudflare-worker
npx wrangler deploy --config wrangler.site.toml
```

`wrangler.site.toml` 里已经把三件事配好：

- `[assets] directory = ".."`：仓库根就是站点目录，靠 `.assetsignore` 过滤源码
- `run_worker_first = ["/config.js"]`：**这一行不能少**。Worker 静态资产默认「资产优先」，
  命中静态文件就不执行 Worker；不配的话 `/config.js` 永远返回站点里那份本地副本
- `[[r2_buckets]] CONFIG_BUCKET = config-server`：读取端要能访问 R2

部署后自检：

```bash
curl -sI "https://maintenance-report.erliujian.workers.dev/config.js" | grep -i x-config-source
# 期望：x-config-source: r2
```

有这一行 = 真的从 R2 读到了；没有 = 回落到了站点里的本地副本。

### 2. 编辑端（config-manager）

```bash
npx wrangler r2 bucket create config-server   # 已有则跳过
npx wrangler secret put EDITOR_TOKEN          # 粘贴一个足够长的随机串
npx wrangler deploy                           # 用默认的 wrangler.toml
```

```bash
curl "https://config-manager.erliujian.workers.dev/?health=1"
# 期望：{"ok":true,"bucket":true,"tokenSet":true,"key":"maintenance-report/config.js"}
```

## 路由

### 读取端 `site-worker.js`

| 方法 | 路径 | 行为 |
|---|---|---|
| `GET` / `HEAD` | `/config.js` | 从 R2 读对象并返回 `text/javascript`，末尾追加 `window.__CONFIG_SOURCE__="r2"` |
| 其它 | 任意 | 交给静态资产（页面、样式、脚本） |

R2 没绑定 / 对象不存在 / 读异常 → **一律回落静态资产**，页面不会白屏，前端会根据缺少
`__CONFIG_SOURCE__` 标记提示「站点本地副本 · R2 未接通」。

### 编辑端 `r2-config-worker.js`

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| `GET` | `/` | 无 | 说明页，人看的；不影响读写 |
| `GET` | `/config.js` 或 `/maintenance-report/config.js` | 无 | 读对象，返回 `text/javascript` |
| `PUT` | `/config.js` | `X-Editor-Token` | 写对象，内容必须是合法 config.js |
| `GET` | `/?health=1` | 无 | 健康检查，只报绑定状态，不返回令牌 |

## 环境变量

| 变量 | 方式 | 默认 | 说明 |
|---|---|---|---|
| `CONFIG_BUCKET` | R2 绑定 | — | **两端都需要**，bucket 绑定名 |
| `EDITOR_TOKEN` | secret | — | 仅编辑端需要；未配置时 PUT 一律 503 |
| `CONFIG_KEY` | vars | `maintenance-report/config.js` | 对象键，两端必须一致 |
| `ALLOWED_ORIGINS` | vars | `*` | 仅编辑端；逗号分隔白名单，`file://`（`Origin: null`）始终放行 |

## 写入前的校验

编辑端不会什么都往 bucket 里写：

- 内容必须**同时**包含 `window.SYSTEMS` 和 `window.APP_CONFIG`
- 不含 `</script`（否则内联进页面会提前闭合标签）
- 上限 2 MB（正常 `config.js` 约 10 KB）
- 令牌比较用定长比较，避免时序侧信道

这样运营商劫持页、Cloudflare 错误页都不会被当成模板写进去——和 App 端
`MainActivity` 的校验规则一致。

## 为什么不用 R2 自定义域 / r2.dev

| 方案 | 能否匿名读 | 能否写 | 问题 |
|---|---|---|---|
| R2 自定义域（原 `config.4231234.xyz`） | 能 | 不能 | 域名已弃用；且不带 CORS |
| `pub-xxx.r2.dev` | 能 | 不能 | 有频率限制，不带 CORS |
| `*.r2.cloudflarestorage.com` | **不能** | 能（需 SigV4） | 是 S3 API 端点，匿名请求返回 `400 InvalidArgument/Authorization` |
| Worker（当前方案） | 能 | 能 | 无 |

## 验证

```bash
node verify_worker.js        # 编辑端 28 项：预检 / 读取 / 鉴权 / 内容校验 / 白名单
node verify_site_worker.js   # 读取端 30 项：R2 直出 / 回落 / 标记不破坏解析 / 配置校验
```

都用假 bucket 跑，不需要真连 Cloudflare。
