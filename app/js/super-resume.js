/* super-resume.js —— 中断与断点续传（停止摘要/继续执行/启动自愈）
 * 依赖：core、storage、chat、super-pipeline；运行时使用 superFiles、ui.*
 */
'use strict';
(function(){
var App = window.App;
var C = App.core;
var R = App.resume = {};
var state = C.state;

// 是否存在可恢复的中断（阶段被停止或出错，且已有可复用的检查点）
R.hasSuperStop = function(m){
  if (!m || m.kind !== 'super' || !m.super) return false;
  var sts = m.super.stages || [];
  var hasArt = !!(m.super.artifacts && Object.keys(m.super.artifacts).length);
  for (var i=0;i<sts.length;i++){
    if (sts[i].status === 'stopped') return true;
    if (sts[i].status === 'error' && hasArt) return true;
  }
  return false;
};
// 中断摘要：已完成/未完成阶段与已验收模块
R.buildSuperStopSummary = function(m){
  var sts = (m.super && m.super.stages) || [];
  var a = (m.super && m.super.artifacts) || {};
  var stopIdx = -1, doneNames = [], todoNames = [];
  for (var i=0;i<sts.length;i++){
    if ((sts[i].status === 'stopped' || sts[i].status === 'running' || sts[i].status === 'error') && stopIdx < 0) stopIdx = i;
    if (sts[i].status === 'done') doneNames.push(sts[i].name);
    else todoNames.push(sts[i].name);
  }
  var stopName = stopIdx >= 0 ? sts[stopIdx].name : '某';
  var isErr = stopIdx >= 0 && sts[stopIdx].status === 'error';
  var lines = [];
  lines.push(isErr ? ('已在「' + stopName + '」阶段出错') : ('已在「' + stopName + '」阶段停止'));
  lines.push('');
  lines.push('**已完成：** ' + (doneNames.length ? doneNames.join(' → ') : '（无）'));
  var mods = Array.isArray(a.modules) ? a.modules : [];
  var passed = mods.filter(function(r){ return r.passed; });
  if (passed.length){
    lines.push('**已验收模块：** ' + passed.map(function(r){ return '「' + r.name + '」（得分 ' + r.score + '）'; }).join('、'));
  }
  lines.push('**未完成：** ' + (todoNames.length ? todoNames.join(' → ') : '（无）'));
  lines.push('已完成内容保留在上方折叠面板中，可点下方「继续执行」从断点恢复，或「提取已完成部分」下载已完成模块。');
  return lines.join('\n');
};
R.findUserMsgBefore = function(conv, asstId){
  if (!conv || !Array.isArray(conv.messages)) return null;
  var idx = -1;
  for (var i=0;i<conv.messages.length;i++) if (conv.messages[i].id === asstId){ idx = i; break; }
  if (idx < 0) return null;
  for (var j=idx-1;j>=0;j--){
    if (conv.messages[j].role === 'user') return conv.messages[j];
  }
  return null;
};
// 从断点继续执行流水线
R.resumeSuperMessage = function(id){
  if (state.streaming){ App.ui.toast('当前有任务正在生成，请稍候'); return; }
  var c = App.storage.currentConv();
  if (!c) return;
  var mi = -1;
  for (var i=0;i<c.messages.length;i++) if (c.messages[i].id === id){ mi = i; break; }
  if (mi < 0){ App.ui.toast('消息不存在'); return; }
  var m = c.messages[mi];
  if (m.kind !== 'super' || !m.super){ App.ui.toast('该消息不支持继续执行'); return; }
  if (!R.hasSuperStop(m)){ App.ui.toast('该流水线没有可恢复的中断点'); return; }
  var userMsg = R.findUserMsgBefore(c, id);
  if (!userMsg){ App.ui.toast('未找到对应的用户消息，无法继续执行'); return; }
  m.status = 'streaming';
  m.error = '';
  m.super.stopSummary = null;
  var sts = m.super.stages || [];
  for (var si=0;si<sts.length;si++) if (sts[si].status === 'stopped' || sts[si].status === 'error') sts[si].status = 'pending';
  var nodes = (m.super.flow && m.super.flow.nodes) || [];
  for (var ni=0;ni<nodes.length;ni++) if (nodes[ni].status === 'stopped' || nodes[ni].status === 'error') nodes[ni].status = 'pending';
  App.storage.saveConvs();
  state.streaming = true;
  App.ui.updateBusyUI();
  App.ui.renderAll();
  App.ui.scrollToBottom(true);
  var ctrl = new AbortController();
  state.activeAbort = ctrl;
  App.ui.toast('已从断点继续执行（已完成阶段将跳过）');
  App.super.runSuperPipeline(c, userMsg, m, ctrl, { resume: true }).then(function(){
    state.streaming = false;
    state.activeAbort = null;
    App.ui.updateBusyUI();
    App.storage.saveConvs();
    App.ui.renderAll();
  }).catch(function(e){
    App.chat.handleSendError(e, c, m);
    state.streaming = false;
    state.activeAbort = null;
    App.ui.updateBusyUI();
    App.storage.saveConvs();
    App.ui.renderAll();
  });
};
// 启动自愈：把残留的 running 状态超级思考消息标记为可恢复中断（刷新/崩溃后）
R.healInterruptedSupers = function(){
  var changed = false;
  var convs = state.convs;
  for (var ci=0;ci<convs.length;ci++){
    var ms = convs[ci] && convs[ci].messages;
    if (!Array.isArray(ms)) continue;
    for (var mi=0;mi<ms.length;mi++){
      var m = ms[mi];
      if (m.kind === 'super' && m.status === 'streaming' && m.super){
        m.status = 'done';
        var sts = m.super.stages || [];
        for (var si=0;si<sts.length;si++){
          if (sts[si].status === 'running' || sts[si].status === 'retry') sts[si].status = 'stopped';
        }
        var nodes = (m.super.flow && m.super.flow.nodes) || [];
        for (var ni=0;ni<nodes.length;ni++){
          if (nodes[ni].status === 'running' || nodes[ni].status === 'retry') nodes[ni].status = 'stopped';
        }
        m.super.stopSummary = R.buildSuperStopSummary(m);
        changed = true;
      }
    }
  }
  if (changed) App.storage.saveConvs();
};
})();
