/* api.js —— DeepSeek API 客户端：请求构建、流式接收、来源提取、
 * 调用可靠性（超时/重试/退避/429 Retry-After/JSON 自纠正/熔断）
 * 依赖：core.js；运行时使用 super.userContentBlocks、md.stripHtml、ui.updateLiveMsg 等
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
  parts.push('【数学公式排版规范（输出公式时必须严格遵守，否则公式会渲染失败）】\n'+C.RENDER_RULES);
  return parts.join('\n\n');
};
P.toApiMessages = function(msgs){
  var arr = [];
  for (var i=0;i<msgs.length;i++){
    var m = msgs[i];
    if (m.role === 'user'){
      var blocks = App.super.userContentBlocks(m, true);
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

/* ---------- 调用可靠性 ---------- */
P.isUserAbort = function(x){ return !!(x && (x.aborted || x.name === 'AbortError')); };
P.isRetryableStatus = function(st){ return st === 429 || st >= 500; };
P.combineSignal = function(signal, timeoutMs){
  try {
    if (AbortSignal.timeout && AbortSignal.any){
      return signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
    }
  } catch(e){}
  if (AbortSignal.timeout && !signal) return AbortSignal.timeout(timeoutMs);
  var ctrl = new AbortController();
  var t = setTimeout(function(){ ctrl.abort(new Error('请求超时（' + timeoutMs + 'ms）')); }, timeoutMs);
  if (signal){
    if (signal.aborted){ clearTimeout(t); ctrl.abort(signal.reason); }
    else signal.addEventListener('abort', function(){ clearTimeout(t); ctrl.abort(signal.reason); }, { once: true });
  }
  return ctrl.signal;
};
P.circuitFail = function(stageId){
  var c = state.CB[stageId] || (state.CB[stageId] = { fails: 0, openUntil: 0 });
  c.fails++;
  if (c.fails >= 3){ c.openUntil = Date.now() + 60000; c.fails = 0; }
};
P.circuitOk = function(stageId){
  var c = state.CB[stageId];
  if (c){ c.fails = 0; c.openUntil = 0; }
};
P.circuitOpen = function(stageId){
  var c = state.CB[stageId];
  return !!(c && c.openUntil > Date.now());
};
// 检查文本是否为合法 JSON（剥离围栏后），失败返回错误信息
P.firstJsonError = function(text){
  var t = String(text || '').replace(/^```(json)?\s*/,'').replace(/```\s*$/,'').trim();
  try { JSON.parse(t); return null; } catch(e){ return (e && e.message) || '未知解析错误'; }
};
P.superStageCall = async function(messages, cfg){
  var stageId = cfg.stageId || 'generic';
  if (P.circuitOpen(stageId)){
    var cErr = new Error('【已熔断】该环节近期连续失败，已暂停调用约 60 秒');
    cErr.circuit = true;
    throw cErr;
  }
  var body = {
    model: cfg.model,
    messages: messages,
    stream: false,
    thinking: { type: 'enabled' },
    reasoning_effort: state.settings.effort
  };
  if (cfg.json) body.response_format = { type: 'json_object' };
  if (cfg.tools) body.tools = cfg.tools;
  var headers = { 'Content-Type':'application/json', 'Authorization':'Bearer ' + state.settings.apiKey };
  var timeoutMs = cfg.timeoutMs || 180000;
  var data = null, resp = null, lastErr = null;

  // HTTP 层：最多 2 次尝试（首次 + 1 次重试），仅对可重试错误重试
  for (var attempt = 0; attempt < 2; attempt++){
    if (attempt > 0){
      if (P.isUserAbort(cfg.signal)) throw new DOMException('aborted', 'AbortError');
      await C.sleep(C.backoffDelay(attempt - 1));
      if (P.isUserAbort(cfg.signal)) throw new DOMException('aborted', 'AbortError');
    }
    try {
      resp = await fetch(consts.API_BASE + '/chat/completions', {
        method:'POST', headers: headers, body: JSON.stringify(body), signal: P.combineSignal(cfg.signal, timeoutMs)
      });
    } catch(e){
      if (P.isUserAbort(cfg.signal)) throw e;   // 用户主动停止：不重试、不计入熔断
      lastErr = new Error('请求失败或超时：' + (e && e.message ? e.message : e));
      continue;
    }
    if (resp.ok){
      try { data = await resp.json(); }
      catch(e){
        if (P.isUserAbort(cfg.signal)) throw e;   // 用户主动停止发生在读取响应体时
        lastErr = new Error('响应解析失败：' + (e && e.message ? e.message : e));
        continue;
      }
      break;
    }
    var status = resp.status;
    var errJson = null;
    try { errJson = await resp.json(); } catch(e){}
    if (status === 400 && cfg.json && attempt === 0 && body.response_format){
      // json 模式可能不被支持：去掉 response_format 后重试一次
      delete body.response_format;
      lastErr = new Error(P.apiErrorMessage(status, errJson));
      continue;
    }
    if (status === 401 || status === 402 || status === 403 || status === 400 || status === 404 || status === 422){
      P.circuitFail(stageId);
      throw new Error(P.apiErrorMessage(status, errJson));
    }
    if (P.isRetryableStatus(status)){
      lastErr = new Error(P.apiErrorMessage(status, errJson));
      var raSec = 0;
      try {
        var ra = resp.headers.get('retry-after');
        if (ra) raSec = parseInt(ra, 10);
      } catch(e){}
      if (raSec > 0) await C.sleep(Math.min(raSec, 30) * 1000); // Retry-After 优先，上限 30s
      continue;
    }
    P.circuitFail(stageId);
    throw new Error(P.apiErrorMessage(status, errJson));
  }
  if (!data){
    P.circuitFail(stageId);
    throw lastErr || new Error('请求失败');
  }
  var msg = data.choices && data.choices[0] && data.choices[0].message;
  var content = (msg && msg.content) || '';

  // JSON 层：内容不是合法 JSON 时，带具体校验错误重问一次（自纠正）
  if (cfg.json){
    var errInfo = P.firstJsonError(content);
    if (errInfo){
      var fixMsgs = messages.concat([
        { role:'assistant', content: C.truncText(content, 4000) },
        { role:'user', content: '你上面的输出不是合法的 JSON（解析错误：' + errInfo + '）。请重新输出，只输出一个合法的 JSON 对象，不要任何解释或代码围栏。' }
      ]);
      var fixBody = { model: body.model, messages: fixMsgs, stream: false, thinking: body.thinking, reasoning_effort: body.reasoning_effort };
      if (body.response_format) fixBody.response_format = body.response_format;
      if (body.tools) fixBody.tools = body.tools;
      var fixResp = null;
      try {
        fixResp = await fetch(consts.API_BASE + '/chat/completions', {
          method:'POST', headers: headers, body: JSON.stringify(fixBody), signal: P.combineSignal(cfg.signal, timeoutMs)
        });
      } catch(e){
        if (P.isUserAbort(e)) throw e;
        fixResp = null;
      }
      if (fixResp && fixResp.ok){
        try {
          var fd = await fixResp.json();
          var fm = fd.choices && fd.choices[0] && fd.choices[0].message;
          var fc = (fm && fm.content) || '';
          if (!P.firstJsonError(fc)){
            P.circuitOk(stageId);
            return { content: fc, annotations: fm.annotations, server_tool_calls: fm.server_tool_calls, usage: fd.usage, repaired: true };
          }
        } catch(e){}
      }
      // 自纠正失败：返回原内容，由调用方 parseScoreJson/parsePlanJson 走降级
    }
  }
  P.circuitOk(stageId);
  return { content: content, annotations: msg && msg.annotations, server_tool_calls: msg && msg.server_tool_calls, usage: data.usage, repaired: false };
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
