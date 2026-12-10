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
  var maxTok = parseInt(state.settings.maxTokens, 10);
  if (maxTok > 0) body.max_tokens = maxTok;   // 用户设置的单次思考 token 上限（含思考 token）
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
/* ---------- 无意义循环检测器（极端才封杀版） ----------
 * 5 类信号全部保留，阈值推到极端：只截断"肯定明显"的无意义输出，
 * 正常内容（代码/表格/列表/排比）不会触发；连续触发 2 次才判循环。
 */
P.LoopGuard = function(opts){
  opts = opts || {};
  var LO = consts.LOOP;
  var win = opts.window || 2000;
  var checkEvery = opts.checkEvery || 100;
  var hits = 0, buf = '', lastLen = 0;
  function _sim(x, y){
    var n = Math.min(x.length, y.length);
    if (!n) return 0;
    var same = 0;
    for (var i=0;i<n;i++) if (x[i] === y[i]) same++;
    return same / Math.max(x.length, y.length);
  }
  // 去除空白 + Markdown 表格分隔行/水平线装饰，避免正常排版被误判
  function _clean(s){
    return s.replace(/^[\s\-=|:]*$/gm, '').replace(/\s+/g, '');
  }
  // 检测"递增自然数序列"：如 123456789101112…（连续项 ≥ SEQ_COUNT_MIN）
  function _incNumSeq(s){
    var re = /\d{16,}/g, m;
    while ((m = re.exec(s))){
      var numStr = m[0];
      for (var w0 = 1; w0 <= 4; w0++){
        var pos = 0, prev = -1, count = 0, ok = true;
        while (pos < numStr.length){
          var w = (prev === -1) ? w0 : String(prev + 1).length;
          var seg = numStr.slice(pos, pos + w);
          if (seg.length !== w || !/^\d+$/.test(seg)){ ok = false; break; }
          var v = parseInt(seg, 10);
          if (prev !== -1 && v !== prev + 1){ ok = false; break; }
          prev = v; pos += w; count++;
        }
        if (ok && count >= LO.SEQ_COUNT_MIN) return true;
      }
    }
    return false;
  }
  function _detectExtreme(w){
    var s = _clean(w);
    // ③ 同字符连续 / ④ 递增数字序列 / ⑤ 同词连续：信号自身有长度要求，不受窗口门槛限制
    if (new RegExp('(.)\\1{' + (LO.RUN_MIN - 1) + ',}').test(s)) return true;
    if (_incNumSeq(s)) return true;
    if (new RegExp('(.{1,4})\\1{' + (LO.WORD_MIN - 1) + ',}').test(s)) return true;
    if (s.length < 200) return false;
    // ① 周期重复：6 段几乎逐字相同
    for (var p = 2; p <= LO.PERIOD_MAX; p++){
      var need = p * LO.PERIOD_SEGS;
      var tail = s.slice(-need);
      if (tail.length < need) break;
      var ok = true;
      for (var k = 0; k < LO.PERIOD_SEGS - 1; k++){
        var a = tail.slice(k*p, (k+1)*p), b = tail.slice((k+1)*p, (k+2)*p);
        if (_sim(a, b) <= LO.PERIOD_SIM){ ok = false; break; }
      }
      if (ok) return true;
    }
    // ② n-gram 去重比极低（输出几乎全是同几个短语）
    var win2 = s.slice(-LO.NGRAM_WIN);
    if (win2.length >= 400){
      var seen = {}, uni = 0, tot = 0;
      for (var i = 0; i + 5 <= win2.length; i += 5){
        var g = win2.slice(i, i+5);
        tot++;
        if (!seen[g]){ seen[g] = 1; uni++; }
      }
      if (tot >= 60 && uni / tot < LO.NGRAM_RATIO) return true;
    }
    return false;
  }
  this.reset = function(){ hits = 0; buf = ''; lastLen = 0; };
  this.feed = function(chunk){
    buf += chunk;
    if (buf.length - lastLen < checkEvery) return false;
    lastLen = buf.length;
    if (_detectExtreme(buf.slice(-win))){ hits++; } else { hits = 0; }
    return hits >= LO.TRIGGER_COUNT;
  };
};
P.stallMsFor = function(stageId){
  return (stageId === 'draft' || stageId === 'integrate' || stageId === 'output') ? consts.STALL_MS_LONG : consts.STALL_MS_SHORT;
};
/* ---------- 思考/正文截断续写 ---------- */
// 只由明确的截断信号触发；正文长度不能证明回答完整，无思考模式也可能被 max_tokens 截断
P.shouldContinue = function(asst, streamReason){
  if (!asst || asst._continued) return false;
  var maxTok = parseInt(state.settings.maxTokens, 10);
  var hitCap = !!(maxTok > 0 && asst.usage && typeof asst.usage.completion_tokens === 'number' && asst.usage.completion_tokens >= maxTok);
  var finishCut = asst.finishReason === 'length';
  var clientCut = (streamReason === 'loop' || streamReason === 'stall');
  return hitCap || finishCut || clientCut;
};
// 续写：换最便宜的 flash 并关闭思考；有正文时从断点续写，只有思考时直接生成最终结果
P.continueTruncated = async function(messages, asst, signal, trace){
  var t0 = Date.now();
  var reas = String(asst && asst.reasoning || '');
  var partial = String(asst && asst.content || '');
  if (reas.length > 30000) reas = reas.slice(-30000);   // 思考过长取尾部（开头已在思考折叠中保留）
  var msgs = messages.slice();
  if (partial || reas){
    var previous = { role: 'assistant', content: partial };
    if (reas) previous.reasoning_content = reas;
    msgs.push(previous);
  }
  var instruction = partial
    ? '（续写）上一条回答因长度限制或连接停滞被截断。请从截断处继续输出剩余正文，不要重复已有内容，不要重新思考，不要解释续写过程。'
    : (reas
      ? '（续写）你的思考因长度限制或连接停滞被截断，请基于以上思考直接给出最终结果，不要重新思考，直接输出答案正文。'
      : '（续写）上一次回答在生成正文前被截断，请根据原始问题直接输出完整答案正文，不要重新思考。');
  msgs.push({ role: 'user', content: instruction });
  var body = { model: 'deepseek-flash', messages: msgs, stream: true, thinking: { type: 'disabled' } };
  var resp = await fetch(consts.API_BASE + '/chat/completions', {
    method:'POST',
    headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer ' + state.settings.apiKey },
    body: JSON.stringify(body),
    signal: P.combineSignal(signal, consts.HARD_TIMEOUT_MS)
  });
  if (!resp.ok){
    var ej = null;
    try { ej = await resp.json(); } catch(e){}
    throw new Error('续写请求失败：' + P.apiErrorMessage(resp.status, ej));
  }
  var out = await P.readStream(resp, { signal: signal, stallMs: consts.STALL_MS_LONG });
  var contCut = out.reason !== 'ok' || out.finishReason === 'length';
  if (trace) trace.push({ t: t0, stage: 'continue', model: 'deepseek-flash', effort: 'off', usage: out.usage, ms: Date.now() - t0, ok: !contCut, note: contCut ? '续写截断' : '' });
  return out;
};
// 拼接续写，保留断点前的正文；续写本身仍被截断时明确提示，不静默丢掉后半段
P.applyContinuation = function(asst, cont){
  var previous = String(asst.content || '');
  var addition = String(cont && cont.content || '');
  if (addition.trim()){
    asst.content = previous + addition;
    if ((cont.reason && cont.reason !== 'ok') || cont.finishReason === 'length'){
      asst.content += '\n\n> （续写仍被截断，已保留全部已生成内容；可调高上限后重试）';
    }
  } else {
    asst.content = previous + (previous ? '\n\n' : '') + '> （续写失败，请调高上限后重试）';
  }
  if (cont && cont.usage) asst.usage = cont.usage;
  return asst.content;
};
/* ---------- 流式响应读取（循环检测 + 停滞检测 + 兜底超时在 fetch 层） ----------
 * 返回 { content, reasoning, annotations, server_tool_calls, usage, reason }
 * reason：'ok'（正常读完）| 'loop'（无意义循环，已保留已生成内容）| 'stall'（停滞）
 * 用户停止（cfg.signal abort）或真实网络错误：直接抛出
 */
P.readStream = async function(resp, cfg, onDelta){
  cfg = cfg || {};
  var out = { content:'', reasoning:'', annotations:null, server_tool_calls:null, usage:null, reason:'ok', finishReason:null };
  var guard = new P.LoopGuard();
  var stallMs = cfg.stallMs || consts.STALL_MS_SHORT;
  var lastDataTs = Date.now();
  var stallReason = null;
  function halt(reason){
    if (!stallReason){
      stallReason = reason;
      try { if (reader) reader.cancel(); } catch(e){}
    }
  }
  var timer = setInterval(function(){
    if (Date.now() - lastDataTs > stallMs) halt('stall');
  }, 5000);
  var reader;
  try { reader = resp.body.getReader(); } catch(e){ clearInterval(timer); return out; }
  var decoder = new TextDecoder();
  var buf = '';
  var loopDetected = false;
  function onLine(line){
    line = line.replace(/\r$/,'');
    if (!line.startsWith('data:')) return;
    var data = line.slice(5).trim();
    if (data === '[DONE]') return;
    var json;
    try { json = JSON.parse(data); } catch(e){ return; }
    var choice = json.choices && json.choices[0];
    var delta = choice && choice.delta;
    if (choice && choice.finish_reason) out.finishReason = choice.finish_reason;
    var guardDelta = '';
    if (delta){
      if (typeof delta.content === 'string'){ out.content += delta.content; guardDelta += delta.content; }
      if (typeof delta.reasoning_content === 'string'){ out.reasoning += delta.reasoning_content; guardDelta += delta.reasoning_content; }
      if (delta.annotations) out.annotations = delta.annotations;
      if (delta.server_tool_calls) out.server_tool_calls = delta.server_tool_calls;
    }
    if (guardDelta && guard.feed(guardDelta)) loopDetected = true;
    if (json.usage) out.usage = json.usage;
    lastDataTs = Date.now();
  }
  try {
    while (true){
      var r = await reader.read();
      if (r.done) break;
      buf += decoder.decode(r.value, { stream:true });
      var idx;
      while ((idx = buf.indexOf('\n')) >= 0){
        onLine(buf.slice(0, idx));
        buf = buf.slice(idx + 1);
      }
      if (loopDetected){
        halt('loop');
        try { reader.cancel(); } catch(e){}
        break;
      }
      if (onDelta) onDelta(out);
    }
  } catch(e){
    if (e && e.name === 'AbortError'){
      if (cfg.signal && cfg.signal.aborted) throw e;   // 用户主动停止
      out.reason = stallReason || 'stall';
    } else if (e && e.message && /timeout|timed out/i.test(e.message)){
      out.reason = 'stall';
    } else {
      clearInterval(timer);
      throw e;   // 真实网络中断
    }
  }
  // EOF 时最后一条 SSE 可能没有换行符；先刷新解码器并消费残余，避免丢失正文或 finish_reason
  buf += decoder.decode();
  if (!loopDetected && buf.trim()) onLine(buf);
  if (loopDetected && !stallReason) stallReason = 'loop';
  clearInterval(timer);
  if (stallReason && out.reason === 'ok') out.reason = stallReason;
  return out;
};
P.superStageCall = async function(messages, cfg){
  var stageId = cfg.stageId || 'generic';
  var callStart = Date.now();
  function tracePush(ok, note, u){
    if (!cfg.trace || !cfg.trace.push) return;
    cfg.trace.push({ t: callStart, stage: stageId, model: cfg.model, effort: cfg.effort || state.settings.effort, usage: u || null, ms: Date.now() - callStart, ok: ok, note: note || '' });
  }
  if (P.circuitOpen(stageId)){
    var cErr = new Error('【已熔断】该环节近期连续失败，已暂停调用约 60 秒');
    cErr.circuit = true;
    tracePush(false, '熔断拒绝');
    throw cErr;
  }
  var body = {
    model: cfg.model,
    messages: messages,
    stream: true,
    thinking: cfg.noThinking ? { type: 'disabled' } : { type: 'enabled' },
    reasoning_effort: cfg.effort || state.settings.effort   // 环节级思考强度（评分/检索等轻环节降为 low）
  };
  var maxTok = parseInt(state.settings.maxTokens, 10);
  // 上限只约束用户可见的单次回答（普通聊天/输出排版）；流水线中间环节不应用（截断会破坏中间产物）
  if (maxTok > 0 && cfg.applyMaxTokens !== false) body.max_tokens = maxTok;
  if (cfg.json) body.response_format = { type: 'json_object' };
  if (cfg.tools) body.tools = cfg.tools;
  var headers = { 'Content-Type':'application/json', 'Authorization':'Bearer ' + state.settings.apiKey };
  var hardMs = consts.HARD_TIMEOUT_MS;   // 兜底 15 分钟：正常思考不受固定超时限制
  var data = null, resp = null, lastErr = null;

  // HTTP 层：最多 maxAttempts 次尝试（默认 2：首次 + 1 次重试），仅对可重试错误重试
  var maxAttempts = (typeof cfg.maxAttempts === 'number') ? cfg.maxAttempts : 2;
  for (var attempt = 0; attempt < maxAttempts; attempt++){
    if (attempt > 0){
      if (P.isUserAbort(cfg.signal)) throw new DOMException('aborted', 'AbortError');
      await C.sleep(C.backoffDelay(attempt - 1));
      if (P.isUserAbort(cfg.signal)) throw new DOMException('aborted', 'AbortError');
    }
    try {
      resp = await fetch(consts.API_BASE + '/chat/completions', {
        method:'POST', headers: headers, body: JSON.stringify(body), signal: P.combineSignal(cfg.signal, hardMs)
      });
    } catch(e){
      if (P.isUserAbort(cfg.signal)) throw e;   // 用户主动停止：不重试、不计入熔断
      lastErr = new Error('请求失败或超时：' + (e && e.message ? e.message : e));
      continue;
    }
    if (resp.ok){
      // 流式读取 + 循环/停滞检测（正常思考持续输出不中断）
      var st = null;
      try {
        st = await P.readStream(resp, { signal: cfg.signal, stallMs: P.stallMsFor(stageId) });
      } catch(e){
        if (P.isUserAbort(cfg.signal)) throw e;
        lastErr = new Error('流式读取中断：' + (e && e.message ? e.message : e));
        continue;
      }
      if (st.reason === 'ok' || st.reason === 'loop'){
        data = { content: st.content, reasoning: st.reasoning, finishReason: st.finishReason, annotations: st.annotations, server_tool_calls: st.server_tool_calls, usage: st.usage, loopCut: st.reason === 'loop' };
        break;
      }
      // 停滞：重试一次（服务端可能瞬时卡住）
      lastErr = new Error('响应停滞：超过 ' + Math.round(P.stallMsFor(stageId) / 1000) + ' 秒无新内容');
      continue;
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
      var _msg1 = P.apiErrorMessage(status, errJson);
      tracePush(false, _msg1);
      throw new Error(_msg1);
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
    var _msg2 = P.apiErrorMessage(status, errJson);
    tracePush(false, _msg2);
    throw new Error(_msg2);
  }
  if (!data){
    P.circuitFail(stageId);
    var _mErr = lastErr || new Error('请求失败');
    tracePush(false, _mErr.message);
    throw _mErr;
  }
  var content = (data && data.content) || '';
  var annotations = data.annotations, serverCalls = data.server_tool_calls, usage = data.usage;

  // JSON 层：内容不是合法 JSON 时，带具体校验错误重问一次（自纠正）
  if (cfg.json){
    var errInfo = P.firstJsonError(content);
    if (errInfo){
      var fixMsgs = messages.concat([
        { role:'assistant', content: C.truncText(content, 4000) },
        { role:'user', content: '你上面的输出不是合法的 JSON（解析错误：' + errInfo + '）。请重新输出，只输出一个合法的 JSON 对象，不要任何解释或代码围栏。' }
      ]);
      var fixBody = { model: body.model, messages: fixMsgs, stream: true, thinking: body.thinking, reasoning_effort: body.reasoning_effort };
      if (body.response_format) fixBody.response_format = body.response_format;
      if (body.tools) fixBody.tools = body.tools;
      var fixResp = null;
      try {
        fixResp = await fetch(consts.API_BASE + '/chat/completions', {
          method:'POST', headers: headers, body: JSON.stringify(fixBody), signal: P.combineSignal(cfg.signal, hardMs)
        });
      } catch(e){
        if (P.isUserAbort(e)) throw e;
        fixResp = null;
      }
      if (fixResp && fixResp.ok){
        try {
          var fst = await P.readStream(fixResp, { signal: cfg.signal, stallMs: consts.STALL_MS_SHORT });
          var fc = fst.content || '';
          if (fst.reason === 'ok' && !P.firstJsonError(fc)){
            P.circuitOk(stageId);
            tracePush(true, 'JSON 自纠正', fst.usage);
            return { content: fc, annotations: fst.annotations, server_tool_calls: fst.server_tool_calls, usage: fst.usage, repaired: true };
          }
        } catch(e){ if (P.isUserAbort(e)) throw e; }
      }
      // 自纠正失败：返回原内容，由调用方 parseScoreJson/parsePlanJson 走降级
    }
  }
  P.circuitOk(stageId);
  tracePush(true, data.loopCut ? '循环截断（保留已生成内容）' : '', usage);
  return { content: content, reasoning: data.reasoning || '', finishReason: data.finishReason || null, annotations: annotations, server_tool_calls: serverCalls, usage: usage, repaired: false, loopCut: !!data.loopCut };
};
/* ---------- 流式接收（聊天输出，含循环/停滞检测） ----------
 * 返回 reason：'ok' | 'loop' | 'stall'；用户停止（AbortError）直接 reject
 */
P.consumeStream = function(resp, asst, opts){
  opts = opts || {};
  return new Promise(function(resolve, reject){
    var reader = resp.body.getReader();
    var decoder = new TextDecoder();
    var buf = '';
    var guard = opts.guard === false ? null : new P.LoopGuard();
    var stallMs = opts.stallMs || consts.STALL_MS_LONG;
    var lastDataTs = Date.now();
    var stallReason = null, finished = false, doneReceived = false;
    var timer = setInterval(function(){
      if (!finished && Date.now() - lastDataTs > stallMs){
        stallReason = 'stall';
        try { reader.cancel(); } catch(e){}
      }
    }, 5000);
    function haltLoop(){
      if (!stallReason){
        stallReason = 'loop';
        try { reader.cancel(); } catch(e){}
      }
    }
    function settle(){
      if (finished) return;
      finished = true;
      clearInterval(timer);
    }
    var rafPending = false, lastRenderTs = 0;
    function scheduleRender(){
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(function(){
        rafPending = false;
        // 渲染节流：至少间隔 150ms 才渲染一次（流式期间为纯文本轻量渲染，成本低）
        var now = Date.now();
        if (now - lastRenderTs < 150){
          scheduleRender();
          return;
        }
        lastRenderTs = now;
        App.ui.updateLiveMsg(asst);
        // 纯思考阶段思考区默认折叠，无需读写聊天区布局；正文开始后再保持跟随滚动
        if (asst.content && App.ui.nearBottom()) App.ui.scrollToBottom(false);
      });
    }
    function onLine(line){
      line = line.replace(/\r$/,'');
      if (!line.startsWith('data:')) return;
      var data = line.slice(5).trim();
      if (data === '[DONE]'){ doneReceived = true; return; }
      var json;
      try { json = JSON.parse(data); } catch(e){ return; }
      var choice = json.choices && json.choices[0];
      var delta = choice && choice.delta;
      if (choice && choice.finish_reason) asst.finishReason = choice.finish_reason;
      var guardDelta = '';
      if (delta){
        if (typeof delta.content === 'string'){ asst.content += delta.content; guardDelta += delta.content; }
        if (typeof delta.reasoning_content === 'string'){ asst.reasoning += delta.reasoning_content; guardDelta += delta.reasoning_content; }
        if (delta.server_tool_event) asst.searchEvents.push(delta.server_tool_event);
        if (delta.annotations) asst.annotations = delta.annotations;
        if (delta.server_tool_calls) asst.serverCalls = delta.server_tool_calls;
      }
      if (json.usage) asst.usage = json.usage;
      lastDataTs = Date.now();
      // LoopGuard.feed 接收新增分片；不能重复喂入累计全文，否则长思考会产生平方级缓存与重复检测
      if (guard && guardDelta && guard.feed(guardDelta)) haltLoop();
      scheduleRender();
    }
    function pump(){
      reader.read().then(function(r){
        if (r.done){
          // 某些服务最后一条事件不带换行；收尾时也要解析，否则末尾正文和 finish_reason 会丢失
          buf += decoder.decode();
          if (buf.trim()) onLine(buf);
          settle();
          resolve(stallReason || 'ok');
          return;
        }
        buf += decoder.decode(r.value, { stream:true });
        var idx;
        while ((idx = buf.indexOf('\n')) >= 0){
          onLine(buf.slice(0, idx));
          buf = buf.slice(idx+1);
        }
        if (stallReason){
          settle();
          resolve(stallReason);
          return;
        }
        if (doneReceived){
          settle();
          resolve('ok');
          return;
        }
        pump();
      }).catch(function(e){
        settle();
        if (e && e.name === 'AbortError' && stallReason){
          resolve(stallReason);   // 循环/停滞主动取消
        } else {
          reject(e);              // 用户停止或真实网络错误
        }
      });
    }
    pump();
  });
};
})();
