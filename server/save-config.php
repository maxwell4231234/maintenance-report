<?php
/**
 * 配置保存接口（可选）—— 维保报告生成器
 *
 * 作用：让 config-editor.html 里的「保存到服务器」把 JSON 直接写回
 *      站点根目录的 config/config.json，不用每次下载再上传。
 *
 * 放哪里：站点根目录 /server/save-config.php
 *         页面里探测的就是这个路径，路径变了要改编辑器里的 SAVE_ENDPOINT。
 *
 * 需要什么：PHP 7.4+（阿里云 ECS 上 Nginx + php-fpm，或宝塔直接建站都自带）。
 *          没有 PHP 也能用——不部署这个文件，编辑器会自动退化成「下载后上传」。
 *
 * 部署后要做的两件事：
 *   1) 把 server/auth.php 里的 PASSWORD 设成进入密码（登录后本接口不再问密码）
 *   2) 确认 www-data / nobody 对 config/ 目录有写权限：
 *        chown -R www-data:www-data /var/www/maintenance-report/config
 */

declare(strict_types=1);

/* ============ 配置 ============ */
const CONFIG_REL    = __DIR__ . '/../config/config.json';  // 相对本文件的配置路径
const MAX_BYTES     = 2 * 1024 * 1024;                     // 2MB 上限
const KEEP_BAK      = true;                                // 覆盖前留一份 .bak

/* 与 auth.php 共用同一个 session */
session_set_cookie_params([
    'lifetime' => 0,
    'path'     => '/',
    'httponly' => true,
    'samesite' => 'Lax',
    'secure'   => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
]);
session_name('WBEDITOR');
session_start();

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function reply(int $code, array $body): void
{
    http_response_code($code);
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function is_authed(): bool
{
    return !empty($_SESSION['wb_editor_auth'])
        && (time() - (int)($_SESSION['wb_editor_auth_t'] ?? 0)) < 8 * 3600;
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

/* ============ 健康检查：编辑器启动时探测一次 ============ */
if ($method === 'GET') {
    reply(200, [
        'ok'        => true,
        'writable'  => is_writable(dirname(CONFIG_REL)) || (file_exists(CONFIG_REL) && is_writable(CONFIG_REL)),
        'hasConfig' => file_exists(CONFIG_REL),
        'php'       => PHP_VERSION,
        'authed'    => is_authed(),
    ]);
}

if ($method !== 'POST') {
    header('Allow: GET, POST');
    reply(405, ['ok' => false, 'error' => '只支持 GET / POST']);
}

/* ============ 登录校验（密码在 auth.php 校验，这里只认 session） ============ */
if (!is_authed()) {
    reply(401, ['ok' => false, 'error' => '未登录或登录已过期，请刷新配置页重新输入密码']);
}

/* ============ 读取请求体 ============ */
$raw = file_get_contents('php://input', false, null, 0, MAX_BYTES + 1);
if ($raw === false || $raw === '') {
    reply(400, ['ok' => false, 'error' => '请求体为空']);
}
if (strlen($raw) > MAX_BYTES) {
    reply(413, ['ok' => false, 'error' => '配置过大（上限 2MB）']);
}

$data = json_decode($raw, true);
if (!is_array($data)) {
    reply(400, ['ok' => false, 'error' => '提交的内容不是合法 JSON']);
}
if (!isset($data['systems']) || !is_array($data['systems']) || count($data['systems']) === 0) {
    reply(400, ['ok' => false, 'error' => '配置缺少 systems']);
}
foreach ($data['systems'] as $key => $sys) {
    if (!is_array($sys) || empty($sys['name']) || empty($sys['tpl']) || !is_array($sys['tpl'])) {
        reply(400, ['ok' => false, 'error' => "系统 {$key} 结构不完整"]);
    }
}

/* ============ 原子写入 ============ */
$target = CONFIG_REL;
$dir    = dirname($target);
if (!is_dir($dir) && !mkdir($dir, 0755, true)) {
    reply(500, ['ok' => false, 'error' => '无法创建 config 目录']);
}
if (!is_writable($dir)) {
    reply(500, ['ok' => false, 'error' => 'config 目录不可写，请检查属主/权限']);
}

$pretty = json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
if ($pretty === false) {
    reply(500, ['ok' => false, 'error' => '序列化失败']);
}
$pretty .= "\n";

if (KEEP_BAK && file_exists($target)) {
    @copy($target, $target . '.bak');
}

$tmp = $target . '.tmp';
if (file_put_contents($tmp, $pretty, LOCK_EX) === false) {
    reply(500, ['ok' => false, 'error' => '写入临时文件失败']);
}
if (!rename($tmp, $target)) {
    @unlink($tmp);
    reply(500, ['ok' => false, 'error' => '替换 config.json 失败']);
}

reply(200, [
    'ok'    => true,
    'bytes' => strlen($pretty),
    'at'    => date('c'),
]);
