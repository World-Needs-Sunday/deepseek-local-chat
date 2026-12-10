/* export-import.js —— MD/JSON 双格式导出导入
 * 依赖：core.js、storage.js；运行时使用 ui.toast/renderAll
 */
'use strict';
(function(){
var App = window.App;
var C = App.core;
var D = App.data = {};
var consts = C.consts;
var state = C.state;

D.downloadFile = function(name, content, mime){
  var blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(url); }, 1000);
};
// 消息属性注释行（MD 元数据）：所有值 JSON 序列化，保证无损往返
D.mdAttrLine = function(obj){
  var parts = [];
  for (var k in obj){
    if (obj[k] === undefined || obj[k] === null || obj[k] === '') continue;
    parts.push(k + '=' + JSON.stringify(obj[k]));
  }
  return parts.length ? '<!-- ' + parts.join(' ') + ' -->' : '';
};
D.parseMdAttr = function(line){
  var m = /^<!--\s*(.*?)\s*-->$/.exec(String(line).trim());
  if (!m) return null;
  var out = {};
  var re = /(\w+)=("(?:\\.|[^"])*"|[^\s]+)/g, mm;
  while ((mm = re.exec(m[1]))){
    try { out[mm[1]] = JSON.parse(mm[2]); } catch(e){ out[mm[1]] = mm[2]; }
  }
  return out;
};
// 结构化 Markdown 导出：frontmatter 元数据 + 角色标题 + 属性注释 + 正文（兼容导入器无损还原）
D.convToMarkdown = function(c){
  var lines = [];
  lines.push('---');
  lines.push('app: deepseek-local-chat');
  lines.push('version: 1');
  lines.push('kind: conversation');
  lines.push('title: ' + (c.title || '新对话'));
  if (c.createdAt) lines.push('createdAt: ' + c.createdAt);
  lines.push('exportedAt: ' + new Date().toISOString());
  lines.push('---');
  lines.push('');
  lines.push('# ' + (c.title || '新对话'));
  lines.push('');
  lines.push('> 导出时间：' + C.nowDateStr() + ' · 共 ' + c.messages.length + ' 条消息');
  lines.push('');
  lines.push('---');
  lines.push('');
  for (var i=0;i<c.messages.length;i++){
    var m = c.messages[i];
    if (m.role === 'user'){
      var ua = { t: m.time };
      if (m.files && m.files.length) ua.files = m.files.map(function(f){ return f.name; });
      if (m.images && m.images.length) ua.images = m.images.length;
      lines.push('## User');
      lines.push(D.mdAttrLine(ua));
      if (m.content) lines.push(m.content);
      if (m.images && m.images.length) lines.push('*（含 ' + m.images.length + ' 张图片，图片未包含在导出文件中）*');
      if (m.files && m.files.length) lines.push('*（含 ' + m.files.length + ' 个文件：' + m.files.map(function(f){ return f.name; }).join('、') + '，文件内容未包含在导出文件中）*');
    } else {
      var aa = { t: m.time, m: m.model };
      if (m.effort) aa.thinking = m.effort;
      if (m.super) aa.super = (m.super.effort || 'high');
      else aa.search = m.search ? 'on' : 'off';
      lines.push('## Assistant');
      lines.push(D.mdAttrLine(aa));
      if (m.reasoning){
        lines.push('');
        lines.push('**思考过程：**');
        lines.push('');
        lines.push(m.reasoning.split('\n').map(function(l){ return '> ' + l; }).join('\n'));
        lines.push('');
      }
      if (m.content) lines.push(m.content);
      if (m.sources && m.sources.length){
        lines.push('');
        lines.push('**参考来源：**');
        for (var j=0;j<m.sources.length;j++){
          lines.push((j+1) + '. [' + (m.sources[j].title || m.sources[j].url) + '](' + m.sources[j].url + ')');
        }
      }
      if (m.error) lines.push('*（出错：' + m.error + '）*');
    }
    lines.push('');
  }
  return lines.join('\n');
};
D.exportCurrentConv = function(){
  var c = App.storage.currentConv();
  if (!c || !c.messages.length){ App.ui.toast('当前对话没有内容，无法导出'); return; }
  var md = D.convToMarkdown(c);
  D.downloadFile(C.safeFileName(c.title) + '_' + C.fileStamp() + '.md', '\ufeff' + md, 'text/markdown;charset=utf-8');
  App.ui.toast('已导出当前对话（Markdown）');
};
D.exportCurrentConvJson = function(){
  var c = App.storage.currentConv();
  if (!c || !c.messages.length){ App.ui.toast('当前对话没有内容，无法导出'); return; }
  var data = {
    app: 'deepseek-local-chat',
    version: 1,
    kind: 'single',
    exportedAt: new Date().toISOString(),
    conversation: c
  };
  D.downloadFile(C.safeFileName(c.title) + '_' + C.fileStamp() + '.json', JSON.stringify(data, null, 2), 'application/json;charset=utf-8');
  App.ui.toast('已导出当前对话（JSON）');
};
D.exportAll = function(){
  if (!state.convs.length){ App.ui.toast('没有可导出的对话'); return; }
  var data = {
    app: 'deepseek-local-chat',
    version: 1,
    exportedAt: new Date().toISOString(),
    conversations: state.convs
  };
  D.downloadFile('deepseek-chat-全部对话_' + C.fileStamp() + '.json', JSON.stringify(data, null, 2), 'application/json;charset=utf-8');
  App.ui.toast('已导出全部对话数据（JSON）');
};
D.importConvsFromJSON = function(text){
  var data;
  try { data = JSON.parse(text); } catch(e){ return { error: '文件不是有效的 JSON' }; }
  var arr;
  if (Array.isArray(data)) arr = data;
  else if (data && Array.isArray(data.conversations)) arr = data.conversations;
  else if (data && data.conversation && typeof data.conversation === 'object') arr = [data.conversation];
  else return { error: '未找到对话数据（缺少 conversations 数组或 conversation 对象）' };
  var existing = {};
  for (var i=0;i<state.convs.length;i++) existing[state.convs[i].id] = true;
  var imported = 0, skipped = 0;
  var valid = [];
  for (var j=0;j<arr.length;j++){
    var c = arr[j];
    if (!c || typeof c !== 'object' || !Array.isArray(c.messages)) continue;
    var id = (typeof c.id === 'string' && c.id) ? c.id : C.uid();
    if (existing[id]){ skipped++; continue; }
    existing[id] = true;
    var msgs = [];
    for (var k=0;k<c.messages.length;k++){
      var m = c.messages[k];
      if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
      var nm = { id: (typeof m.id === 'string' && m.id) ? m.id : C.uid(), role: m.role, content: typeof m.content === 'string' ? m.content : '' };
      if (typeof m.time === 'number' && m.time) nm.time = m.time;
      if (m.role === 'user' && Array.isArray(m.images)){
        nm.images = m.images.filter(function(x){ return typeof x === 'string' && x.indexOf('data:image/') === 0; });
      }
      if (m.role === 'user' && Array.isArray(m.files)){
        nm.files = m.files.filter(function(x){ return x && typeof x.name === 'string' && typeof x.content === 'string'; })
          .slice(0, 4)
          .map(function(x){ return { name: x.name.slice(0, 120), size: (typeof x.size === 'number') ? x.size : 0, content: x.content.slice(0, consts.FILE_CONTENT_MAX), truncated: !!x.truncated }; });
      }
      if (m.role === 'assistant'){
        if (typeof m.reasoning === 'string' && m.reasoning) nm.reasoning = m.reasoning;
        if (Array.isArray(m.sources) && m.sources.length) nm.sources = m.sources.slice(0, 10);
        if (typeof m.error === 'string' && m.error) nm.error = m.error;
        if (m.usage && typeof m.usage === 'object') nm.usage = m.usage;
        if (typeof m.model === 'string' && m.model) nm.model = m.model;
        if (typeof m.effort === 'string' && m.effort) nm.effort = m.effort;
        if (typeof m.search === 'boolean') nm.search = m.search;
        if (m.super && typeof m.super === 'object' && typeof m.super.stages === 'object'){
          nm.kind = 'super';
          nm.super = {
            stages: Array.isArray(m.super.stages) ? m.super.stages : [],
            artifacts: (m.super.artifacts && typeof m.super.artifacts === 'object') ? m.super.artifacts : {},
            flow: (m.super.flow && Array.isArray(m.super.flow.nodes)) ? { nodes: m.super.flow.nodes } : { nodes: [] },
            planTitle: (typeof m.super.planTitle === 'string') ? m.super.planTitle : '',
            planJson: (m.super.planJson && typeof m.super.planJson === 'object') ? m.super.planJson : null,
            taskText: (typeof m.super.taskText === 'string') ? m.super.taskText : '',
            effort: (typeof m.super.effort === 'string') ? m.super.effort : '',
            totalMs: (typeof m.super.totalMs === 'number') ? m.super.totalMs : 0,
            startedAt: (typeof m.super.startedAt === 'number') ? m.super.startedAt : 0,
            stopSummary: (typeof m.super.stopSummary === 'string') ? m.super.stopSummary : null,
            research: (m.super.research && typeof m.super.research === 'object') ? {
              questions: Array.isArray(m.super.research.questions) ? m.super.research.questions : [],
              answers: Array.isArray(m.super.research.answers) ? m.super.research.answers : [],
              phase: (typeof m.super.research.phase === 'string') ? m.super.research.phase : 'done'
            } : null,
            trace: Array.isArray(m.super.trace) ? m.super.trace : [],
            traceEvents: Array.isArray(m.super.traceEvents) ? m.super.traceEvents : []
          };
        }
        nm.status = 'done';
      }
      if (!nm.content && !(nm.images && nm.images.length) && !(nm.files && nm.files.length) && !nm.reasoning) continue;
      msgs.push(nm);
    }
    var importedConv = {
      id: id,
      title: (typeof c.title === 'string' && c.title) ? c.title.slice(0, 60) : '新对话',
      createdAt: (typeof c.createdAt === 'number') ? c.createdAt : Date.now(),
      updatedAt: (typeof c.updatedAt === 'number') ? c.updatedAt : Date.now(),
      messages: msgs
    };
    // JSON 往返必须保留区块压缩数据（含来源快照），否则导入后历史上下文被静默重置
    if (c.ctxMemory && typeof c.ctxMemory === 'object' && Array.isArray(c.ctxMemory.blocks)){
      importedConv.ctxMemory = {
        blocks: c.ctxMemory.blocks.filter(function(b){ return b && typeof b === 'object' && typeof b.summary === 'string'; }),
        updatedAt: (typeof c.ctxMemory.updatedAt === 'number') ? c.ctxMemory.updatedAt : 0
      };
    }
    valid.push(importedConv);
    imported++;
  }
  if (!imported && !skipped) return { error: '文件中没有可导入的对话' };
  for (var x=0;x<valid.length;x++) state.convs.push(valid[x]);
  return { imported: imported, skipped: skipped };
};
/* ---------- Markdown 导入解析 ---------- */
// 解析 assistant 消息正文中的「思考过程」引用块与「参考来源」列表（兼容旧版导出格式）
D.extractMdReasoningSources = function(msg){
  var content = msg.content || '';
  var rmIdx = content.indexOf('**思考过程：**');
  if (rmIdx >= 0){
    var rest = content.slice(0, rmIdx);
    var tail = content.slice(rmIdx);
    var tLines = tail.split('\n');
    var reas = [], j = 1, started = false;
    while (j < tLines.length){
      var l = tLines[j];
      var q = /^\s*>\s?/.exec(l);
      if (q){ reas.push(l.slice(q[0].length)); started = true; j++; continue; }
      if (!started && l.trim() === ''){ j++; continue; }
      break;
    }
    if (reas.length){
      msg.reasoning = reas.join('\n').replace(/\s+$/, '');
      content = rest + tLines.slice(j).join('\n');
    }
  }
  var si = content.indexOf('**参考来源：**');
  if (si >= 0){
    var before = content.slice(0, si);
    var srcPart = content.slice(si);
    var re2 = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, mm2, srcs = [];
    while ((mm2 = re2.exec(srcPart))) srcs.push({ title: mm2[1], url: mm2[2] });
    if (srcs.length){ msg.sources = srcs.slice(0, 10); content = before; }
  }
  msg.content = content.replace(/^\n+/, '').replace(/\s+$/, '');
};
// 把解析出的中间消息转换为应用消息结构
D.normalizeMdMessage = function(raw){
  var nm = { id: C.uid(), role: raw.role, content: raw.content || '', time: (typeof raw.time === 'number' && raw.time) ? raw.time : Date.now() };
  if (raw.role === 'user'){
    // 剥离导出时附加的图片/文件说明行（信息已由 files/imagesCount 还原）
    nm.content = nm.content.split('\n').filter(function(l){
      return !/^\*（含 \d+ 张图片，图片未包含在导出文件中）\*$/.test(l.trim())
        && !/^\*（含 \d+ 个文件：[^*]*，文件内容未包含在导出文件中）\*$/.test(l.trim());
    }).join('\n').replace(/^\n+/, '').replace(/\s+$/, '');
    nm.images = [];
    if (Array.isArray(raw.files) && raw.files.length){
      nm.files = raw.files.slice(0, 4).map(function(nm2){ return { name: String(nm2).slice(0, 120), size: 0, content: '' }; });
    }
  } else {
    if (raw.reasoning) nm.reasoning = raw.reasoning;
    if (Array.isArray(raw.sources) && raw.sources.length) nm.sources = raw.sources;
    if (raw.model) nm.model = raw.model;
    if (raw.effort) nm.effort = raw.effort;
    if (typeof raw.search === 'boolean') nm.search = raw.search;
    if (raw.superFlag){
      nm.kind = 'super';
      nm.super = { stages: [], artifacts: {}, flow: { nodes: [] }, effort: raw.superFlag };
    }
    nm.status = 'done';
  }
  return nm;
};
// 解析结构化/宽松 Markdown 为对话对象；无法解析返回 null
D.parseMarkdownConversation = function(text){
  text = String(text == null ? '' : text).replace(/^\uFEFF/, '');
  if (!text.trim()) return null;
  var title = '', createdAt = null;
  var body = text;
  var fm = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/.exec(text);
  if (fm){
    body = text.slice(fm[0].length);
    var fmLines = fm[1].split(/\r?\n/);
    for (var fi = 0; fi < fmLines.length; fi++){
      var kv = /^(\w+):\s*(.*)$/.exec(fmLines[fi].trim());
      if (!kv) continue;
      if (kv[1] === 'title' && kv[2]) title = kv[2].trim().slice(0, 60);
      else if (kv[1] === 'createdAt' && /^\d+$/.test(kv[2].trim())) createdAt = parseInt(kv[2].trim(), 10);
    }
  }
  var msgs = [];
  var lines = body.split(/\r?\n/);
  var i = 0, inFence = false, cur = null;
  if (fm){
    // 结构化文件：跳过正文头部元信息（标题行/导出时间/分隔线），直到第一个角色标题
    while (i < lines.length){
      if (/^##\s+\S/.test(lines[i])) break;
      i++;
    }
  }
  function pushCur(){
    if (cur){
      cur.content = (cur.content || '').replace(/\s+$/, '');
      if (cur.role === 'assistant') D.extractMdReasoningSources(cur);
      var cc = (cur.content || '').trim();
      if (cc || cur.reasoning || (cur.imagesCount > 0)) msgs.push(cur);
    }
    cur = null;
  }
  while (i < lines.length){
    var line = lines[i];
    if (/^```/.test(line)){
      inFence = !inFence;
      if (cur) cur.content += line + '\n';
      i++; continue;
    }
    var head = inFence ? null : /^##\s*(User|Assistant|我|DeepSeek|用户|AI)\s*$/i.exec(line);
    if (head){
      pushCur();
      var h1 = head[1].toLowerCase();
      cur = { role: (h1 === 'assistant' || h1 === 'deepseek' || h1 === 'ai') ? 'assistant' : 'user', content: '' };
      var next = lines[i + 1];
      if (next != null){
        var attr = D.parseMdAttr(next);
        if (attr){
          i++;
          if (typeof attr.t === 'number') cur.time = attr.t;
          if (Array.isArray(attr.files)) cur.files = attr.files;
          if (typeof attr.images === 'number') cur.imagesCount = attr.images;
          if (typeof attr.m === 'string') cur.model = attr.m;
          if (typeof attr.thinking === 'string') cur.effort = attr.thinking;
          if (attr.search === 'on') cur.search = true;
          else if (attr.search === 'off') cur.search = false;
          if (typeof attr.super === 'string') cur.superFlag = attr.super;
        }
      }
      i++; continue;
    }
    if (!cur){
      if (line.trim() === '') { i++; continue; }
      // 宽松模式：未出现角色标题，整篇视为一条用户消息
      if (!title){
        var h1m = /^#\s+(.+)$/.exec(line.trim());
        if (h1m){ title = h1m[1].trim().slice(0, 60); i++; continue; }
      }
      cur = { role: 'user', content: '' };
    }
    cur.content += line + '\n';
    i++;
  }
  pushCur();
  if (!msgs.length) return null;
  return { title: title || '导入的对话', createdAt: createdAt, messages: msgs.map(D.normalizeMdMessage) };
};
/* ---------- 导入分派 ---------- */
D.handleImportFile = function(file){
  if (!file) return;
  if (file.size > 30*1024*1024){ App.ui.toast('文件过大（超过 30MB）'); return; }
  var name = (file.name || '').toLowerCase();
  var isMd = /\.(md|markdown)$/.test(name);
  var isJson = /\.json$/.test(name);
  if (!isMd && !isJson){ App.ui.toast('仅支持导入本应用导出的 .md 或 .json 文件'); return; }
  var fr = new FileReader();
  fr.onload = function(){
    var text = String(fr.result);
    if (isJson){
      var res = D.importConvsFromJSON(text);
      if (res.error){ App.ui.toast('导入失败：' + res.error); return; }
      App.storage.saveConvs();
      if (!App.storage.currentConv() && state.convs.length){ state.currentId = state.convs[0].id; C.safeSet(consts.LS.cur, state.currentId); }
      App.ui.renderAll();
      App.ui.toast('已导入 ' + res.imported + ' 个对话' + (res.skipped ? '，跳过 ' + res.skipped + ' 个重复' : ''));
      return;
    }
    var pr = D.parseMarkdownConversation(text);
    if (!pr || !pr.messages.length){ App.ui.toast('导入失败：未能从 Markdown 中解析出消息'); return; }
    state.pendingMdImport = pr;
    C.$('imp-info').textContent = '已解析出 ' + pr.messages.length + ' 条消息（标题：' + pr.title + '）。请选择导入方式：';
    C.$('imp-mask').classList.add('show');
  };
  fr.onerror = function(){ App.ui.toast('文件读取失败'); };
  fr.readAsText(file, 'utf-8');
};
D.applyMdImport = function(mode){
  if (!state.pendingMdImport) return;
  var pr = state.pendingMdImport;
  state.pendingMdImport = null;
  C.$('imp-mask').classList.remove('show');
  if (mode === 'new'){
    var c = {
      id: C.uid(),
      title: pr.title || '导入的对话',
      createdAt: (typeof pr.createdAt === 'number' && pr.createdAt) ? pr.createdAt : Date.now(),
      updatedAt: Date.now(),
      messages: pr.messages
    };
    state.convs.unshift(c);
    state.currentId = c.id;
    C.safeSet(consts.LS.cur, c.id);
    App.ui.toast('已导入为新会话（' + pr.messages.length + ' 条消息）');
  } else if (mode === 'append'){
    var cur = App.storage.currentConv();
    if (!cur){
      D.applyMdImport('new');
      return;
    }
    for (var i=0;i<pr.messages.length;i++) cur.messages.push(pr.messages[i]);
    cur.updatedAt = Date.now();
    App.ui.toast('已追加到当前会话（' + pr.messages.length + ' 条消息）');
  }
  App.storage.saveConvs();
  App.ui.renderAll();
};
})();
