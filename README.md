# 维保报告生成器

本目录是**在线版**（部署到 Cloudflare Pages）；上一级目录的
`维保报告生成器-单文件版.html` 是**离线版**（双击即用）。

## 两版关系

| 版本 | 位置 | 适用场景 | 特点 |
|---|---|---|---|
| **在线版** | 本文件夹（8 个文件） | 部署 Cloudflare、多人用网址访问 | 支持 PWA / 可加到手机主屏 / 离线缓存 |
| **单文件版** | `../维保报告生成器-单文件版.html` | 双击本地打开、微信/U盘传给同事 | 单文件 87KB，零网络请求、零依赖 |

> **改完代码务必执行一次 `python3 build_single.py`**，重新生成单文件版，保证两版一致。

## 文件说明

| 文件 | 作用 | 是否需要修改 |
|---|---|---|
| `index.html` | 主程序（界面、填报、预览、打印逻辑） | 一般不用动 |
| `templates.js` | **设备模板数据**（10 个系统的检查项、材料、编号等） | 加新模板只改这个文件 |
| `build_single.py` | 生成单文件离线版的脚本 | 不用动 |
| `logo.jpg` | 页眉 logo | 换 logo 时替换此文件 |
| `manifest.json` / `sw.js` | PWA 支持（可离线、可加到手机主屏幕） | 不用动 |
| `icon-192.png` / `icon-512.png` | PWA 图标 | 不用动 |

## 部署到 Cloudflare Pages（3 步）

1. 登录 [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** → **Create** → **Pages** → **Upload assets**（直接上传资产）
2. 把本文件夹里的**全部文件**拖进去（不要拖文件夹本身，也不要拖 `build_single.py`）→ **Deploy**
3. 部署完成得到 `xxx.pages.dev` 网址。建议再进项目设置 → **Custom domains** 绑定自己的域名，国内访问更稳定

> 更新部署：重新 Upload assets 覆盖即可，Service Worker 会自动拉取新版本。

## 以后如何新增一个设备模板

只需编辑 `templates.js`，照抄一段并修改：

```js
新设备key: {
  name:"新设备系统", short:"新设备",          // 下拉框名称 / 标题前缀
  docNo:"CRML-C-TY-GC-XXX-F01", version:"01", effDate:"2022年12月28日",
  titleSuffix:"设备设施保养记录",
  tpl:{
    common:{ name:"保养类别名称",
             items:["检查项1","检查项2"],       // 每项一行，自动带（　　）括号
             materials:"工具清单，可用\n换行" }
  }
},
```

保存后刷新网页即生效（PWA 会自动更新缓存，可能需要刷新两次）。
改完记得执行 `python3 build_single.py` 同步单文件版。

## 本地打开方式

- **单文件版**：直接双击 `维保报告生成器-单文件版.html` 即可，无需服务器
- **在线版文件**：本目录内含 `templates.js` 外部引用，需起本地服务，如
  `python3 -m http.server 8000` 后访问 `http://localhost:8000`

## 使用提醒

- 导出 PDF：点"导出 PDF" → 打印面板选"另存为 PDF"，纸张 A4、边距"无"、勾选"背景图形"
- 预览：点"👁 预览"全屏查看最终效果，支持 ← → 翻页、Esc 关闭
- 照片上传时自动压缩（长边 1600px、质量 0.85），约降 80% 体积，不影响打印清晰度
- 手机端：浏览器打开网址 → 菜单选"添加到主屏幕"，即可像 App 一样全屏使用
- 草稿保存在**当前设备的浏览器**里，换设备不会同步；照片较多时建议填完尽快导出
