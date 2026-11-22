<?php
/**
 * 配置编辑器登录接口（可选，与 save-config.php 配套）—— 维保报告生成器
 *
 * 作用：
 *   1) 进配置编辑器页面前校验一次密码
 *   2) 登录状态存 PHP session，之后「保存到服务器」直接写，不再问密码
 *
 * 放哪里：站点根目录 /server/auth.php（路径变了要改 config-editor.html 的 AUTH_ENDPOINT）
 *
 * 需要什么：PHP 7.4+。没有 PHP 也能打开编辑器，但页面只能用内置本地口令，
 *          保存也只能「下载后上传」（无法提供真正的写入保护）。
 *
 * 进入密码已按用户要求写死为 13579（见下方 PASSWORD）。
 * 想换密码：只改 PASSWORD 那一行的引号内容，别动 DEFAULT_PASSWORD。
 */

declare(strict_types=1);

/* ============ 配置 ============ */
/* 进入密码（写死）。DEFAULT_PASSWORD 只是占位符哨兵：
 * 若 PASSWORD 被改回占位符，接口会拒绝登录，避免"没设密码却以为设了"。 */
const DEFAULT_PASSWORD = 'CHANGE_ME_请设置进入密码';
const PASSWORD         = '13579';                       // ← 进入配置页的密码
const SESSION_KEY      = 'wb_editor_auth';
const SESSION_TTL      = 8 * 3600;                     // 登录后 8 小时内不用再输

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function reply(int $code, array $body): void
{
    http_response_code($code);
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

session_set_cookie_params([
    'lifetime' => 0,                                   // 关浏览器即失效，服务端另有 TTL
    'path'     => '/',
    'httponly' => true,
    'samesite' => 'Lax',
    'secure'   => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
]);
session_name('WBEDITOR');
session_start();

/** 当前 session 是否是有效登录 */
function is_authed(): bool
{
    if (empty($_SESSION[SESSION_KEY])) {
        return false;
    }
    $at = (int)($_SESSION[SESSION_KEY . '_t'] ?? 0);
    return (time() - $at) < SESSION_TTL;
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

/* ============ 查询登录状态 ============ */
if ($method === 'GET') {
    reply(200, [
        'ok'              => true,
        'authed'          => is_authed(),
        'passwordDefault' => PASSWORD === DEFAULT_PASSWORD,
        'passwordEmpty'   => PASSWORD === '',
        'ttl'             => SESSION_TTL,
    ]);
}

if ($method !== 'POST') {
    header('Allow: GET, POST');
    reply(405, ['ok' => false, 'error' => '只支持 GET / POST']);
}

/* ============ 读取请求体 ============ */
$raw  = file_get_contents('php://input', false, null, 0, 8192);
$data = json_decode($raw === false ? '' : $raw, true);
if (!is_array($data)) {
    reply(400, ['ok' => false, 'error' => '请求体不是合法 JSON']);
}

/* ============ 退出登录 ============ */
if (!empty($data['logout'])) {
    $_SESSION = [];
    if (ini_get('session.use_cookies')) {
        $p = session_get_cookie_params();
        setcookie(session_name(), '', time() - 42000, $p['path'], $p['domain'], $p['secure'], $p['httponly']);
    }
    session_destroy();
    reply(200, ['ok' => true, 'authed' => false]);
}

/* ============ 登录 ============ */
if (PASSWORD === DEFAULT_PASSWORD) {
    /* 占位符是公开的（源码在仓库里），等于没设密码，一律拒绝登录 */
    reply(503, [
        'ok'    => false,
        'error' => '服务器还没设置进入密码：请编辑 server/auth.php 的 PASSWORD（或跑一次 deploy.sh 自动生成）',
    ]);
}
if (PASSWORD === '') {
    reply(503, ['ok' => false, 'error' => '服务器 PASSWORD 为空，已拒绝登录（空密码等于不设防）']);
}

$pw = (string)($data['password'] ?? '');
if (!hash_equals(PASSWORD, $pw)) {
    usleep(400000);                                    // 放慢暴力尝试
    reply(401, ['ok' => false, 'error' => '密码不正确']);
}

session_regenerate_id(true);                      // 防会话固定
$_SESSION[SESSION_KEY]          = true;
$_SESSION[SESSION_KEY . '_t']   = time();
reply(200, ['ok' => true, 'authed' => true, 'ttl' => SESSION_TTL]);
