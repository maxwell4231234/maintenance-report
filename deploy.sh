#!/usr/bin/env bash
# ============================================================
# deploy.sh — 维保报告生成器 一键部署到阿里云 ECS
#
#   本地项目目录 → tar(排除 android/.git/.workbuddy) → Workbench 上传
#   → 服务器解包到 stage 目录 → 原子切换 → 权限修正 → 线上验证
#
# 用法:
#   ./deploy.sh                  # 部署（保留服务器上的 config/config.json）
#   ./deploy.sh --with-config    # 连 config/config.json 一起覆盖（本地为准）
#   ./deploy.sh --no-verify      # 跳过 HTTP 验证
#   ./deploy.sh -h | --help
#
# 前置:
#   * 本机已装 workbench CLI（~/.local/bin/workbench）并配好 AK（~/.workbench/config.json）
#   * 密码文件 ~/.config/maintenance-report-deploy.token（不存在会自动生成）
#     该密码用于 server/auth.php 的进入密码，部署时自动写入服务器上的 PHP 文件，
#     仓库里始终保留占位符。忘了密码就 cat 这个文件。
# ============================================================
set -euo pipefail

# ---------- 可覆盖配置（环境变量优先）----------
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTANCE_ID="${ECS_INSTANCE_ID:-i-2vc1t6912n5c1qdqt6o9}"
REGION="${ECS_REGION:-cn-chengdu}"
REMOTE_DIR="${REMOTE_DIR:-/home/maintenance-report}"
VERIFY_URL="${VERIFY_URL:-https://maintenance-report.4231234.xyz/}"
TOKEN_FILE="${DEPLOY_TOKEN_FILE:-$HOME/.config/maintenance-report-deploy.token}"

KEEP_CONFIG=1
VERIFY=1
for arg in "$@"; do
  case "$arg" in
    --with-config) KEEP_CONFIG=0 ;;
    --no-verify)   VERIFY=0 ;;
    -h|--help)     sed -n '2,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "未知参数: $arg（用 --help 查看用法）" >&2; exit 2 ;;
  esac
done

# 排除清单：Android 工程、版本库、agent 记忆、构建/临时产物
EXCLUDES=(
  "./android" "./.git" "./.workbuddy" "./deploy.sh"
  "./__pycache__" "./.DS_Store" "./.idea" "./.gradle"
  "./.verify-build-*" "./.Trash-0"
  "*/.DS_Store" "*.pyc" "*.iml"
)

log() { printf '\033[36m[deploy]\033[0m %s\n' "$*"; }
die() { printf '\033[31m[deploy] 失败:\033[0m %s\n' "$*" >&2; exit 1; }

command -v workbench >/dev/null || die "找不到 workbench 命令（PATH 里加 ~/.local/bin）"
[ -f "$PROJECT_DIR/index.html" ] || die "$PROJECT_DIR 看起来不是项目根目录（缺 index.html）"

# ---------- 1. 进入密码 ----------
mkdir -p "$(dirname "$TOKEN_FILE")"
if [ ! -s "$TOKEN_FILE" ]; then
  umask 077
  if command -v python3 >/dev/null; then
    python3 -c 'import secrets;print(secrets.token_urlsafe(12))' > "$TOKEN_FILE"
  else
    openssl rand -base64 24 | tr -d '/+=\n' | cut -c1-16 > "$TOKEN_FILE"
  fi
  log "已生成进入密码: $TOKEN_FILE"
fi
TOKEN="$(tr -d '\r\n' < "$TOKEN_FILE")"
[ -n "$TOKEN" ] || die "密码文件为空: $TOKEN_FILE"

# ---------- 2. 本地打包 ----------
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
STAGE="$WORK/stage"
mkdir -p "$STAGE"

tar -cf - -C "$PROJECT_DIR" "${EXCLUDES[@]/#/--exclude=}" . 2>/dev/null | tar -xf - -C "$STAGE" \
  || die "打包失败"

# 服务器版 auth.php 写入真实密码（仓库里保持占位符，避免密码进 git）
AUTH_PHP="$STAGE/server/auth.php"
if [ -f "$AUTH_PHP" ]; then
  python3 - "$AUTH_PHP" "$TOKEN" <<'PY'
import re, sys
path, pw = sys.argv[1], sys.argv[2]
src = open(path, encoding='utf-8').read()
# 只改行首的 const PASSWORD，不会打到注释里的示例
src2 = re.sub(r"^(const PASSWORD\s*=\s*)'[^']*';",
              lambda m: f"{m.group(1)}'{pw}';", src, count=1, flags=re.M)
if src2 == src and pw not in src:
    sys.exit("auth.php 里没找到 const PASSWORD 行，密码注入失败")
open(path, 'w', encoding='utf-8').write(src2)
PY
else
  log "警告: 没有 server/auth.php，跳过密码注入（页面会退化成本地口令）"
fi

TARBALL="$WORK/maintenance-report-deploy.tar.gz"
tar -czf "$TARBALL" -C "$STAGE" . || die "压缩失败"
PKG_SIZE="$(du -h "$TARBALL" | cut -f1)"
log "打包完成 ($PKG_SIZE)，已排除 android/.git/.workbuddy"

# ---------- 3. 远端执行脚本 ----------
REMOTE_SH="$WORK/remote-deploy.sh"
cat > "$REMOTE_SH" <<'EOS'
#!/usr/bin/env bash
set -euo pipefail
TARBALL="$1"; TARGET="$2"; KEEP_CONFIG="$3"
STAGE="$TARGET.stage"; OLD="$TARGET.old"

rm -rf "$STAGE" "$OLD"
mkdir -p "$STAGE"
tar -xzf "$TARBALL" -C "$STAGE"
echo "[remote] 已解包到 $STAGE"

# 保留服务器上的配置（编辑器可能改过）
if [ "$KEEP_CONFIG" = "1" ] && [ -f "$TARGET/config/config.json" ]; then
  cp -a "$TARGET/config/config.json" "$STAGE/config/config.json"
  echo "[remote] 保留服务器 config/config.json"
fi

# 权限：静态文件 www-data 只读，config/ 可写（供配置编辑器保存）
chown -R www-data:www-data "$STAGE"
find "$STAGE" -type d -exec chmod 755 {} +
find "$STAGE" -type f -exec chmod 644 {} +
if [ -d "$STAGE/config" ]; then
  chmod 775 "$STAGE/config"
  [ -f "$STAGE/config/config.json" ] && chmod 664 "$STAGE/config/config.json"
fi

# 原子切换
mv "$TARGET" "$OLD"
mv "$STAGE" "$TARGET"
rm -rf "$OLD"
rm -f "$TARBALL"

echo "[remote] 切换完成: $TARGET"
ls -la "$TARGET"
EOS

REMOTE_TAR="/tmp/maintenance-report-deploy.tar.gz"
REMOTE_CMD="/tmp/maintenance-report-remote-$$.sh"

log "上传到 $INSTANCE_ID ($REGION) ..."
workbench upload -i "$INSTANCE_ID" -r "$REGION" -f "$TARBALL" "$REMOTE_TAR" >/dev/null || die "tarball 上传失败"
workbench upload -i "$INSTANCE_ID" -r "$REGION" -f "$REMOTE_SH" "$REMOTE_CMD" >/dev/null || die "远端脚本上传失败"

# ---------- 4. 远端解包与切换 ----------
log "远端执行部署 ..."
workbench exec -i "$INSTANCE_ID" -r "$REGION" --timeout 180 \
  -c "bash $REMOTE_CMD $REMOTE_TAR $REMOTE_DIR $KEEP_CONFIG; rm -f $REMOTE_CMD" || die "远端部署失败"

# ---------- 5. 验证 ----------
if [ "$VERIFY" = "1" ]; then
  log "验证 $VERIFY_URL ..."
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$VERIFY_URL" || echo 000)"
  [ "$code" = "200" ] || die "线上验证失败：HTTP $code"
  log "线上 HTTP $code ✓"
  curl -s -o /dev/null -w '[deploy] app.js %{http_code} | config.json ' --max-time 15 "${VERIFY_URL}app.js"
  curl -s -o /dev/null -w '%{http_code}' --max-time 15 "${VERIFY_URL}config/config.json"
  printf ' | auth.php '
  curl -s --max-time 15 "${VERIFY_URL}server/auth.php" | head -c 120
  echo
fi

log "部署完成 ★"
log "进入配置页的密码：cat $TOKEN_FILE"
