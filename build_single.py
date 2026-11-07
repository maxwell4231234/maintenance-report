#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_single.py —— 由「配置 + 程序 + 前端显示」多文件版生成"单文件离线版"

用法（在本目录下）：
    python3 build_single.py

输入：index.html + style.css + config.js + app.js + logo.jpg
输出：维保报告生成器-单文件版.html（本目录，随 git 提交）

每次修改上述任一源文件后执行本脚本，即可保持两版一致。
单文件版把样式、配置、程序全部内联，logo 转 base64，零网络请求、零依赖。
"""
import base64
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "index.html")
CSS = os.path.join(HERE, "style.css")
CFG = os.path.join(HERE, "config.js")
APP = os.path.join(HERE, "app.js")
LOGO = os.path.join(HERE, "logo.jpg")
OUT = os.path.join(HERE, "维保报告生成器-单文件版.html")


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def main():
    for p in (SRC, CSS, CFG, APP, LOGO):
        if not os.path.exists(p):
            sys.exit(f"缺少文件：{p}")

    html = read(SRC)
    css = read(CSS)
    cfg = read(CFG)
    app = read(APP)
    logo_b64 = base64.b64encode(open(LOGO, "rb").read()).decode()

    # 内联的 JS 不能含 </script 字面量，否则会提前闭合 script 标签
    for name, text in (("config.js", cfg), ("app.js", app)):
        assert "</script" not in text.lower(), f"{name} 中不能包含 </script 字面量"

    # 1) 移除 PWA 相关的 <link>（单文件版无 manifest/图标文件）
    html = re.sub(r'\n<link rel="manifest"[^>]*>', "", html)
    html = re.sub(r'\n<link rel="apple-touch-icon"[^>]*>', "", html)

    # 2) 移除 Service Worker 注册脚本
    html = re.sub(
        r'<script>\s*/\* PWA：离线可用[\s\S]*?</script>',
        "<!-- 单文件离线版：未注册 Service Worker -->",
        html,
    )

    # 3) 内联样式
    assert '<link rel="stylesheet" href="style.css">' in html, "未找到 style.css 引用"
    html = html.replace(
        '<link rel="stylesheet" href="style.css">',
        "<style>\n" + css + "\n</style>",
    )

    # 4) 内联配置：logo 路径换成 base64（其余配置原样保留）
    assert '<script src="config.js"></script>' in html, "未找到 config.js 引用"
    assert 'logo: "logo.jpg"' in cfg, "config.js 中未找到 logo 路径"
    cfg_inline = cfg.replace('logo: "logo.jpg"', f'logo: "data:image/jpeg;base64,{logo_b64}"', 1)
    html = html.replace(
        '<script src="config.js"></script>',
        "<!-- 配置内联（源文件：config.js） -->\n<script>\n" + cfg_inline + "\n</script>",
    )

    # 5) 内联程序
    assert '<script src="app.js"></script>' in html, "未找到 app.js 引用"
    html = html.replace(
        '<script src="app.js"></script>',
        "<!-- 程序内联（源文件：app.js） -->\n<script>\n" + app + "\n</script>",
    )

    # 6) 标题标注版本，避免与在线版混淆
    html = html.replace(
        "<title>工程运维维保报告生成器</title>",
        "<title>工程运维维保报告生成器（单文件离线版）</title>",
    )

    with open(OUT, "w", encoding="utf-8") as f:
        f.write(html)

    size = os.path.getsize(OUT) / 1024
    print(f"✅ 已生成：{OUT}  ({size:.1f} KB)")
    print("   双击即可使用，无需服务器、无任何网络请求。")


if __name__ == "__main__":
    main()
