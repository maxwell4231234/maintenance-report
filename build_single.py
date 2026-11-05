#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_single.py —— 由多文件版生成"单文件离线版"

用法（在本目录下）：
    python3 build_single.py

输入：index.html + templates.js + logo.jpg
输出：../维保报告生成器-单文件版.html

每次修改 index.html 或 templates.js 后执行本脚本，即可保持两版一致。
"""
import base64
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "index.html")
TPL = os.path.join(HERE, "templates.js")
LOGO = os.path.join(HERE, "logo.jpg")
OUT = os.path.join(os.path.dirname(HERE), "维保报告生成器-单文件版.html")
OUT_IN_REPO = os.path.join(HERE, "维保报告生成器-单文件版.html")  # 仓库内副本，随 git 提交


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def main():
    for p in (SRC, TPL, LOGO):
        if not os.path.exists(p):
            sys.exit(f"缺少文件：{p}")

    html = read(SRC)
    tpl = read(TPL)
    logo_b64 = base64.b64encode(open(LOGO, "rb").read()).decode()

    # 1) 移除 PWA 相关的 <link>（单文件版无 manifest/图标文件）
    html = re.sub(r'\n<link rel="manifest"[^>]*>', "", html)
    html = re.sub(r'\n<link rel="apple-touch-icon"[^>]*>', "", html)

    # 2) 移除 Service Worker 注册脚本
    html = re.sub(
        r'<script>\s*/\* PWA：离线可用[\s\S]*?</script>',
        "<!-- 单文件离线版：未注册 Service Worker -->",
        html,
    )

    # 3) 用内联 script 替换 templates.js 引用
    assert '<script src="templates.js"></script>' in html, "未找到 templates.js 引用"
    html = html.replace(
        '<script src="templates.js"></script>',
        "<!-- 模板数据内联（源文件：templates.js） -->\n<script>\n" + tpl + "\n</script>",
    )

    # 4) logo 改回 base64 内嵌
    assert 'const LOGO = "logo.jpg";' in html, "未找到 LOGO 引用"
    html = html.replace(
        'const LOGO = "logo.jpg";',
        f'const LOGO = "data:image/jpeg;base64,{logo_b64}";',
    )

    # 5) 标题标注版本，避免与在线版混淆
    html = html.replace(
        "<title>工程运维维保报告生成器</title>",
        "<title>工程运维维保报告生成器（单文件离线版）</title>",
    )

    with open(OUT, "w", encoding="utf-8") as f:
        f.write(html)
    with open(OUT_IN_REPO, "w", encoding="utf-8") as f:
        f.write(html)

    size = os.path.getsize(OUT) / 1024
    print(f"✅ 已生成：{OUT}  ({size:.1f} KB)")
    print(f"✅ 已同步仓库内副本：{OUT_IN_REPO}")
    print("   双击即可使用，无需服务器、无任何网络请求。")


if __name__ == "__main__":
    main()
