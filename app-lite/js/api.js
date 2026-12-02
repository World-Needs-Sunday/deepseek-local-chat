/* api.js —— DeepSeek API 客户端：请求构建、流式接收、来源提取
 * 依赖：core.js；运行时使用 md.stripHtml、ui.updateLiveMsg 等
 */
'use strict';
(function(){
var App = window.App;
var C = App.core;
var P = App.api = {};
var consts = C.consts;
var state = C.state;

P.buildSystemPrompt = function(){
  var parts = [];
  var sp = (state.settings.systemPrompt || '').trim();
  if (sp) parts.push('【用户对 AI 的要求（长期记忆），请在每一轮对话中都严格遵守】\n'+sp);
  parts.push('【环境信息】今天是 '+C.nowDateStr()+'。当回答涉及"今天、现在、最近"等时间相关问题时，请以该日期时间为准；联网搜索时也请使用该日期。');
  return parts.join('\n\n');
};
P.toApiMessages = function(msgs){
  var arr = [];
  for (var i=0;i<msgs.length;i++){
    var m = msgs[i];
    if (m.role === 'user'){
      var blocks = [];
      var textParts = [];
      if (m.content) textParts.push(m.content);
      var files = m.files || [];
      if (files.length){
        var sec = [];
        for (var f=0;f<files.length;f++){
          var fl = files[f];
          var lang = consts.FILE_TEXT_EXTS[C.fileExt(fl.name)] || '';
          sec.push('【附件文件 '+(f+1)+'】' + fl.name + (fl.truncated ? '（内容过长，已截断）' : '') + '\n```' + lang + '\n' + fl.content + '\n```');
        }
        textParts.push(sec.join('\n\n'));
      }
      if (textParts.length) blocks.push({ type:'text', text: textParts.join('\n\n') });
      var imgs = m.images || [];
      for (var j=0;j<imgs.length;j++) blocks.push({ type:'image_url', image_url:{ url: imgs[j] } });
      arr.push({ role:'user', content: blocks.length === 1 && blocks[0].type === 'text' ? blocks[0].text : blocks });
    } else {
      if (m.status === 'streaming') continue;
      if (!m.content && !m.reasoning) continue; // 空回复/出错的不进上下文
      var am = { role:'assistant', content: m.content || '' };
      if (m.reasoning) am.reasoning_content = m.reasoning;
      arr.push(am);
    }
  }
  return arr;
};
P.buildPayload = function(msgs, model, cfg){
  var body = {
    model: model,
    messages: msgs,
    stream: true
  };
  if (cfg.effort === 'off'){
    body.thinking = { type:'disabled' };
  } else {
    body.thinking = { type:'enabled' };
    body.reasoning_effort = cfg.effort;
  }
  if (cfg.webSearch){
    body.tools = [ { type:'deepseek_web_search' }, { type:'deepseek_read_url' } ];
  }
  return body;
};
P.apiErrorMessage = function(status, err){
  var msg = (err && err.error && err.error.message) || (err && err.message) || '';
  if (status === 401) return 'API 密钥无效或已过期（HTTP 401）。请在「AI 要求与设置」中检查密钥。';
  if (status === 402) return '账户余额不足（HTTP 402），请前往 DeepSeek 开放平台充值。';
  if (status === 429) return '请求过于频繁或触发限流（HTTP 429），请稍后再试。';
  if (status === 400) return '请求参数错误（HTTP 400）：'+(msg || '未知错误');
  return '请求失败（HTTP '+status+'）：'+(msg || '网络或服务异常，请稍后重试');
};
P.searchStatusText = function(ev){
  if (!ev) return '';
  if (ev.type === 'call_started'){
    var q = ev.call && ev.call.action && ev.call.action.queries;
    return '正在联网搜索：' + (q && q.length ? q.join('、') : '……');
  }
  if (ev.type === 'call_completed'){
    var n = (ev.call && ev.call.sources) ? ev.call.sources.length : 0;
    return '已获取 ' + n + ' 个网页，正在整理回答……';
  }
  if (ev.type === 'step_reasoning_done') return '正在分析搜索结果……';
  return '';
};
P.deriveSources = function(m){
  var seen = {}, list = [];
  function push(u, t){
    if (!u || seen[u]) return;
    seen[u] = 1;
    var title = App.md.stripHtml(t);
    if (!title) title = u;
    list.push({ url:u, title:title });
  }
  if (m.annotations && m.annotations.length){
    for (var i=0;i<m.annotations.length;i++){
      var c = m.annotations[i] && m.annotations[i].url_citation;
      if (c) push(c.url, c.title);
    }
  }
  if (!list.length && m.serverCalls){
    var calls = m.serverCalls;
    for (var j=0;j<calls.length;j++){
      var cs = calls[j] && calls[j].calls;
      if (!cs) continue;
      for (var k=0;k<cs.length;k++){
        var srcs = cs[k] && cs[k].sources;
        if (!srcs) continue;
        for (var s=0;s<srcs.length;s++){
          if (srcs[s] && srcs[s].type === 'url') push(srcs[s].url, srcs[s].title);
          if (list.length >= 8) return list;
        }
      }
    }
  }
  return list.slice(0, 10);
};

/* ---------- 流式接收 ---------- */
P.consumeStream = function(resp, asst){
  return new Promise(function(resolve, reject){
    var reader = resp.body.getReader();
    var decoder = new TextDecoder();
    var buf = '';
    var rafPending = false;
    function scheduleRender(){
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(function(){
        rafPending = false;
        App.ui.updateLiveMsg(asst);
        if (App.ui.nearBottom()) App.ui.scrollToBottom(false);
      });
    }
    function onLine(line){
      line = line.replace(/\r$/,'');
      if (!line.startsWith('data:')) return;
      var data = line.slice(5).trim();
      if (data === '[DONE]'){ resolve(); return; }
      var json;
      try { json = JSON.parse(data); } catch(e){ return; }
      var delta = json.choices && json.choices[0] && json.choices[0].delta;
      if (delta){
        if (typeof delta.content === 'string') asst.content += delta.content;
        if (typeof delta.reasoning_content === 'string') asst.reasoning += delta.reasoning_content;
        if (delta.server_tool_event) asst.searchEvents.push(delta.server_tool_event);
        if (delta.annotations) asst.annotations = delta.annotations;
        if (delta.server_tool_calls) asst.serverCalls = delta.server_tool_calls;
      }
      if (json.usage) asst.usage = json.usage;
      scheduleRender();
    }
    function pump(){
      reader.read().then(function(r){
        if (r.done){ resolve(); return; }
        buf += decoder.decode(r.value, { stream:true });
        var idx;
        while ((idx = buf.indexOf('\n')) >= 0){
          onLine(buf.slice(0, idx));
          buf = buf.slice(idx+1);
        }
        pump();
      }).catch(function(e){ reject(e); });
    }
    pump();
  });
};
})();
