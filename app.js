/* ==========================================================================
 *  app.js —— 程序层
 *
 *  只负责逻辑：数据模型、页面渲染、事件、图片压缩、预览、打印、草稿。
 *  设备模板与所有可配置项都在 config.js，本文件不需要为了改模板而修改。
 *  依赖：config.js 必须先加载（提供 window.APP_CONFIG 与 window.SYSTEMS）。
 * ========================================================================== */
/* 正常情况由 config.js 提供；下面仅在配置加载失败时兜底，值与 config.js 完全一致，
 * 避免缺文件时直接白屏。要改默认值请改 config.js，不要改这里。 */
const CFG = window.APP_CONFIG || {
  logo:"logo.jpg", logoAlt:"华润万象生活 CR MIXC LIFESTYLE",
  footerLeft:"工程运维 · 设备设施维保",
  defaults:{dept:"OPP0-GC",remark:"保养项详见保养工单"},
  photo:{maxEdge:1600,quality:0.85},
  grid6Slots:6, maxExtraItems:20,
  storageKeys:{mode:"wb_mode",draft:"wb_report_draft"}
};

/* ============ 页眉 logo（路径来自 config.js） ============ */
const LOGO = CFG.logo;
function headerHTML(){return `<div class="page-header"><img src="${LOGO}" alt="${CFG.logoAlt}"></div>`;}

/* ============ 模板数据来自 config.js ============ */
/* 配置须在本脚本之前加载（在线版由外部 config.js 提供，单文件版已内联） */
if(!window.SYSTEMS){
  document.getElementById("editor").innerHTML='<div class="empty-report">未能加载 config.js，请确认该文件与 index.html 在同一目录。</div>';
}

/* ============ 数据模型（双模式共享） ============ */
const state = {
  mode: localStorage.getItem(CFG.storageKeys.mode) || "pc",
  sys:"", tpl:"",
  /* month：报告月份，显示为「XXXX维保检查记录表(10月)」，默认当前月 */
  cover:{titlePrefix:"",month:String(new Date().getMonth()+1),dept:CFG.defaults.dept,date:fmtToday(),archiver:"",reviewer:"",oppo:false,oppoReviewer:""},
  record:{devNo:"",devName:"",devModel:"",devLoc:"",careType:"",careTime:"",owner:"",vendor:"",worker:"",
          materials:"",extraItems:[],testRun:"",remark:CFG.defaults.remark,seq:"",reviewer:"",reviewDate:fmtToday()},
  items:[],           // 来自模板的检查项
  photoPages:[]       // [{type:'grid6'|'single', slots:[{img:dataURL|null, cap:''}]}]
};
function newPhotoPage(type){ return {type, slots:Array.from({length:type==="grid6"?CFG.grid6Slots:1},()=>({img:null,cap:""}))}; }
function tplObj(){ return (state.sys && state.tpl && SYSTEMS[state.sys].tpl[state.tpl]) || null; }

/* ============ 工具 ============ */
function fmtToday(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;}/* ISO，供日期选择框使用 */
function esc(s){return String(s??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}
function setPath(o,p,v){const ks=p.split(".");let t=o;for(let i=0;i<ks.length-1;i++)t=t[ks[i]];t[ks.at(-1)]=v;}

/* ============ 顶部下拉 ============ */
const SYSTEMS = window.SYSTEMS || {};
const sysSelect=document.getElementById("sysSelect"), tplSelect=document.getElementById("tplSelect");

/* 草稿恢复 / 打开项目文件 / 同步远程模板时置 true：这些场景是「程序在恢复数据」，
   不是用户主动切换模板，不能弹确认框，也不能把照片清掉。 */
let photoResetLock=false;
function hasPhotos(){ return state.photoPages.some(p=>p.slots.some(s=>s.img)); }
function confirmPhotoReset(what){
  if(photoResetLock || !hasPhotos()) return true;
  return confirm(`切换${what}会清空已上传的照片（封面和设备信息会保留），确定继续？`);
}
/* 重建「设备系统」下拉（初始加载 / 同步模板后用），keep 为要保留的选择 */
function buildSysOptions(keep){
  sysSelect.innerHTML='<option value="">— 选择设备系统 —</option>';
  for(const k in SYSTEMS) sysSelect.add(new Option(SYSTEMS[k].name,k));
  const ok=!!(keep && SYSTEMS[keep]);
  if(ok) sysSelect.value=keep;
  return ok;
}
function buildTplOptions(sysKey,keep){
  tplSelect.innerHTML='<option value="">— 保养类别 —</option>';
  if(!sysKey||!SYSTEMS[sysKey]){ tplSelect.disabled=true; return false; }
  for(const k in SYSTEMS[sysKey].tpl) tplSelect.add(new Option(SYSTEMS[sysKey].tpl[k].name,k));
  tplSelect.disabled=false;
  const ok=!!(keep && SYSTEMS[sysKey].tpl[keep]);
  if(ok) tplSelect.value=keep;
  return ok;
}
buildSysOptions("");

sysSelect.onchange=()=>{
  const next=sysSelect.value;
  if(next!==state.sys && !confirmPhotoReset("设备系统")){ sysSelect.value=state.sys; return; }
  state.sys=next; state.tpl="";
  buildTplOptions(state.sys);
  applyTemplate(true); /* 换系统 = 开始新报告，清空上一份报告的照片 */
};
tplSelect.onchange=()=>{
  const next=tplSelect.value;
  if(next!==state.tpl && !confirmPhotoReset("保养类别")){ tplSelect.value=state.tpl; return; }
  state.tpl=next;
  applyTemplate(true); /* 换类别同理清空照片 */
};

/* OPPO 审核开关（默认不勾选） */
const oppoChk=document.getElementById("oppoChk");
oppoChk.checked=!!state.cover.oppo;
oppoChk.onchange=()=>{state.cover.oppo=oppoChk.checked;render();};

/* resetPhotos=true：用户切换系统/类别时清空照片页，避免上一份报告的照片残留到新模板里 */
function applyTemplate(resetPhotos){
  const t=tplObj(), sys=state.sys?SYSTEMS[state.sys]:null;
  if(!sys||!t){
    state.items=[];
    if(resetPhotos) state.photoPages=[];
    render();return;
  }
  state.cover.titlePrefix=sys.short; /* 标题前缀，可清空留白 */
  state.record.careType=t.name;
  state.record.materials=t.materials;
  state.items=t.items;
  if(!state.record.extraItems||!state.record.extraItems.length) state.record.extraItems=[""];
  if(resetPhotos) state.photoPages=[];
  if(state.photoPages.length===0) state.photoPages=[newPhotoPage("grid6")];
  render();
}

/* ============ 模式切换 ============ */
function setMode(m){
  state.mode=m; localStorage.setItem(CFG.storageKeys.mode,m);
  render();
}

/* ============ 电脑模式：A4 页面直接编辑 ============ */
const editor=document.getElementById("editor");

function footerHTML(){return `<div class="page-footer"><span>${CFG.footerLeft}</span><span>第 <span class="pn"></span> 页 / 共 <span class="pt"></span> 页</span></div>`;}
function bind(p,v,ph=""){return `<input data-bind="${p}" value="${esc(v)}" ${ph?`placeholder="${esc(ph)}"`:""}>`;}

function renderPC(){
  const sys=state.sys?SYSTEMS[state.sys]:null, t=tplObj();
  if(!sys||!t){
    editor.innerHTML=`<div class="empty-report">请先在上方选择「设备系统」和「保养类别」<br><br>选择后自动生成：封面 → 维保记录表 → 六宫格照片页</div>`;
    return;
  }
  const frag=document.createDocumentFragment();
  frag.appendChild(coverPage());
  frag.appendChild(recordPage());
  state.photoPages.forEach((pp,pi)=>frag.appendChild(photoPage(pp,pi)));
  editor.innerHTML=""; editor.appendChild(frag);
  renumber(editor);
  stretchAndWarn(); /* 内容行占满整页 */
}

/* ============ "检查（保养）内容"行精确占满整页 ============
 * 通用函数：对任意容器（屏幕编辑区 / 打印区）生效。
 * 行高 = max(自然内容高度, 填满整页所需高度)：
 *   - 补充项少 → 拉伸到页底，占满整页；
 *   - 补充项多 → 以内容为准继续增高，超出部分裁切并提示。
 * 其余行（设备信息/材料/试运行/备注/审核）高度恒定不变。 */
function stretchContainer(root){
  const page=[...root.querySelectorAll(".page")].find(p=>p.querySelector("table.form"));
  if(!page) return 0;
  const body=page.querySelector(".page-body");
  const table=page.querySelector("table.form");
  const row=table.rows[3]; /* 第4行 = 检查（保养）内容 */
  const clip=row.querySelector(".content-clip");
  if(!clip) return 0;
  clip.style.height="auto";
  /* 预览浮层带 transform 缩放：换算回布局像素 */
  const scale=page.offsetWidth>0 ? page.getBoundingClientRect().width/page.offsetWidth : 1;
  const bR=body.getBoundingClientRect();
  const sR=page.querySelector(".sign-row").getBoundingClientRect();
  const deficit=(bR.bottom - sR.bottom)/scale;
  /* tr 高度只能设最小值，无法约束内容：用单元格内固定高度的裁切容器精确占满/裁切 */
  if(Math.abs(deficit)>1){
    clip.style.height=(clip.offsetHeight+deficit)+"px";
  }
  clip.style.overflow="hidden";
  return deficit;
}
/* 按打印版式离屏测量是否溢出（打印排版与屏幕输入框排版略有差异，以打印为准） */
function measurePrintOverflow(){
  const m=document.createElement("div");
  m.style.cssText="position:fixed;left:-10000px;top:0;";
  m.appendChild(buildPages());
  document.body.appendChild(m);
  const d=stretchContainer(m);
  m.remove();
  return d;
}
/* 屏幕端拉伸 + 溢出提示 */
function stretchAndWarn(){
  if(state.mode==="pc") stretchContainer(editor);
  const d=measurePrintOverflow();
  let warn=document.getElementById("overflowWarn");
  if(d<-2){
    if(!warn){
      warn=document.createElement("div");
      warn.id="overflowWarn"; warn.className="no-print";
      warn.style.cssText="max-width:680px;margin:0 auto 10px;background:#fff3e0;border:1px solid #f08300;color:#a05a00;border-radius:6px;padding:8px 14px;font-size:13px;";
      warn.textContent="⚠ 第 2 页检查（保养）内容较多，超出 A4 页面的部分将被裁切，建议删除部分补充项或精简文字。";
      editor.prepend(warn);
    }
  } else if(warn) warn.remove();
}
window.addEventListener("resize",()=>{ if(state.mode==="pc") requestAnimationFrame(stretchAndWarn); });

function coverPage(){
  const c=state.cover;
  return el(`<div class="page">${headerHTML()}
    <div class="page-body">
      <div class="cover-title">${blankInput("cover.titlePrefix",c.titlePrefix)}维保检查记录表${monthSelect(c)}</div>
      <div class="cover-form">
        ${coverRow("存档部门","cover.dept",c.dept)}
        ${coverRow("存档日期","cover.date",c.date,"date")}
        ${coverRow("存档人","cover.archiver",c.archiver)}
        ${coverRow("审核人","cover.reviewer",c.reviewer)}
        ${c.oppo?coverRow("OPPO审核人","cover.oppoReviewer",c.oppoReviewer):""}
      </div>
    </div>${footerHTML()}
  </div>`);
}
/* 报告月份下拉：与标题连读为「XXXX维保检查记录表(10月)」 */
function monthSelect(c){
  const cur=String(c.month||new Date().getMonth()+1);
  let o="";
  for(let i=1;i<=12;i++) o+=`<option value="${i}"${String(i)===cur?" selected":""}>${i}月</option>`;
  return `(<select class="month-sel" data-bind="cover.month" title="选择报告月份">${o}</select>)`;
}
/* 打印/预览版用静态文字（select 无法打印成文字） */
function monthStatic(c){
  return `(${esc(c.month||new Date().getMonth()+1)}月)`;
}
function blankInput(path,val=""){
  return `<span class="title-blank"><input data-bind="${path}" value="${esc(val)}"></span>`;
}
function blankStatic(val){
  return `<span class="title-blank"><span class="static">${esc(val)||"　"}</span></span>`;
}
/* 补充检查项输入行（点击/聚焦自动向下新增） */
function extraRowsHTML(){
  return state.record.extraItems.map((v,i)=>`
    <div class="extra-row"><input data-ei="${i}" value="${esc(v)}" placeholder="＋ 可补充其他检查项">
      ${state.record.extraItems.length>1?`<button class="rm no-print" data-act="delExtra" data-ei="${i}" title="删除此行">✕</button>`:""}
    </div>`).join("");
}
function coverRow(label,path,val,type){
  return `<div class="cover-row"><div class="cover-label">${label}：</div>
    <div class="cover-line">${type
      ?`<input type="${type}" data-bind="${path}" value="${esc(val)}">`
      :bind(path,val,"请输入")}</div></div>`;
}

function recordPage(){
  const r=state.record, sys=SYSTEMS[state.sys];
  const itemsHTML=state.items.map((t,i)=>`${i+1}、${esc(t)}（　　）`).join("<br>");
  return el(`<div class="page">${headerHTML()}
    <div class="page-body">
      <div class="record-title">${blankInput("cover.titlePrefix",state.cover.titlePrefix)}维保检查记录表${monthSelect(state.cover)}</div>
      <div class="meta-line">
        <span>编号：<b>${esc(sys.docNo)}</b></span><span>版本：<b>${esc(sys.version)}</b></span>
        <span>生效日期：${esc(sys.effDate)}</span><span>序号：${bind("record.seq",r.seq)}</span>
      </div>
      <table class="form">
        <tr>
          <td class="lab" style="width:20mm">设备编号</td><td>${bind("record.devNo",r.devNo,"如 A-Q")}</td>
          <td class="lab" style="width:18mm">设备名称</td><td>${bind("record.devName",r.devName,"如 客运电梯")}</td>
          <td class="lab" style="width:20mm">型号/规格</td><td>${bind("record.devModel",r.devModel,"")}</td>
        </tr>
        <tr>
          <td class="lab">设备位置</td><td>${bind("record.devLoc",r.devLoc,"如 成都 oppo 大厦")}</td>
          <td class="lab">保养类别</td><td>${bind("record.careType",r.careType)}</td>
          <td class="lab">保养时间</td><td>${bind("record.careTime",r.careTime,"如 3.02-3.03")}</td>
        </tr>
        <tr>
          <td class="lab">设备责任人</td><td>${bind("record.owner",r.owner)}</td>
          <td class="lab">维保单位</td><td>${bind("record.vendor",r.vendor)}</td>
          <td class="lab">维保人</td><td>${bind("record.worker",r.worker)}</td>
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
          <td class="vtop" colspan="5" style="height:auto;padding:2mm;">${bind("record.remark",r.remark)}</td></tr>
      </table>
      <div class="sign-row">
        <span class="cell">审核：${bind("record.reviewer",r.reviewer)}</span>
        <span class="cell">日期：<input type="date" data-bind="record.reviewDate" value="${esc(r.reviewDate)}"></span>
      </div>
    </div>${footerHTML()}
  </div>`);
}

function photoPage(pp,pi){
  const slots=pp.slots.map((s,si)=>`
    <div class="photo-slot ${pp.type==="single"?"single":""}">
      <button class="slot-del no-print" data-act="clr" data-p="${pi}" data-s="${si}" title="清除照片">✕</button>
      <div class="imgbox">
        ${s.img?`<img src="${s.img}">`:""}
        <div class="empty" data-act="up" data-p="${pi}" data-s="${si}" ${s.img?'style="display:none"':""}>
          ${s.loading?'<div class="plus">⏳</div><div>正在压缩…</div>':'<div class="plus">＋</div><div>点击上传照片</div><div style="font-size:9pt">JPG / PNG</div>'}
        </div>
      </div>
      <div class="photo-cap"><input data-cap="${pi}-${si}" value="${esc(s.cap)}" placeholder="照片说明（可留空）"></div>
    </div>`).join("");
  return el(`<div class="page">${headerHTML()}
    <div class="page-body">
      <div class="photo-page-title">现场检查维保照片</div>
      <div class="photo-grid ${pp.type==="single"?"single":""}">${slots}</div>
    </div>${footerHTML()}
    <button class="page-del no-print" onclick="delPage(${pi+2})" title="删除本页">🗑</button>
  </div>`);
}

function el(html){const d=document.createElement("div");d.innerHTML=html.trim();return d.firstElementChild;}
function renumber(root){
  const pages=root.querySelectorAll(".page");
  pages.forEach((p,i)=>{p.querySelector(".pn").textContent=i+1;p.querySelector(".pt").textContent=pages.length;});
}

/* ============ 手机模式：自适应填报 ============ */
function renderMobile(){
  const sys=state.sys?SYSTEMS[state.sys]:null, t=tplObj();
  if(!sys||!t){
    editor.innerHTML=`<div class="empty-report" style="margin-top:60px;color:#999">请先在上方选择<br>「设备系统」和「保养类别」</div>`;
    return;
  }
  const c=state.cover,r=state.record;
  const photoCards=state.photoPages.map((pp,pi)=>{
    const slots=pp.slots.map((s,si)=>`
      <div class="mslot">
        ${s.img?`<button class="clr no-print" data-act="clr" data-p="${pi}" data-s="${si}">✕</button>`:""}
        <div class="thumb" data-act="up" data-p="${pi}" data-s="${si}">
          ${s.img?`<img src="${s.img}">`:`<span class="plus">${s.loading?"⏳":"＋"}</span>`}
        </div>
        <div class="cap"><input data-cap="${pi}-${si}" value="${esc(s.cap)}" placeholder="说明"></div>
      </div>`).join("");
    return `<div class="mphoto-page">
      <div class="ph-head"><b>照片页 ${pi+1} · ${pp.type==="grid6"?"六宫格":"单张大图"}</b>
        <button class="no-print" onclick="delPage(${pi+2})">删除本页</button></div>
      <div class="mslots ${pp.type==="grid6"?"c3":"c1"}">${slots}</div>
    </div>`;
  }).join("");
  editor.innerHTML=`<div class="mform">
    <div class="mcard"><h3>封面信息</h3>
      ${mrow("标题前缀（显示为 ___维保检查记录表）","cover.titlePrefix",c.titlePrefix,"留空则只显示下划线")}
      ${mrowMonth("报告月份（标题显示为「XXX维保检查记录表(10月)」）",c)}
      <div class="mgrid">
        ${mrow("存档部门","cover.dept",c.dept)}
        ${mrow("存档日期","cover.date",c.date,"","date")}
        ${mrow("存档人","cover.archiver",c.archiver)}
        ${mrow("审核人","cover.reviewer",c.reviewer)}
      </div>
      ${c.oppo?mrow("OPPO 审核人","cover.oppoReviewer",c.oppoReviewer):""}
    </div>
    <div class="mcard"><h3>设备信息</h3>
      <div class="mgrid">
        ${mrow("设备编号","record.devNo",r.devNo,"如 A-Q")}
        ${mrow("设备名称","record.devName",r.devName,"如 客运电梯")}
        ${mrow("型号/规格","record.devModel",r.devModel)}
        ${mrow("设备位置","record.devLoc",r.devLoc,"如 成都 oppo 大厦")}
        ${mrow("保养类别","record.careType",r.careType)}
        ${mrow("保养时间","record.careTime",r.careTime,"如 3.02-3.03")}
        ${mrow("设备责任人","record.owner",r.owner)}
        ${mrow("维保单位","record.vendor",r.vendor)}
        ${mrow("维保人","record.worker",r.worker)}
        ${mrow("表单序号","record.seq",r.seq)}
      </div>
    </div>
    <div class="mcard"><h3>维保内容</h3>
      <div class="mrow"><label>检查（保养）项目（模板预置，点击下方自动新增补充项）</label>
        <div style="font-size:13px;color:#555;line-height:1.9;padding:6px 2px;">${state.items.map((t,i)=>`${i+1}、${esc(t)}（　　）`).join("<br>")}</div>
      </div>
      <div class="mrow"><label>补充检查项</label>
        <div class="extra-items">${extraRowsHTML().replace(/font-size:10pt/g,"")}</div>
      </div>
      ${mrowA("维修（保养）材料","record.materials",r.materials)}
      ${mrowA("试运行（检查）记录","record.testRun",r.testRun,"无异常")}
      ${mrow("备注","record.remark",r.remark)}
      <div class="mgrid">
        ${mrow("审核人（表内）","record.reviewer",r.reviewer)}
        ${mrow("审核日期","record.reviewDate",r.reviewDate,"","date")}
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
function mrow(label,path,val,ph="",type=""){
  return `<div class="mrow"><label>${label}</label><input ${type?`type="${type}" `:""}data-bind="${path}" value="${esc(val)}" ${ph?`placeholder="${esc(ph)}"`:""}></div>`;
}
function mrowA(label,path,val,ph=""){
  return `<div class="mrow"><label>${label}</label><textarea data-bind="${path}" ${ph?`placeholder="${esc(ph)}"`:""}>${esc(val)}</textarea></div>`;
}
function mrowMonth(label,c){
  const cur=String(c.month||new Date().getMonth()+1);
  let o="";
  for(let i=1;i<=12;i++) o+=`<option value="${i}"${String(i)===cur?" selected":""}>${i}月</option>`;
  return `<div class="mrow"><label>${label}</label><select data-bind="cover.month">${o}</select></div>`;
}

/* ============ 事件委托（双模式共用） ============ */
let stretchTimer=null;
editor.addEventListener("input",e=>{
  const t=e.target;
  if(t.dataset.bind) setPath(state,t.dataset.bind,t.value);
  if(t.dataset.ei!==undefined) state.record.extraItems[+t.dataset.ei]=t.value;
  if(t.dataset.cap!==undefined){
    const [pi,si]=t.dataset.cap.split("-").map(Number);
    if(state.photoPages[pi]) state.photoPages[pi].slots[si].cap=t.value;
  }
  /* 内容行相关字段变化时（补充项/材料/试运行），防抖后重新占满整页并检查溢出 */
  if(t.dataset.ei!==undefined || /materials|testRun/.test(t.dataset.bind||"")){
    clearTimeout(stretchTimer);
    stretchTimer=setTimeout(stretchAndWarn,250);
  }
  queueAutoSave();
});
/* 下拉类字段（封面月份等）走 change 事件：只更新数据、不重渲染，避免下拉被重建后失去焦点 */
editor.addEventListener("change",e=>{
  const t=e.target;
  if(t.tagName==="SELECT" && t.dataset.bind) setPath(state,t.dataset.bind,t.value);
  queueAutoSave();
});
/* 点击/聚焦最后一条补充项时，自动向下生成新的一条 */
editor.addEventListener("focusin",e=>{
  if(e.target.dataset.ei===undefined) return;
  const idx=+e.target.dataset.ei;
  if(idx===state.record.extraItems.length-1 && state.record.extraItems.length<CFG.maxExtraItems){
    state.record.extraItems.push("");
    const box=e.target.closest(".extra-items");
    if(box){
      const row=document.createElement("div");
      row.className="extra-row";
      row.innerHTML=`<input data-ei="${idx+1}" value="" placeholder="＋ 可补充其他检查项">
        <button class="rm no-print" data-act="delExtra" data-ei="${idx+1}" title="删除此行">✕</button>`;
      box.appendChild(row);
      /* 此前仅剩一行时没有删除按钮，补上 */
      const prevBtn=row.previousElementSibling?.querySelector(".rm");
      if(!prevBtn && row.previousElementSibling){
        const b=document.createElement("button");b.className="rm no-print";b.dataset.act="delExtra";
        b.dataset.ei=String(idx);b.textContent="✕";b.title="删除此行";
        row.previousElementSibling.appendChild(b);
      }
    }
    requestAnimationFrame(stretchAndWarn); /* 新增行后重新占满整页 */
  }
});
editor.addEventListener("click",e=>{
  const t=e.target.closest("[data-act]");
  if(!t) return;
  if(t.dataset.act==="delExtra"){
    const i=+t.dataset.ei;
    state.record.extraItems.splice(i,1);
    if(!state.record.extraItems.length) state.record.extraItems=[""];
    render(); return;
  }
  const pi=+t.dataset.p, si=+t.dataset.s;
  if(t.dataset.act==="up") pickPhoto(pi,si);
  if(t.dataset.act==="clr"){ state.photoPages[pi].slots[si].img=null; render(); }
});

/* 照片自动压缩：长边限制 1600px、JPEG 质量 0.85，打印清晰度完全够用 */
const PHOTO_MAX_EDGE = CFG.photo.maxEdge, PHOTO_QUALITY = CFG.photo.quality;
function compressImage(file){
  return new Promise(resolve=>{
    const url=URL.createObjectURL(file);
    const img=new Image();
    img.onload=()=>{
      const {naturalWidth:w, naturalHeight:h}=img;
      const scale=Math.min(1, PHOTO_MAX_EDGE/Math.max(w,h));
      const cw=Math.round(w*scale), ch=Math.round(h*scale);
      const cv=document.createElement("canvas");
      cv.width=cw; cv.height=ch;
      const ctx=cv.getContext("2d");
      ctx.fillStyle="#fff"; ctx.fillRect(0,0,cw,ch); /* 透明 PNG 转白底 */
      ctx.drawImage(img,0,0,cw,ch);
      URL.revokeObjectURL(url);
      let out;
      try{ out=cv.toDataURL("image/jpeg",PHOTO_QUALITY); }catch(e){ out=null; }
      if(!out){ /* 极端情况回退原图 */
        const rd=new FileReader(); rd.onload=()=>resolve(rd.result); rd.readAsDataURL(file); return;
      }
      /* 若压缩后反而更大（小图），保留原图 */
      const origSize=file.size, newSize=Math.round(out.length*0.75);
      if(scale===1 && newSize>origSize*1.05){
        const rd=new FileReader(); rd.onload=()=>resolve(rd.result); rd.readAsDataURL(file);
      } else resolve(out);
    };
    img.onerror=()=>{
      URL.revokeObjectURL(url);
      const rd=new FileReader(); rd.onload=()=>resolve(rd.result); rd.readAsDataURL(file);
    };
    img.src=url;
  });
}
async function pickPhoto(pi,si){
  const inp=document.createElement("input");
  inp.type="file"; inp.accept="image/*";
  inp.multiple=false;
  inp.onchange=async()=>{
    const f=inp.files[0]; if(!f) return;
    const slot=state.photoPages[pi].slots[si];
    /* 占位提示压缩中 */
    slot.loading=true; render();
    const data=await compressImage(f);
    slot.img=data; slot.loading=false;
    render();
  };
  inp.click();
}

/* ============ 批量添加照片（一次可选 6/9/12 张等） ============ */
/* 限制并发解码：十几张 1600px 的图同时解压容易把手机内存吃满 */
async function compressAll(files,limit,onProgress){
  const out=new Array(files.length);
  let next=0, done=0;
  async function worker(){
    while(true){
      const i=next++;
      if(i>=files.length) return;
      try{ out[i]=await compressImage(files[i]); }catch(e){ out[i]=null; }
      done++;
      if(onProgress) onProgress(done,files.length);
    }
  }
  const n=Math.max(1,Math.min(limit||3,files.length));
  await Promise.all(Array.from({length:n},worker));
  return out;
}
/* 分配落位槽：先填现有同类型页的空格，不足再按页新建 */
function allocateSlots(type,count){
  const targets=[];
  state.photoPages.forEach(pg=>{
    if(pg.type!==type) return;
    pg.slots.forEach((s,si)=>{ if(!s.img && targets.length<count) targets.push({pg,si}); });
  });
  while(targets.length<count){
    const np=newPhotoPage(type);
    state.photoPages.push(np);
    for(let i=0;i<np.slots.length && targets.length<count;i++) targets.push({pg:np,si:i});
  }
  return targets;
}
/* type='grid6'：每页 6 张自动分页；type='single'：每张一页 */
function batchPickPhotos(type){
  if(!state.sys||!tplObj()){alert("请先选择设备系统和保养类别");return;}
  const inp=document.createElement("input");
  inp.type="file"; inp.accept="image/*"; inp.multiple=true;
  inp.onchange=async()=>{
    const files=[...inp.files]; if(!files.length) return;
    const targets=allocateSlots(type,files.length);
    targets.forEach(t=>{ t.pg.slots[t.si].loading=true; });
    render();
    toast(`正在处理 ${files.length} 张照片…`);
    const datas=await compressAll(files,3,(d,n)=>{ if(d===n||d%3===0) toast(`正在处理照片 ${d}/${n}…`); });
    let ok=0,fail=0;
    datas.forEach((data,i)=>{
      const t=targets[i]; if(!t) return;
      const slot=t.pg.slots[t.si];
      slot.loading=false;
      if(data){ slot.img=data; ok++; } else fail++;
    });
    render();
    toast(fail ? `已添加 ${ok} 张，${fail} 张读取失败` : `已添加 ${ok} 张照片`);
  };
  inp.click();
}

/* ============ 增删照片页 ============ */
function addPhotoPage(type){
  if(!tplObj()){alert("请先选择设备系统和保养类别");return;}
  state.photoPages.push(newPhotoPage(type));
  render();
}
function delPage(idx){ // idx: 0=封面 1=记录表 ≥2=照片页
  if(idx<2){alert("封面和维保记录表为固定内容，不能删除");return;}
  if(confirm("确定删除该照片页？")){state.photoPages.splice(idx-2,1);render();}
}
function clearReport(){
  if(!confirm("确定清空当前报告？"))return;
  sysSelect.value="";tplSelect.value="";tplSelect.disabled=true;
  state.sys="";state.tpl="";state.photoPages=[];state.items=[];
  state.record.extraItems=[""];
  render();
}

/* ============ 渲染入口 ============ */
function render(){
  document.body.classList.toggle("mobile",state.mode==="mobile");
  document.getElementById("modePC").classList.toggle("on",state.mode==="pc");
  document.getElementById("modeMB").classList.toggle("on",state.mode==="mobile");
  if(state.mode==="mobile") renderMobile(); else renderPC();
  queueAutoSave();
}

/* ============ 渲染 A4 页面（预览与打印共用同一套逻辑） ============ */
function buildPages(){
  const sys=state.sys?SYSTEMS[state.sys]:null, t=tplObj();
  if(!sys||!t) return null;
  const frag=document.createDocumentFragment();
  /* 封面 */
  const c=state.cover;
  const coverRows=[["存档部门",c.dept],["存档日期",c.date],["存档人",c.archiver],["审核人",c.reviewer],...(c.oppo?[["OPPO审核人",c.oppoReviewer]]:[])]
    .map(([lab,val])=>`<div class="cover-row"><div class="cover-label">${lab}：</div>
      <div class="cover-line"><div class="static">${esc(val)}</div></div></div>`).join("");
  frag.appendChild(el(`<div class="page">${headerHTML()}<div class="page-body">
    <div class="cover-title">${blankStatic(c.titlePrefix)}维保检查记录表${monthStatic(c)}</div>
    <div class="cover-form">${coverRows}</div>
  </div>${footerHTML()}</div>`));
  /* 记录表 */
  const r=state.record;
  const itemsHTML=[...state.items,...state.record.extraItems.filter(x=>x.trim())]
    .map((tt,i)=>`${i+1}、${esc(tt)}（　　）`).join("<br>");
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
  state.photoPages.forEach(pp=>{
    const slots=pp.slots.map(s=>`
      <div class="photo-slot ${pp.type==="single"?"single":""}">
        <div class="imgbox">${s.img?`<img src="${s.img}" loading="lazy">`:""}</div>
        <div class="photo-cap"><div class="static">${esc(s.cap)}</div></div>
      </div>`).join("");
    frag.appendChild(el(`<div class="page">${headerHTML()}<div class="page-body">
      <div class="photo-page-title">现场检查维保照片</div>
      <div class="photo-grid ${pp.type==="single"?"single":""}">${slots}</div>
    </div>${footerHTML()}</div>`));
  });
  return frag;
}

/* ============ 导出 PDF：恒按 A4 模板输出 ============ */
function printPDF(){
  if(!state.sys||!tplObj()){alert("请先选择设备系统和保养类别");return;}
  const area=document.getElementById("printArea");
  area.innerHTML="";
  area.appendChild(buildPages());
  renumber(area);
  /* 离屏测量并拉伸内容行，确保打印输出与屏幕一致占满整页 */
  area.style.cssText="display:block;position:fixed;left:-10000px;top:0;";
  stretchContainer(area);
  area.style.cssText="";
  window.print();
}

/* ============ 预览：只读 A4 全屏预览 ============ */
let pvPages=[], pvIdx=0, pvScale=1, pvFit=true;
function openPreview(){
  if(!state.sys||!tplObj()){alert("请先选择设备系统和保养类别");return;}
  /* 先显示浮层再拉伸：隐藏状态无法测量尺寸 */
  document.getElementById("preview").classList.add("show");
  document.body.style.overflow="hidden";
  const box=document.getElementById("previewBox");
  box.innerHTML="";
  box.appendChild(buildPages());
  stretchContainer(box); /* 预览同样占满整页 */
  pvPages=[...box.querySelectorAll(".page")];
  pvIdx=0; pvFit=true; pvScale=1;
  applyPreviewScale();
  gotoPage(0);
}
function closePreview(){
  document.getElementById("preview").classList.remove("show");
  document.body.style.overflow="";
  document.getElementById("previewBox").innerHTML="";
}
function gotoPage(i){
  if(!pvPages.length) return;
  pvIdx=Math.max(0,Math.min(i,pvPages.length-1));
  pvPages.forEach((p,k)=>{p.style.display=k===pvIdx?"":"none";});
  document.getElementById("pvTotal").textContent=pvPages.length;
  document.getElementById("pvCur").textContent=pvIdx+1;
  const stage=document.getElementById("previewStage");
  pvPages[pvIdx].scrollIntoView({block:"start"});
  stage.scrollTop=0;
}
function applyPreviewScale(){
  const stage=document.getElementById("previewStage");
  const avail=stage.clientWidth-32;
  const pageW=pvPages[0]?pvPages[0].offsetWidth:794;
  let s = pvFit ? Math.min(1, avail/pageW) : pvScale;
  s=Math.max(0.25,Math.min(2,s));
  document.getElementById("previewBox").style.transform=`scale(${s})`;
  document.getElementById("previewBox").style.transformOrigin="top center";
  /* 缩放后占位高度补偿，避免大空白 */
  const h=(pvPages[0]?pvPages[0].offsetHeight:1123)*s;
  document.getElementById("pvSpacer").style.height=h+"px";
  document.getElementById("pvZoom").textContent=Math.round(s*100)+"%";
}
function zoomPreview(delta){
  pvFit=false;
  pvScale=Math.max(0.25,Math.min(2,pvScale+delta));
  applyPreviewScale();
}
document.addEventListener("keydown",e=>{
  if(!document.getElementById("preview").classList.contains("show")) return;
  if(e.key==="Escape") closePreview();
  if(e.key==="ArrowRight"||e.key==="PageDown") gotoPage(pvIdx+1);
  if(e.key==="ArrowLeft"||e.key==="PageUp") gotoPage(pvIdx-1);
});

/* ============ 轻提示（不打断操作） ============ */
let toastTimer=null;
function toast(msg){
  const box=document.getElementById("toast");
  if(!box) return;
  box.textContent=msg;
  box.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>box.classList.remove("show"), 2800);
}

/* ============ 草稿：自动保存 + 手动保存 ============ */
/* draftReady 在首次恢复完成后才置 true，避免启动阶段用空 state 覆盖已有草稿 */
let draftReady=false, autoSaveTimer=null;

function draftPayload(){
  return {sys:state.sys,tpl:state.tpl,cover:state.cover,record:state.record,photoPages:state.photoPages};
}
function draftTextOnly(p){
  return {...p, photoPages:p.photoPages.map(pg=>({...pg,slots:pg.slots.map(s=>({...s,img:null}))}))};
}
/* 写入 localStorage；照片超限（浏览器约 5MB）时降级为只存文字。
   返回 'full' | 'text' | 'fail' */
function writeDraft(silent){
  const p=draftPayload();
  try{
    localStorage.setItem(CFG.storageKeys.draft,JSON.stringify(p));
    return "full";
  }catch(e){
    try{
      localStorage.setItem(CFG.storageKeys.draft,JSON.stringify(draftTextOnly(p)));
      if(!silent) alert("文字内容已保存；照片体积过大（浏览器本地存储约 5MB）未能保存。\n建议点「📦 存项目」保存项目文件，照片会一起存进文件。");
      return "text";
    }catch(e2){
      if(!silent) alert("保存失败："+e2.message);
      return "fail";
    }
  }
}
function queueAutoSave(){
  if(!draftReady) return;
  clearTimeout(autoSaveTimer);
  autoSaveTimer=setTimeout(()=>{
    const r=writeDraft(true);
    if(r==="text") toast("⚠ 照片过多，草稿只存了文字；建议点「📦 存项目」保存完整文件");
  }, 700);
}
function saveLocal(){
  const r=writeDraft(false);
  if(r==="full") alert("草稿已保存（含照片）到本地浏览器");
}

(function restore(){
  let d=null;
  try{ d=JSON.parse(localStorage.getItem(CFG.storageKeys.draft)||"null"); }catch(e){ d=null; }
  if(d&&d.sys&&SYSTEMS[d.sys]){
    photoResetLock=true; /* 恢复数据不是用户切换模板：不弹确认、不清照片 */
    try{
      sysSelect.value=d.sys; sysSelect.dispatchEvent(new Event("change"));
      if(d.tpl&&SYSTEMS[d.sys].tpl[d.tpl]){tplSelect.value=d.tpl;tplSelect.dispatchEvent(new Event("change"));}
      Object.assign(state.cover,d.cover||{}); Object.assign(state.record,d.record||{});
      if(!state.cover.month) state.cover.month=String(new Date().getMonth()+1); /* 兼容旧草稿 */
      oppoChk.checked=!!state.cover.oppo;
      state.photoPages=(d.photoPages&&d.photoPages.length)?d.photoPages:[newPhotoPage("grid6")];
    }catch(e){}
    photoResetLock=false;
  }
  setMode(state.mode||"pc");
  draftReady=true; /* 此后任何改动才允许自动写入 */
})();

/* ==========================================================================
 * 项目文件（.json）—— 解决「导出 PDF 后想改内容只能重填」
 *
 * PDF 是只读成品，本项目真正可编辑的是 state 这份数据。导出 PDF 的同时
 * 存一份项目文件（含文字 + 照片 base64），以后用「📂 打开项目」读回来，
 * 现场完全恢复，改完再导一次即可，不必重填。
 * 文件名形如：维保报告_电梯_10月.json
 * ========================================================================== */
const PROJECT_APP="wb-report", PROJECT_VER=1;

function projectFileName(){
  const sys=SYSTEMS[state.sys];
  const short=(sys&&sys.short)||"报告";
  const m=state.cover.month||String(new Date().getMonth()+1);
  return `维保报告_${short}_${m}月.json`;
}
/* UTF-8 字符串 → base64（分块，避免大文件一次 apply 爆栈） */
function b64utf8(s){
  const bytes=new TextEncoder().encode(s);
  let bin="";
  const CH=0x8000;
  for(let i=0;i<bytes.length;i+=CH) bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+CH));
  return btoa(bin);
}
function exportProject(){
  if(!state.sys||!tplObj()){alert("请先选择设备系统和保养类别");return;}
  const sys=SYSTEMS[state.sys], t=tplObj();
  const data={
    app:PROJECT_APP, version:PROJECT_VER,
    exportedAt:new Date().toISOString(),
    meta:{sysName:sys.name,sysShort:sys.short,docNo:sys.docNo,tplName:t.name},
    sys:state.sys, tpl:state.tpl,
    cover:state.cover, record:state.record, photoPages:state.photoPages
  };
  const name=projectFileName(), text=JSON.stringify(data);
  /* Android WebView 里 blob 下载不可靠，优先交给原生保存 */
  if(window.AndroidBridge && typeof window.AndroidBridge.saveProject==="function"){
    try{
      window.AndroidBridge.saveProject(name,b64utf8(text));
      toast("项目文件已保存："+name);
      return;
    }catch(e){ /* 落回浏览器下载 */ }
  }
  const blob=new Blob([text],{type:"application/json"});
  const url=URL.createObjectURL(blob);
  const a=document.createElement("a");
  a.href=url; a.download=name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
  toast("已导出："+name);
}
function importProject(){
  const inp=document.createElement("input");
  inp.type="file"; inp.accept=".json,application/json";
  inp.onchange=()=>{
    const f=inp.files[0]; if(!f) return;
    const rd=new FileReader();
    rd.onload=()=>{
      let d=null;
      try{ d=JSON.parse(String(rd.result)); }
      catch(e){ alert("打开失败：文件内容不是合法的项目文件"); return; }
      try{ applyProjectData(d); }
      catch(e){ alert("打开失败："+e.message); }
    };
    rd.onerror=()=>alert("读取文件失败，请重新选择");
    rd.readAsText(f);
  };
  inp.click();
}
function applyProjectData(d){
  if(!d || d.app!==PROJECT_APP) throw new Error("这不是本工具导出的项目文件");
  if(!d.sys || !SYSTEMS[d.sys]) throw new Error("文件里的设备系统在本机模板中不存在（"+(d.sys||"空")+"）\n请先点「☁ 同步模板」更新模板后重试");
  if(!d.tpl || !SYSTEMS[d.sys].tpl[d.tpl]) throw new Error("文件里的保养类别在本机模板中不存在（"+(d.tpl||"空")+"）\n请先点「☁ 同步模板」更新模板后重试");
  const curDoc = SYSTEMS[d.sys].docNo;
  const oldDoc = d.meta && d.meta.docNo;

  photoResetLock=true; /* 恢复数据，不弹「切换会清空照片」确认 */
  try{
    sysSelect.value=d.sys; sysSelect.dispatchEvent(new Event("change"));
    tplSelect.value=d.tpl; tplSelect.dispatchEvent(new Event("change"));
    Object.assign(state.cover,d.cover||{});
    Object.assign(state.record,d.record||{});
    if(!state.cover.month) state.cover.month=String(new Date().getMonth()+1); /* 兼容早期文件 */
    oppoChk.checked=!!state.cover.oppo;
    state.photoPages=(d.photoPages&&d.photoPages.length)?d.photoPages:[newPhotoPage("grid6")];
  } finally { photoResetLock=false; }

  render();
  const n=state.photoPages.reduce((a,p)=>a+p.slots.filter(s=>s.img).length,0);
  toast(`已打开项目文件（${n} 张照片），改完可直接导出 PDF`);
  if(oldDoc && curDoc && oldDoc!==curDoc){
    setTimeout(()=>alert("提示：该文件保存时的模板编号是 "+oldDoc+"，当前模板是 "+curDoc+"；\n检查项已按当前模板重新生成。"),120);
  }
}

/* ==========================================================================
 * 远程模板同步 —— 网页版工具栏「☁ 同步模板」按钮
 *
 * 服务器 config.js 的内容是赋值语句（window.SYSTEMS = {...}），用动态 <script>
 * 注入执行即可读取，可绕过服务器未开放 Access-Control-Allow-Origin 时 fetch
 * 会被 CORS 拦掉的限制；与 Android 版「执行远程 config.js」的模型一致。
 * 只取 window.SYSTEMS，结束后把 window.APP_CONFIG 原样恢复，因此 logo
 * （单文件版是 base64）、默认值、存储键都不会被服务器改掉。
 * ========================================================================== */
/* 服务器地址的唯一真源是 config.js 的 APP_CONFIG.remoteConfig.url。
 * 这里**不再写第二份地址**：缺配置就禁用同步并提示，避免两处不一致
 * （历史上同一地址散落在 6 个文件里，换域名时漏改一处就会静默失效）。 */
const REMOTE_CFG = (function(){
  const r = CFG.remoteConfig;
  if(!r || typeof r !== "object"){
    return { enabled: false, url: "", timeoutMs: 8000, missing: true };
  }
  /* 编辑器/手改可能把它写成字符串 "true"/"false"，一并兼容 */
  const on = r.enabled === undefined ? true
    : (r.enabled === true || r.enabled === 1 || String(r.enabled).toLowerCase() === "true" || String(r.enabled) === "1");
  return {
    enabled: on,
    url: String(r.url || "").trim(),
    timeoutMs: Number(r.timeoutMs) || 8000,
    missing: false
  };
})();
const syncBtn = document.getElementById("btnSyncRemote");
const syncStatus = document.getElementById("syncStatus");

function setSyncStatus(text, kind){
  if(!syncStatus) return;
  syncStatus.textContent = text;
  syncStatus.className = "sync-status sync-" + (kind || "idle");
}

/* 结构校验：至少 1 个系统，且每个系统都要有 name 与非空 tpl */
function isValidSystems(s){
  if(!s || typeof s !== "object") return false;
  const ks = Object.keys(s);
  if(!ks.length) return false;
  return ks.every(k => s[k] && typeof s[k] === "object" &&
    typeof s[k].name === "string" && s[k].tpl &&
    typeof s[k].tpl === "object" && Object.keys(s[k].tpl).length > 0);
}

function syncRemoteConfig(){
  if(syncBtn && syncBtn.disabled) return;                 /* 防止重复点击 */
  if(!REMOTE_CFG.enabled){
    /* 区分「没配」和「明确关掉」：前者通常是 config.js 版本太旧或被 R2 里那份覆盖了 */
    setSyncStatus(REMOTE_CFG.missing
      ? "config.js 缺少 remoteConfig 配置段"
      : "远程同步已在 config.js 中关闭", "warn");
    if(REMOTE_CFG.missing) console.warn("[同步模板] CFG.remoteConfig 不存在，当前 config.js 可能不是最新版");
    return;
  }
  if(!REMOTE_CFG.url){ setSyncStatus("config.js 未配置 remoteConfig.url", "warn"); return; }

  const localApp = window.APP_CONFIG;                     /* 本地外观配置，结束后恢复 */
  const script = document.createElement("script");
  let done = false, timer = null;

  const finish = (msg, kind) => {
    if(done) return; done = true;
    clearTimeout(timer);
    try{ if(script.parentNode) script.parentNode.removeChild(script); }catch(e){}
    window.APP_CONFIG = localApp;                        /* 远程不得覆盖本地默认值 / logo */
    window.SYSTEMS = SYSTEMS;                           /* 全局与程序持有同一个对象 */
    if(syncBtn){ syncBtn.disabled = false; syncBtn.textContent = "☁ 同步模板"; }
    setSyncStatus(msg, kind);
    /* 地址与原因挂在 title 上：鼠标悬停即可看到到底在请求哪个 URL */
    if(syncStatus){
      syncStatus.title = "请求地址：" + REMOTE_CFG.url + "\n" + msg +
        (kind === "warn" ? "\n\n排查：打开同目录 diagnose.html" : "");
    }
    if(kind === "warn") console.warn("[同步模板]", msg, REMOTE_CFG.url);
  };

  if(syncBtn){ syncBtn.disabled = true; syncBtn.textContent = "⏳ 同步中…"; }
  setSyncStatus("正在从服务器读取模板…", "loading");
  const tmo = REMOTE_CFG.timeoutMs || 8000;
  timer = setTimeout(() => finish("读取超时（" + Math.round(tmo / 1000) + "s），仍用本地模板", "warn"), tmo);

  script.onload = () => {
    /* 站点 Worker 从 R2 直出时会追加 window.__CONFIG_SOURCE__="r2"；
     * 没有这个标记说明拿到的是站点自带的本地副本（Worker 没配好或 R2 里没对象）。 */
    const fromR2 = window.__CONFIG_SOURCE__ === "r2";
    try{ delete window.__CONFIG_SOURCE__; delete window.__CONFIG_ETAG__; }catch(e){}
    try{
      const remote = window.SYSTEMS;
      if(!isValidSystems(remote)) throw new Error("远程配置结构不合法");
      /* const SYSTEMS 不能整体重新赋值；原地替换内容，保留所有既有引用 */
      for(const k in SYSTEMS) delete SYSTEMS[k];
      for(const k in remote) SYSTEMS[k] = remote[k];

      /* 重建下拉，尽量保留用户当前选择 */
      const curSys = state.sys, curTpl = state.tpl;
      sysSelect.innerHTML = '<option value="">— 选择设备系统 —</option>';
      for(const k in SYSTEMS) sysSelect.add(new Option(SYSTEMS[k].name, k));
      tplSelect.innerHTML = '<option value="">— 保养类别 —</option>';
      if(curSys && SYSTEMS[curSys]){
        sysSelect.value = curSys;
        for(const k in SYSTEMS[curSys].tpl) tplSelect.add(new Option(SYSTEMS[curSys].tpl[k].name, k));
        tplSelect.disabled = false;
        if(curTpl && SYSTEMS[curSys].tpl[curTpl]){
          tplSelect.value = curTpl;
          /* 检查项来自模板，刷新成服务器版本；用户输入都在 cover/record/photoPages，不受影响 */
          state.items = SYSTEMS[curSys].tpl[curTpl].items;
        }else{
          state.tpl = ""; tplSelect.value = "";
        }
      }else{
        state.sys = ""; state.tpl = "";
        sysSelect.value = ""; tplSelect.disabled = true;
      }
      render();
      finish(fromR2
        ? "☁ 服务器模板（" + Object.keys(SYSTEMS).length + " 个系统）"
        : "站点本地副本 · R2 未接通", fromR2 ? "ok" : "warn");
    }catch(e){
      finish("服务器模板结构不完整，仍用本地模板", "warn");
    }
  };
  /* 404 / 503 时 <script> 只给 onerror，拿不到状态码。
   * 同源下补一次 fetch 读 X-Config-Source，把原因说清楚（跨域/不支持时静默跳过）。 */
  const refineError = () => {
    if(typeof fetch !== "function") return;
    let ctl = null, t = null;
    try{
      if(typeof AbortController === "function"){
        ctl = new AbortController();
        t = setTimeout(() => ctl.abort(), 3000);
      }
    }catch(e){}
    const clear = () => { if(t) clearTimeout(t); };
    fetch(REMOTE_CFG.url, { method: "GET", cache: "no-store", signal: ctl ? ctl.signal : undefined })
      .then(r => {
        clear();
        const src = (r.headers && typeof r.headers.get === "function"
          ? r.headers.get("X-Config-Source") : "") || "";
        let why = "";
        if(src === "missing") why = "R2 里还没有 config.js，用编辑端保存一次";
        else if(src === "no-binding") why = "站点 Worker 未绑定 R2（CONFIG_BUCKET）";
        else if(src === "error") why = "站点 Worker 读取 R2 出错";
        else if(r.status === 404) why = "服务器上没有 config.remote.js（站点 Worker 未部署）";
        else if(r.status >= 500) why = "服务器返回 " + r.status;
        if(!why) return;
        setSyncStatus(why + "，仍用本地模板", "warn");
        if(syncStatus) syncStatus.title = "请求地址：" + REMOTE_CFG.url + "\n" + why;
      })
      .catch(clear);
  };
  script.onerror = () => { finish("服务器不可达，仍用本地模板", "warn"); refineError(); };

  /* 加时间戳避免命中旧缓存；普通 script 标签不受 CORS 限制，因此无需 crossOrigin */
  script.src = REMOTE_CFG.url + (REMOTE_CFG.url.indexOf("?") === -1 ? "?" : "&") + "_t=" + Date.now();
  document.head.appendChild(script);
}

/* 初始状态：标明当前用的是随页面一起发布的本地模板。
 * 若 config.js 里的地址仍是已弃用的域名，直接标出来，避免「同步一直失败却看不出原因」。 */
const STALE_HOSTS = ["4231234.xyz"];
const staleUrl = (() => {
  const u = REMOTE_CFG.url || "";
  return STALE_HOSTS.some(h => u.indexOf(h) !== -1);
})();
setSyncStatus(staleUrl ? "本地模板 · 地址已过期" : "本地模板", "idle");
if(syncStatus && REMOTE_CFG.url){
  syncStatus.title = "请求地址：" + REMOTE_CFG.url +
    (staleUrl ? "\n该域名已弃用，请更新 config.js 的 remoteConfig.url" : "");
}
