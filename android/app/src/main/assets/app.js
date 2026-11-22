/* ==========================================================================
 *  app.js —— 程序层
 *
 *  只负责逻辑：配置加载、数据模型、页面渲染、事件、图片压缩、预览、打印、草稿。
 *  设备模板与所有可配置项都在 config/config.json，本文件不需要为了改模板而修改。
 *
 *  启动顺序：fetch config/config.json → 校验 → 建下拉 → 恢复草稿 → 渲染。
 *  配置读取失败时不白屏，给出重试按钮（安卓端还有 AndroidBridge.getConfig 兜底）。
 * ========================================================================== */

/* ============ 一、配置加载 ============ */
const CONFIG_PATH = "config/config.json";

/* 兜底默认值：config.json 缺字段时逐项补齐，保证老配置 / 手改坏了的 JSON 不会直接崩 */
const DEFAULT_CFG = {
  logo: "logo.jpg",
  logoAlt: "华润万象生活 CR MIXC LIFESTYLE",
  footerLeft: "工程运维 · 设备设施维保",
  defaults: { dept: "OPP0-GC", remark: "保养项详见保养工单" },
  photo: { maxEdge: 1600, quality: 0.85 },
  grid6Slots: 6,
  maxExtraItems: 20,
  storageKeys: { mode: "wb_mode", draft: "wb_report_draft" }
};

let CFG = JSON.parse(JSON.stringify(DEFAULT_CFG)); /* 合并后的生效配置 */
/* SYSTEMS 必须是同一个对象引用：重建时原地增删，不要整体赋值 */
const SYSTEMS = {};
let configSource = "默认值";   /* 状态条显示用 */
let configReady = false;

/* 把任意来源的 config.json 归一化成完整配置：缺失字段用默认值补，类型不对就纠正 */
function normCfg(raw) {
  const app = (raw && typeof raw === "object" && raw.app) || {};
  const out = JSON.parse(JSON.stringify(DEFAULT_CFG));
  const copy = (key) => {
    if (app[key] !== undefined && app[key] !== null) {
      out[key] = typeof DEFAULT_CFG[key] === "object" ? Object.assign(out[key], app[key]) : app[key];
    }
  };
  ["logo", "logoAlt", "footerLeft", "defaults", "photo", "grid6Slots", "maxExtraItems", "storageKeys"].forEach(copy);
  out.grid6Slots = Math.max(1, Number(out.grid6Slots) || 6);
  out.maxExtraItems = Math.max(1, Number(out.maxExtraItems) || 20);
  out.photo.maxEdge = Math.max(200, Number(out.photo.maxEdge) || 1600);
  out.photo.quality = Math.min(1, Math.max(0.3, Number(out.photo.quality) || 0.85));
  if (!out.storageKeys.mode) out.storageKeys.mode = "wb_mode";
  if (!out.storageKeys.draft) out.storageKeys.draft = "wb_report_draft";
  return out;
}

/* 结构校验：至少 1 个系统，每个系统要有 name 与非空 tpl，每个类别要有 name 与 items */
function validateSystems(s) {
  if (!s || typeof s !== "object") return "配置里没有 systems 对象";
  const keys = Object.keys(s);
  if (!keys.length) return "systems 为空";
  for (const k of keys) {
    const sys = s[k];
    if (!sys || typeof sys !== "object") return "系统 " + k + " 不是对象";
    if (typeof sys.name !== "string" || !sys.name.trim()) return "系统 " + k + " 缺少 name";
    if (!sys.tpl || typeof sys.tpl !== "object" || !Object.keys(sys.tpl).length) return "系统 " + k + " 缺少保养类别";
    for (const t in sys.tpl) {
      const tpl = sys.tpl[t];
      if (!tpl || typeof tpl.name !== "string") return "系统 " + k + " 的类别 " + t + " 缺少 name";
      if (!Array.isArray(tpl.items)) return "系统 " + k + " 的类别 " + t + " 缺少 items 数组";
    }
  }
  return "";
}

/* 取配置：页面内联（安卓注入）> fetch config/config.json > 安卓 JS 桥 */
async function fetchConfigJSON() {
  if (window.__WB_CONFIG__ && typeof window.__WB_CONFIG__ === "object") {
    configSource = "内置";
    return window.__WB_CONFIG__;
  }
  try {
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 8000) : null;
    let res;
    try {
      res = await fetch(CONFIG_PATH + "?_t=" + Date.now(), {
        cache: "no-store",
        signal: ctl ? ctl.signal : undefined
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    configSource = "服务器";
    return data;
  } catch (e) {
    /* 安卓 WebView 里 file:// 页面可能不允许 fetch 本地文件，走 JS 桥同步取 */
    if (window.AndroidBridge && typeof window.AndroidBridge.getConfig === "function") {
      try {
        const txt = window.AndroidBridge.getConfig();
        if (txt && txt.length > 2) {
          configSource = "内置";
          return JSON.parse(txt);
        }
      } catch (e2) { /* 继续往下抛原始错误 */ }
    }
    throw new Error(/abort/i.test(e && e.name) ? "读取超时（8 秒）" : (e.message || "读取失败"));
  }
}

/* 应用一份配置：归一化 + 校验 + 原地替换 SYSTEMS */
function applyConfigData(raw) {
  const err = validateSystems(raw && raw.systems);
  if (err) throw new Error(err);
  CFG = normCfg(raw);
  for (const k in SYSTEMS) delete SYSTEMS[k];
  for (const k in raw.systems) SYSTEMS[k] = raw.systems[k];
  configReady = true;
}

/* ============ 二、数据模型（双模式共享） ============ */
const state = {
  mode: "pc",
  sys: "", tpl: "",
  /* month：报告月份，显示为「XXXX维保检查记录表(10月)」，默认当前月 */
  cover: { titlePrefix: "", month: "1", dept: "", date: "", archiver: "", reviewer: "", oppo: false, oppoReviewer: "" },
  record: {
    devNo: "", devName: "", devModel: "", devLoc: "", careType: "", careTime: "", owner: "", vendor: "", worker: "",
    materials: "", extraItems: [], testRun: "", remark: "", seq: "", reviewer: "", reviewDate: ""
  },
  items: [],          // 来自模板的检查项
  photoPages: []      // [{type:'grid6'|'single', slots:[{img:dataURL|null, cap:''}]}]
};

/* 配置就绪后初始化默认值（依赖 CFG.defaults / 存储键） */
function initState() {
  state.mode = localStorage.getItem(CFG.storageKeys.mode) || "pc";
  state.cover.month = String(new Date().getMonth() + 1);
  state.cover.dept = CFG.defaults.dept;
  state.cover.date = fmtToday();
  state.record.remark = CFG.defaults.remark;
  state.record.reviewDate = fmtToday();
}

function newPhotoPage(type) {
  return { type, slots: Array.from({ length: type === "grid6" ? CFG.grid6Slots : 1 }, () => ({ img: null, cap: "" })) };
}
function tplObj() { return (state.sys && state.tpl && SYSTEMS[state.sys] && SYSTEMS[state.sys].tpl[state.tpl]) || null; }

/* ============ 三、工具 ============ */
function fmtToday() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }/* ISO，供日期选择框使用 */
function esc(s) { return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
function setPath(o, p, v) { const ks = p.split("."); let t = o; for (let i = 0; i < ks.length - 1; i++) t = t[ks[i]]; t[ks.at(-1)] = v; }

/* ============ 四、顶部下拉 ============ */
const sysSelect = document.getElementById("sysSelect"), tplSelect = document.getElementById("tplSelect");

/* 草稿恢复 / 打开项目文件 / 重载配置时置 true：这些场景是「程序在恢复数据」，
   不是用户主动切换模板，不能弹确认框，也不能把照片清掉。 */
let photoResetLock = false;
function hasPhotos() { return state.photoPages.some(p => p.slots.some(s => s.img)); }
function confirmPhotoReset(what) {
  if (photoResetLock || !hasPhotos()) return true;
  return confirm(`切换${what}会清空已上传的照片（封面和设备信息会保留），确定继续？`);
}
/* 重建「设备系统」下拉（初始加载 / 重载配置后用），keep 为要保留的选择 */
function buildSysOptions(keep) {
  sysSelect.innerHTML = '<option value="">— 选择设备系统 —</option>';
  for (const k in SYSTEMS) sysSelect.add(new Option(SYSTEMS[k].name, k));
  const ok = !!(keep && SYSTEMS[keep]);
  if (ok) sysSelect.value = keep;
  return ok;
}
function buildTplOptions(sysKey, keep) {
  tplSelect.innerHTML = '<option value="">— 保养类别 —</option>';
  if (!sysKey || !SYSTEMS[sysKey]) { tplSelect.disabled = true; return false; }
  for (const k in SYSTEMS[sysKey].tpl) tplSelect.add(new Option(SYSTEMS[sysKey].tpl[k].name, k));
  tplSelect.disabled = false;
  const ok = !!(keep && SYSTEMS[sysKey].tpl[keep]);
  if (ok) tplSelect.value = keep;
  return ok;
}

sysSelect.onchange = () => {
  const next = sysSelect.value;
  if (next !== state.sys && !confirmPhotoReset("设备系统")) { sysSelect.value = state.sys; return; }
  state.sys = next; state.tpl = "";
  buildTplOptions(state.sys);
  applyTemplate(true); /* 换系统 = 开始新报告，清空上一份报告的照片 */
};
tplSelect.onchange = () => {
  const next = tplSelect.value;
  if (next !== state.tpl && !confirmPhotoReset("保养类别")) { tplSelect.value = state.tpl; return; }
  state.tpl = next;
  applyTemplate(true); /* 换类别同理清空照片 */
};

/* OPPO 审核开关（默认不勾选） */
const oppoChk = document.getElementById("oppoChk");
if (oppoChk) oppoChk.onchange = () => { state.cover.oppo = oppoChk.checked; render(); };

/* resetPhotos=true：用户切换系统/类别时清空照片页，避免上一份报告的照片残留到新模板里 */
function applyTemplate(resetPhotos) {
  const t = tplObj(), sys = state.sys ? SYSTEMS[state.sys] : null;
  if (!sys || !t) {
    state.items = [];
    if (resetPhotos) state.photoPages = [];
    render(); return;
  }
  state.cover.titlePrefix = sys.short; /* 标题前缀，可清空留白 */
  state.record.careType = t.name;
  state.record.materials = t.materials;
  state.items = t.items;
  if (!state.record.extraItems || !state.record.extraItems.length) state.record.extraItems = [""];
  if (resetPhotos) state.photoPages = [];
  if (state.photoPages.length === 0) state.photoPages = [newPhotoPage("grid6")];
  render();
}

/* ============ 五、模式切换 ============ */
function setMode(m) {
  state.mode = m;
  try { localStorage.setItem(CFG.storageKeys.mode, m); } catch (e) { }
  if (configReady) render();
}

/* ============ 六、电脑模式：A4 页面直接编辑 ============ */
const editor = document.getElementById("editor");

function headerHTML() { return `<div class="page-header"><img src="${esc(CFG.logo)}" alt="${esc(CFG.logoAlt)}"></div>`; }
function footerHTML() { return `<div class="page-footer"><span>${esc(CFG.footerLeft)}</span><span>第 <span class="pn"></span> 页 / 共 <span class="pt"></span> 页</span></div>`; }
function bind(p, v, ph = "") { return `<input data-bind="${p}" value="${esc(v)}" ${ph ? `placeholder="${esc(ph)}"` : ""}>`; }

function renderPC() {
  const sys = state.sys ? SYSTEMS[state.sys] : null, t = tplObj();
  if (!sys || !t) {
    editor.innerHTML = `<div class="empty-report">请先在上方选择「设备系统」和「保养类别」<br><br>选择后自动生成：封面 → 维保记录表 → 六宫格照片页</div>`;
    return;
  }
  const frag = document.createDocumentFragment();
  frag.appendChild(coverPage());
  frag.appendChild(recordPage());
  state.photoPages.forEach((pp, pi) => frag.appendChild(photoPage(pp, pi)));
  editor.innerHTML = ""; editor.appendChild(frag);
  renumber(editor);
  stretchAndWarn(); /* 内容行占满整页 */
}

/* ============ "检查（保养）内容"行精确占满整页 ============
 * 通用函数：对任意容器（屏幕编辑区 / 打印区）生效。
 * 行高 = max(自然内容高度, 填满整页所需高度)：
 *   - 补充项少 → 拉伸到页底，占满整页；
 *   - 补充项多 → 以内容为准继续增高，超出部分裁切并提示。
 * 其余行（设备信息/材料/试运行/备注/审核）高度恒定不变。 */
function stretchContainer(root) {
  const page = [...root.querySelectorAll(".page")].find(p => p.querySelector("table.form"));
  if (!page) return 0;
  const body = page.querySelector(".page-body");
  const table = page.querySelector("table.form");
  const row = table.rows[3]; /* 第4行 = 检查（保养）内容 */
  const clip = row.querySelector(".content-clip");
  if (!clip) return 0;
  clip.style.height = "auto";
  /* 预览浮层带 transform 缩放：换算回布局像素 */
  const scale = page.offsetWidth > 0 ? page.getBoundingClientRect().width / page.offsetWidth : 1;
  const bR = body.getBoundingClientRect();
  const sR = page.querySelector(".sign-row").getBoundingClientRect();
  const deficit = (bR.bottom - sR.bottom) / scale;
  /* tr 高度只能设最小值，无法约束内容：用单元格内固定高度的裁切容器精确占满/裁切 */
  if (Math.abs(deficit) > 1) {
    clip.style.height = (clip.offsetHeight + deficit) + "px";
  }
  clip.style.overflow = "hidden";
  return deficit;
}
/* 按打印版式离屏测量是否溢出（打印排版与屏幕输入框排版略有差异，以打印为准） */
function measurePrintOverflow() {
  const m = document.createElement("div");
  m.style.cssText = "position:fixed;left:-10000px;top:0;";
  m.appendChild(buildPages());
  document.body.appendChild(m);
  const d = stretchContainer(m);
  m.remove();
  return d;
}
/* 屏幕端拉伸 + 溢出提示 */
function stretchAndWarn() {
  if (state.mode === "pc") stretchContainer(editor);
  const d = measurePrintOverflow();
  let warn = document.getElementById("overflowWarn");
  if (d < -2) {
    if (!warn) {
      warn = document.createElement("div");
      warn.id = "overflowWarn"; warn.className = "no-print";
      warn.style.cssText = "max-width:680px;margin:0 auto 10px;background:#fff3e0;border:1px solid #f08300;color:#a05a00;border-radius:6px;padding:8px 14px;font-size:13px;";
      warn.textContent = "⚠ 第 2 页检查（保养）内容较多，超出 A4 页面的部分将被裁切，建议删除部分补充项或精简文字。";
      editor.prepend(warn);
    }
  } else if (warn) warn.remove();
}
window.addEventListener("resize", () => { if (state.mode === "pc" && configReady) requestAnimationFrame(stretchAndWarn); });

function coverPage() {
  const c = state.cover;
  return el(`<div class="page">${headerHTML()}
    <div class="page-body">
      <div class="cover-title">${blankInput("cover.titlePrefix", c.titlePrefix)}维保检查记录表${monthSelect(c)}</div>
      <div class="cover-form">
        ${coverRow("存档部门", "cover.dept", c.dept)}
        ${coverRow("存档日期", "cover.date", c.date, "date")}
        ${coverRow("存档人", "cover.archiver", c.archiver)}
        ${coverRow("审核人", "cover.reviewer", c.reviewer)}
        ${c.oppo ? coverRow("OPPO审核人", "cover.oppoReviewer", c.oppoReviewer) : ""}
      </div>
    </div>${footerHTML()}
  </div>`);
}
/* 报告月份下拉：与标题连读为「XXXX维保检查记录表(10月)」 */
function monthSelect(c) {
  const cur = String(c.month || new Date().getMonth() + 1);
  let o = "";
  for (let i = 1; i <= 12; i++) o += `<option value="${i}"${String(i) === cur ? " selected" : ""}>${i}月</option>`;
  return `(<select class="month-sel" data-bind="cover.month" title="选择报告月份">${o}</select>)`;
}
/* 打印/预览版用静态文字（select 无法打印成文字） */
function monthStatic(c) {
  return `(${esc(c.month || new Date().getMonth() + 1)}月)`;
}
function blankInput(path, val = "") {
  return `<span class="title-blank"><input data-bind="${path}" value="${esc(val)}"></span>`;
}
function blankStatic(val) {
  return `<span class="title-blank"><span class="static">${esc(val) || "　"}</span></span>`;
}
/* 补充检查项输入行（点击/聚焦自动向下新增） */
function extraRowsHTML() {
  return state.record.extraItems.map((v, i) => `
    <div class="extra-row"><input data-ei="${i}" value="${esc(v)}" placeholder="＋ 可补充其他检查项">
      ${state.record.extraItems.length > 1 ? `<button class="rm no-print" data-act="delExtra" data-ei="${i}" title="删除此行">✕</button>` : ""}
    </div>`).join("");
}
function coverRow(label, path, val, type) {
  return `<div class="cover-row"><div class="cover-label">${label}：</div>
    <div class="cover-line">${type
      ? `<input type="${type}" data-bind="${path}" value="${esc(val)}">`
      : bind(path, val, "请输入")}</div></div>`;
}

function recordPage() {
  const r = state.record, sys = SYSTEMS[state.sys];
  const itemsHTML = state.items.map((t, i) => `${i + 1}、${esc(t)}（　　）`).join("<br>");
  return el(`<div class="page">${headerHTML()}
    <div class="page-body">
      <div class="record-title">${blankInput("cover.titlePrefix", state.cover.titlePrefix)}维保检查记录表${monthSelect(state.cover)}</div>
      <div class="meta-line">
        <span>编号：<b>${esc(sys.docNo)}</b></span><span>版本：<b>${esc(sys.version)}</b></span>
        <span>生效日期：${esc(sys.effDate)}</span><span>序号：${bind("record.seq", r.seq)}</span>
      </div>
      <table class="form">
        <tr>
          <td class="lab" style="width:20mm">设备编号</td><td>${bind("record.devNo", r.devNo, "如 A-Q")}</td>
          <td class="lab" style="width:18mm">设备名称</td><td>${bind("record.devName", r.devName, "如 客运电梯")}</td>
          <td class="lab" style="width:20mm">型号/规格</td><td>${bind("record.devModel", r.devModel, "")}</td>
        </tr>
        <tr>
          <td class="lab">设备位置</td><td>${bind("record.devLoc", r.devLoc, "如 成都 oppo 大厦")}</td>
          <td class="lab">保养类别</td><td>${bind("record.careType", r.careType)}</td>
          <td class="lab">保养时间</td><td>${bind("record.careTime", r.careTime, "如 3.02-3.03")}</td>
        </tr>
        <tr>
          <td class="lab">设备责任人</td><td>${bind("record.owner", r.owner)}</td>
          <td class="lab">维保单位</td><td>${bind("record.vendor", r.vendor)}</td>
          <td class="lab">维保人</td><td>${bind("record.worker", r.worker)}</td>
        </tr>
        <tr><td class="lab vtop">检查（保养）内容：</td>
          <td class="vtop" colspan="5" style="height:auto;padding:2mm;">
            <div class="content-clip">
              <div style="font-size:10pt;line-height:2;">${itemsHTML}</div>
              <div class="extra-items">${extraRowsHTML()}</div>
            </div>
          </td></tr>
        <tr><td class="lab vtop">维修（保养）材料：</td>
          <td class="vtop" colspan="5" style="height:auto;min-height:12mm;padding:2mm;">
            <textarea rows="2" data-bind="record.materials">${esc(r.materials)}</textarea></td></tr>
        <tr><td class="lab vtop">试运行（检查）记录</td>
          <td class="vtop" colspan="5" style="height:auto;min-height:14mm;padding:2mm;">
            <textarea rows="3" data-bind="record.testRun" placeholder="无异常">${esc(r.testRun)}</textarea></td></tr>
        <tr><td class="lab vtop">备注：</td>
          <td class="vtop" colspan="5" style="height:auto;padding:2mm;">${bind("record.remark", r.remark)}</td></tr>
      </table>
      <div class="sign-row">
        <span class="cell">审核：${bind("record.reviewer", r.reviewer)}</span>
        <span class="cell">日期：<input type="date" data-bind="record.reviewDate" value="${esc(r.reviewDate)}"></span>
      </div>
    </div>${footerHTML()}
  </div>`);
}

function photoPage(pp, pi) {
  const slots = pp.slots.map((s, si) => `
    <div class="photo-slot ${pp.type === "single" ? "single" : ""}">
      <button class="slot-del no-print" data-act="clr" data-p="${pi}" data-s="${si}" title="清除照片">✕</button>
      <div class="imgbox">
        ${s.img ? `<img src="${s.img}">` : ""}
        <div class="empty" data-act="up" data-p="${pi}" data-s="${si}" ${s.img ? 'style="display:none"' : ""}>
          ${s.loading ? '<div class="plus">⏳</div><div>正在压缩…</div>' : '<div class="plus">＋</div><div>点击上传照片</div><div style="font-size:9pt">JPG / PNG</div>'}
        </div>
      </div>
      <div class="photo-cap"><input data-cap="${pi}-${si}" value="${esc(s.cap)}" placeholder="照片说明（可留空）"></div>
    </div>`).join("");
  return el(`<div class="page">${headerHTML()}
    <div class="page-body">
      <div class="photo-page-title">现场检查维保照片</div>
      <div class="photo-grid ${pp.type === "single" ? "single" : ""}">${slots}</div>
    </div>${footerHTML()}
    <button class="page-del no-print" onclick="delPage(${pi + 2})" title="删除本页">🗑</button>
  </div>`);
}

function el(html) { const d = document.createElement("div"); d.innerHTML = html.trim(); return d.firstElementChild; }
function renumber(root) {
  const pages = root.querySelectorAll(".page");
  pages.forEach((p, i) => { p.querySelector(".pn").textContent = i + 1; p.querySelector(".pt").textContent = pages.length; });
}

/* ============ 七、手机模式：自适应填报 ============ */
function renderMobile() {
  const sys = state.sys ? SYSTEMS[state.sys] : null, t = tplObj();
  if (!sys || !t) {
    editor.innerHTML = `<div class="empty-report" style="margin-top:60px;color:#999">请先在上方选择<br>「设备系统」和「保养类别」</div>`;
    return;
  }
  const c = state.cover, r = state.record;
  const photoCards = state.photoPages.map((pp, pi) => {
    const slots = pp.slots.map((s, si) => `
      <div class="mslot">
        ${s.img ? `<button class="clr no-print" data-act="clr" data-p="${pi}" data-s="${si}">✕</button>` : ""}
        <div class="thumb" data-act="up" data-p="${pi}" data-s="${si}">
          ${s.img ? `<img src="${s.img}">` : `<span class="plus">${s.loading ? "⏳" : "＋"}</span>`}
        </div>
        <div class="cap"><input data-cap="${pi}-${si}" value="${esc(s.cap)}" placeholder="说明"></div>
      </div>`).join("");
    return `<div class="mphoto-page">
      <div class="ph-head"><b>照片页 ${pi + 1} · ${pp.type === "grid6" ? "六宫格" : "单张大图"}</b>
        <button class="no-print" onclick="delPage(${pi + 2})">删除本页</button></div>
      <div class="mslots ${pp.type === "grid6" ? "c3" : "c1"}">${slots}</div>
    </div>`;
  }).join("");
  editor.innerHTML = `<div class="mform">
    <div class="mcard"><h3>封面信息</h3>
      ${mrow("标题前缀（显示为 ___维保检查记录表）", "cover.titlePrefix", c.titlePrefix, "留空则只显示下划线")}
      ${mrowMonth("报告月份（标题显示为「XXX维保检查记录表(10月)」）", c)}
      <div class="mgrid">
        ${mrow("存档部门", "cover.dept", c.dept)}
        ${mrow("存档日期", "cover.date", c.date, "", "date")}
        ${mrow("存档人", "cover.archiver", c.archiver)}
        ${mrow("审核人", "cover.reviewer", c.reviewer)}
      </div>
      ${c.oppo ? mrow("OPPO 审核人", "cover.oppoReviewer", c.oppoReviewer) : ""}
    </div>
    <div class="mcard"><h3>设备信息</h3>
      <div class="mgrid">
        ${mrow("设备编号", "record.devNo", r.devNo, "如 A-Q")}
        ${mrow("设备名称", "record.devName", r.devName, "如 客运电梯")}
        ${mrow("型号/规格", "record.devModel", r.devModel)}
        ${mrow("设备位置", "record.devLoc", r.devLoc, "如 成都 oppo 大厦")}
        ${mrow("保养类别", "record.careType", r.careType)}
        ${mrow("保养时间", "record.careTime", r.careTime, "如 3.02-3.03")}
        ${mrow("设备责任人", "record.owner", r.owner)}
        ${mrow("维保单位", "record.vendor", r.vendor)}
        ${mrow("维保人", "record.worker", r.worker)}
        ${mrow("表单序号", "record.seq", r.seq)}
      </div>
    </div>
    <div class="mcard"><h3>维保内容</h3>
      <div class="mrow"><label>检查（保养）项目（模板预置，点击下方自动新增补充项）</label>
        <div style="font-size:13px;color:#555;line-height:1.9;padding:6px 2px;">${state.items.map((t, i) => `${i + 1}、${esc(t)}（　　）`).join("<br>")}</div>
      </div>
      <div class="mrow"><label>补充检查项</label>
        <div class="extra-items">${extraRowsHTML().replace(/font-size:10pt/g, "")}</div>
      </div>
      ${mrowA("维修（保养）材料", "record.materials", r.materials)}
      ${mrowA("试运行（检查）记录", "record.testRun", r.testRun, "无异常")}
      ${mrow("备注", "record.remark", r.remark)}
      <div class="mgrid">
        ${mrow("审核人（表内）", "record.reviewer", r.reviewer)}
        ${mrow("审核日期", "record.reviewDate", r.reviewDate, "", "date")}
      </div>
    </div>
    <div class="mcard"><h3>维保照片</h3>${photoCards}
      <div class="madd">
        <button style="background:#555" onclick="batchPickPhotos('grid6')">＋ 六宫格照片</button>
        <button style="background:#1a73e8" onclick="batchPickPhotos('single')">＋ 单张照片</button>
      </div>
    </div>
    <div class="hint" style="text-align:center;color:#999">导出 PDF 仍按 A4 模板排版，与电脑版输出一致</div>
  </div>`;
}
function mrow(label, path, val, ph = "", type = "") {
  return `<div class="mrow"><label>${label}</label><input ${type ? `type="${type}" ` : ""}data-bind="${path}" value="${esc(val)}" ${ph ? `placeholder="${esc(ph)}"` : ""}></div>`;
}
function mrowA(label, path, val, ph = "") {
  return `<div class="mrow"><label>${label}</label><textarea data-bind="${path}" ${ph ? `placeholder="${esc(ph)}"` : ""}>${esc(val)}</textarea></div>`;
}
function mrowMonth(label, c) {
  const cur = String(c.month || new Date().getMonth() + 1);
  let o = "";
  for (let i = 1; i <= 12; i++) o += `<option value="${i}"${String(i) === cur ? " selected" : ""}>${i}月</option>`;
  return `<div class="mrow"><label>${label}</label><select data-bind="cover.month">${o}</select></div>`;
}

/* ============ 八、事件委托（双模式共用） ============ */
let stretchTimer = null;
editor.addEventListener("input", e => {
  const t = e.target;
  if (t.dataset.bind) setPath(state, t.dataset.bind, t.value);
  if (t.dataset.ei !== undefined) state.record.extraItems[+t.dataset.ei] = t.value;
  if (t.dataset.cap !== undefined) {
    const [pi, si] = t.dataset.cap.split("-").map(Number);
    if (state.photoPages[pi]) state.photoPages[pi].slots[si].cap = t.value;
  }
  /* 内容行相关字段变化时（补充项/材料/试运行），防抖后重新占满整页并检查溢出 */
  if (t.dataset.ei !== undefined || /materials|testRun/.test(t.dataset.bind || "")) {
    clearTimeout(stretchTimer);
    stretchTimer = setTimeout(stretchAndWarn, 250);
  }
  queueAutoSave();
});
/* 下拉类字段（封面月份等）走 change 事件：只更新数据、不重渲染，避免下拉被重建后失去焦点 */
editor.addEventListener("change", e => {
  const t = e.target;
  if (t.tagName === "SELECT" && t.dataset.bind) setPath(state, t.dataset.bind, t.value);
  queueAutoSave();
});
/* 点击/聚焦最后一条补充项时，自动向下生成新的一条 */
editor.addEventListener("focusin", e => {
  if (e.target.dataset.ei === undefined) return;
  const idx = +e.target.dataset.ei;
  if (idx === state.record.extraItems.length - 1 && state.record.extraItems.length < CFG.maxExtraItems) {
    state.record.extraItems.push("");
    const box = e.target.closest(".extra-items");
    if (box) {
      const row = document.createElement("div");
      row.className = "extra-row";
      row.innerHTML = `<input data-ei="${idx + 1}" value="" placeholder="＋ 可补充其他检查项">
        <button class="rm no-print" data-act="delExtra" data-ei="${idx + 1}" title="删除此行">✕</button>`;
      box.appendChild(row);
      /* 此前仅剩一行时没有删除按钮，补上 */
      const prevBtn = row.previousElementSibling?.querySelector(".rm");
      if (!prevBtn && row.previousElementSibling) {
        const b = document.createElement("button"); b.className = "rm no-print"; b.dataset.act = "delExtra";
        b.dataset.ei = String(idx); b.textContent = "✕"; b.title = "删除此行";
        row.previousElementSibling.appendChild(b);
      }
    }
    requestAnimationFrame(stretchAndWarn); /* 新增行后重新占满整页 */
  }
});
editor.addEventListener("click", e => {
  const t = e.target.closest("[data-act]");
  if (!t) return;
  if (t.dataset.act === "delExtra") {
    const i = +t.dataset.ei;
    state.record.extraItems.splice(i, 1);
    if (!state.record.extraItems.length) state.record.extraItems = [""];
    render(); return;
  }
  const pi = +t.dataset.p, si = +t.dataset.s;
  if (t.dataset.act === "up") pickPhoto(pi, si);
  if (t.dataset.act === "clr") { state.photoPages[pi].slots[si].img = null; render(); }
});

/* ============ 九、照片自动压缩：长边限制（默认 1600px）、JPEG 质量（默认 0.85） ============ */
function compressImage(file) {
  const maxEdge = CFG.photo.maxEdge, quality = CFG.photo.quality;
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const { naturalWidth: w, naturalHeight: h } = img;
      const scale = Math.min(1, maxEdge / Math.max(w, h));
      const cw = Math.round(w * scale), ch = Math.round(h * scale);
      const cv = document.createElement("canvas");
      cv.width = cw; cv.height = ch;
      const ctx = cv.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cw, ch); /* 透明 PNG 转白底 */
      ctx.drawImage(img, 0, 0, cw, ch);
      URL.revokeObjectURL(url);
      let out;
      try { out = cv.toDataURL("image/jpeg", quality); } catch (e) { out = null; }
      if (!out) { /* 极端情况回退原图 */
        const rd = new FileReader(); rd.onload = () => resolve(rd.result); rd.readAsDataURL(file); return;
      }
      /* 若压缩后反而更大（小图），保留原图 */
      const origSize = file.size, newSize = Math.round(out.length * 0.75);
      if (scale === 1 && newSize > origSize * 1.05) {
        const rd = new FileReader(); rd.onload = () => resolve(rd.result); rd.readAsDataURL(file);
      } else resolve(out);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      const rd = new FileReader(); rd.onload = () => resolve(rd.result); rd.readAsDataURL(file);
    };
    img.src = url;
  });
}
async function pickPhoto(pi, si) {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = "image/*";
  inp.multiple = false;
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    const slot = state.photoPages[pi].slots[si];
    /* 占位提示压缩中 */
    slot.loading = true; render();
    const data = await compressImage(f);
    slot.img = data; slot.loading = false;
    render();
  };
  inp.click();
}

/* ============ 十、批量添加照片（一次可选 6/9/12 张等） ============ */
/* 限制并发解码：十几张 1600px 的图同时解压容易把手机内存吃满 */
async function compressAll(files, limit, onProgress) {
  const out = new Array(files.length);
  let next = 0, done = 0;
  async function worker() {
    while (true) {
      const i = next++;
      if (i >= files.length) return;
      try { out[i] = await compressImage(files[i]); } catch (e) { out[i] = null; }
      done++;
      if (onProgress) onProgress(done, files.length);
    }
  }
  const n = Math.max(1, Math.min(limit || 3, files.length));
  await Promise.all(Array.from({ length: n }, worker));
  return out;
}
/* 分配落位槽：先填现有同类型页的空格，不足再按页新建 */
function allocateSlots(type, count) {
  const targets = [];
  state.photoPages.forEach(pg => {
    if (pg.type !== type) return;
    pg.slots.forEach((s, si) => { if (!s.img && targets.length < count) targets.push({ pg, si }); });
  });
  while (targets.length < count) {
    const np = newPhotoPage(type);
    state.photoPages.push(np);
    for (let i = 0; i < np.slots.length && targets.length < count; i++) targets.push({ pg: np, si: i });
  }
  return targets;
}
/* type='grid6'：每页 6 张自动分页；type='single'：每张一页 */
function batchPickPhotos(type) {
  if (!state.sys || !tplObj()) { alert("请先选择设备系统和保养类别"); return; }
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = "image/*"; inp.multiple = true;
  inp.onchange = async () => {
    const files = [...inp.files]; if (!files.length) return;
    const targets = allocateSlots(type, files.length);
    targets.forEach(t => { t.pg.slots[t.si].loading = true; });
    render();
    toast(`正在处理 ${files.length} 张照片…`);
    const datas = await compressAll(files, 3, (d, n) => { if (d === n || d % 3 === 0) toast(`正在处理照片 ${d}/${n}…`); });
    let ok = 0, fail = 0;
    datas.forEach((data, i) => {
      const t = targets[i]; if (!t) return;
      const slot = t.pg.slots[t.si];
      slot.loading = false;
      if (data) { slot.img = data; ok++; } else fail++;
    });
    render();
    toast(fail ? `已添加 ${ok} 张，${fail} 张读取失败` : `已添加 ${ok} 张照片`);
  };
  inp.click();
}

/* ============ 十一、增删照片页 ============ */
function addPhotoPage(type) {
  if (!tplObj()) { alert("请先选择设备系统和保养类别"); return; }
  state.photoPages.push(newPhotoPage(type));
  render();
}
function delPage(idx) { // idx: 0=封面 1=记录表 ≥2=照片页
  if (idx < 2) { alert("封面和维保记录表为固定内容，不能删除"); return; }
  if (confirm("确定删除该照片页？")) { state.photoPages.splice(idx - 2, 1); render(); }
}
function clearReport() {
  if (!confirm("确定清空当前报告？")) return;
  sysSelect.value = ""; tplSelect.value = ""; tplSelect.disabled = true;
  state.sys = ""; state.tpl = ""; state.photoPages = []; state.items = [];
  state.record.extraItems = [""];
  render();
}

/* ============ 十二、渲染入口 ============ */
function render() {
  if (!configReady) return;
  document.body.classList.toggle("mobile", state.mode === "mobile");
  const bPC = document.getElementById("modePC"), bMB = document.getElementById("modeMB");
  if (bPC) bPC.classList.toggle("on", state.mode === "pc");
  if (bMB) bMB.classList.toggle("on", state.mode === "mobile");
  if (state.mode === "mobile") renderMobile(); else renderPC();
  queueAutoSave();
}

/* ============ 十三、渲染 A4 页面（预览与打印共用同一套逻辑） ============ */
function buildPages() {
  const sys = state.sys ? SYSTEMS[state.sys] : null, t = tplObj();
  if (!sys || !t) return null;
  const frag = document.createDocumentFragment();
  /* 封面 */
  const c = state.cover;
  const coverRows = [["存档部门", c.dept], ["存档日期", c.date], ["存档人", c.archiver], ["审核人", c.reviewer], ...(c.oppo ? [["OPPO审核人", c.oppoReviewer]] : [])]
    .map(([lab, val]) => `<div class="cover-row"><div class="cover-label">${lab}：</div>
      <div class="cover-line"><div class="static">${esc(val)}</div></div></div>`).join("");
  frag.appendChild(el(`<div class="page">${headerHTML()}<div class="page-body">
    <div class="cover-title">${blankStatic(c.titlePrefix)}维保检查记录表${monthStatic(c)}</div>
    <div class="cover-form">${coverRows}</div>
  </div>${footerHTML()}</div>`));
  /* 记录表 */
  const r = state.record;
  const itemsHTML = [...state.items, ...state.record.extraItems.filter(x => x.trim())]
    .map((tt, i) => `${i + 1}、${esc(tt)}（　　）`).join("<br>");
  frag.appendChild(el(`<div class="page">${headerHTML()}<div class="page-body">
    <div class="record-title">${blankStatic(c.titlePrefix)}维保检查记录表${monthStatic(c)}</div>
    <div class="meta-line"><span>编号：<b>${esc(sys.docNo)}</b></span><span>版本：<b>${esc(sys.version)}</b></span>
      <span>生效日期：${esc(sys.effDate)}</span><span>序号：${esc(r.seq)}</span></div>
    <table class="form">
      <tr><td class="lab" style="width:20mm">设备编号</td><td>${esc(r.devNo)}</td><td class="lab" style="width:18mm">设备名称</td><td>${esc(r.devName)}</td><td class="lab" style="width:20mm">型号/规格</td><td>${esc(r.devModel)}</td></tr>
      <tr><td class="lab">设备位置</td><td>${esc(r.devLoc)}</td><td class="lab">保养类别</td><td>${esc(r.careType)}</td><td class="lab">保养时间</td><td>${esc(r.careTime)}</td></tr>
      <tr><td class="lab">设备责任人</td><td>${esc(r.owner)}</td><td class="lab">维保单位</td><td>${esc(r.vendor)}</td><td class="lab">维保人</td><td>${esc(r.worker)}</td></tr>
      <tr><td class="lab vtop">检查（保养）内容：</td>
        <td class="vtop" colspan="5" style="height:auto;padding:2mm;">
          <div class="content-clip">
            <div style="font-size:10pt;line-height:2;">${itemsHTML}</div>
          </div></td></tr>
      <tr><td class="lab vtop">维修（保养）材料：</td>
        <td class="vtop" colspan="5" style="height:auto;min-height:12mm;padding:2mm;font-size:10pt;line-height:1.6;">${esc(r.materials)}</td></tr>
      <tr><td class="lab vtop">试运行（检查）记录</td>
        <td class="vtop" colspan="5" style="height:auto;min-height:14mm;padding:2mm;font-size:10pt;line-height:1.6;">${esc(r.testRun)}</td></tr>
      <tr><td class="lab vtop">备注：</td>
        <td class="vtop" colspan="5" style="height:auto;padding:2mm;font-size:10pt;">${esc(r.remark)}</td></tr>
    </table>
    <div class="sign-row"><span class="cell">审核：${esc(r.reviewer)}</span><span class="cell">日期：${esc(r.reviewDate)}</span></div>
  </div>${footerHTML()}</div>`));
  /* 照片页 */
  state.photoPages.forEach(pp => {
    const slots = pp.slots.map(s => `
      <div class="photo-slot ${pp.type === "single" ? "single" : ""}">
        <div class="imgbox">${s.img ? `<img src="${s.img}" loading="lazy">` : ""}</div>
        <div class="photo-cap"><div class="static">${esc(s.cap)}</div></div>
      </div>`).join("");
    frag.appendChild(el(`<div class="page">${headerHTML()}<div class="page-body">
      <div class="photo-page-title">现场检查维保照片</div>
      <div class="photo-grid ${pp.type === "single" ? "single" : ""}">${slots}</div>
    </div>${footerHTML()}</div>`));
  });
  return frag;
}

/* ============ 十四、导出 PDF：恒按 A4 模板输出 ============ */
function printPDF() {
  if (!state.sys || !tplObj()) { alert("请先选择设备系统和保养类别"); return; }
  const area = document.getElementById("printArea");
  area.innerHTML = "";
  area.appendChild(buildPages());
  renumber(area);
  /* 离屏测量并拉伸内容行，确保打印输出与屏幕一致占满整页 */
  area.style.cssText = "display:block;position:fixed;left:-10000px;top:0;";
  stretchContainer(area);
  area.style.cssText = "";
  window.print();
}

/* ============ 十五、预览：只读 A4 全屏预览 ============ */
let pvPages = [], pvIdx = 0, pvScale = 1, pvFit = true;
function openPreview() {
  if (!state.sys || !tplObj()) { alert("请先选择设备系统和保养类别"); return; }
  /* 先显示浮层再拉伸：隐藏状态无法测量尺寸 */
  document.getElementById("preview").classList.add("show");
  document.body.style.overflow = "hidden";
  const box = document.getElementById("previewBox");
  box.innerHTML = "";
  box.appendChild(buildPages());
  stretchContainer(box); /* 预览同样占满整页 */
  pvPages = [...box.querySelectorAll(".page")];
  pvIdx = 0; pvFit = true; pvScale = 1;
  applyPreviewScale();
  gotoPage(0);
}
function closePreview() {
  document.getElementById("preview").classList.remove("show");
  document.body.style.overflow = "";
  document.getElementById("previewBox").innerHTML = "";
}
function gotoPage(i) {
  if (!pvPages.length) return;
  pvIdx = Math.max(0, Math.min(i, pvPages.length - 1));
  pvPages.forEach((p, k) => { p.style.display = k === pvIdx ? "" : "none"; });
  document.getElementById("pvTotal").textContent = pvPages.length;
  document.getElementById("pvCur").textContent = pvIdx + 1;
  const stage = document.getElementById("previewStage");
  pvPages[pvIdx].scrollIntoView({ block: "start" });
  stage.scrollTop = 0;
}
function applyPreviewScale() {
  const stage = document.getElementById("previewStage");
  const avail = stage.clientWidth - 32;
  const pageW = pvPages[0] ? pvPages[0].offsetWidth : 794;
  let s = pvFit ? Math.min(1, avail / pageW) : pvScale;
  s = Math.max(0.25, Math.min(2, s));
  document.getElementById("previewBox").style.transform = `scale(${s})`;
  document.getElementById("previewBox").style.transformOrigin = "top center";
  /* 缩放后占位高度补偿，避免大空白 */
  const h = (pvPages[0] ? pvPages[0].offsetHeight : 1123) * s;
  document.getElementById("pvSpacer").style.height = h + "px";
  document.getElementById("pvZoom").textContent = Math.round(s * 100) + "%";
}
function zoomPreview(delta) {
  pvFit = false;
  pvScale = Math.max(0.25, Math.min(2, pvScale + delta));
  applyPreviewScale();
}
document.addEventListener("keydown", e => {
  if (!document.getElementById("preview").classList.contains("show")) return;
  if (e.key === "Escape") closePreview();
  if (e.key === "ArrowRight" || e.key === "PageDown") gotoPage(pvIdx + 1);
  if (e.key === "ArrowLeft" || e.key === "PageUp") gotoPage(pvIdx - 1);
});

/* ============ 十六、轻提示（不打断操作） ============ */
let toastTimer = null;
function toast(msg) {
  const box = document.getElementById("toast");
  if (!box) return;
  box.textContent = msg;
  box.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove("show"), 2800);
}

/* ============ 十七、草稿：自动保存 + 手动保存 ============ */
/* draftReady 在首次恢复完成后才置 true，避免启动阶段用空 state 覆盖已有草稿 */
let draftReady = false, autoSaveTimer = null;

function draftPayload() {
  return { sys: state.sys, tpl: state.tpl, cover: state.cover, record: state.record, photoPages: state.photoPages };
}
function draftTextOnly(p) {
  return { ...p, photoPages: p.photoPages.map(pg => ({ ...pg, slots: pg.slots.map(s => ({ ...s, img: null })) })) };
}
/* 写入 localStorage；照片超限（浏览器约 5MB）时降级为只存文字。
   返回 'full' | 'text' | 'fail' */
function writeDraft(silent) {
  const p = draftPayload();
  try {
    localStorage.setItem(CFG.storageKeys.draft, JSON.stringify(p));
    return "full";
  } catch (e) {
    try {
      localStorage.setItem(CFG.storageKeys.draft, JSON.stringify(draftTextOnly(p)));
      if (!silent) alert("文字内容已保存；照片体积过大（浏览器本地存储约 5MB）未能保存。\n建议点「📦 存项目」保存项目文件，照片会一起存进文件。");
      return "text";
    } catch (e2) {
      if (!silent) alert("保存失败：" + e2.message);
      return "fail";
    }
  }
}
function queueAutoSave() {
  if (!draftReady) return;
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(() => {
    const r = writeDraft(true);
    if (r === "text") toast("⚠ 照片过多，草稿只存了文字；建议点「📦 存项目」保存完整文件");
  }, 700);
}
function saveLocal() {
  const r = writeDraft(false);
  if (r === "full") alert("草稿已保存（含照片）到本地浏览器");
}

function restoreDraft() {
  let d = null;
  try { d = JSON.parse(localStorage.getItem(CFG.storageKeys.draft) || "null"); } catch (e) { d = null; }
  if (d && d.sys && SYSTEMS[d.sys]) {
    photoResetLock = true; /* 恢复数据不是用户切换模板：不弹确认、不清照片 */
    try {
      sysSelect.value = d.sys; sysSelect.dispatchEvent(new Event("change"));
      if (d.tpl && SYSTEMS[d.sys].tpl[d.tpl]) { tplSelect.value = d.tpl; tplSelect.dispatchEvent(new Event("change")); }
      Object.assign(state.cover, d.cover || {}); Object.assign(state.record, d.record || {});
      if (!state.cover.month) state.cover.month = String(new Date().getMonth() + 1); /* 兼容旧草稿 */
      if (oppoChk) oppoChk.checked = !!state.cover.oppo;
      state.photoPages = (d.photoPages && d.photoPages.length) ? d.photoPages : [newPhotoPage("grid6")];
    } catch (e) { }
    photoResetLock = false;
  }
  setMode(state.mode || "pc");
  if (oppoChk) oppoChk.checked = !!state.cover.oppo;
  draftReady = true; /* 此后任何改动才允许自动写入 */
}

/* ==========================================================================
 * 十八、项目文件（.json）—— 解决「导出 PDF 后想改内容只能重填」
 *
 * PDF 是只读成品，本项目真正可编辑的是 state 这份数据。导出 PDF 的同时
 * 存一份项目文件（含文字 + 照片 base64），以后用「📂 打开项目」读回来，
 * 现场完全恢复，改完再导一次即可，不必重填。
 * 文件名形如：维保报告_电梯_10月.json
 * ========================================================================== */
const PROJECT_APP = "wb-report", PROJECT_VER = 1;

function projectFileName() {
  const sys = SYSTEMS[state.sys];
  const short = (sys && sys.short) || "报告";
  const m = state.cover.month || String(new Date().getMonth() + 1);
  return `维保报告_${short}_${m}月.json`;
}
/* UTF-8 字符串 → base64（分块，避免大文件一次 apply 爆栈） */
function b64utf8(s) {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(bin);
}
function exportProject() {
  if (!state.sys || !tplObj()) { alert("请先选择设备系统和保养类别"); return; }
  const sys = SYSTEMS[state.sys], t = tplObj();
  const data = {
    app: PROJECT_APP, version: PROJECT_VER,
    exportedAt: new Date().toISOString(),
    meta: { sysName: sys.name, sysShort: sys.short, docNo: sys.docNo, tplName: t.name },
    sys: state.sys, tpl: state.tpl,
    cover: state.cover, record: state.record, photoPages: state.photoPages
  };
  const name = projectFileName(), text = JSON.stringify(data);
  /* Android WebView 里 blob 下载不可靠，优先交给原生保存 */
  if (window.AndroidBridge && typeof window.AndroidBridge.saveProject === "function") {
    try {
      window.AndroidBridge.saveProject(name, b64utf8(text));
      toast("项目文件已保存：" + name);
      return;
    } catch (e) { /* 落回浏览器下载 */ }
  }
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast("已导出：" + name);
}
function importProject() {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = ".json,application/json";
  inp.onchange = () => {
    const f = inp.files[0]; if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      let d = null;
      try { d = JSON.parse(String(rd.result)); }
      catch (e) { alert("打开失败：文件内容不是合法的项目文件"); return; }
      try { applyProjectData(d); }
      catch (e) { alert("打开失败：" + e.message); }
    };
    rd.onerror = () => alert("读取文件失败，请重新选择");
    rd.readAsText(f);
  };
  inp.click();
}
function applyProjectData(d) {
  if (!d || d.app !== PROJECT_APP) throw new Error("这不是本工具导出的项目文件");
  if (!d.sys || !SYSTEMS[d.sys]) throw new Error("文件里的设备系统在当前配置中不存在（" + (d.sys || "空") + "）\n请先在「⚙ 配置」里补上该系统后重试");
  if (!d.tpl || !SYSTEMS[d.sys].tpl[d.tpl]) throw new Error("文件里的保养类别在当前配置中不存在（" + (d.tpl || "空") + "）\n请先在「⚙ 配置」里补上该类别后重试");
  const curDoc = SYSTEMS[d.sys].docNo;
  const oldDoc = d.meta && d.meta.docNo;

  photoResetLock = true; /* 恢复数据，不弹「切换会清空照片」确认 */
  try {
    sysSelect.value = d.sys; sysSelect.dispatchEvent(new Event("change"));
    tplSelect.value = d.tpl; tplSelect.dispatchEvent(new Event("change"));
    Object.assign(state.cover, d.cover || {});
    Object.assign(state.record, d.record || {});
    if (!state.cover.month) state.cover.month = String(new Date().getMonth() + 1); /* 兼容早期文件 */
    if (oppoChk) oppoChk.checked = !!state.cover.oppo;
    state.photoPages = (d.photoPages && d.photoPages.length) ? d.photoPages : [newPhotoPage("grid6")];
  } finally { photoResetLock = false; }

  render();
  const n = state.photoPages.reduce((a, p) => a + p.slots.filter(s => s.img).length, 0);
  toast(`已打开项目文件（${n} 张照片），改完可直接导出 PDF`);
  if (oldDoc && curDoc && oldDoc !== curDoc) {
    setTimeout(() => alert("提示：该文件保存时的模板编号是 " + oldDoc + "，当前模板是 " + curDoc + "；\n检查项已按当前模板重新生成。"), 120);
  }
}

/* ==========================================================================
 * 十九、重载配置 —— 工具栏「⟳ 重载配置」
 *
 * 配置就在同源 /config/config.json，重新 fetch 一次即可热更新模板，
 * 已填内容（cover / record / photoPages）全部保留，只刷新检查项。
 * ========================================================================== */
const syncBtn = document.getElementById("btnSyncRemote");
const syncStatus = document.getElementById("syncStatus");

function setConfigStatus(text, kind) {
  if (!syncStatus) return;
  syncStatus.textContent = text;
  syncStatus.className = "sync-status sync-" + (kind || "idle");
}

async function reloadConfig() {
  if (syncBtn && syncBtn.disabled) return;              /* 防止重复点击 */
  if (syncBtn) { syncBtn.disabled = true; syncBtn.textContent = "⏳ 读取中…"; }
  setConfigStatus("正在读取配置文件…", "loading");
  try {
    const data = await fetchConfigJSON();
    applyConfigData(data);
    refreshAfterConfigChange();
    setConfigStatus("配置已更新 · " + Object.keys(SYSTEMS).length + " 个系统", "ok");
  } catch (e) {
    setConfigStatus("读取失败：" + (e.message || "未知错误") + "，仍用当前配置", "warn");
  } finally {
    if (syncBtn) { syncBtn.disabled = false; syncBtn.textContent = "⟳ 重载配置"; }
  }
}

/* 配置变化后：重建下拉、尽量保住当前选择、刷新检查项、重渲染（不动已填内容与照片） */
function refreshAfterConfigChange() {
  const curSys = state.sys, curTpl = state.tpl;
  buildSysOptions(curSys);
  if (curSys && SYSTEMS[curSys]) {
    buildTplOptions(curSys, curTpl);
    if (curTpl && SYSTEMS[curSys].tpl[curTpl]) {
      state.items = SYSTEMS[curSys].tpl[curTpl].items;   /* 检查项用最新配置 */
    } else {
      state.tpl = ""; tplSelect.value = "";
    }
  } else {
    state.sys = ""; state.tpl = "";
    sysSelect.value = ""; tplSelect.disabled = true;
  }
  render();
}

/* ============ 二十、启动 ============ */
function showBootError(msg) {
  editor.innerHTML = `<div class="empty-report">配置加载失败<br><br>
    <span style="font-size:13px;color:#999">${esc(msg)}</span><br><br>
    <span style="font-size:13px;color:#999">请确认服务器上存在 <code>${CONFIG_PATH}</code>，且内容为合法 JSON。</span><br><br>
    <button class="btn" style="padding:8px 20px;border:none;border-radius:4px;color:#fff;background:#f08300;cursor:pointer" onclick="boot()">重试</button>
    <a href="config-editor.html" style="margin-left:12px;color:#f08300">打开配置编辑器</a></div>`;
  setConfigStatus("配置加载失败", "warn");
}

async function boot() {
  editor.innerHTML = '<div class="empty-report">正在加载配置…</div>';
  try {
    applyConfigData(await fetchConfigJSON());
  } catch (e) {
    showBootError(e.message || "未知错误");
    return;
  }
  initState();
  buildSysOptions("");
  restoreDraft();
  setConfigStatus("配置：" + configSource + " · " + Object.keys(SYSTEMS).length + " 个系统", "ok");
}

boot();
