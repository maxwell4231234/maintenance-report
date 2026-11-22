# 维保报告生成器

工程运维维保报告填写与 A4 PDF 导出工具。纯前端（HTML + CSS + JS），无框架、无构建步骤；
配置是一份 JSON，模板改了不用改代码。

- 线上地址：`https://4231234.xyz/maintenance-report`
- 配置文件：`/config/config.json`
- Android：同目录 `android/`，WebView 壳，读同一份服务器配置

---

## 1. 目录结构

```
index.html            填报页（电脑 / 手机双模式）
app.js                全部逻辑：读配置、渲染、照片压缩、预览、打印、草稿、项目文件
style.css             全部样式（含 A4 打印样式）
config/config.json    ★ 唯一配置文件：外观参数 + 设备模板
config-editor.html    配置编辑器（可视化改 config.json）
server/auth.php       可选：进入配置页的密码校验（PHP，不用可删）
server/save-config.php 可选：让编辑器直接把配置写回服务器（PHP，不用可删）
logo.jpg              页眉 logo
android/              Android 工程（WebView 壳 + assets 内置兜底，构建见第 6 节）
```

---

## 2. 配置文件格式

`config/config.json`，两段：`app`（全局参数）与 `systems`（设备模板）。

```json
{
  "schema": 2,
  "app": {
    "logo": "logo.jpg",
    "logoAlt": "华润万象生活 CR MIXC LIFESTYLE",
    "footerLeft": "工程运维 · 设备设施维保",
    "defaults": { "dept": "OPP0-GC", "remark": "保养项详见保养工单" },
    "photo": { "maxEdge": 1600, "quality": 0.85 },
    "grid6Slots": 6,
    "maxExtraItems": 20,
    "storageKeys": { "mode": "wb_mode", "draft": "wb_report_draft" }
  },
  "systems": {
    "elevator": {
      "name": "电梯系统",
      "short": "电梯",
      "docNo": "CRML-C-TY-GC-008-F01",
      "version": "02",
      "effDate": "2022年12月28日",
      "titleSuffix": "电梯维保记录",
      "tpl": {
        "halfMonth": {
          "name": "半月保",
          "items": ["厅轿门\"触点\"运行状态", "抱闸间隙、制动器各销轴部位"],
          "materials": "毛刷、螺丝刀、量尺"
        }
      }
    }
  }
}
```

| 字段 | 说明 |
| --- | --- |
| `name` | 「设备系统」下拉里显示的全称 |
| `short` | 报告标题前缀，用户可改可清空 |
| `docNo` / `version` / `effDate` | 表单编号 / 版本 / 生效日期，直接印在记录表页 |
| `tpl.<key>.name` | 「保养类别」下拉里显示的名称 |
| `tpl.<key>.items` | 检查（保养）内容，一项一行，导出时自动加序号与「（　　）」 |
| `tpl.<key>.materials` | 维修（保养）材料，可含换行 |

`app` 段缺字段不会崩：`app.js` 用内置默认值逐项补齐。

---

## 3. 用配置编辑器改模板

打开 `/config-editor.html`（填报页工具栏「⚙ 配置」也是这个页面）。

能做：增删设备系统、增删保养类别、改检查项（一行一项）、改材料、改全局参数、
整段 JSON 粘贴、导入本地 config.json、下载 config.json。

三种保存路径，按你的服务器条件选：

1. **保存到服务器**（最省事）——需要部署 `server/save-config.php`，见第 4 节。
2. **下载 config.json** —— 用 SFTP / 宝塔文件管理器覆盖站点 `/config/config.json`。
3. **复制 JSON** —— 粘到你想放的地方（数据库、配置中心都行）。

编辑器会把未保存的改动存 `localStorage`，误关页面能找回。

---

## 4. 部署到阿里云 ECS（Nginx）

把仓库里除 `android/` 之外的静态文件传到站点目录，例如 `/var/www/maintenance-report`：

```
/var/www/maintenance-report/
├── index.html
├── app.js
├── style.css
├── logo.jpg
├── config-editor.html
├── config/config.json
└── server/
    ├── auth.php            # 可选：进入配置页的密码校验
    └── save-config.php     # 可选：把配置写回服务器
```

Nginx 站点配置要点：

```nginx
server {
    listen 80;
    server_name maintenance-report.4231234.xyz;
    root /var/www/maintenance-report;
    index index.html;

    # 配置文件必须不缓存，否则改了模板用户还在用旧的
    location = /config/config.json {
        add_header Cache-Control "no-store" always;
        types { } default_type application/json;
    }

    # 可选：两个 PHP 接口（没有 PHP 就删掉这段，编辑器会退化成仅下载）
    location ~ ^/server/(auth|save-config)\.php$ {
        include fastcgi_params;
        fastcgi_pass unix:/run/php/php-fpm.sock;
        fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
    }

    location / { try_files $uri $uri/ =404; }
}
```

启用「进页面输密码 + 保存直接写」的额外三步：

```bash
# 1) 设进入密码
vi /var/www/maintenance-report/server/auth.php   # 改 const PASSWORD 那一行

# 2) 让 php-fpm 的运行用户能写 config 目录
chown -R www-data:www-data /var/www/maintenance-report/config

# 3) 自检
curl https://4231234.xyz/maintenance-report/server/auth.php
# 期望 {"ok":true,"authed":false,"passwordDefault":false,...}
```

**进入密码是什么？** 不是账号密码、也不是什么平台申请的 Key，就是 `server/auth.php` 里
写死的一串字，作用是拦住别人打开配置编辑器改你的模板。当前密码是 **`13579`**：

```php
const PASSWORD = '13579';   // ← 想换密码只改这一行的引号内容
```

改完保存文件，PHP 不用重启。打开 `config-editor.html` 会先要密码，**登录一次 8 小时内有效**，
期间点「保存到服务器」直接写，不会再问第二次。想手动退出，右上角有「退出」。

如果 `PASSWORD` 被改回占位符 `CHANGE_ME_…`，或者被清成空串，登录接口会直接返回 **503 拒绝登录**
（占位符是公开的，等于没设防；空串更等于谁都能进），页面会告诉你去改哪一行。

密码只是一个入口。真正的写入保护由 `save-config.php` 检查 PHP session 实现：没登录的人
直接 `curl` 调保存接口只会拿到 401，改不了配置。

`deploy.sh` 会把 `auth.php` 原样上传，**不替换密码**——所以部署后密码仍是 `13579`。

不装 PHP 也完全不影响填报和导出 PDF。此时编辑器用内置的本地口令（`config-editor.html` 里的
`LOCAL_PASSWORD`，同样是 `13579`）挡住随手打开的人，保存按钮自动切成「⬇ 保存（下载）」。
这种模式**只防误入、防不住懂技术的人**——要真正的保护就部署 `server/auth.php`。

---

## 5. 填报页怎么用

1. 选「设备系统」→「保养类别」，自动生成 封面 / 维保记录表 / 照片页。
2. 直接点页面上的下划线填写；补充检查项点最后一行会自动新增。
3. 「＋ 六宫格」一次可选多张，按每页 6 张自动分页；照片本地压缩后再存（长边 1600、JPEG 0.85）。
4. 「👁 预览」按 A4 实际尺寸看效果，`←/→` 翻页，`Esc` 关闭。
5. 「🖨 导出 PDF」→ 打印对话框里选「另存为 PDF」，纸张 A4、边距「无」、勾选「背景图形」。
6. 填报内容自动存草稿（`localStorage`）；要长期归档或跨设备，用「📦 存项目」导出 `.json`
   （含照片），以后「📂 打开项目」接着改，不用重填。

模板改了怎么办：改 `config/config.json` → 刷新页面，或点工具栏「⟳ 重载配置」。
已填的封面、设备信息、照片都不会丢，只刷新检查项。

---

## 6. Android

```bash
cd android
gradle :app:assembleRelease          # 普通环境（Android Studio / Linux）直接构建
# 产物：app/build/outputs/apk/release/app-release.apk
```

受限/沙箱环境会拦截 `utimensat` 等「只改时间戳」的系统调用，AGP 合并资源时报
`FileSystemException: ... 不允许的操作`。这时用 `.build-helper/notime.c` 的 `LD_PRELOAD` shim：

```bash
gcc -shared -fPIC -O2 -o .build-helper/notime.so .build-helper/notime.c
LD_PRELOAD=$PWD/.build-helper/notime.so gradle :app:assembleRelease
```

- 界面固定为手机填报模式（`assets/index.html` 里固化了补丁），输出仍是 A4 模板。
- 配置读取 `https://4231234.xyz/maintenance-report/config/config.json`，优先级：
  服务器最新版 > 上次缓存（`filesDir/config.json`） > `assets/config/config.json`。
- WebView 里 `fetch('config/config.json')` 若被 file:// 拦掉，自动走 `AndroidBridge.getConfig()` 兜底。
- 菜单：同步模板 / 刷新页面 / 配置来源 / 服务器地址（可改域名，免重打包）/ 关于。
- 换域名 / 换路径：`gradle assembleRelease -PconfigUrl=https://新域名/路径/config/config.json`，
  或直接在 App 菜单「服务器地址」里改（已装机的不用重打包）。默认值写在 `android/app/build.gradle`
  顶部 `findProperty('configUrl') ?: '…'` 那一行。
- 改完网页版源文件要同步进 assets：`cp app.js style.css logo.jpg index.html android/app/src/main/assets/`
  （注意 `assets/index.html` 有 Android 专用补丁，**不能**直接用网页版覆盖，参考现有文件里的
  `wb-android-mobile` 标记），`config/config.json` 同理复制到 `assets/config/`。

---

## 7. 约定

- 版本规则：每次改 Android 就让 `versionName` +0.1、`versionCode` +1。
- 配置结构变了要同时改 `app.js` 的 `normCfg()`（默认值补齐）与编辑器里的 `EMPTY` 模板。
- `config.json` 里的 `storageKeys` 改动会让老草稿读不到，非必要不动。
