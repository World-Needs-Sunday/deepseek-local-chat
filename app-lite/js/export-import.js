/* export-import.js —— 对话导出/导入（MD 导出 + JSON 导入）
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
// 结构化 Markdown 导出：标题 + 导出时间 + 角色标题分块（旧版格式）
D.convToMarkdown = function(c){
  var lines = [];
  lines.push('# ' + (c.title || '新对话'));
  lines.push('');
  lines.push('> 导出时间：' + C.nowDateStr() + ' · 共 ' + c.messages.length + ' 条消息');
  lines.push('');
  for (var i=0;i<c.messages.length;i++){
    var m = c.messages[i];
    if (m.role === 'user'){
      lines.push('## 我');
      if (m.content) lines.push(m.content);
      if (m.images && m.images.length) lines.push('*（含 ' + m.images.length + ' 张图片，图片未包含在导出文件中）*');
      if (m.files && m.files.length) lines.push('*（含 ' + m.files.length + ' 个文件：' + m.files.map(function(f){ return f.name; }).join('、') + '，文件内容未包含在导出文件中）*');
    } else {
      lines.push('## DeepSeek');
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
  else return { error: '未找到对话数据（缺少 conversations 数组）' };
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
        nm.status = 'done';
      }
      if (!nm.content && !(nm.images && nm.images.length) && !(nm.files && nm.files.length) && !nm.reasoning) continue;
      msgs.push(nm);
    }
    valid.push({
      id: id,
      title: (typeof c.title === 'string' && c.title) ? c.title.slice(0, 60) : '新对话',
      createdAt: (typeof c.createdAt === 'number') ? c.createdAt : Date.now(),
      updatedAt: (typeof c.updatedAt === 'number') ? c.updatedAt : Date.now(),
      messages: msgs
    });
    imported++;
  }
  if (!imported && !skipped) return { error: '文件中没有可导入的对话' };
  for (var x=0;x<valid.length;x++) state.convs.push(valid[x]);
  return { imported: imported, skipped: skipped };
};
/* ---------- 导入分派 ---------- */
D.handleImportFile = function(file){
  if (!file) return;
  if (file.size > 30*1024*1024){ App.ui.toast('文件过大（超过 30MB）'); return; }
  var fr = new FileReader();
  fr.onload = function(){
    var res = D.importConvsFromJSON(String(fr.result));
    if (res.error){ App.ui.toast('导入失败：' + res.error); return; }
    App.storage.saveConvs();
    if (!App.storage.currentConv() && state.convs.length){ state.currentId = state.convs[0].id; C.safeSet(consts.LS.cur, state.currentId); }
    App.ui.renderAll();
    App.ui.toast('已导入 ' + res.imported + ' 个对话' + (res.skipped ? '，跳过 ' + res.skipped + ' 个重复' : ''));
  };
  fr.onerror = function(){ App.ui.toast('文件读取失败'); };
  fr.readAsText(file, 'utf-8');
};
})();
