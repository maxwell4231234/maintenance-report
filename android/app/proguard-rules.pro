# WebView 的 JS 桥接方法必须保留（release 目前关闭混淆，正式开启混淆时不能删）
-keepattributes JavascriptInterface
-keepattributes *Annotation*
-keepclassmembers class com.crmixc.maintenance.MainActivity$* {
    @android.webkit.JavascriptInterface <methods>;
}
