# 维保报告生成器

工程运维维保报告填写与 A4 PDF 导出工具。纯前端，无后端、无数据库。

## Android App 下载

**[下载 v1.2 APK](https://github.com/erliujian/maintenance-report/releases/download/v1.2/app-release.apk)** ·
[全部版本](https://github.com/erliujian/maintenance-report/releases)

最低 Android 8.0（API 26）。手机点开下载链接直接安装，或 `adb install -r app-release.apk`。
功能与网页版完全一致，额外支持：设备模板从服务器热更新、固定手机填报界面、系统打印导出 PDF、拍照/相册。
> 该包用 debug 密钥签名，仅供内部安装测试，正式发布需替换正式签名。详见 [`android/README.md`](android/README.md)。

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
| `config-editor.html` | **可视化编辑 `config.js`** 的单文件工具页，双击即用 | 不想手写 JS 时用 |
| `verify_config_editor.js` | 编辑器验证脚本（jsdom，44 项） | 改编辑器后跑 |
| `android/` | Android App 源码（WebView 壳 + 服务器配置热更新） | 见 `android/README.md`；APK 作为构建产物不进仓库，发到 Releases |

> 源文件结构如有增删（新增/改名 js、css），记得同步更新 `sw.js` 的 `ASSETS` 列表并升级 `CACHE` 版本号，
> 否则老用户仍会命中旧缓存。

## 可视化编辑 config.js（推荐，不用手写 JS）

`config-editor.html` 是一个**单文件、零依赖**的编辑器页面，双击直接在浏览器打开即可
（`file://` 也能用，不需要起服务器）。用来增减设备系统、保养类别、检查项，不用碰 JS 语法。

| 能做什么 | 说明 |
|---|---|
| 设备系统 | 新增 / 删除 / 上移下移 / 改标识 key、全称、标题前缀、编号、版本、生效日期、标题后缀 |
| 保养类别 | 每个系统下新增 / 删除 / 排序 / 改名；类别标识 key 可改 |
| 检查项 | 一个文本框一行一条，可从 Excel / 文档直接粘贴整列；空行自动忽略 |
| 材料 | 多行文本 |
| 全局设置 | `APP_CONFIG` 的 logo / 页脚 / 默认值 / 压缩参数 / 六宫格数 / 存储键名 |
| 导入导出 | 导入现有 `config.js`（支持注释、单引号、尾逗号）、粘贴导入、预览代码、复制、下载、重置 |

**重要：页面改的是浏览器里的数据，不会自动写回项目文件。**
编辑完必须点「**导出下载**」，把得到的 `config.js` 覆盖到项目根目录 / 服务器，才会真正生效。
浏览器会自动存草稿（`localStorage` 键 `wb_config_editor_v1`），换电脑不同步。

导出的代码与手写格式兼容：键不加引号、字符串用双引号、保留 `logo: "logo.jpg"`，
所以 `build_single.py` 的断言与 logo→base64 替换照常工作（已验证）。

### 生效流程

1. 导出下载 `config.js`，覆盖项目根目录同名文件
2. 执行 `python3 build_single.py`，重新生成单文件离线版
3. 把新 `config.js` 传到服务器（Android App 启动时自动拉取最新模板）
4. 若想在线也能用编辑器，把 `config-editor.html` 一并上传到网站、访问 `/config-editor.html` 即可。
   它是独立页面，**不必加入 `sw.js` 的 `ASSETS`**，主应用 9 个部署文件清单不变

> 安全提示：导入会求值 `config.js` 里的对象字面量，**只导入你自己可信的文件**。

验证脚本 `verify_config_editor.js`（jsdom，**44 项**）：默认数据与真实 `config.js` 一致、
可视化增删改、导入变体、导出喂给 `app.js`、真实跑 `build_single.py` 全部通过。
运行：`NODE_PATH=<jsdom 的 node_modules 路径> node verify_config_editor.js`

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
3. 部署完成得到 `xxx.pages.dev` 网址。建议再进项目设置 → **Custom domains** 绑定自己的域名，国内访问更稳定

> 更新部署：重新 Upload assets 覆盖即可，Service Worker 会自动拉取新版本。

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
