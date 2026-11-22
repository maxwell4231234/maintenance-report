#!/usr/bin/env bash
# ============================================================
# deploy.sh — 维保报告生成器 一键部署到阿里云 ECS
#
#   本地项目目录 → tar(排除 android/.git/.workbuddy) → Workbench 上传
#   → 服务器解包到 stage 目录 → 原子切换 → 权限修正 → 线上验证
#
# 用法:
#   ./deploy.sh                  # 部署（config/config.json 不上传，服务器那份保持不动）
#   ./deploy.sh --no-verify      # 跳过 HTTP 验证
#   ./deploy.sh -h | --help
#
# 前置:
#   * 本机已装 workbench CLI（~/.local/bin/workbench）并配好 AK（~/.workbench/config.json）
#   * 进入配置页的密码写死在 server/auth.php 的 const PASSWORD（当前 13579），
#     部署时原样上传，不做任何替换。想换密码改那一行即可。
# ============================================================
set -euo pipefail

# ---------- 可覆盖配置（环境变量优先）----------
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTANCE_ID="${ECS_INSTANCE_ID:-i-2vc1t6912n5c1qdqt6o9}"
REGION="${ECS_REGION:-cn-chengdu}"
REMOTE_DIR="${REMOTE_DIR:-/home/maintenance-report}"
VERIFY_URL="${VERIFY_URL:-https://4231234.xyz/maintenance-report/}"

VERIFY=1
for arg in "$@"; do
  case "$arg" in
    --no-verify)   VERIFY=0 ;;
    -h|--help)     sed -n '2,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "未知参数: $arg（用 --help 查看用法）" >&2; exit 2 ;;
  esac
done

# 排除清单：Android 工程、版本库、agent 记忆、构建/临时产物
# config/config.json 一律不上传：线上配置由配置编辑器维护，部署不覆盖
EXCLUDES=(
  "./android" "./.git" "./.workbuddy" "./deploy.sh"
  "./config/config.json" "./config/config.json.bak"
  "./__pycache__" "./.DS_Store" "./.idea" "./.gradle"
  "./.verify-build-*" "./.Trash-0"
  "*/.DS_Store" "*.pyc" "*.iml"
)

log() { printf '\033[36m[deploy]\033[0m %s\n' "$*"; }
die() { printf '\033[31m[deploy] 失败:\033[0m %s\n' "$*" >&2; exit 1; }

command -v workbench >/dev/null || die "找不到 workbench 命令（PATH 里加 ~/.local/bin）"
[ -f "$PROJECT_DIR/index.html" ] || die "$PROJECT_DIR 看起来不是项目根目录（缺 index.html）"

# 记录线上 config.json 指纹，用于部署后校验「没被覆盖」
CONFIG_MD5_BEFORE="$(curl -s --max-time 15 "${VERIFY_URL}config/config.json" 2>/dev/null | md5sum | cut -d' ' -f1)"

# ---------- 1. 本地打包 ----------
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
STAGE="$WORK/stage"
mkdir -p "$STAGE"

tar -cf - -C "$PROJECT_DIR" "${EXCLUDES[@]/#/--exclude=}" . 2>/dev/null | tar -xf - -C "$STAGE" \
  || die "打包失败"

# 进入密码写死在 server/auth.php（const PASSWORD），原样上传，不做替换
[ -f "$STAGE/server/auth.php" ] || log "警告: 没有 server/auth.php，页面会退化成本地口令"

TARBALL="$WORK/maintenance-report-deploy.tar.gz"
tar -czf "$TARBALL" -C "$STAGE" . || die "压缩失败"
PKG_SIZE="$(du -h "$TARBALL" | cut -f1)"
log "打包完成 ($PKG_SIZE)，已排除 android/.git/.workbuddy/config.json"

# ---------- 3. 远端执行脚本 ----------
REMOTE_SH="$WORK/remote-deploy.sh"
cat > "$REMOTE_SH" <<'EOS'
#!/usr/bin/env bash
set -euo pipefail
TARBALL="$1"; TARGET="$2"; KEEP_CONFIG="${3:-1}"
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
  -c "bash $REMOTE_CMD $REMOTE_TAR $REMOTE_DIR 1; rm -f $REMOTE_CMD" || die "远端部署失败"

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

  CONFIG_MD5_AFTER="$(curl -s --max-time 15 "${VERIFY_URL}config/config.json" 2>/dev/null | md5sum | cut -d' ' -f1)"
  if [ "$CONFIG_MD5_BEFORE" = "$CONFIG_MD5_AFTER" ]; then
    log "config.json 未被改动 ✓ (md5 ${CONFIG_MD5_AFTER:0:12}…)"
  else
    log "警告: config.json 变了！before=${CONFIG_MD5_BEFORE:0:12}… after=${CONFIG_MD5_AFTER:0:12}…"
  fi
fi

log "部署完成 ★"
log "进入配置页的密码见 server/auth.php 的 const PASSWORD（当前 13579）"
