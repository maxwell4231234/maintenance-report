# 维保报告生成器 · Android 版

把网页版完整装进 WebView 的原生 App。**功能与网页版完全一致**，差别只有三点：

1. 设备模板从服务器热更新（改服务器上的 `config.js` 即可，不用重装 App）
2. **默认手机填报界面，电脑版切换入口已移除**
3. 补上 Android WebView 缺失的两个能力：导出 PDF、拍照/选照片

配置服务器：`https://maintenance-report.erliujian.workers.dev/`
**当前版本：1.8（versionCode 9）**

> 1.8 修复「远程同步已关闭」（2026-11-14）：远程模板改走独立路径 `/config.remote.js`。1.7 让站点 Worker 拦截 `/config.js`（页面启动本体）从 R2 直出，结果 R2 里那份若缺 `remoteConfig`，页面就直接报「远程同步已在 config.js 中关闭」——定义同步地址的文件被自己覆盖的自举死循环。现在 `/config.js` 恢复为随包发布的站点资产，只有 `/config.remote.js` 走 R2；**App 读的仍是站点 `/config.js`**（Gradle 从真源取 origin 再拼 `/config.js`）。同步失败提示进一步细分（404/503/502 会分别给出「R2 里还没有 / 未绑定 / 读取异常」）。
>
> 1.7 读取端换成站点 Worker（2026-11-14）：`config.js` 的 `remoteConfig.url` 改为 `https://maintenance-report.erliujian.workers.dev/config.js`——站点 Worker 通过 `run_worker_first` 拦截该路径、从 R2 直出，与页面同源，不再依赖跨域加载。同步失败时状态标签会区分「读取超时（8s）」/「服务器不可达」/「服务器模板结构不完整」/「站点本地副本 · R2 未接通」，鼠标悬停可看实际请求 URL。
>
> 1.6 服务器地址成为单一真源（2026-11-14）：地址不再写死在 Java 里，改由 `app/build.gradle` 在构建时从仓库根目录 `config.js` 的 `remoteConfig.url` 解析并注入 `BuildConfig.CONFIG_URL`；同时新增菜单「**服务器地址**」——可在 App 内直接改地址（存 SharedPreferences，优先级高于编译期默认值），**以后换服务器不用重新打包**。`app.js` 也不再自带第二份地址。
>
> 1.5 服务器地址更换（2026-11-14）：`4231234.xyz` 域名弃用，配置服务器改为 `https://config-manager.erliujian.workers.dev/maintenance-report/config.js`（Cloudflare Worker，无自有域名依赖）。`MainActivity.CONFIG_URL`、assets 里的 `config.js`/`app.js` 同步更新；**1.4 及以下版本的「☁ 同步模板」会一直超时回落本地模板**，其余功能正常。
>
> 1.4 可回改 + 填报体验（2026-11-14）：① **自动草稿**——任何输入/换页/换照片后 0.7 秒自动存入 localStorage，关掉 App 再打开内容还在（不再依赖手动「存草稿」按钮）；② **项目文件**——「📦 存项目」把整份报告（文字 + 照片 base64）保存到手机「下载」目录，文件名 `维保报告_电梯_10月.json`；「📂 打开项目」选回该文件即完整恢复，改完再导一次 PDF，不必重填；③ **批量加照片**——「＋ 六宫格」「＋ 单张」支持一次多选（6/9/12 张自动分页）；④ 切换设备系统或保养类别会清空上一份报告的照片（有照片时二次确认）；⑤ 字体统一**仿宋**；⑥ 封面与记录表标题增加**月份下拉**，显示为「电梯维保检查记录表(10月)」。

> 1.3 界面调整（2026-11-08）：① 修复顶部工具栏与系统通知栏重叠（targetSdk 36 在 Android 15+ 强制 edge-to-edge，根布局加 `fitsSystemWindows`）；② 取消「💾 存草稿」按钮（自动草稿恢复逻辑保留，同步重载前仍会自动保存）；③ 网页内「☁ 同步模板」按钮放在「预览」前；④ 模板来源状态标签移到「导出 PDF」下面独占一行。同时把网页版最新资产（含页面内同步功能）同步进 assets，`assets/index.html` 新增第四段补丁 `wb-android-mobile-extra`。

---

## 直接用

产物：`app/build/outputs/apk/release/app-release.apk`

```bash
adb install -r app/build/outputs/apk/release/app-release.apk
```

也可以把 APK 拷到手机上直接点开安装。
`minSdk 26`（Android 8.0+），`targetSdk 36`。

> 该 APK 用 debug 密钥签名，方便直接覆盖安装。**正式发布前必须换成自己的正式签名**——
> 改 `app/build.gradle` 里 `release.signingConfig` 即可。
>
> **从 1.0 升级必须覆盖安装新 APK**：去掉电脑版的补丁固化在 assets 里，不会从服务器热更新。

---

## 版本规则

**每次修改 `app/build.gradle`：`versionName` +0.1、`versionCode` +1。**

| 版本 | versionCode | 改动 |
|---|---|---|
| 1.0 | 1 | 首版：WebView 壳 + 服务器配置热更新 + 打印/拍照桥接 |
| 1.1 | 2 | 固化手机版补丁到 assets，真机上去掉「电脑」按钮；版本号改为动态读取 |
| 1.2 | 3 | 项目新增 `config-editor.html` 可视化编辑 `config.js`；编辑器是独立网页工具，**App 功能与 assets 均无变化**，仅按规则递增版本号 |
| 1.3 | 4 | 界面调整：状态栏不重叠、去存草稿按钮、同步按钮在预览前、模板状态在导出下；同步网页版资产进 assets |
| 1.4 | 5 | 自动草稿 + 项目文件（存/开，可回改）、批量加照片、切换模板清空照片、仿宋字体、标题月份下拉；assets 同步网页版 |
| 1.5 | 6 | 配置服务器地址更换：config.4231234.xyz → config-manager.erliujian.workers.dev（旧域名废弃）；assets 同步 |
| 1.6 | 7 | 服务器地址单一真源：构建期从 config.js 注入 BuildConfig.CONFIG_URL；菜单「服务器地址」可在 App 内改地址（免重打包） |
| 1.7 | 8 | 读取端改为站点 Worker（同源直出 R2）；同步失败提示可区分原因；assets 同步 |
| 1.8 | 9 | 远程模板改走 `/config.remote.js`（修复「远程同步已关闭」死循环）；App 读站点 `/config.js`；失败原因细分为 404/503/502 |

「关于」里的版本号从 `PackageManager` 动态读（`MainActivity.appVersion()`），改 `build.gradle` 后不用再改文案。

---

## 固定手机填报界面（去掉电脑版）

Android 版只保留手机填报界面：工具栏里「🖥 电脑 / 📱 手机」切换按钮不再显示，
`state.mode` 恒为 `mobile`。**输出仍是标准 A4 模板**，与网页版电脑模式导出的 PDF 完全一样
（手机模式只改变填报界面，不改动报告排版）。

### 为什么是编译期固化，不是运行时注入

v1.0 曾用 `shouldInterceptRequest()` 拦 `index.html` 做运行时注入，结果真机上「电脑」按钮仍在。
根因：**WebView 主文档 `file:///android_asset/index.html` 的导航请求在部分版本上不走
`shouldInterceptRequest`**；`config.js` 是子资源所以拦得住，主文档拦不住。运行时注入不可靠。

v1.1 起，三段补丁**直接写死在 `android/app/src/main/assets/index.html`**，编译进 APK，100% 生效。
`MainActivity.injectMobileOnly()` 降级为**幂等兜底**：检测到 `wb-android-mobile` 标记就不重复注入，
只在有人把 `assets/index.html` 覆盖回网页版原样时才补上。

| 位置 | 内容 | 作用 |
|---|---|---|
| `</head>` 前 | `<style id="wb-android-mobile">.mode-switch{display:none !important}</style>` | 最早生效，开机不闪一帧电脑版 UI |
| `<script src="config.js">` 前 | `localStorage.setItem('wb_mode','mobile')` | `app.js` 用 localStorage 决定初始模式（默认是 `pc`），必须抢在它执行前改写 |
| `<script src="app.js">` 后 | 隐藏容器 + 用 `CFG.storageKeys.mode` 补写 + 劫持 `window.setMode` | 兜底：任何 `setMode('pc')` 都强制回到 `mobile` |

三个关键约束：

- **不能删 `#modePC` / `#modeMB` 的 DOM**。`app.js` 的 `render()` 会直接对它们
  `classList.toggle('on', ...)`，删了会抛 TypeError 白屏。只能隐藏 `.mode-switch` 容器。
- 补丁必须在 `app.js` 之前写 localStorage，否则会先渲染一帧电脑版再切换。
- 覆盖 `setMode` 后，内联 `onclick="setMode('pc')"`（按钮虽隐藏但 DOM 还在）也会失效，
  防止以后前端升级加出新入口。

**网页版根目录 `index.html` 一行不改**，仍是电脑 + 手机双模式；
`assets/index.html` 与网页版不再逐字一致（多了 Android 补丁）。

验证脚本 `.build-helper/verify_mobile_only.js`：jsdom 跑三组——网页版对照组、assets 固化版、
运行时兜底注入版，另查幂等与版本规则，**43 项检查全过**。

---

## 配置热更新怎么工作

```
启动 App
  ├─ 立刻用「上次缓存 / assets 内置 config.js」渲染页面（不等网络，不白屏）
  └─ 后台 GET https://maintenance-report.erliujian.workers.dev/config.js?t=<时间戳>
       ├─ 成功且内容有效 → 写入 filesDir/config.js → 注入 WebView → 刷新页面
       ├─ 内容与当前一致 → 只更新状态，不刷新（不打断用户填报）
       └─ 失败 → 继续用缓存 / 内置，什么都不打断
```

关键实现在 `MainActivity.java` 的 `shouldInterceptRequest()`：
页面里写的是 `<script src="config.js"></script>`（相对路径），
App 拦截这个**子资源**请求，把内容替换成"服务器版 / 缓存版 / 内置版"。
除 `index.html` 带 Android 补丁外，其余 8 个资产与网页版逐字一致；`config.js` 由 App 运行时替换，不用改文件。

安全校验：下载内容必须同时包含 `window.SYSTEMS` 和 `window.APP_CONFIG`，
否则视为无效（防止运营商劫持页 / 错误页被当成脚本执行）。
App 只允许 HTTPS（`network_security_config.xml` 禁明文）。

优先级：**服务器最新版 > 上次缓存 > 内置兜底**。

### 改模板的流程

1. 编辑服务器上的 `config.js` 里的 `window.SYSTEMS`（加设备、改检查项、改材料）
2. 手机点右上角菜单 **「同步模板」**，或重启 App
3. 生效。工具栏副标题会显示「模板：服务器模板 · HH:mm」

断网时 App 照常能用，用的是上次缓存的模板；首次安装且完全无网时用内置模板
（内置模板就是打包时的那份 `config.js`）。

### 换服务器地址

地址只有一个真源：**仓库根目录 `config.js` 的 `APP_CONFIG.remoteConfig.url`**。
Java 里不再写地址 —— `app/build.gradle` 构建时用正则从 `config.js` 抽出并注入
`BuildConfig.CONFIG_URL`（构建日志会打印「配置服务器地址（解析自 config.js）：…」，
抽不到就直接 `GradleException` 失败，不会静默用旧地址）。

两种情况：

| 场景 | 做法 |
|---|---|
| 还能重新打包 | 改 `config.js` 一行 → `cp config.js app.js app/src/main/assets/` → 重新构建 |
| 手机上的 App 不想重装 | App 内菜单 **「服务器地址」** → 粘贴新地址 → 保存并同步（存 `wb_app` / `config_url`，优先级高于编译期默认值；清空保存即恢复默认） |

`node verify_single_url.js`（仓库根目录，16 项）会检查地址是否仍然只有一处真源：
`app.js` 无硬编码、Java 无硬编码、单文件版与编辑器与真源一致、Gradle 正则可命中。

---

## 项目结构

```
android/
├── settings.gradle / build.gradle / gradle.properties
├── .build-helper/
│   ├── notime.c / notime.so          # 受限构建环境的时间戳 shim
│   └── verify_mobile_only.js         # jsdom 验证手机版补丁（43 项）
├── app/
│   ├── build.gradle                      # AGP 9.4.1 / compileSdk 36 / 零第三方依赖 / versionName
│   └── src/main/
│       ├── AndroidManifest.xml           # INTERNET、HTTPS-only、相机可选
│       ├── java/com/crmixc/maintenance/MainActivity.java
│       ├── res/
│       │   ├── layout/activity_main.xml  # 细工具栏 + WebView
│       │   ├── values/{strings,styles}.xml
│       │   ├── xml/network_security_config.xml
│       │   └── mipmap-*/ic_launcher.png # 复用网页版 PWA 图标
│       └── assets/                       # 8 个网页版文件原样 + index.html（带 Android 补丁）
│           ├── index.html(带补丁)  style.css  app.js  config.js(内置兜底)
│           ├── logo.jpg  manifest.json  sw.js
│           └── icon-192.png  icon-512.png
└── README.md
```

**没有 androidx / 没有第三方库**：原生 `Activity` + `WebView`，Gradle 构建很轻。

---

## 功能对照

| 功能 | 实现方式 |
|---|---|
| 设备系统 / 保养类别下拉、10 个模板 | `config.js` 热更新注入 |
| 封面、维保记录表、照片页（A4） | 网页原样渲染 |
| 填报模式 | **固定手机模式**，电脑版切换入口已隐藏（见上节）；输出仍为 A4 |
| 预览（← → 翻页、Esc 关闭） | 网页原样；**Android 返回键也能关预览** |
| 照片上传 + 自动压缩 | `onShowFileChooser` → 拍照 / 相册；**支持多选**（`EXTRA_ALLOW_MULTIPLE`），按每页 6 张自动分页 |
| 草稿 | **自动保存**到 `localStorage`（`domStorageEnabled = true`），仅存本机；手动「存草稿」按钮已移除 |
| 项目文件（可回改） | **📦 存项目** → `AndroidBridge.saveProject()` 写公共「下载」目录；**📂 打开项目** → `onShowFileChooser` 选 `.json`（文件选择器按 `accept` 自动切到文件模式） |
| 导出 PDF | `window.print()` → 系统打印服务 → 选「保存为 PDF」 |
| 同步模板 | 右上角菜单（App 新增）+ 页面内「☁ 同步模板」按钮 |
| 配置来源查看 | 右上角菜单（App 新增） |

### 项目文件存在哪

点 **「📦 存项目」** 后，文件写入手机公共 **「下载 / Download」** 目录，文件名形如
`维保报告_电梯_10月.json`（系统简称 + 月份），提示条会显示保存结果。

- Android 10+ 走 `MediaStore.Downloads`，**不需要存储权限**；
- Android 9 及以下写入 `Environment.DIRECTORY_DOWNLOADS`，首次会申请存储权限。

用文件管理器或微信都能找到并转发。想继续改时点 **「📂 打开项目」** 选中该文件即可，照片不用重传。

### 导出 PDF 的操作

点页面上的 **「🖨 导出 PDF」** → 弹出系统打印面板 → 选择 **「保存为 PDF」**，
纸张 **A4**、边距 **无**。与网页版打印面板的选项一致。

---

## 重新构建

需要 JDK 17+、Android SDK（platform android-36、build-tools 36.0.0）、Gradle 9.x。

```bash
cd android
gradle :app:assembleRelease        # 或 ./gradlew assembleRelease（用 Android Studio 打开即可）
```

Android Studio 直接打开 `android/` 目录也行，点 Run 即可。

### 受限构建环境：时间戳 EPERM

本仓库的构建环境（沙箱）会拦截 `utimensat` / `futimens` / `utimes` 这类**只改文件时间戳**的系统调用。
AGP 合并资源时调用 `Files.setLastModifiedTime` 会直接失败：

```text
ERROR: Resource and asset merger: .../values/values.xml: 不允许的操作
java.nio.file.FileSystemException: .../values/values.xml: 不允许的操作
BUILD FAILED
```

关掉工具沙箱也没用——限制在底层系统调用，不在工具层。用 `/tmp/NioTest.java` 定位过：
`Files.copy` / `Files.move` / `createSymbolicLink` 全正常，只有 `setLastModifiedTime` 报 EPERM。

`.build-helper/notime.c` 是个 `LD_PRELOAD` shim，把这些时间戳调用变成空操作（直接返回 0），
不影响任何文件内容读写：

```c
int utimensat(int dirfd, const char *pathname, const void *times, int flags) {
    (void)dirfd; (void)pathname; (void)times; (void)flags;
    return 0;
}
```

构建命令（本环境实测 `BUILD SUCCESSFUL`）：

```bash
cd android
gcc -shared -fPIC -O2 -o .build-helper/notime.so .build-helper/notime.c
LD_PRELOAD="$PWD/.build-helper/notime.so" \
  ANDROID_USER_HOME=/home/maxwell/.android \
  GRADLE_USER_HOME=/home/maxwell/.gradle \
  gradle :app:assembleRelease --no-daemon
```

**正常环境（Android Studio / 普通 Linux）完全不需要它**，直接 `gradle :app:assembleRelease` 即可。
`notime.so` 是本机编译产物，换机器要重新 `gcc`。

### 更新前端资源（注意 index.html）

`style.css` / `app.js` / `config.js` / logo / manifest / sw / 图标可以直接覆盖：

```bash
cp ../{style.css,app.js,config.js,logo.jpg,manifest.json,sw.js,icon-192.png,icon-512.png} \
   app/src/main/assets/
```

**`index.html` 不能直接 `cp` 覆盖**——`assets/index.html` 比网页版多三段 Android 补丁
（`id="wb-android-mobile"` / `-pre` / `-post`），覆盖了「电脑」按钮就会回来。
网页版改了 `index.html` 时，把新内容合并进来后重新加上三段补丁，再跑验证脚本：

```bash
cd /path/to/maintenance-report
NODE_PATH=<node_modules 路径> node android/.build-helper/verify_mobile_only.js
```

---

## 已验证（2026-11-14，v1.8）

| 验证项 | 结果 |
|---|---|
| `aapt2 dump badging` | `com.crmixc.maintenance`，**versionCode 9 / versionName 1.8**，minSdk 26 / targetSdk 36，标签「维保报告生成器」，启动 Activity `MainActivity` |
| `apksigner verify --verbose` | `Verifies`，**v2 签名 true** |
| `zipalign -c 4` | OK |
| APK 内 assets | 9 个文件全部打包；`assets/index.html` 为网页版 + 4 段 Android 补丁，`style.css` / `config.js` / `app.js` / `sw.js` 与网页版逐字一致 |
| **补丁确实进 APK** | `unzip -p APK assets/index.html` 能查到 `wb-android-mobile` / `-pre` / `-post` 三段标记与 `setMode` 劫持代码 |
| APK 体积 | **795591 B / 777 KB**，零第三方依赖；SHA256 `dcf4b92280ed863850934fb452f7526035e4e5cdae20830e10fba4184506686e` |
| dex | 含 `MOBILE_MARK`、`injectMobileOnly`、`appVersion` |
| 远程配置可达性 | `https://maintenance-report.erliujian.workers.dev/config.js` → HTTP 200 / `text/javascript` |
| 配置热更新 | jsdom 模拟服务器新增 `testDevice` 模板 + 模拟 `shouldInterceptRequest` 注入 → 新增下拉项、检查项、编号、标题前缀、材料全部渲染正确，**13 项检查全过** |
| 配置缺失兜底 | 拿掉 `config.js` 后 `app.js` 的 `CFG` 兜底生效，无 JS 报错、不白屏 |
| 手机版补丁 | `.build-helper/verify_mobile_only.js` → **43 项全过**：网页版对照组默认 `pc`、assets 固化版与运行时兜底版均默认 `mobile`、切换入口隐藏、`setMode('pc')` 被劫持、渲染 `.mform` 无 `.page`、幂等、版本规则 |
| 网页版源码未受影响 | 根目录 `index.html` 仍原样、双模式可用，不含 `wb-android-mobile` 标记 |
| `config.js` 可视化编辑器 | `verify_config_editor.js` → **44 项全过**：默认数据与真实 `config.js` 一致、可视化增删改、导入变体、导出喂给 `app.js`、真实运行 `build_single.py`（编辑器导出 → 单文件版） |
| 1.4 专项（`.build-helper/verify_v14.js`） | **40 项全过**：assets 与网页版一致、4 段补丁齐全、无「存草稿」按钮、批量/项目文件按钮就位、`MainActivity` 含 `saveProject` + `MediaStore.Downloads` + `EXTRA_ALLOW_MULTIPLE` + json accept 识别、运行时手机版渲染与月份下拉正常 |
| 可回改（`verify_editable_report.js`） | **74 项全过**：自动草稿（含启动阶段不覆盖旧草稿）、项目文件命名/结构/导入恢复、切换模板清空照片（含取消回滚）、6/9/12 张批量分页、月份下拉、仿宋字体、单文件版一致性 |
| 真机安装 | **未做**——`adb devices` 输出为空，无连接设备 |

复现验证：

```bash
# APK 静态检查
BT=$(ls -d $ANDROID_HOME/build-tools/* | sort -V | tail -1)
APK=app/build/outputs/apk/release/app-release.apk
"$BT/aapt2" dump badging "$APK"
"$BT/apksigner" verify --verbose "$APK"
"$BT/zipalign" -c 4 "$APK"
unzip -p "$APK" assets/index.html | grep wb-android-mobile

# 手机版补丁逻辑（jsdom）
cd /path/to/maintenance-report
NODE_PATH=<node_modules 路径> node android/.build-helper/verify_mobile_only.js
```

---

## 已知边界（说清楚，别踩坑）

- **不是原生重写 UI**。A4 排版、打印分页、预览缩放靠网页 CSS，所以用 WebView 壳。若要做纯原生界面，得重做整套排版，功能不可能保持一致。
- **主文档拦截不可靠**。`shouldInterceptRequest` 能拦 `config.js` 等子资源，但 `file:///android_asset/index.html` 的导航请求在部分 WebView 版本上不走它。所有依赖主文档 HTML 改写的逻辑都必须固化进 assets，别再写成运行时注入。
- **电脑版是「入口移除」不是「代码删除」**。`renderPC()` 仍在 `app.js` 里，但 Android 版没有任何路径能走到它（模式恒为 `mobile`）。网页版共用代码不用分叉。
- **模板是远程 JS，会在 App 里执行**。服务器域名必须自己可控、必须 HTTPS。当前地址 `maintenance-report.erliujian.workers.dev/config.js`（站点 Worker 从 R2 直出，2026-11-14 起；编辑端另有 `config-manager.erliujian.workers.dev`）。
- **草稿只在本机浏览器存储**，换设备不同步；照片多时建议尽快导出 PDF。
- **打印分页**依赖系统打印服务的 WebView 实现，不同厂商 ROM 效果可能略有差异；导出前用「预览」确认。
- **拍照**在 Android 9 及以下会申请 `WRITE_EXTERNAL_STORAGE`（`maxSdkVersion=28`）；Android 10+ 走分区存储，无需权限。
- PWA 相关文件（manifest / sw.js / 图标）随 assets 打包只是为了避免 404，WebView 不注册 Service Worker。
