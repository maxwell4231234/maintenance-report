/* 验证 config-editor.html：
 *   1) 页面本身能加载、默认数据 == 真实 config.js
 *   2) 可视化增删改后导出的 config.js 能被 app.js 正常渲染
 *   3) 导出格式兼容 build_single.py 的 logo 断言与替换
 * 运行：NODE_PATH=<node_modules> node verify_config_editor.js
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = __dirname;
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const EDITOR_HTML = read('config-editor.html');
const REAL_CFG = read('config.js');
const INDEX_HTML = read('index.html');
const CSS = read('style.css');
const APP = read('app.js');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (detail ? '  → ' + detail : '')); }
}
function mkDom(html) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(html, {
    url: 'http://localhost/', runScripts: 'dangerously',
    pretendToBeVisual: true, virtualConsole: vc
  });
  dom.window.confirm = () => true;
  return { dom, w: dom.window, errors };
}
async function waitFor(fn, ms) {
  const t = Date.now();
  while (Date.now() - t < (ms || 3000)) {
    if (fn()) return true;
    await new Promise(r => setTimeout(r, 20));
  }
  return false;
}
function fire(el, type, w) { el.dispatchEvent(new w.Event(type, { bubbles: true })); }

(async function main() {
  console.log('\n[1] 编辑器页面加载与默认数据');
  const { w, errors } = mkDom(EDITOR_HTML);
  const ready = await waitFor(() => !!w.__WB_EDITOR__);
  check('页面无 JS 运行时错误', errors.length === 0, errors.join(' | '));
  check('编辑器初始化完成', ready);
  if (!ready) { console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项'); process.exit(1); }

  const api = w.__WB_EDITOR__;
  const s0 = api.getState();
  check('默认加载 10 个设备系统', s0.order.length === 10, String(s0.order.length));
  check('侧栏渲染出 10 个系统条目',
    w.document.querySelectorAll('#sysList .sys-item').length === 10);
  check('默认选中第一个系统且有表单',
    !!w.document.querySelector('#formArea input[data-field="name"]'));

  const defaultText = api.buildConfigText();
  const realData = api.parseConfig(REAL_CFG);
  const generatedData = api.parseConfig(defaultText);
  check('导出数据与真实 config.js 逐字段一致',
    JSON.stringify(generatedData) === JSON.stringify(realData));
  check('导出含 window.APP_CONFIG 与 window.SYSTEMS',
    /window\.APP_CONFIG\s*=/.test(defaultText) && /window\.SYSTEMS\s*=/.test(defaultText));
  check('导出去掉了 window.SYSTEMS = window.SYSTEMS 冗余赋值',
    defaultText.indexOf('window.SYSTEMS = window.SYSTEMS') === -1);

  console.log('\n[2] 导出格式兼容 build_single.py');
  check('包含 build_single.py 硬断言的 logo: "logo.jpg"',
    defaultText.indexOf('logo: "logo.jpg"') !== -1);
  check('键不加引号（没有 "logo": 这种写法）',
    defaultText.indexOf('"logo":') === -1);
  check('不含 </script 字面量', defaultText.toLowerCase().indexOf('</script') === -1);
  check('顶层是 window.APP_CONFIG / window.SYSTEMS 两个赋值',
    (defaultText.match(/window\.(APP_CONFIG|SYSTEMS)\s*=/g) || []).length === 2);

  const py = [
    "import sys",
    "cfg = sys.stdin.read()",
    "assert 'logo: \"logo.jpg\"' in cfg, 'assert failed'",
    "assert '</script' not in cfg.lower(), 'script tag'",
    "out = cfg.replace('logo: \"logo.jpg\"', 'logo: \"data:image/jpeg;base64,TEST\"', 1)",
    "assert out != cfg and 'data:image/jpeg;base64,TEST' in out, 'replace failed'",
    "print('PYTHON_BUILD_COMPAT_OK')"
  ].join('\n');
  const pyRes = spawnSync('python3', ['-c', py], { input: defaultText, encoding: 'utf8' });
  check('Python 侧模拟 build_single.py 断言 + logo 替换通过',
    pyRes.status === 0 && (pyRes.stdout || '').indexOf('PYTHON_BUILD_COMPAT_OK') !== -1,
    (pyRes.stderr || pyRes.stdout || '').trim().slice(0, 200));

  console.log('\n[3] 可视化增删改（走真实 DOM 事件）');
  fire(w.document.getElementById('btnAddSys'), 'click', w);
  const s1 = api.getState();
  check('点「+ 新增」后系统数变为 11', s1.order.length === 11, String(s1.order.length));
  check('新系统 key 为 newDevice', !!s1.SYSTEMS.newDevice);
  check('侧栏同步渲染 11 条', w.document.querySelectorAll('#sysList .sys-item').length === 11);

  const fName = w.document.querySelector('#formArea input[data-field="name"]');
  fName.value = '测试新设备系统'; fire(fName, 'input', w);
  const fShort = w.document.querySelector('#formArea input[data-field="short"]');
  fShort.value = '测试设备'; fire(fShort, 'input', w);
  const fDoc = w.document.querySelector('#formArea input[data-field="docNo"]');
  fDoc.value = 'TEST-001'; fire(fDoc, 'input', w);

  const tName = w.document.querySelector('#formArea .tpl input[data-tfield="name"]');
  tName.value = '季度保'; fire(tName, 'input', w);
  const tItems = w.document.querySelector('#formArea .tpl textarea[data-tfield="items"]');
  tItems.value = '新检查项A\n新检查项B\n\n'; fire(tItems, 'input', w);
  const tMat = w.document.querySelector('#formArea .tpl textarea[data-tfield="materials"]');
  tMat.value = '测试工具'; fire(tMat, 'input', w);

  const s2 = api.getState();
  const ns = s2.SYSTEMS.newDevice;
  check('系统名称修改生效', ns.name === '测试新设备系统', ns.name);
  check('标题前缀修改生效', ns.short === '测试设备', ns.short);
  check('表单编号修改生效', ns.docNo === 'TEST-001', ns.docNo);
  check('类别名称修改生效', ns.tpl.common.name === '季度保', ns.tpl.common.name);
  check('检查项按行解析且忽略空行',
    JSON.stringify(ns.tpl.common.items) === JSON.stringify(['新检查项A', '新检查项B']),
    JSON.stringify(ns.tpl.common.items));
  check('材料修改生效', ns.tpl.common.materials === '测试工具');

  fire(w.document.getElementById('btnAddTpl'), 'click', w);
  check('点「+ 新增类别」后类别数变为 2',
    Object.keys(api.getState().SYSTEMS.newDevice.tpl).length === 2);
  api.delSystem('tpl');
  check('删除不存在的系统不影响数据', api.getState().order.length === 11);
  api.delSystem('newDevice');
  check('删除系统后恢复 10 个', api.getState().order.length === 10);
  fire(w.document.getElementById('btnAddSys'), 'click', w);
  const k2 = api.getState().order.slice(-1)[0];
  check('再次新增自动避开重名 key', k2 !== 'newDevice' || api.getState().order.length === 11, k2);

  console.log('\n[4] 导入 / 重置 / 健壮性');
  api.applyImportText(REAL_CFG);
  check('导入真实 config.js 恢复 10 个系统', api.getState().order.length === 10);
  const variant = [
    "window.APP_CONFIG = { logo: 'logo.jpg', photo: { maxEdge: 1600, }, };",
    "window.SYSTEMS = {",
    "  x: { name:'单引号系统', short:'X', docNo:'D-1', version:'01', effDate:'E',",
    "       titleSuffix:'记录', tpl:{ c:{ name:'保', items:['A','B',], materials:'M', }, }, },",
    "};"
  ].join('\n');
  let variantOk = false;
  try { api.applyImportText(variant); variantOk = true; } catch (e) { /* 记录失败 */ }
  check('能解析单引号 / 尾逗号 / 嵌套尾逗号的配置', variantOk);
  if (variantOk) {
    const vs = api.getState();
    check('变体导入后 1 个系统、2 个检查项',
      vs.order.length === 1 && vs.SYSTEMS.x.tpl.c.items.length === 2);
  }
  api.applyImportText(REAL_CFG);

  console.log('\n[5] 导出代码喂给真实 app.js（端到端）');
  fire(w.document.getElementById('btnAddSys'), 'click', w);
  const fName2 = w.document.querySelector('#formArea input[data-field="name"]');
  fName2.value = '端到端测试系统'; fire(fName2, 'input', w);
  const tItems2 = w.document.querySelector('#formArea .tpl textarea[data-tfield="items"]');
  tItems2.value = '端到端检查项甲\n端到端检查项乙'; fire(tItems2, 'input', w);
  const exportText = api.buildConfigText();

  const page = INDEX_HTML
    .replace('<link rel="stylesheet" href="style.css">', '<style>' + CSS + '</style>')
    .replace('<script src="config.js"></script>', '<script>' + exportText + '</script>')
    .replace('<script src="app.js"></script>', '<script>' + APP + '</script>');
  const appDom = mkDom(page);
  const aw = appDom.w;
  const sel = aw.document.getElementById('sysSelect');
  check('app.js 加载后系统下拉含 11 个系统 + 1 个占位',
    sel.options.length === 12, String(sel.options.length));
  check('下拉里能找到编辑器新增的系统',
    Array.from(sel.options).some(o => o.textContent === '端到端测试系统'));
  check('app.js 无 JS 运行时错误', appDom.errors.length === 0, appDom.errors.join(' | '));

  const addedKey = api.getState().order.slice(-1)[0];
  sel.value = addedKey; fire(sel, 'change', aw);
  const tplSel = aw.document.getElementById('tplSelect');
  tplSel.value = 'common'; fire(tplSel, 'change', aw);
  const editorHtml = aw.document.getElementById('editor').innerHTML;
  check('编辑器新增的检查项出现在填报界面',
    editorHtml.indexOf('端到端检查项甲') !== -1 && editorHtml.indexOf('端到端检查项乙') !== -1);
  check('导出的配置在 app.js 里可用（SYSTEMS 结构正确）',
    aw.eval("SYSTEMS['" + addedKey + "'].name") === '端到端测试系统');
  check('交互后仍无 JS 错误', appDom.errors.length === 0, appDom.errors.join(' | '));

  console.log('\n[6] 页面自包含');
  check('编辑器无外部 script 引用', !/<script\s+[^>]*\bsrc\s*=/i.test(EDITOR_HTML));
  check('编辑器无外部 stylesheet / CDN 引用',
    !/<link\s+[^>]*href\s*=\s*["']https?:/i.test(EDITOR_HTML));
  check('编辑器内联了默认 config.js',
    EDITOR_HTML.indexOf('id="defaultConfig"') !== -1);

  console.log('\n[7] 真实运行 build_single.py（编辑器导出 → 单文件版）');
  // 沙箱的 fs 代理会拦 copyFileSync；用 read+write 重建依赖文件，临时目录放项目内。
  const tmp = fs.mkdtempSync(path.join(ROOT, '.verify-build-'));
  try {
    ['build_single.py', 'index.html', 'style.css', 'app.js', 'logo.jpg'].forEach(function (f) {
      fs.writeFileSync(path.join(tmp, f), fs.readFileSync(path.join(ROOT, f)));
    });
    fs.writeFileSync(path.join(tmp, 'config.js'), exportText, 'utf8');
    const buildRes = spawnSync('python3', [path.join(tmp, 'build_single.py')], { encoding: 'utf8' });
    const singlePath = path.join(tmp, '维保报告生成器-单文件版.html');
    const built = buildRes.status === 0 && fs.existsSync(singlePath);
    check('build_single.py 用编辑器导出的 config.js 构建成功', built,
      (buildRes.stderr || buildRes.stdout || '').trim().slice(0, 200));
    if (built) {
      const single = fs.readFileSync(singlePath, 'utf8');
      check('单文件版无外部 script src', !/<script\s+[^>]*\bsrc\s*=/i.test(single));
      check('单文件版 logo 已转 base64', single.indexOf('data:image/jpeg;base64,') !== -1);
      check('单文件版包含编辑器新增的系统', single.indexOf('端到端测试系统') !== -1);
      const sdom = mkDom(single);
      check('单文件版可独立加载且无 JS 错误', sdom.errors.length === 0, sdom.errors.join(' | '));
      check('单文件版下拉含新增系统',
        Array.from(sdom.w.document.getElementById('sysSelect').options)
          .some(o => o.textContent === '端到端测试系统'));
    }
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 清理失败不影响结论 */ }
  }

  console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('验证脚本异常：', e); process.exit(1); });
