# 维保报告生成器

工程运维维保报告填写与 A4 PDF 导出工具。纯前端，无后端、无数据库。

## Android App 下载

**最新版 v1.5 用本地构建产物**：`android/app/build/outputs/apk/release/app-release.apk`
（Windows/Mac 直接拷到手机安装，或 `adb install -r app-release.apk`）。

历史版本在 [Releases](https://github.com/maxwell4231234/maintenance-report/releases)（仓库已转为**私有**，下载需登录 GitHub）。

最低 Android 8.0（API 26）。
功能与网页版完全一致，额外支持：设备模板从服务器热更新、固定手机填报界面、系统打印导出 PDF、拍照/相册。
> 该包用 debug 密钥签名，仅供内部安装测试，正式发布需替换正式签名。详见 [`android/README.md`](android/README.md)。

> **配置读、写分两个 Worker**（2026-11-14 起）：
> 读 → `https://maintenance-report.erliujian.workers.dev/config.remote.js`（站点 Worker，从 R2 直出，与页面同源）；
> 写 → `https://config-manager.erliujian.workers.dev`（编辑器带令牌写入）。
> 注意读的是 `/config.remote.js` 而不是 `/config.js`：后者是页面启动用的本体，
> 若也由 R2 覆盖会形成「定义同步地址的文件被自己覆盖」的死循环。
> 详见 [`cloudflare-worker/README.md`](cloudflare-worker/README.md)。

## 三层结构（改模板只动配置文件）

代码按职责拆成三层，**增加或修改设备模板，只需要改 `config.js` 一个文件**，
不用碰程序，也不用碰页面。

| 层 | 文件 | 职责 | 什么时候改 |
|---|---|---|---|
| **配置** | `config.js` | `window.SYSTEMS`（10 个设备系统的检查项、材料、编号）+ `window.APP_CONFIG`（logo 路径、页脚文字、默认值、压缩参数等） | **加/改设备模板、换 logo、改默认值** |
| **程序** | `app.js` | 数据模型、渲染、事件、图片压缩、预览、打印、草稿 | 加功能时才改 |
| **前端显示** | `index.html` + `style.css` | HTML 骨架、工具栏、全部样式（含 A4 打印样式） | 改界面/排版时才改 |

加载顺序固定为 `config.js → app.js`（程序依赖配置里的 `window.APP_CONFIG` 与 `window.SYSTEMS`），
见 `index.html` 底部。改配置后刷新页面即生效。

## 两版关系

| 版本 | 位置 | 适用场景 | 特点 |
|---|---|---|---|
| **在线版** | 本目录的多文件（9 个资产文件） | 部署 Cloudflare、多人用网址访问 | PWA / 可加到手机主屏 / 离线缓存 |
| **单文件版** | 本目录 `维保报告生成器-单文件版.html` | 双击本地打开、微信/U盘传给同事 | 样式/配置/程序全部内联 + logo base64，单个文件零网络请求、零依赖 |

> **改完任一源文件务必执行一次 `python3 build_single.py`**，重新生成单文件版，保证两版一致。
> 该脚本只写本目录的 `维保报告生成器-单文件版.html`，不会在别处生成文件。

## 文件说明

| 文件 | 作用 | 是否需要修改 |
|---|---|---|
| `config.js` | **唯一配置文件**：设备模板数据 + 全局可配置项 | 加新模板只改这个文件 |
| `app.js` | 程序逻辑（填报、预览、打印、草稿、照片压缩） | 一般不用动 |
| `index.html` | 页面 HTML 骨架 + 资源引用 | 一般不用动 |
| `style.css` | 全部样式，含 `@media print` / `@page` A4 打印样式 | 一般不用动 |
| `build_single.py` | 生成单文件离线版的脚本 | 不用动 |
| `logo.jpg` | 页眉 logo（1280×443） | 换 logo 时替换此文件；路径在 `config.js` 的 `logo` |
| `manifest.json` / `sw.js` | PWA 支持（可离线、可加到手机主屏幕） | 不用动 |
| `icon-192.png` / `icon-512.png` | PWA 图标 | 不用动 |
| `维保报告生成器-单文件版.html` | 构建产物，**不要手改** | 跑脚本自动生成 |
| `config-editor.html` | **可视化编辑 `config.js`** 的单文件工具页，双击即用；支持导入 / 保存到本地或 Cloudflare R2 | 不想手写 JS 时用 |
| `verify_config_editor.js` | 编辑器验证脚本（jsdom，44 项） | 改编辑器后跑 |
| `verify_r2_storage.js` | 编辑器「本地 / R2 双存储」验证脚本（jsdom + mock fetch，62 项） | 改存储逻辑后跑 |
| `verify_remote_sync.js` | 网页版「☁ 同步模板」验证脚本（jsdom，55 项） | 改同步逻辑后跑 |
| `diagnose.html` | **同步故障自查页**，单文件零依赖，逐步检查地址 / 可达性 / 实际加载 / 结构，直接给结论 | 同步不上时打开 |
| `verify_diagnose.js` | 诊断页验证脚本（jsdom，35 项）：9 类故障场景判定 + 健康检查 + 旧域名提示 | 改诊断页后跑 |
| `verify_editable_report.js` | 「可回改」验证脚本（jsdom，74 项）：自动草稿 / 项目文件存取 / 切换模板清空照片 / 批量照片 / 月份下拉 | 改这些功能后跑 |
| `verify_worker.js` | 编辑端 Worker 路由与鉴权验证（假 bucket，28 项） | 改编辑端后跑 |
| `verify_site_worker.js` | 读取端 Worker 验证（假 bucket，47 项）：R2 直出 / 回落 / 来源标记 / 部署配置 | 改读取端后跑 |
| `cloudflare-worker/` | 两个 Worker：`site-worker.js`（读取端，站点 + `/config.js` 直出 R2）、`r2-config-worker.js`（编辑端，带令牌写入）+ 两份 wrangler 配置 | 要用 R2 存储时部署 |
| `android/` | Android App 源码（WebView 壳 + 服务器配置热更新） | 见 `android/README.md`；APK 作为构建产物不进仓库，发到 Releases |

> 源文件结构如有增删（新增/改名 js、css），记得同步更新 `sw.js` 的 `ASSETS` 列表并升级 `CACHE` 版本号，
> 否则老用户仍会命中旧缓存。

## 可视化编辑 config.js（推荐，不用手写 JS）

`config-editor.html` 是一个**单文件、零依赖**的编辑器页面，双击直接在浏览器打开即可
（`file://` 也能用，不需要起服务器）。用来增减设备系统、保养类别、检查项，不用碰 JS 语法。

### 导入 / 保存都能选「本地」或「Cloudflare R2」

顶栏「**存储：本地 / R2**」决定默认去哪读写，每次导入 / 保存时还能再选一次：

| 动作 | 本地 | Cloudflare R2 |
|---|---|---|
| **导入 config.js** | 选电脑上的文件 | GET 线上对象（带时间戳参数，绕开 CDN 缓存） |
| **保存 / 导出** | 下载 `config.js` 到默认下载目录 | PUT 线上对象，App / 网页立即吃到新模板 |

把「保存」直接指向 R2，就不用再「下载 → 上传」两步，改完模板点一下线上就生效。
R2 侧需要一个 Worker 中转（浏览器不能持有 R2 密钥，且 R2 自定义域默认不带 CORS），
仓库里已经附好：[`cloudflare-worker/`](cloudflare-worker/README.md)，5 条命令部署完。

R2 配置项（存在浏览器 localStorage）：

| 字段 | 例子 | 说明 |
|---|---|---|
| Worker 地址 | `https://config-manager.erliujian.workers.dev` | **编辑端**（负责写入）。填根地址或填到 `/config.js` 都行，会自动规范。读取端是站点 Worker，不是这个 |
| 写入令牌 | `X-Editor-Token` | 与 Worker 的 `EDITOR_TOKEN` 一致；**默认不落盘**，需勾「记住令牌」 |
| 对象键 | `maintenance-report/config.js` | bucket 内的路径 |

> **只填 Worker 地址，不要填 R2 自定义域。** R2 的公开域名（含 `*.r2.dev`）默认不带
> CORS 头，网页直连会被浏览器拦掉；有些网络还会往里塞认证页 / 网关页。早期版本曾提供
> 「公开读取地址」来直连自定义域，**已移除**——留着只会让人踩坑。

> 令牌只放 `X-Editor-Token`、不放 `Authorization`：编辑器用 `file://` 打开时请求带 `Origin: null`，
> 带 `Authorization` 会触发需要凭据的预检被浏览器直接拦掉。
> 公共电脑上别勾「记住令牌」。

#### 读不到时，界面会告诉你是哪一环坏了

失败提示不再是一句含糊的「未找到 window.APP_CONFIG 赋值」，而是附带一块**取证信息**：

| 字段 | 用途 |
|---|---|
| URL | 到底请求了哪个地址 |
| 状态 | `HTTP 200` / `HTTP 401` / 未拿到响应 |
| 类型 | `text/javascript`（正常）/ `text/html`（被拦截）/ `application/json`（Worker 错误回执） |
| 长度 | 实际拿到多少个字符，`0` 就是空响应 |
| 开头 | 前 100 字预览，一眼看出是不是认证页、网关页 |
| 判断 | 按上面几条给出人话结论 |

四种情形现在分别报不同的错：空响应、HTML 拦截页、非 2xx、网络不可达（CORS / 超时）。

**注意：保存到本地是「下载」，不是直接覆盖磁盘文件。** 浏览器出于安全限制不允许网页改写
项目目录里的文件；要「一键覆盖」请用 R2。

| 能做什么 | 说明 |
|---|---|
| 设备系统 | 新增 / 删除 / 上移下移 / 改标识 key、全称、标题前缀、编号、版本、生效日期、标题后缀 |
| 保养类别 | 每个系统下新增 / 删除 / 排序 / 改名；类别标识 key 可改 |
| 检查项 | 一个文本框一行一条，可从 Excel / 文档直接粘贴整列；空行自动忽略 |
| 材料 | 多行文本 |
| 全局设置 | `APP_CONFIG` 的 logo / 页脚 / 默认值 / 压缩参数 / 六宫格数 / 存储键名 / **远程同步开关·地址·超时** |
| 导入导出 | 导入 `config.js`（本地文件 / R2 / 粘贴三选，支持注释、单引号、尾逗号）、保存（本地下载 / 写入 R2）、预览代码、复制、重置 |

**重要：页面改的是浏览器里的数据，不会自动写回项目文件。**
编辑完必须点「**保存 / 导出**」并选择目标（本地或 R2），才会真正生效。
浏览器会自动存草稿（`localStorage` 键 `wb_config_editor_v1`），换电脑不同步。

导出的代码与手写格式兼容：键不加引号、字符串用双引号、保留 `logo: "logo.jpg"`，
所以 `build_single.py` 的断言与 logo→base64 替换照常工作（已验证）。

### 生效流程

1. 点「保存 / 导出」：
   - 选 **本地** → 下载 `config.js`，覆盖项目根目录同名文件，再走 2、3 步
   - 选 **R2** → 直接写入线上，App / 网页立即吃到新模板（刷新即生效），只需补做第 2 步同步单文件版
2. 执行 `python3 build_single.py`，重新生成单文件离线版
3. 若改的是本地文件，把新 `config.js` 传到服务器 / R2（Android App 启动时自动拉取；网页版点「☁ 同步模板」可立即拉取）
4. 若想在线也能用编辑器，把 `config-editor.html` 一并上传到网站、访问 `/config-editor.html` 即可。
   它是独立页面，**不必加入 `sw.js` 的 `ASSETS`**，主应用 9 个部署文件清单不变

> 安全提示：导入会求值 `config.js` 里的对象字面量，**只导入你自己可信的文件**。

验证脚本（都是 jsdom，不需要联网）：

| 脚本 | 项数 | 覆盖 |
|---|---|---|
| `verify_config_editor.js` | 44 | 默认数据与真实 `config.js` 一致、可视化增删改、导入变体、导出喂给 `app.js`、真实跑 `build_single.py` |
| `verify_r2_storage.js` | 62 | 存储抽屉、地址规范化、令牌落盘策略、R2 导入、R2 写入的 PUT 头与正文、失败诊断（空响应 / HTML 拦截页 / 非 2xx / CORS 分别可辨）、本地下载 |
| `verify_worker.js` | 28 | Worker 预检、读取、鉴权、内容校验、健康检查、来源白名单 |
| `verify_remote_sync.js` | 45 | 网页版远程模板同步：成功同步、SYSTEMS 原地替换、数据保留、APP_CONFIG 保护、5 类兜底、单文件版 |
| `verify_single_url.js` | 16 | 服务器地址是否只有一处真源：`app.js` / Java / 单文件版 / 编辑器 / Gradle 解析全部对齐 `config.js` |

运行：`NODE_PATH=<jsdom 的 node_modules 路径> node verify_r2_storage.js`（Worker 脚本用 `node verify_worker.js`；远程同步用 `node verify_remote_sync.js`）

## 网页版从服务器同步模板（☁ 同步模板）

工具栏新增「☁ 同步模板」按钮：**点一下读取服务器上的最新 `config.js`，立刻换掉设备模板**，
不用重新部署网页、不用改本地文件、不用刷新页面。旁边的状态标签显示当前模板来源。

| 状态标签 | 含义 |
|---|---|
| `本地模板`（灰） | 刚打开页面，用的是随页面一起发布的 `config.js` |
| `正在从服务器读取模板…`（黄） | 请求中，按钮暂时禁用，防止重复点击 |
| `☁ 服务器模板（N 个系统）`（绿） | 已加载服务器模板 |
| `读取失败 / 读取超时 / 模板格式有误`（红） | 自动回落本地模板，不影响继续填报 |

### 为什么用 `<script>` 注入而不是 `fetch()`

`config.js` 本身就是 `window.SYSTEMS = {...}` 这样的赋值语句，用动态 `<script src>` 注入执行即可读取。
这条路径**不经过 CORS**，所以无论服务器（R2 自定义域 / Worker）有没有 `Access-Control-Allow-Origin` 都能读——
2026-11-14 之前服务器是 R2 自定义域，没有 CORS 头，`fetch()` 会被直接拦掉，只能这么绕。
现在虽然改由 Worker 提供（带 CORS，`fetch()` 也能读），但仍保留 `<script>` 注入：少一次预检、
与 Android App 的「执行远程 config.js」是同一套模型、老部署不动也不会坏。

URL 带 `_t=时间戳` 避免命中旧缓存，Service Worker 也会跳过跨域请求，不缓存它。

> 2026-11-14：`4231234.xyz` 整个域名弃用后，模板改为向**站点自己的 Worker** 要：
> `https://maintenance-report.erliujian.workers.dev/config.remote.js`。该 Worker 通过
> `run_worker_first` 拦截这个路径，从 R2 直出对象，所以拿到的是同源资源——没有跨域。
> 编辑仍走 `config-manager`。
>
> **为什么不是 `/config.js`**：`/config.js` 是页面启动加载的本体（外观 + 默认值 + 本段
> `remoteConfig`）。若它也由 R2 直出，而 R2 里那份缺 `remoteConfig`，页面就会报
> 「远程同步已在 config.js 中关闭」——定义地址的文件被同步内容覆盖，形成死循环。
> 现在 `/config.js` 永远来自站点资产，只有 `/config.remote.js` 来自 R2。
> 细节见 [`cloudflare-worker/README.md`](cloudflare-worker/README.md)。

**失败时状态标签会直接说原因**（鼠标悬停可看实际请求 URL）

| 提示 | 含义 | 处理 |
|---|---|---|
| `☁ 服务器模板（N 个系统）` | 成功，读的是 R2 | — |
| `R2 里还没有 config.js…` | 对象不存在（404） | 编辑器「存储 → R2」保存一次 |
| `站点 Worker 未绑定 R2（CONFIG_BUCKET）` | 绑定缺失（503） | 补 `[[r2_buckets]]` 后重新部署 |
| `站点 Worker 读取 R2 出错` | 读取异常（502） | `wrangler tail` 看日志 |
| `服务器上没有 config.remote.js（站点 Worker 未部署）` | 还是 1.7 的旧部署 | 用 `wrangler.site.toml` 重新部署 |
| `config.js 缺少 remoteConfig 配置段` | 页面加载的配置是旧版 | 重新上传 `config.js` |

成功响应末尾会追加 `window.__CONFIG_SOURCE__="r2"`，前端读不到该标记时**不会**谎报成功。

### 同步了什么、保护了什么

- **只同步 `window.SYSTEMS`**（设备系统、保养类别、检查项、材料）。本地 `window.APP_CONFIG`
  在同步结束后原样恢复，所以 logo（单文件版里是 base64）、页脚、默认值、存储键都不会被服务器改掉。
- **已填内容不丢**：封面、维保记录、补充项、照片都在 `state.cover/record/photoPages`，
  同步只重建下拉并刷新检查项文本；当前系统/类别若在新模板里仍存在就保留选择，不存在才自动清空。
- **校验与超时**：服务器配置至少要有 1 个系统，且每个系统含 `name` 和非空 `tpl`，否则判为格式错误；
  默认 8 秒超时。任一失败都回落本地模板。

### 配置项（`config.js` → `APP_CONFIG.remoteConfig`）

```js
remoteConfig: {
  enabled: true,                 // false = 关闭按钮，不发请求
  url: "https://maintenance-report.erliujian.workers.dev/config.remote.js",
  timeoutMs: 8000                // 超时后自动回落本地模板
}
```

这三个字段在 `config-editor.html` 的「全局设置」里也能直接编辑。

> **`remoteConfig.url` 是全项目唯一的服务器地址。**
> 网页版、单文件离线版、Android APK 全部跟随它 —— APK 里的地址由 `app/build.gradle`
> 在**构建时从本文件解析**并注入 `BuildConfig.CONFIG_URL`，Java 代码里不再手写；
> `app.js`、`verify_remote_sync.js`、assets 拷贝也都不再各存一份。
>
> 换服务器 = **只改这一行**，然后：
> 1. `python3 build_single.py`（单文件版）
> 2. `cp config.js app.js android/app/src/main/assets/`（APK 内的兜底配置）
> 3. 重新打包 APK
>
> 已装机的 App 还有一条逃生通道：菜单「服务器地址」可临时改（存手机本地，优先级高于编译期默认值），
> **不用重新打包**。`node verify_single_url.js` 会检查「地址是否只有一处真源」。

> 安全提示：远程 `config.js` 会被当作 JS 执行，**只填你自己可控的服务器地址**。

### 两个版本与 Android

- **在线版**：部署后直接可用；`sw.js` 缓存已升到 `wb-report-v6`，老用户刷新后自动拿到新代码。
- **单文件离线版**：按钮同样存在。联网时点一下会拉服务器模板；完全离线时 8 秒后提示超时并继续用本地模板，不影响使用。
- **Android App**：v1.2 及之前只有 Java 层的「同步模板」菜单（拦截注入，不依赖 CORS）；**v1.3 已把网页版资产同步进 `assets/`**，页面内也有「☁ 同步模板」按钮（放在「预览」前），状态标签在「导出」下，并修复了状态栏重叠、取消了「存草稿」按钮。升级 assets 时注意 `assets/index.html` 带手机版固化补丁，不能直接覆盖。

## 导出 PDF 后还想改内容（项目文件 + 自动草稿）

PDF 是只读成品，改不了。真正可以反复修改的是这份**填报数据**，所以工具栏提供了两件东西：

| 功能 | 按钮 | 说明 |
|---|---|---|
| 自动草稿 | 无（自动） | 任何输入 / 换页 / 换照片后 0.7 秒自动存到浏览器 localStorage，重开页面自动恢复。照片多到超过浏览器约 5MB 上限时会降级为「只存文字」并弹提示 |
| 项目文件 | **📦 存项目** | 下载 `维保报告_电梯_10月.json`（系统简称 + 月份自动命名），含全部文字、检查项补充、照片 base64 |
| 打开项目 | **📂 打开项目** | 选一个之前存的项目文件，现场完全恢复（含照片），改完直接再导一次 PDF |

**典型用法**：填完 → 导出 PDF → 发现要改 → 点「📦 存项目」留底 → 以后随时「📂 打开项目」→ 改 → 再导出。不用重填。

两个细节：

- 项目文件比浏览器草稿可靠：**不受 5MB 限制**，可以归档、可以发微信换设备继续改，也能当「下个月同一台设备」的底稿复用固定信息。
- 项目文件里记了模板编号（`meta.docNo`）。如果服务器模板后来改过，打开时会提示「检查项已按当前模板重新生成」——检查项始终来自模板，不随文件走。

## 其他同时做的调整

- **批量加照片**：工具栏「＋ 六宫格」「＋ 单张」都支持一次多选。六宫格每页 6 张自动分页（选 9 张 = 2 页 / 12 张 = 2 页），单张模式每张一页；会先填满已有页的空格再新建页，取消选择则不加页。
- **切换模板不再串照片**：换设备系统或保养类别会清空上一份报告的照片（已有照片时会二次确认，点取消则保持原样），封面与设备信息仍保留。
- **字体统一仿宋**：`style.css` 的 `body` 字体改为仿宋，A4 页面、打印输出、手机填报界面全部继承。Windows 命中「仿宋 / FangSong」，macOS 命中「STFangsong」，缺字体时回落宋体。
- **封面月份下拉**：标题变成「电梯维保检查记录表(10月)」，月份为下拉框（默认当前月），封面与记录表两处标题都生效；打印/预览版用静态文字，不受下拉控件影响。

## 以后如何新增一个设备模板

不想手写代码就用上面的可视化编辑器。手写方式如下——只编辑 `config.js` 里的 `window.SYSTEMS`，照抄一个现有的系统块并修改：

```js
新设备key: {
  name:"新设备系统", short:"新设备",          // 下拉框名称 / 报告标题前缀
  docNo:"CRML-C-TY-GC-XXX-F01", version:"01", effDate:"2022年12月28日",
  titleSuffix:"设备设施保养记录",
  tpl:{
    common:{ name:"保养类别名称",
             items:["检查项1","检查项2"],       // 每项一行，输出时自动带（　　）
             materials:"工具清单，可用\n换行" }
  }
},
```

保存后刷新网页即生效（PWA 会自动更新缓存，可能需要刷新两次）。
改完记得执行 `python3 build_single.py` 同步单文件版。

`APP_CONFIG` 里还能改：logo 路径与 alt、页脚文字、默认存档部门/备注、照片压缩参数、
六宫格格子数、补充项上限、localStorage 键名。所有默认值与拆分前完全一致。

## 部署到 Cloudflare Pages（3 步）

1. 登录 [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** → **Create** → **Pages** → **Upload assets**
2. 只上传以下 **9 个文件**（不要拖文件夹本身，也不要上传 `build_single.py`、`README.md`、单文件版 HTML）：
   `index.html`、`style.css`、`config.js`、`app.js`、`logo.jpg`、`manifest.json`、`sw.js`、`icon-192.png`、`icon-512.png`
   可选再加 `diagnose.html`（同步故障自查页，独立零依赖，见下）
3. 部署完成得到 `xxx.pages.dev` 网址。建议再进项目设置 → **Custom domains** 绑定自己的域名，国内访问更稳定

> 更新部署：重新 Upload assets 覆盖即可，Service Worker 会自动拉取新版本。

## 「☁ 同步模板」不生效怎么查

先分清三种失败，对症处理：

| 状态标签 | 含义 | 处理 |
|---|---|---|
| `本地模板 · 地址已过期` | 本站 `config.js` 里的地址是已弃用域名 | 重新上传最新 `config.js`（+`app.js`） |
| `读取超时（8s）` | 请求发出但服务器没响应 | 换网络试，或确认 Worker 是否可达 |
| `服务器不可达` | 请求直接失败（DNS / 404 / 被拦） | 打开 `diagnose.html` 看具体是哪一步 |
| `服务器模板结构不完整` | 能读到，但缺 `name` / `tpl` | 用编辑器检查后重新保存到 R2 |

**自助诊断**：把 `diagnose.html` 上传到站点（或本地起服务），访问 `/diagnose.html`，它会依次检查
「本站 config.js 里的地址 → 直接请求该地址 → 用 `<script>` 实际加载 → 结构校验」，并直接给出结论。
底部「手动测试其它地址」可以贴任意地址验证，不依赖当前页面的配置。

另外，鼠标悬停状态标签能看到**实际请求的完整 URL**；浏览器控制台也会打印失败原因。


## 本地打开方式

- **单文件版**：直接双击 `维保报告生成器-单文件版.html` 即可，无需服务器
- **在线版文件**：含 `style.css` / `config.js` / `app.js` 外部引用，需起本地服务，如
  `python3 -m http.server 8000` 后访问 `http://localhost:8000`

## 使用提醒

- 导出 PDF：点"导出 PDF" → 打印面板选"另存为 PDF"，纸张 A4、边距"无"、勾选"背景图形"
- 预览：点"👁 预览"全屏查看最终效果，支持 ← → 翻页、Esc 关闭
- 照片上传时自动压缩（长边 1600px、质量 0.85），约降 80% 体积，不影响打印清晰度
- 手机端：浏览器打开网址 → 菜单选"添加到主屏幕"，即可像 App 一样全屏使用
- 草稿保存在**当前设备的浏览器**里，换设备不会同步；照片较多时建议填完尽快导出
