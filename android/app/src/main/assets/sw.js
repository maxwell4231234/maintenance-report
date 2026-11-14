/* Service Worker —— 缓存静态资源，支持离线使用
 * 源文件结构变更后必须升级 CACHE 版本号，否则老用户仍命中旧缓存。 */
const CACHE = 'wb-report-v7';
const ASSETS = ['./', './index.html', './style.css', './config.js', './app.js', './logo.jpg', './manifest.json', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

/* 网络优先，失败回落缓存：保证每次打开都是最新版，断网也能用 */
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  /* 远程模板 config.js 是跨域 <script>，交给浏览器原生处理，
   * 不要被 SW 缓存（URL 带时间戳，缓存也无意义）。 */
  if (new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('./index.html')))
  );
});
