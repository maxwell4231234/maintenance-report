package com.crmixc.maintenance;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Menu;
import android.view.MenuItem;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import android.widget.Toolbar;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 维保报告生成器 Android 版。
 *
 * 思路：不重写原生 UI，把网页版完整装进 WebView，功能 100% 一致。
 * Android 专属差异（网页版源码一行不改）：
 *   1) 配置来源：shouldInterceptRequest 拦 config/config.json，启动时从服务器拉取，热更新无需重装
 *   2) 固定手机填报界面：补丁固化在 assets/index.html（编译期生效）；index.html 拦截只作幂等兜底
 *   3) 补 WebView 缺失能力：window.print() → 系统打印；<input type=file> → 拍照/相册
 *
 * 注意：WebView 主文档（file:///android_asset/index.html）的导航请求在部分版本上
 * 不走 shouldInterceptRequest，所以「仅手机版」补丁必须固化在 assets 里，不能只靠运行时注入。
 *
 * 配置文件是 JSON（config/config.json），页面用 fetch 读取；file:// 下 fetch 可能被拦，
 * 因此额外提供 AndroidBridge.getConfig() 作为兜底通道，保证配置一定拿得到。
 *
 * 配置优先级：服务器最新版 > 上次缓存 > assets 内置兜底。
 */
public class MainActivity extends Activity {

    /**
     * 配置服务器地址（完整 URL，指向站点上的 config/config.json）。
     *
     * 编译期默认值来自 app/build.gradle（可从仓库根 config/config.json 推导，也可 -PconfigUrl 覆盖），
     * 已装机的 App 若遇到域名变更，可在菜单「服务器地址」里直接改（存 SharedPreferences，
     * 优先级高于编译期默认值），不用重新打包。
     */
    private static final String DEFAULT_CONFIG_URL = BuildConfig.CONFIG_URL;
    private static final String PREF_NAME = "wb_app";
    private static final String PREF_CONFIG_URL = "config_url";

    /** 编译期默认值 or 用户在 App 内改过的值 */
    private String configUrl() {
        String v = getSharedPreferences(PREF_NAME, MODE_PRIVATE).getString(PREF_CONFIG_URL, "");
        if (v != null && v.startsWith("https://") && v.indexOf('.') > 8) return v;
        return DEFAULT_CONFIG_URL;
    }

    private boolean isCustomConfigUrl() {
        return !configUrl().equals(DEFAULT_CONFIG_URL);
    }
    private static final String ASSET_BASE = "file:///android_asset/";
    private static final String PAGE_URL = ASSET_BASE + "index.html";
    /** 页面里 app.js 读取的就是相对路径 config/config.json，这里对应成 assets 的绝对地址 */
    private static final String CONFIG_LOCAL_URL = ASSET_BASE + "config/config.json";
    private static final String CONFIG_ASSET = "config/config.json";
    private static final String CACHE_NAME = "config.json";
    /** assets/index.html 里固化补丁的标记，用于判断是否已打过补丁（幂等） */
    private static final String MOBILE_MARK = "wb-android-mobile";

    private static final int REQ_CHOOSER = 1001;
    private static final int REQ_PERMISSION = 1002;

    private WebView web;
    private Toolbar toolbar;
    private ValueCallback<Uri[]> filePathCallback;
    private ValueCallback<Uri[]> pendingFileCallback;
    /** 最近一次 <input type=file> 的参数：用于判断 accept（照片 / json）与是否多选 */
    private WebChromeClient.FileChooserParams pendingParams;
    private Uri cameraImageUri;
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    /** 当前注入给 WebView 的配置内容 */
    private volatile byte[] activeConfig;
    private volatile String configSource = "内置模板";
    private volatile long configUpdatedAt = 0L;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        toolbar = findViewById(R.id.toolbar);
        setActionBar(toolbar);
        toolbar.setTitle(R.string.app_name);
        toolbar.setTitleTextColor(Color.WHITE);
        toolbar.setSubtitleTextColor(Color.parseColor("#bbbbbb"));
        getWindow().setStatusBarColor(Color.parseColor("#2d2f33"));

        // 先用缓存/内置立刻把页面显示出来，不等网络
        activeConfig = loadBestConfig();
        refreshSubtitle();

        web = findViewById(R.id.webview);
        configureWebView();
        web.loadUrl(PAGE_URL);

        // 后台同步服务器最新模板
        fetchConfig(false);
    }

    // ======================================================================
    // WebView
    // ======================================================================
    private void configureWebView() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);          // localStorage 草稿必需
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        /* 允许 file:// 页面 fetch 同目录的 config/config.json（XHR/fetch 到 file:// 默认被拦） */
        s.setAllowFileAccessFromFileURLs(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(false);
        s.setSupportZoom(false);               // 缩放由网页预览自己管
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setDefaultTextEncodingName("UTF-8");

        web.addJavascriptInterface(new Bridge(), "AndroidBridge");

        web.setWebViewClient(new WebViewClient() {

            /** 拦截 config/config.json 注入服务器配置；index.html 仅在补丁丢失时做幂等兜底 */
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                Map<String, String> headers = new HashMap<>();
                headers.put("Access-Control-Allow-Origin", "*");
                headers.put("Cache-Control", "no-store");

                if (CONFIG_LOCAL_URL.equals(url) || url.endsWith("/android_asset/config/config.json")
                        || url.contains("/config/config.json?")) {
                    byte[] data = activeConfig;
                    if (data == null || data.length == 0) data = readAsset(CONFIG_ASSET);
                    return new WebResourceResponse(
                            "application/json", "UTF-8", 200, "OK",
                            headers, new ByteArrayInputStream(data));
                }

                if (PAGE_URL.equals(url) || url.endsWith("/android_asset/index.html")) {
                    byte[] raw = readAsset("index.html");
                    if (raw.length == 0) return super.shouldInterceptRequest(view, request);
                    String html = new String(raw, StandardCharsets.UTF_8);
                    // 补丁已固化在 assets/index.html；只有被覆盖丢失时才在运行时补上（幂等）。
                    // 主文档导航在部分 WebView 版本上不走本回调，所以不能只靠这里。
                    if (html.indexOf(MOBILE_MARK) == -1) html = injectMobileOnly(html);
                    byte[] patched = html.getBytes(StandardCharsets.UTF_8);
                    return new WebResourceResponse(
                            "text/html", "UTF-8", 200, "OK",
                            headers, new ByteArrayInputStream(patched));
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                // Android WebView 没有实现 window.print()，桥接到系统打印（保存为 PDF）。
                // app.js 的 printPDF() 会先填好 #printArea 再调用 window.print()，时机正好。
                view.evaluateJavascript(
                        "if(!window.__wbPrintHooked){window.__wbPrintHooked=true;"
                                + "window.print=function(){AndroidBridge.exportPdf();};}",
                        null);
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView webView,
                                             ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                return startFileChooser(callback, params);
            }
        });
    }

    // ======================================================================
    // Android 专属：默认手机版，去掉电脑版
    // ======================================================================
    /** 最早生效：藏掉模式切换按钮，避免开机闪一帧电脑版 UI */
    private static final String MOBILE_ONLY_STYLE =
            "<style id=\"wb-android-mobile\">.mode-switch{display:none !important}</style>\n";

    /** 必须在 app.js 之前跑：app.js 用 localStorage 决定初始模式，默认写的是 pc */
    private static final String MOBILE_ONLY_PRE =
            "<script id=\"wb-android-mobile-pre\">(function(){try{localStorage.setItem('wb_mode','mobile');}catch(e){}})();</script>\n";

    /** app.js 之后兜底 + 劫持 setMode：任何切到 pc 的企图都强制回到 mobile */
    private static final String MOBILE_ONLY_TAIL =
            "<script id=\"wb-android-mobile-post\">(function(){"
            + "var sw=document.querySelector('.mode-switch');if(sw)sw.style.display='none';"
            + "try{localStorage.setItem('wb_mode','mobile');}catch(e){}"
            + "try{if(typeof CFG!=='undefined'&&CFG.storageKeys&&CFG.storageKeys.mode)"
            + "localStorage.setItem(CFG.storageKeys.mode,'mobile');}catch(e){}"
            + "try{if(typeof window.setMode==='function'){var orig=window.setMode;"
            + "window.setMode=function(){return orig('mobile');};}"
            + "setMode('mobile');}catch(e){}"
            + "})();</script>\n";

    /**
     * 运行时兜底：只在 assets/index.html 被覆盖、补丁丢失时才调用。
     * 主方案是编译期固化在 assets/index.html（见该文件里的 wb-android-mobile 标记）——
     * WebView 主文档导航在部分版本上不走 shouldInterceptRequest，运行时注入不可靠。
     *
     * 关键约束：app.js 的 render() 会直接操作 #modePC / #modeMB，
     * 所以只能隐藏 .mode-switch 容器，不能把按钮 DOM 删掉，否则 render 抛 TypeError。
     * 注入结果自带 MOBILE_MARK，保证重复调用幂等。
     */
    private String injectMobileOnly(String html) {
        if (html.indexOf(MOBILE_MARK) != -1) return html;
        if (html.contains("</head>")) {
            html = html.replace("</head>", MOBILE_ONLY_STYLE + "</head>");
        }
        String appTag = "<script src=\"app.js\"></script>";
        if (html.contains(appTag)) {
            html = html.replace(appTag, MOBILE_ONLY_PRE + appTag);
        } else {
            html = html.replace("</head>", MOBILE_ONLY_PRE + "</head>");
        }
        if (html.contains(appTag)) {
            html = html.replace(appTag, appTag + "\n" + MOBILE_ONLY_TAIL);
        } else {
            html = html.replace("</body>", MOBILE_ONLY_TAIL + "</body>");
        }
        return html;
    }

    private class Bridge {
        @JavascriptInterface
        public void exportPdf() {
            runOnUiThread(MainActivity.this::printDocument);
        }

        /**
         * 兜底取配置：WebView 里 file:// 页面 fetch 本地文件可能被拦，
         * app.js 的 fetchConfigJSON() 会退到这里同步取回 JSON 字符串。
         */
        @JavascriptInterface
        public String getConfig() {
            byte[] data = activeConfig;
            if (data == null || data.length == 0) data = readAsset(CONFIG_ASSET);
            return new String(data, StandardCharsets.UTF_8);
        }

        @JavascriptInterface
        public void showToast(String msg) {
            runOnUiThread(() -> toast(msg));
        }

        /**
         * 保存项目文件（.json，含照片 base64）。
         * WebView 里 <a download> + blob 不可用，所以由原生写入「下载」目录。
         * 由 app.js 的 exportProject() 调用，参数为文件名与 base64(UTF-8 JSON)。
         */
        @JavascriptInterface
        public void saveProject(final String fileName, final String base64Data) {
            runOnUiThread(() -> {
                try {
                    byte[] bytes = Base64.decode(base64Data, Base64.DEFAULT);
                    String saved = writeToDownloads(safeFileName(fileName), bytes);
                    toast("已保存到「下载」：" + saved);
                } catch (Exception e) {
                    toast("保存失败：" + e.getMessage());
                }
            });
        }
    }

    /** 只保留文件名，防止路径穿越；非法字符替换为下划线 */
    private String safeFileName(String name) {
        if (name == null || name.trim().isEmpty()) return "维保报告.json";
        String base = name.replaceAll("[\\\\/:*?\"<>|\\r\\n]", "_").trim();
        if (!base.toLowerCase(Locale.ROOT).endsWith(".json")) base = base + ".json";
        return base;
    }

    /** 写入公共「下载」目录：Android 10+ 走 MediaStore（无需权限），9 及以下写真实目录 */
    private String writeToDownloads(String fileName, byte[] data) throws Exception {
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
            cv.put(MediaStore.Downloads.MIME_TYPE, "application/json");
            cv.put(MediaStore.Downloads.IS_PENDING, 1);
            Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
            if (uri == null) throw new Exception("无法创建下载文件");
            try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                if (os == null) throw new Exception("无法写入下载目录");
                os.write(data);
            }
            cv.clear();
            cv.put(MediaStore.Downloads.IS_PENDING, 0);
            getContentResolver().update(uri, cv, null, null);
            return fileName;
        }
        File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("下载目录不可用");
        File out = new File(dir, fileName);
        try (FileOutputStream fos = new FileOutputStream(out)) {
            fos.write(data);
        }
        return out.getAbsolutePath();
    }

    /** 导出 PDF：交给系统打印服务，用户选「保存为 PDF」，A4 无边距 */
    private void printDocument() {
        try {
            PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
            if (pm == null) {
                toast("当前设备不支持打印服务");
                return;
            }
            String stamp = new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.getDefault())
                    .format(new Date());
            String jobName = "维保报告_" + stamp;
            PrintDocumentAdapter adapter = web.createPrintDocumentAdapter(jobName);
            PrintAttributes attrs = new PrintAttributes.Builder()
                    .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                    .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                    .build();
            pm.print(jobName, adapter, attrs);
        } catch (Exception e) {
            toast("导出失败：" + e.getMessage());
        }
    }

    // ======================================================================
    // 照片选择 / 拍照
    // ======================================================================
    private boolean startFileChooser(ValueCallback<Uri[]> cb, WebChromeClient.FileChooserParams params) {
        if (filePathCallback != null) filePathCallback.onReceiveValue(null);
        filePathCallback = cb;
        pendingParams = params;

        // Android 9 及以下写入 MediaStore 需要存储权限；10+ 分区存储不需要
        if (Build.VERSION.SDK_INT < 29
                && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                != PackageManager.PERMISSION_GRANTED) {
            pendingFileCallback = cb;
            requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE},
                    REQ_PERMISSION);
            return true;
        }
        return launchChooser(true);
    }

    /** 读取页面 <input> 的 accept / 是否多选，决定用图片选择器还是文件选择器 */
    private boolean launchChooser(boolean allowCapture) {
        WebChromeClient.FileChooserParams params = pendingParams;
        String[] accepts = null;
        try {
            accepts = params != null ? params.getAcceptTypes() : null;
        } catch (Exception ignored) {
        }
        boolean wantJson = false;
        if (accepts != null) {
            for (String a : accepts) {
                if (a != null && a.toLowerCase(Locale.ROOT).contains("json")) {
                    wantJson = true;
                    break;
                }
            }
        }
        boolean multiple = false;
        try {
            multiple = params != null
                    && params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE;
        } catch (Exception ignored) {
        }

        Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
        pick.addCategory(Intent.CATEGORY_OPENABLE);
        if (wantJson) {
            // 项目文件：部分文件管理器把 .json 标成 text/plain 或 octet-stream，这里一并放行
            pick.setType("*/*");
            pick.putExtra(Intent.EXTRA_MIME_TYPES,
                    new String[]{"application/json", "text/plain", "application/octet-stream"});
        } else {
            pick.setType("image/*");
            // 批量添加照片：允许一次多选
            if (multiple) pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }

        Intent capture = null;
        cameraImageUri = null;
        if (allowCapture && !wantJson) {
            try {
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.Images.Media.DISPLAY_NAME,
                        "wb_" + System.currentTimeMillis() + ".jpg");
                cv.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
                if (Build.VERSION.SDK_INT >= 29) {
                    cv.put(MediaStore.Images.Media.RELATIVE_PATH,
                            Environment.DIRECTORY_PICTURES + "/MaintenanceReport");
                }
                cameraImageUri = getContentResolver().insert(
                        MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv);
                if (cameraImageUri != null) {
                    capture = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                    capture.putExtra(MediaStore.EXTRA_OUTPUT, cameraImageUri);
                    capture.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                    capture.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                }
            } catch (Exception e) {
                cameraImageUri = null;
                capture = null;
            }
        }

        Intent chooser = new Intent(Intent.ACTION_CHOOSER);
        chooser.putExtra(Intent.EXTRA_INTENT, pick);
        chooser.putExtra(Intent.EXTRA_TITLE, wantJson
                ? "选择项目文件（.json）"
                : (multiple ? "选择照片（可一次多选）" : "选择照片（拍照或从相册选）"));
        if (capture != null) {
            chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{capture});
        }
        try {
            startActivityForResult(chooser, REQ_CHOOSER);
            return true;
        } catch (Exception e) {
            if (filePathCallback != null) filePathCallback.onReceiveValue(null);
            filePathCallback = null;
            toast("无法打开照片选择器");
            return false;
        }
    }

    @Override
    protected void onActivityResult(int req, int resultCode, Intent data) {
        super.onActivityResult(req, resultCode, data);
        if (req != REQ_CHOOSER || filePathCallback == null) return;

        Uri[] results = null;
        if (resultCode == RESULT_OK) {
            if (data != null && data.getData() != null) {
                results = new Uri[]{data.getData()};
            } else if (data != null && data.getClipData() != null) {
                int n = data.getClipData().getItemCount();
                results = new Uri[n];
                for (int i = 0; i < n; i++) {
                    results[i] = data.getClipData().getItemAt(i).getUri();
                }
            } else if (cameraImageUri != null) {
                results = new Uri[]{cameraImageUri};
            }
        } else if (cameraImageUri != null) {
            // 取消了拍照，删掉刚 insert 的空记录
            try {
                getContentResolver().delete(cameraImageUri, null, null);
            } catch (Exception ignored) {
            }
        }
        filePathCallback.onReceiveValue(results);
        filePathCallback = null;
        cameraImageUri = null;
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(req, permissions, results);
        if (req != REQ_PERMISSION) return;
        boolean granted = results.length > 0
                && results[0] == PackageManager.PERMISSION_GRANTED;
        if (!granted) toast("未授予存储权限，仍可从相册选择已有照片");
        // 无论是否授权都打开选择器（拒绝时只给相册，不给拍照）
        launchChooser(granted);
        pendingFileCallback = null;
    }

    // ======================================================================
    // 配置热更新
    // ======================================================================
    private void fetchConfig(final boolean manual) {
        if (manual) toast("正在同步模板…");
        io.execute(() -> {
            byte[] downloaded = null;
            String error = null;
            HttpURLConnection conn = null;
            try {
                URL url = new URL(configUrl() + "?t=" + System.currentTimeMillis());
                conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(15000);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("Cache-Control", "no-cache");
                conn.setRequestProperty("Pragma", "no-cache");
                conn.setInstanceFollowRedirects(true);
                int code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_OK) {
                    byte[] b = readAll(conn.getInputStream());
                    if (isValidConfig(b)) {
                        downloaded = b;
                    } else {
                        error = "返回内容不是有效的配置文件（config.json）";
                    }
                } else {
                    error = "HTTP " + code;
                }
            } catch (Exception e) {
                error = e.getClass().getSimpleName();
            } finally {
                if (conn != null) conn.disconnect();
            }

            final byte[] result = downloaded;
            final String err = error;
            if (result != null) saveCache(result);   // 落盘，下次断网可用

            runOnUiThread(() -> {
                if (result == null) {
                    // 服务器不可用：已经有缓存/内置就继续用，别打断用户
                    if (manual) {
                        toast("同步失败，继续使用当前模板"
                                + (err != null ? "（" + err + "）" : ""));
                    }
                    return;
                }

                boolean changed = !Arrays.equals(activeConfig, result);
                if (!changed && !manual) {
                    // 启动自动同步且内容没变：不 reload，避免冲掉用户刚填的内容
                    configSource = "服务器模板";
                    configUpdatedAt = System.currentTimeMillis();
                    refreshSubtitle();
                    return;
                }

                applyConfig(result, manual);
            });
        });
    }

    /** 注入新配置并重载页面；重载前先把当前填报内容存进草稿，避免丢失 */
    private void applyConfig(byte[] data, boolean manual) {
        activeConfig = data;
        configSource = "服务器模板";
        configUpdatedAt = System.currentTimeMillis();
        refreshSubtitle();
        web.evaluateJavascript(
                "(function(){try{localStorage.setItem('wb_report_draft',JSON.stringify({"
                        + "sys:state.sys,tpl:state.tpl,cover:state.cover,"
                        + "record:state.record,photoPages:state.photoPages}));}catch(e){}})();",
                value -> web.reload());
        if (manual) toast("模板已同步（服务器最新版）");
    }

    private byte[] loadBestConfig() {
        byte[] cached = readCache();
        if (cached != null) {
            configSource = "本地缓存";
            return cached;
        }
        configSource = "内置模板";
        return readAsset(CONFIG_ASSET);
    }

    private boolean isValidConfig(byte[] b) {
        if (b == null || b.length < 50) return false;
        String s = new String(b, StandardCharsets.UTF_8);
        // 防止运营商劫持页 / 错误页被当成配置；必须是带 systems 的 JSON
        try {
            org.json.JSONObject o = new org.json.JSONObject(s);
            org.json.JSONObject systems = o.optJSONObject("systems");
            return systems != null && systems.length() > 0;
        } catch (Exception e) {
            return false;
        }
    }

    private File cacheFile() {
        return new File(getFilesDir(), CACHE_NAME);
    }

    private byte[] readCache() {
        try {
            File f = cacheFile();
            if (!f.exists()) return null;
            byte[] b;
            try (InputStream in = new FileInputStream(f)) {
                b = readAll(in);
            }
            return isValidConfig(b) ? b : null;
        } catch (Exception e) {
            return null;
        }
    }

    private void saveCache(byte[] data) {
        try (FileOutputStream out = new FileOutputStream(cacheFile())) {
            out.write(data);
        } catch (Exception ignored) {
        }
    }

    private byte[] readAsset(String name) {
        try (InputStream in = getAssets().open(name)) {
            return readAll(in);
        } catch (Exception e) {
            return new byte[0];
        }
    }

    private static byte[] readAll(InputStream in) throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1) bos.write(buf, 0, n);
        return bos.toByteArray();
    }

    private void refreshSubtitle() {
        String time = configUpdatedAt > 0
                ? " · " + new SimpleDateFormat("HH:mm", Locale.getDefault())
                        .format(new Date(configUpdatedAt))
                : "";
        toolbar.setSubtitle("模板：" + configSource + time);
    }

    // ======================================================================
    // 菜单 / 返回键 / 生命周期
    // ======================================================================
    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        menu.add(0, 1, 0, "同步模板").setShowAsAction(MenuItem.SHOW_AS_ACTION_IF_ROOM);
        menu.add(0, 2, 1, "刷新页面");
        menu.add(0, 3, 2, "配置来源");
        menu.add(0, 5, 3, "服务器地址");
        menu.add(0, 4, 4, "关于");
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        switch (item.getItemId()) {
            case 1:
                fetchConfig(true);
                return true;
            case 2:
                web.reload();
                return true;
            case 3:
                showConfigInfo();
                return true;
            case 5:
                showConfigUrlDialog();
                return true;
            case 4:
                showAbout();
                return true;
            default:
                return super.onOptionsItemSelected(item);
        }
    }

    /**
     * 换服务器地址（不用重装 App）。
     * 地址存 SharedPreferences，空值 = 回到编译期默认值。
     */
    private void showConfigUrlDialog() {
        final android.widget.EditText input = new android.widget.EditText(this);
        input.setText(configUrl());
        input.setSingleLine(true);
        input.setHint("https://域名/config/config.json");
        int pad = (int) (16 * getResources().getDisplayMetrics().density);
        input.setPadding(pad, pad, pad, pad);

        new AlertDialog.Builder(this)
                .setTitle("服务器地址")
                .setMessage("编译期默认值（来自 build.gradle）：\n" + DEFAULT_CONFIG_URL
                        + "\n\n改成别的地址后立即生效并开始同步；清空并保存 = 恢复默认。")
                .setView(input)
                .setPositiveButton("保存并同步", (d, w) -> {
                    String v = input.getText().toString().trim();
                    if (v.isEmpty()) {
                        getSharedPreferences(PREF_NAME, MODE_PRIVATE).edit()
                                .remove(PREF_CONFIG_URL).apply();
                        toast("已恢复默认地址");
                    } else if (!v.startsWith("https://")) {
                        toast("只接受 https:// 开头的地址");
                        return;
                    } else {
                        getSharedPreferences(PREF_NAME, MODE_PRIVATE).edit()
                                .putString(PREF_CONFIG_URL, v).apply();
                        toast("地址已保存，开始同步…");
                    }
                    fetchConfig(true);
                })
                .setNeutralButton("恢复默认", (d, w) -> {
                    getSharedPreferences(PREF_NAME, MODE_PRIVATE).edit()
                            .remove(PREF_CONFIG_URL).apply();
                    toast("已恢复默认地址");
                    fetchConfig(true);
                })
                .setNegativeButton("取消", null)
                .show();
    }

    private void showConfigInfo() {
        String msg = "服务器地址\n" + configUrl()
                + (isCustomConfigUrl() ? "\n（App 内自定义，默认值 " + DEFAULT_CONFIG_URL + "）" : "\n（编译期注入）")
                + "\n\n"
                + "当前生效：" + configSource + "\n"
                + "本地缓存：" + cacheFile().getAbsolutePath() + "\n\n"
                + "启动时自动拉取；改完服务器上的 config/config.json 后，点「同步模板」或重启 App 生效。\n"
                + "断网时回退到上次缓存，首次启动且无网时使用内置模板。\n\n"
                + "换服务器地址：菜单「服务器地址」，改完立即同步，不用重装 App。";
        new AlertDialog.Builder(this)
                .setTitle("配置来源")
                .setMessage(msg)
                .setPositiveButton("知道了", null)
                .show();
    }

    private void showAbout() {
        new AlertDialog.Builder(this)
                .setTitle("维保报告生成器 Android 版")
                .setMessage("版本 " + appVersion() + "\n\n"
                        + "固定手机填报界面（电脑版入口已移除）；输出仍是标准 A4 模板。\n\n"
                        + "网页功能完整保留：A4 报告填报、预览、照片上传压缩、本地草稿、导出 PDF。\n\n"
                        + "设备模板从服务器热更新，改服务器上的 config/config.json 即可，无需重装 App。\n\n"
                        + "导出 PDF：点「导出 PDF」→ 系统打印面板选「保存为 PDF」，纸张 A4、无边距。")
                .setPositiveButton("知道了", null)
                .show();
    }

    /** 版本名从 PackageManager 读，避免改了 build.gradle 忘改「关于」里的文案 */
    private String appVersion() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "未知";
        }
    }

    /** 预览浮层打开时，返回键先关预览，而不是直接退出 App */
    @Override
    public void onBackPressed() {
        if (web == null) {
            finish();
            return;
        }
        web.evaluateJavascript(
                "(function(){var p=document.getElementById('preview');"
                        + "if(p&&p.classList.contains('show')){closePreview();return '1';}"
                        + "return '0';})()",
                value -> {
                    if (!"\"1\"".equals(value)) finish();
                });
    }

    @Override
    protected void onDestroy() {
        io.shutdownNow();
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    private void toast(String msg) {
        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show();
    }
}
