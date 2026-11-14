/* 验证「服务器地址只有一个真源」：
 *   唯一真源 = config.js 的 APP_CONFIG.remoteConfig.url
 *   其它地方必须是派生/引用，不能各写一份地址（历史上散在 6 处，换域名必漏改）。
 * 运行：node verify_single_url.js （不依赖 jsdom）
 */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (detail ? '  → ' + detail : '')); }
}

const CFG = read('config.js');
const APP = read('app.js');
const SINGLE = read('维保报告生成器-单文件版.html');
const EDITOR = read('config-editor.html');
const GRADLE = read('android/app/build.gradle');
const JAVA = read('android/app/src/main/java/com/crmixc/maintenance/MainActivity.java');
const VSYNC = read('verify_remote_sync.js');

/* 1) 真源可解析 */
const m = CFG.match(/remoteConfig\s*:\s*\{[\s\S]*?url\s*:\s*"([^"]+)"/);
check('config.js 能解析出 remoteConfig.url', !!m, '正则未命中');
const URL_FULL = m ? m[1] : '';
const HOST = URL_FULL.replace(/^https?:\/\//, '').split('/')[0];
check('真源是 https 地址', /^https:\/\/[^/]+\/.+/.test(URL_FULL), URL_FULL);
/* 关键回归守卫：远程模板必须走独立路径。
 * 若真源指回 /config.js，浏览器启动时加载的就是 R2 内容，而 R2 里那份若缺
 * remoteConfig 就会报「远程同步已关闭」——定义地址的文件被自己覆盖的死循环。 */
check('真源指向 /config.remote.js（不能是 /config.js）',
  /\/config\.remote\.js$/.test(URL_FULL), URL_FULL);

/* 2) app.js 不再自带第二份地址（现在是一段 IIFE：做 enabled 归一化，但不得含地址） */
const appRemote = APP.match(/const REMOTE_CFG = \(function\(\)\{[\s\S]*?\}\)\(\);/);
check('app.js 的 REMOTE_CFG 兜底不含地址', !!appRemote && !/https?:/.test(appRemote[0]),
  appRemote ? appRemote[0].slice(0, 90) : '没找到 REMOTE_CFG 定义');
check('REMOTE_CFG 兼容字符串 "true"/"1"（编辑器手改后也能识别）',
  !!appRemote && /toLowerCase\(\) === "true"/.test(appRemote[0]));
check('REMOTE_CFG 缺配置时标记 missing（用于区分「没配」与「关掉」）',
  !!appRemote && /missing: true/.test(appRemote[0]));
check('app.js 里没有硬编码的 config.js 地址', APP.indexOf('https://' + HOST) === -1);

/* 3) 单文件版是构建产物，必须与真源一致（app.js 已不自带地址，只剩内联配置 1 处） */
const singleCount = SINGLE.split(HOST).length - 1;
check('单文件版内嵌地址与真源一致（1 处）', singleCount === 1, '出现 ' + singleCount + ' 次');

/* 4) 编辑器：Worker 地址输入框的 placeholder 跟随真源 */
const ph = EDITOR.match(/id="r2Endpoint"[^>]*placeholder="([^"]+)"/);
/* 读、写已分成两个 Worker（2026-11-14）：读取走站点 Worker（同源代理 R2），
 * 写入走 config-manager。placeholder 指的是写入端，因此**不该**等于读取端。 */
check('编辑器写入口指向独立的编辑端（读取端不支持 PUT，不能混用）',
  !!ph && /^https:\/\/[a-z0-9.-]+$/.test(ph[1]) && ph[1] !== 'https://' + HOST,
  ph ? ph[1] : '没找到 #r2Endpoint');
const edUrl = EDITOR.match(/remoteConfig\s*:\s*\{[\s\S]*?url\s*:\s*"([^"]+)"/);
check('编辑器默认配置模板里的地址与真源一致', !!edUrl && edUrl[1] === URL_FULL,
  edUrl ? edUrl[1] : '没找到 remoteConfig');

/* 5) 测试脚本不再维护自己的 host */
check('verify_remote_sync 从 config.js 解析 host', VSYNC.indexOf("'" + HOST + "'") === -1);

/* 6) Android：地址只在构建期注入，Java 不手写 */
check('MainActivity 没有硬编码服务器地址', JAVA.indexOf('https://' + HOST) === -1);
check('MainActivity 使用 BuildConfig.CONFIG_URL', /BuildConfig\.CONFIG_URL/.test(JAVA));
check('MainActivity 支持 App 内覆盖地址', /getSharedPreferences/.test(JAVA) && /config_url/.test(JAVA));
check('MainActivity 菜单有「服务器地址」入口', /showConfigUrlDialog/.test(JAVA) && /"服务器地址"/.test(JAVA));

/* 7) Gradle 构建期从 config.js 抽取 */
check('build.gradle 从 ../../config.js 解析地址',
  /file\(['"]\.\.\/\.\.\/config\.js['"]\)/.test(GRADLE) && /remoteConfig/.test(GRADLE));
check('build.gradle 注入 buildConfigField CONFIG_URL',
  /buildConfigField\s+"String"\s*,\s*"CONFIG_URL"/.test(GRADLE));
check('build.gradle 打开了 buildConfig', /buildConfig\s+true/.test(GRADLE));

/* 8) Gradle 里的正则与真源匹配（保证构建期拿到的确实是这一条） */
const gre = /remoteConfig\s*:\s*\{[\s\S]*?url\s*:\s*"([^"]+)"/;
const gm = CFG.match(gre);
check('Gradle 用的同一正则能命中真源', !!gm && gm[1] === URL_FULL);

/* 9) App 要读站点完整配置 /config.js，不是远程模板 /config.remote.js */
check('build.gradle 只取真源的 origin 再拼 /config.js',
  /def siteOrigin/.test(GRADLE) && /siteOrigin \+ '\/config\.js'/.test(GRADLE));
check('buildConfigField 注入的是 configUrl（不是模板地址）',
  /\$\{configUrl\}/.test(GRADLE));
check('彻底没有直接用 remoteConfigUrl 注入 BuildConfig',
  !/buildConfigField[\s\S]{0,80}remoteConfigUrl/.test(GRADLE));

console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
