/* ui.js —— 渲染、交互、事件绑定与启动
 * 依赖：core、storage、data、md、attach、api、chat、super、superUi、superFiles、resume、smoke
 */
'use strict';
(function(){
var App = window.App;
var C = App.core;
var U = App.ui = {};
var consts = C.consts;
var state = C.state;

/* ---------- 渲染 ---------- */
U.renderAll = function(){
  U.renderSidebar();
  U.renderTopbar();
  U.renderMessages();
};
U.renderSidebar = function(){
  var list = C.$('conv-list');
  var sorted = state.convs.slice().sort(function(a,b){ return b.updatedAt - a.updatedAt; });
  if (!sorted.length){
    list.innerHTML = '<div class="sb-empty">还没有对话<br>点击上方「新建对话」开始</div>';
    return;
  }
  var html = '';
  for (var i=0;i<sorted.length;i++){
    var c = sorted[i];
    var t = C.formatTime(c.updatedAt);
    html += '<div class="conv-item'+(c.id===state.currentId?' active':'')+'" data-id="'+c.id+'">'
          + '<span class="conv-title">'+C.escapeHtml(c.title||'新对话')+'</span>'
          + '<span class="conv-time">'+t+'</span>'
          + '<button class="conv-del" data-del="'+c.id+'" title="删除对话"><svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M2 4h12M5.5 4V2.5h5V4M3.5 4l.6 9a1.2 1.2 0 001.2 1.1h5.4a1.2 1.2 0 001.2-1.1l.6-9" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg></button>'
          + '</div>';
  }
  list.innerHTML = html;
};
U.renderTopbar = function(){
  var c = App.storage.currentConv();
  C.$('conv-title').textContent = c ? (c.title || '新对话') : '新对话';
};
U.syncControls = function(){
  var s = state.settings;
  C.$('model-select').value = s.model;
  var btns = C.$('effort-seg').querySelectorAll('button');
  var superOn = !!s.superThinking;
  for (var i=0;i<btns.length;i++){
    btns[i].classList.toggle('on', btns[i].getAttribute('data-v') === s.effort);
  }
  C.$('effort-seg').classList.toggle('super', superOn);
  var bOff = C.$('effort-seg').querySelector('button[data-v="off"]');
  var bHigh = C.$('effort-seg').querySelector('button[data-v="high"]');
  var bMax = C.$('effort-seg').querySelector('button[data-v="max"]');
  if (bOff) bOff.style.display = superOn ? 'none' : '';
  if (bHigh) bHigh.textContent = superOn ? '高' : '中';
  if (bMax) bMax.textContent = superOn ? '超高' : '高';
  C.$('search-toggle').classList.toggle('on', !!s.webSearch || superOn);
  C.$('search-toggle').style.pointerEvents = superOn ? 'none' : '';
  C.$('super-toggle').classList.toggle('on', superOn);
  C.$('api-key-input').value = s.apiKey;
  C.$('sys-prompt-input').value = s.systemPrompt || '';
  C.$('max-tokens-input').value = s.maxTokens || 0;
  C.$('ctx-level-input').value = s.ctxLevel || 'high';
  C.$('ctx-auto-input').checked = s.ctxAutoCompress !== false;
  C.$('ctx-detail-input').value = s.ctxCompressDetail || 'high';
};
U.renderMessages = function(){
  state.liveEls = {};
  var inner = C.$('chat-inner');
  var conv = App.storage.currentConv();
  if (!conv || !conv.messages.length){
    inner.innerHTML =
      '<div id="empty-state">'
      + '<svg class="es-logo" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#4d6bfe"/><text x="16" y="21.5" font-size="13" fill="#fff" text-anchor="middle" font-family="Arial" font-weight="bold">DS</text></svg>'
      + '<h2>Hi，我是 DeepSeek 本地助手</h2>'
      + '<p>支持图片识别、模型切换、思考强度调节与联网搜索<br>全部数据仅保存在本机浏览器中</p>'
      + '</div>';
    return;
  }
  var html = '';
  for (var i=0;i<conv.messages.length;i++){
    html += U.messageHTML(conv.messages[i]);
  }
  inner.innerHTML = html;
  // 绑定流式消息的实时更新引用
  for (var j=0;j<conv.messages.length;j++){
    var m = conv.messages[j];
    if (m.status === 'streaming'){
      if (m.kind === 'super'){
        state.liveEls[m.id] = {
          stepsEl: inner.querySelector('.msg[data-id="'+m.id+'"] .super-steps'),
          artsEl: inner.querySelector('.msg[data-id="'+m.id+'"] .super-arts'),
          flowEl: inner.querySelector('.msg[data-id="'+m.id+'"] .sp-flow'),
          headEl: inner.querySelector('.msg[data-id="'+m.id+'"] .super-head'),
          contentEl: inner.querySelector('.msg[data-id="'+m.id+'"] .msg-content')
        };
        continue;
      }
      state.liveEls[m.id] = {
        reasoningBody: inner.querySelector('.msg[data-id="'+m.id+'"] .reasoning-body'),
        reasoningHead: inner.querySelector('.msg[data-id="'+m.id+'"] .reasoning-head'),
        reasoningWrap: inner.querySelector('.msg[data-id="'+m.id+'"] .reasoning'),
        reasoningTitle: inner.querySelector('.msg[data-id="'+m.id+'"] .r-title'),
        reasoningIco: inner.querySelector('.msg[data-id="'+m.id+'"] .r-ico'),
        contentEl: inner.querySelector('.msg[data-id="'+m.id+'"] .msg-content'),
        statusEl: inner.querySelector('.msg[data-id="'+m.id+'"] .search-status')
      };
    }
  }
};
U.messageHTML = function(m){
  var h = '';
  if (m.role === 'user'){
    h += '<div class="msg user" data-id="'+m.id+'">'
      + '<div class="msg-avatar"><svg width="15" height="15" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="5.5" r="3" stroke="#fff" stroke-width="1.3"/><path d="M2.5 14c.8-3 3-4.5 5.5-4.5s4.7 1.5 5.5 4.5" stroke="#fff" stroke-width="1.3" stroke-linecap="round"/></svg></div>'
      + '<div class="msg-body">'
      + '<div class="msg-name">我</div>'
      + (m.content ? '<div class="msg-content">'+C.escapeHtml(m.content).replace(/\n/g,'<br>')+'</div>' : '')
      + (m.images && m.images.length ? '<div class="msg-imgs">'+m.images.map(function(img){
          return '<img src="'+img+'" alt="" data-full="'+img+'">';
        }).join('')+'</div>' : '')
      + (m.files && m.files.length ? '<div class="msg-files">'+m.files.map(function(f){
          var ext = C.fileExt(f.name);
          return '<div class="file-card"><span class="f-ico"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M4 1.5h5L12.5 5v9.5h-8.5v-13z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M9 1.5V5h3.5" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg></span><span class="f-name">'+C.escapeHtml(f.name)+'</span><span class="f-size">'+C.fmtSize(f.size||0)+'</span>'+(ext?'<span class="f-badge">'+C.escapeHtml(ext)+'</span>':'')+'</div><pre class="file-body">'+C.escapeHtml(f.content||'')+'</pre>';
        }).join('')+'</div>' : '')
      + '</div>'
      + U.msgActions(m)
      + '</div>';
  } else {
    var name = 'DeepSeek';
    if (m.kind === 'super') return App.superUi.superMessageHTML(m, name);
    if (m.status === 'error' && !m.content && !m.reasoning){
      h += '<div class="msg assistant" data-id="'+m.id+'">'
        + '<div class="msg-avatar"><svg width="15" height="15" viewBox="0 0 16 16" fill="none"><path d="M8 2l6 3.5v5L8 14 2 10.5v-5L8 2z" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg></div>'
        + '<div class="msg-body">'
        + '<div class="msg-name">'+name+'</div>'
        + '<div class="msg-error"><b>出错了</b>'+C.escapeHtml(m.error||'未知错误')+'</div>'
        + '</div>'
        + U.msgActions(m)
        + '</div>';
      return h;
    }
    var reasoningHTML = '';
    if (m.reasoning || m.status === 'streaming'){
      var thinking = m.status === 'streaming';
      reasoningHTML = '<div class="reasoning'+(thinking?' open':'')+'">'
        + '<button class="reasoning-head" type="button">'
        + '<svg class="r-ico'+(thinking?'':' done')+'" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.5" stroke-dasharray="9.5 9.5"/></svg>'
        + '<span class="r-title">'+(thinking ? '正在思考……' : (m._continued ? '思考过程（部分，因达到上限被截断）' : '思考过程'))+'</span>'
        + '<span class="r-more"><svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M3 6l5 5 5-5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></span>'
        + '</button>'
        + '<div class="reasoning-body">'+C.escapeHtml(m.reasoning||'')+'</div>'
        + '</div>';
    }
    var searchHTML = '';
    if (m.status === 'streaming'){
      var last = m.searchEvents[m.searchEvents.length-1];
      if (last){
        searchHTML = '<div class="search-status"><span class="spin"></span><span>'+C.escapeHtml(App.api.searchStatusText(last))+'</span></div>';
      }
    }
    var contentHTML;
    if (m.content){
      contentHTML = '<div class="msg-content md">'+App.md.renderMarkdown(m.content)+'</div>';
    } else if (m.status === 'streaming'){
      contentHTML = '<div class="msg-content"><span class="typing"><i></i><i></i><i></i></span></div>';
    } else {
      contentHTML = '';
    }
    var sourcesHTML = '';
    if (m.status === 'done' && m.sources && m.sources.length){
      sourcesHTML = '<div class="sources"><div class="sources-title">参考来源</div>'
        + m.sources.map(function(s, idx){
            return '<a href="'+C.escapeHtml(s.url)+'" target="_blank" rel="noopener noreferrer"><span class="s-idx">'+(idx+1)+'.</span><span class="s-t">'+C.escapeHtml(s.title)+'</span></a>';
          }).join('')
        + '</div>';
    }
    var usageHTML = '';
    if (m.usage){
      var u = m.usage;
      var parts = ['输入 '+u.prompt_tokens];
      if (u.completion_tokens_details && u.completion_tokens_details.reasoning_tokens){
        parts.push('思考 '+u.completion_tokens_details.reasoning_tokens);
      }
      parts.push('输出 '+u.completion_tokens);
      if (typeof u.prompt_cache_hit_tokens === 'number' && u.prompt_cache_hit_tokens > 0){
        parts.push('缓存命中 '+u.prompt_cache_hit_tokens);
      }
      usageHTML = '<div class="usage-line">'+parts.join(' · ')+' tokens</div>';
    }
    h += '<div class="msg assistant" data-id="'+m.id+'">'
      + '<div class="msg-avatar"><svg width="15" height="15" viewBox="0 0 16 16" fill="none"><path d="M8 2l6 3.5v5L8 14 2 10.5v-5L8 2z" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg></div>'
      + '<div class="msg-body">'
      + '<div class="msg-name">'+name+'<span class="m-model">'+C.escapeHtml((consts.MODEL_LABEL[m.model]||m.model||'') + (m._continued ? ' → Flash 续写' : ''))+'</span></div>'
      + reasoningHTML
      + searchHTML
      + contentHTML
      + sourcesHTML
      + usageHTML
      + '</div>'
      + U.msgActions(m)
      + '</div>';
  }
  return h;
};
U.msgActions = function(m){
  if (m.status === 'streaming') return '';
  var h = '<div class="msg-actions">'
    + '<button class="icon-btn" data-copy="'+m.id+'" title="复制"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" stroke="currentColor" stroke-width="1.3"/><path d="M10.5 5.5V4a1.5 1.5 0 00-1.5-1.5H4A1.5 1.5 0 002.5 4v5A1.5 1.5 0 004 10.5h1.5" stroke="currentColor" stroke-width="1.3"/></svg></button>'
    + '<button class="icon-btn" data-withdraw="'+m.id+'" title="撤回此消息及之后的消息"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M3 4h10M6 4V2.8h4V4M4.2 4l.6 9a1 1 0 00.99.9h4.4a1 1 0 00.99-.9l.6-9" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg></button>';
  if (m.kind === 'super' && m.content && m.super && m.super.artifacts && Object.keys(m.super.artifacts).length){
    h += '<button class="icon-btn" data-superout="'+m.id+'" title="下载输出文件（Markdown）"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M4 1.5h5.5L13 5v9a1 1 0 01-1 1H4a1 1 0 01-1-1v-11a1 1 0 011-1z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M8 6.5v4M6.5 8.8L8 10.5l1.5-1.7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>'
      + '<button class="icon-btn" data-superproc="'+m.id+'" title="下载思考过程（Markdown）"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M3 2.5h7l3 3V13.5H3v-11z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M5.5 8h5M5.5 10.5h5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg></button>'
      + '<button class="icon-btn" data-superstages="'+m.id+'" title="下载调研步骤（Markdown）"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M4 2.5h5l3 3V13.5H4v-11z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M6 8h4M6 10.5h4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg></button>'
      + '<button class="icon-btn" data-supertrace="'+m.id+'" title="下载调度记录（Markdown）"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><rect x="2.5" y="2.5" width="11" height="11" rx="2" stroke="currentColor" stroke-width="1.2"/><path d="M5.5 7.5h5M5.5 10h3" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg></button>';
  }
  if (App.resume.hasSuperStop(m)){
    h += '<button class="icon-btn" data-resume="'+m.id+'" title="继续执行：从断点恢复流水线（已完成阶段跳过，再次点击确认）"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M4.5 2.5l8 5.5-8 5.5v-11z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg></button>';
    var hasPassed = (m.super && Array.isArray(m.super.artifacts.modules) && m.super.artifacts.modules.some(function(r){ return r.passed; }));
    if (hasPassed) h += '<button class="icon-btn" data-superpart="'+m.id+'" title="提取已完成部分（下载 Markdown）"><svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M8 1.5v7M4.5 5L8 8.5 11.5 5M2.5 13.5h11" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg></button>';
  }
  return h + '</div>';
};
U.updateLiveMsg = function(m){
  var el = state.liveEls[m.id];
  if (!el) return;
  if (el.reasoningBody) el.reasoningBody.textContent = m.reasoning;
  if (el.contentEl){
    if (m.content){
      el.contentEl.className = 'msg-content md';
      el.contentEl.innerHTML = App.md.renderMarkdown(m.content);
    } else {
      el.contentEl.className = 'msg-content';
      el.contentEl.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
    }
  }
  if (el.reasoningWrap && m.reasoning) el.reasoningWrap.classList.add('open');
  if (el.statusEl){
    var last = m.searchEvents[m.searchEvents.length-1];
    if (last && !m.content){
      el.statusEl.innerHTML = '<span class="spin"></span><span>'+C.escapeHtml(App.api.searchStatusText(last))+'</span>';
    } else if (el.statusEl){
      el.statusEl.innerHTML = '<span class="spin"></span><span>正在生成回答……</span>';
    }
  }
};

/* ---------- 交互 ---------- */
U.scrollToBottom = function(force){
  var sc = C.$('chat-scroll');
  if (force || U.nearBottom()) sc.scrollTop = sc.scrollHeight;
};
U.nearBottom = function(){
  var sc = C.$('chat-scroll');
  return sc.scrollHeight - sc.scrollTop - sc.clientHeight < 120;
};
U.updateBusyUI = function(){
  var btn = C.$('send-btn');
  if (state.streaming){
    btn.classList.add('stop');
    btn.innerHTML = '<svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor"><rect x="3" y="3" width="10" height="10" rx="2"/></svg>';
    btn.title = '停止生成';
    btn.disabled = false;
  } else {
    btn.classList.remove('stop');
    btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M8 13V3M4 6.5L8 2.5l4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    btn.title = '发送';
    btn.disabled = true;
    U.updateSendEnabled();
  }
};
U.updateSendEnabled = function(){
  C.$('send-btn').disabled = !(C.$('msg-input').value.trim() || state.pendingImages.length || state.pendingFiles.length);
};
U.autosize = function(){
  var ta = C.$('msg-input');
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 180) + 'px';
};
U.renderAttachPreview = function(){
  var wrap = C.$('attach-preview');
  var parts = [];
  for (var i=0;i<state.pendingImages.length;i++){
    parts.push('<div class="att-item"><img src="'+state.pendingImages[i]+'" alt=""><button class="att-rm" data-ri="'+i+'" title="移除">×</button></div>');
  }
  for (var j=0;j<state.pendingFiles.length;j++){
    parts.push('<div class="att-file"><span class="af-name">'+C.escapeHtml(state.pendingFiles[j].name)+'</span><button class="af-rm" data-fi="'+j+'" title="移除">×</button></div>');
  }
  wrap.innerHTML = parts.join('');
};
U.newChat = function(){
  var c = { id: C.uid(), title:'新对话', createdAt:Date.now(), updatedAt:Date.now(), messages:[] };
  state.convs.unshift(c);
  state.currentId = c.id;
  C.safeSet(consts.LS.cur, c.id);
  App.storage.saveConvs();
  U.renderAll();
  C.$('msg-input').focus();
};
U.switchConv = function(id){
  if (id === state.currentId) return;
  if (state.streaming && state.activeAbort){ state.activeAbort.abort(); U.toast('已停止上一对话的生成'); }
  state.currentId = id;
  C.safeSet(consts.LS.cur, id);
  U.renderAll();
  U.scrollToBottom(true);
};
U.deleteConv = function(id){
  if (state.streaming && App.storage.getConv(id) === App.storage.currentConv() && state.activeAbort) state.activeAbort.abort();
  state.convs = state.convs.filter(function(c){ return c.id !== id; });
  if (state.currentId === id){
    state.currentId = state.convs.length ? state.convs[0].id : null;
    C.safeSet(consts.LS.cur, state.currentId || '');
  }
  App.storage.saveConvs();
  U.renderAll();
};
U.clearConv = function(){
  var c = App.storage.currentConv();
  if (!c) return;
  if (state.streaming && state.activeAbort) state.activeAbort.abort();
  c.messages = [];
  c.title = '新对话';
  c.updatedAt = Date.now();
  App.storage.saveConvs();
  U.renderAll();
  U.toast('已清空上下文（AI 要求与设置不变）');
};
U.withdrawMessage = function(id){
  var c = App.storage.currentConv();
  if (!c) return;
  var idx = -1;
  for (var i=0;i<c.messages.length;i++) if (c.messages[i].id === id){ idx = i; break; }
  if (idx < 0) return;
  if (state.streaming && state.activeAbort) state.activeAbort.abort();
  c.messages = c.messages.slice(0, idx);
  if (!c.messages.length) c.title = '新对话';
  c.updatedAt = Date.now();
  App.storage.saveConvs();
  U.renderAll();
};
U.copyMessage = function(id){
  var c = App.storage.currentConv();
  if (!c) return;
  for (var i=0;i<c.messages.length;i++){
    if (c.messages[i].id === id){
      var t = c.messages[i].content || '';
      if (navigator.clipboard && navigator.clipboard.writeText){
        navigator.clipboard.writeText(t).then(function(){ U.toast('已复制'); }, function(){ U.fallbackCopy(t); });
      } else U.fallbackCopy(t);
      return;
    }
  }
};
U.fallbackCopy = function(t){
  var ta = document.createElement('textarea');
  ta.value = t;
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); U.toast('已复制'); } catch(e){ U.toast('复制失败'); }
  document.body.removeChild(ta);
};
U.armAction = function(kind, id, btn, onFire){
  if (state.armedAction && state.armedAction.kind === kind && state.armedAction.id === id){
    clearTimeout(state.armedAction.timer);
    state.armedAction = null;
    btn.classList.remove('armed');
    onFire();
    return;
  }
  if (state.armedAction) clearTimeout(state.armedAction.timer);
  state.armedAction = { kind:kind, id:id, timer:setTimeout(function(){
    if (state.armedAction && state.armedAction.kind === kind && state.armedAction.id === id){
      btn.classList.remove('armed');
      state.armedAction = null;
    }
  }, 3000) };
  btn.classList.add('armed');
};
U.toast = function(msg){
  var wrap = C.$('toast-wrap');
  var el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(function(){ el.style.opacity = '0'; el.style.transition = 'opacity .3s'; }, 2200);
  setTimeout(function(){ if (el.parentNode) el.parentNode.removeChild(el); }, 2600);
};
U.openSettings = function(){
  U.syncControls();
  C.$('modal-mask').classList.add('show');
};
/* ---------- 超级思考启动前的用户调研 ---------- */
U.renderResearchLoading = function(){
  C.$('research-box').innerHTML = '<h3>开始前，先了解一下你的需求</h3><div class="rq-loading">正在生成针对性问题……</div>';
  C.$('research-mask').classList.add('show');
};
U.renderResearchModal = function(questions, isRound2){
  var html = '<h3>' + (isRound2 ? '追问（第二轮，回答或跳过均可）' : '开始前，先了解一下你的需求') + '</h3>'
    + '<div class="rq-hint">回答会整合进需求分析报告，让结果更贴合你的意图；不想回答可点「跳过」。</div>'
    + '<div id="research-qs">'
    + questions.map(function(q, i){ return '<div class="rq-item"><div class="rq-q">' + (i+1) + '. ' + C.escapeHtml(q) + '</div><textarea class="rq-input" rows="2" placeholder="你的回答（可留空）"></textarea></div>'; }).join('')
    + '</div>'
    + '<div id="research-actions"><button class="btn" id="research-skip">跳过' + (isRound2 ? '追问' : '调研') + '，直接开始</button><button class="btn primary" id="research-start">' + (isRound2 ? '提交并开始生成' : '开始生成') + '</button></div>';
  C.$('research-box').innerHTML = html;
  C.$('research-mask').classList.add('show');
  var last = C.$('research-qs').lastElementChild;
  if (last && last.querySelector('.rq-input')) last.querySelector('.rq-input').focus();
};
// 调研编排：返回 Promise<answers|null>（answers 为问答数组；用户停止时 reject AbortError）
U.runUserResearch = function(userMsg, asst, signal){
  return new Promise(function(resolve, reject){
    var rs = asst.super.research;
    var effort = asst.super.effort || C.state.settings.effort;
    var userText = App.super.userTextOf(userMsg);
    var allAnswers = [];
    var aborted = false;
    function close(){
      C.$('research-mask').classList.remove('show');
      if (signal) signal.removeEventListener('abort', onAbort);
    }
    function finish(answers){
      rs.phase = 'done';   // 调研结束（回答或跳过）：头部文案切回"运行中"
      close();
      if (aborted){ reject(new DOMException('aborted', 'AbortError')); return; }
      resolve(answers);
    }
    function onAbort(){
      aborted = true;
      close();
      reject(new DOMException('aborted', 'AbortError'));
    }
    if (signal){
      if (signal.aborted){ resolve([]); return; }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    function collectRound(questions){
      var inputs = document.querySelectorAll('#research-qs .rq-input');
      for (var i=0;i<inputs.length;i++){
        var a = inputs[i].value.trim();
        allAnswers.push({ q: questions[i], a: a });
      }
      rs.answers = allAnswers.slice();
      C.$('research-mask').classList.remove('show');
    }
    function showRound(questions, round){
      U.renderResearchModal(questions, round === 2);
      C.$('research-start').onclick = function(){
        collectRound(questions);
        if (aborted){ finish(null); return; }
        if (round === 1 && effort === 'max'){
          // max 档：基于第一轮回答追问第二轮
          U.renderResearchLoading();
          App.research.genQuestions(userText, allAnswers, 2, signal, asst.super.trace).then(function(r2){
            if (aborted){ finish(null); return; }
            if (r2 && r2.questions && r2.questions.length) showRound(r2.questions, 2);
            else finish(allAnswers);
          }).catch(function(){ if (!aborted) finish(allAnswers); });
          return;
        }
        finish(allAnswers);
      };
      C.$('research-skip').onclick = function(){
        // 跳过：保留已答部分（第一轮答过则保留，第二轮跳过不影响已收集答案）
        rs.answers = allAnswers.slice();
        if (aborted){ finish(null); return; }
        finish(allAnswers);
      };
    }
    U.renderResearchLoading();
    App.research.genQuestions(userText, null, 1, signal, asst.super.trace).then(function(r1){
      if (aborted){ finish(null); return; }
      if (!r1 || !r1.questions || !r1.questions.length){ finish([]); return; }   // 生成失败 → 跳过调研直接开始
      showRound(r1.questions, 1);
    }).catch(function(){ if (!aborted) finish([]); });
  });
};
U.closeSettings = function(){
  C.$('modal-mask').classList.remove('show');
};
U.saveSettingsFromModal = function(){
  state.settings.apiKey = C.$('api-key-input').value.trim() || state.settings.apiKey;
  state.settings.systemPrompt = C.$('sys-prompt-input').value;
  var mt = parseInt(C.$('max-tokens-input').value, 10);
  state.settings.maxTokens = (mt > 0) ? mt : 0;
  state.settings.ctxLevel = C.$('ctx-level-input').value;
  state.settings.ctxAutoCompress = !!C.$('ctx-auto-input').checked;
  state.settings.ctxCompressDetail = C.$('ctx-detail-input').value;
  App.storage.saveSettings();
  U.closeSettings();
  if (state.settings.maxTokens > 0 && state.settings.maxTokens < 2000){
    U.toast('提示：token 上限过小（' + state.settings.maxTokens + '），可能截断重要内容');
  } else {
    U.toast('设置已保存');
  }
};
// 查看当前上下文弹窗（三档记忆分区：标签短句可看详情/改名，可移动档位/删除）
U.openContextModal = function(){
  var c = App.storage.currentConv();
  if (!c){ U.toast('当前没有对话'); return; }
  var info = App.ctx.inspect(c);
  var levelName = { low:'低（4 轮）', mid:'中（8 轮）', high:'高（16 轮）' }[info.level] || info.level;
  var html = '<div class="ctx-info-line">档位：' + C.escapeHtml(levelName) + '（窗口内保留最近 ' + info.rounds + ' 轮）</div>'
    + '<div class="ctx-info-line">消息总数：' + info.totalMsgs + ' · 窗口内：' + info.inWindow + ' · 窗口外：' + info.overflow + '</div>'
    + '<div class="ctx-info-line">估算总内容：约 ' + info.estTokens + ' tokens（字符数 / 2 粗估）</div>'
    + '<div class="ctx-info-line">自动压缩：' + (info.autoCompress ? '开启（' + ({high:'高',mid:'中',low:'低'}[info.detail] || info.detail) + '详细度）' : '关闭') + (info.memoryUpdatedAt ? ' · 记忆更新：' + C.escapeHtml(new Date(info.memoryUpdatedAt).toLocaleString()) : '') + '</div>';
  var groups = { high: { name:'重要', items: [] }, mid: { name:'比较重要', items: [] }, low: { name:'不太重要', items: [] } };
  (info.items || []).forEach(function(it){ (groups[it.importance] || groups.mid).items.push(it); });
  ['high','mid','low'].forEach(function(gk){
    var g = groups[gk];
    if (!g.items.length) return;
    html += '<div class="ctx-mem-group"><div class="ctx-mem-gtitle">' + g.name + '（' + g.items.length + '）</div>';
    g.items.forEach(function(it){
      html += '<div class="ctx-mem-item" data-mem-id="' + it.id + '">'
        + '<div class="ctx-mem-row">'
        + '<span class="ctx-mem-label" title="点击展开详情，再点一次可改名">' + C.escapeHtml(it.label) + '</span>'
        + '<span class="ctx-mem-ops">'
        + '<select class="ctx-mem-move" title="移动到其他档位">'
        + '<option value="high"' + (it.importance === 'high' ? ' selected' : '') + '>重要</option>'
        + '<option value="mid"' + (it.importance === 'mid' ? ' selected' : '') + '>比较重要</option>'
        + '<option value="low"' + (it.importance === 'low' ? ' selected' : '') + '>不太重要</option>'
        + '</select>'
        + '<button class="ctx-mem-del" title="删除该记忆（再次点击确认）">删</button>'
        + '</span></div>'
        + '<div class="ctx-mem-detail">' + C.escapeHtml(it.detail) + '</div>'
        + '</div>';
    });
    html += '</div>';
  });
  if (!(info.items || []).length) html += '<div class="ctx-info-line">暂无记忆条目：窗口外的历史在自动压缩开启后会自动提炼为标签化记忆。</div>';
  C.$('ctx-info').innerHTML = html;
  C.$('ctx-mask').classList.add('show');
};

/* ---------- 事件绑定 ---------- */
U.bindEvents = function(){
  // 侧边栏
  C.$('new-chat').addEventListener('click', U.newChat);
  C.$('btn-settings').addEventListener('click', U.openSettings);
  C.$('sb-close').addEventListener('click', function(){ C.$('app').classList.remove('sb-open'); });
  C.$('menu-btn').addEventListener('click', function(){ C.$('app').classList.add('sb-open'); });
  C.$('conv-list').addEventListener('click', function(e){
    var item = e.target.closest('.conv-item');
    if (!item) return;
    if (e.target.closest('.conv-del')){
      var id = e.target.closest('.conv-del').getAttribute('data-del');
      U.armAction('conv', id, e.target.closest('.conv-del'), function(){ U.deleteConv(id); U.toast('对话已删除'); });
      return;
    }
    U.switchConv(item.getAttribute('data-id'));
    C.$('app').classList.remove('sb-open');
  });

  // 顶部
  C.$('model-select').addEventListener('change', function(){
    state.settings.model = this.value;
    App.storage.saveSettings();
    if (state.settings.model === 'deepseek-v4-pro' && state.pendingImages.length){
      U.toast('注意：V4 Pro 不支持图片，发送图片时会自动切回 Flash');
    }
  });
  C.$('effort-seg').addEventListener('click', function(e){
    var b = e.target.closest('button');
    if (!b) return;
    state.settings.effort = b.getAttribute('data-v');
    App.storage.saveSettings();
    U.syncControls();
    U.toast('思考强度：' + consts.EFFORT_LABEL[state.settings.effort]);
  });
  C.$('search-toggle').addEventListener('click', function(){
    state.settings.webSearch = !state.settings.webSearch;
    App.storage.saveSettings();
    U.syncControls();
    U.toast(state.settings.webSearch ? '已开启联网搜索（模型将自动搜索网页并附来源）' : '已关闭联网搜索');
  });
  C.$('super-toggle').addEventListener('click', function(){
    state.settings.superThinking = !state.settings.superThinking;
    if (state.settings.superThinking && state.settings.effort === 'off'){
      state.settings.effort = 'high';
    }
    App.storage.saveSettings();
    U.syncControls();
    U.toast(state.settings.superThinking ? '已开启超级思考（多智能体流水线，联网自动开启，单次约 1~3 分钟）' : '已关闭超级思考');
  });
  C.$('btn-clear').addEventListener('click', function(e){
    U.armAction('clear', 'cur', this, U.clearConv);
  });
  C.$('btn-del-conv').addEventListener('click', function(e){
    var c = App.storage.currentConv();
    if (!c) return;
    U.armAction('delconv', c.id, this, function(){ U.deleteConv(c.id); U.toast('对话已删除'); });
  });
  C.$('btn-export').addEventListener('click', App.data.exportCurrentConv);
  C.$('btn-export-json').addEventListener('click', App.data.exportCurrentConvJson);

  // 消息区
  C.$('chat-inner').addEventListener('click', function(e){
    var copyBtn = e.target.closest('[data-copy]');
    if (copyBtn){ U.copyMessage(copyBtn.getAttribute('data-copy')); return; }
    var wBtn = e.target.closest('[data-withdraw]');
    if (wBtn){
      U.armAction('withdraw', wBtn.getAttribute('data-withdraw'), wBtn, function(){
        U.withdrawMessage(wBtn.getAttribute('data-withdraw'));
        U.toast('已撤回');
      });
      return;
    }
    var soBtn = e.target.closest('[data-superout]');
    if (soBtn){ App.superFiles.downloadSuperOutput(soBtn.getAttribute('data-superout')); return; }
    var spBtn = e.target.closest('[data-superproc]');
    if (spBtn){ App.superFiles.downloadSuperProcess(spBtn.getAttribute('data-superproc')); return; }
    var ssBtn = e.target.closest('[data-superstages]');
    if (ssBtn){ App.superFiles.downloadSuperStages(ssBtn.getAttribute('data-superstages')); return; }
    var stBtn = e.target.closest('[data-supertrace]');
    if (stBtn){ App.superFiles.downloadSuperTrace(stBtn.getAttribute('data-supertrace')); return; }
    var partBtn = e.target.closest('[data-superpart]');
    if (partBtn){ App.superFiles.downloadSuperPartial(partBtn.getAttribute('data-superpart')); return; }
    var resumeBtn = e.target.closest('[data-resume]');
    if (resumeBtn){
      U.armAction('resume', resumeBtn.getAttribute('data-resume'), resumeBtn, function(){
        App.resume.resumeSuperMessage(resumeBtn.getAttribute('data-resume'));
      });
      return;
    }
    var fCard = e.target.closest('.file-card');
    if (fCard){
      var fb = fCard.nextElementSibling;
      if (fb && fb.classList.contains('file-body')) fb.classList.toggle('open');
      return;
    }
    var spHead = e.target.closest('.sp-art-head');
    if (spHead){
      spHead.closest('.sp-art').classList.toggle('open');
      return;
    }
    var rHead = e.target.closest('.reasoning-head');
    if (rHead){
      var wrap = rHead.closest('.reasoning');
      wrap.classList.toggle('open');
      var t = rHead.querySelector('.r-title');
      if (t && t.textContent === '思考过程'){
        // 保持标题不变
      }
      return;
    }
    var codeBtn = e.target.closest('.code-copy');
    if (codeBtn){
      var code = codeBtn.closest('.codeblock').querySelector('code');
      if (navigator.clipboard && navigator.clipboard.writeText){
        navigator.clipboard.writeText(code.textContent).then(function(){ U.toast('代码已复制'); }, function(){ U.fallbackCopy(code.textContent); });
      } else U.fallbackCopy(code.textContent);
      return;
    }
    var img = e.target.closest('.msg-imgs img');
    if (img){
      C.$('lightbox-img').src = img.getAttribute('data-full') || img.src;
      C.$('lightbox').classList.add('show');
    }
  });
  C.$('lightbox').addEventListener('click', function(){ this.classList.remove('show'); });

  // 滚动
  C.$('chat-scroll').addEventListener('scroll', function(){
    state.userPinned = !U.nearBottom();
    C.$('to-bottom').style.display = state.userPinned ? 'block' : 'none';
  });
  C.$('to-bottom').addEventListener('click', function(){ U.scrollToBottom(true); });

  // 输入
  var ta = C.$('msg-input');
  ta.addEventListener('input', function(){ U.autosize(); U.updateSendEnabled(); });
  ta.addEventListener('keydown', function(e){
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing){
      e.preventDefault();
      if (state.streaming) return;
      App.chat.sendMessage();
    }
  });
  ta.addEventListener('paste', function(e){
    var items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    var files = [];
    for (var i=0;i<items.length;i++){
      if (items[i].type && items[i].type.indexOf('image/') === 0){
        var f = items[i].getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length){ e.preventDefault(); App.attach.addAttachments(files); }
  });
  C.$('send-btn').addEventListener('click', function(){
    if (state.streaming){
      if (state.activeAbort) state.activeAbort.abort();
      return;
    }
    App.chat.sendMessage();
  });
  C.$('attach-btn').addEventListener('click', function(){ C.$('file-input').click(); });
  C.$('file-input').addEventListener('change', function(){
    App.attach.addAttachments(this.files);
    this.value = '';
  });
  C.$('attach-preview').addEventListener('click', function(e){
    var rm = e.target.closest('.att-rm');
    if (rm){
      state.pendingImages.splice(parseInt(rm.getAttribute('data-ri'), 10), 1);
      U.renderAttachPreview();
      U.updateSendEnabled();
      return;
    }
    var fr = e.target.closest('.af-rm');
    if (fr){
      state.pendingFiles.splice(parseInt(fr.getAttribute('data-fi'), 10), 1);
      U.renderAttachPreview();
      U.updateSendEnabled();
    }
  });

  // 弹窗
  C.$('btn-modal-save').addEventListener('click', U.saveSettingsFromModal);
  C.$('btn-modal-cancel').addEventListener('click', U.closeSettings);
  C.$('modal-mask').addEventListener('click', function(e){ if (e.target === this) U.closeSettings(); });
  C.$('btn-ctx-view').addEventListener('click', U.openContextModal);
  C.$('btn-ctx-close').addEventListener('click', function(){ C.$('ctx-mask').classList.remove('show'); });
  C.$('ctx-mask').addEventListener('click', function(e){ if (e.target === this) this.classList.remove('show'); });
  // 记忆条目交互：移动档位 / 双击删除 / 点击改名
  C.$('ctx-info').addEventListener('change', function(e){
    var sel = e.target.closest('.ctx-mem-move');
    if (!sel) return;
    var item = e.target.closest('.ctx-mem-item');
    var c = App.storage.currentConv();
    if (c && item && App.ctx.moveItem(c, item.getAttribute('data-mem-id'), sel.value)){
      App.storage.saveConvs();
      U.openContextModal();
    }
  });
  C.$('ctx-info').addEventListener('click', function(e){
    var del = e.target.closest('.ctx-mem-del');
    if (del){
      var item = e.target.closest('.ctx-mem-item');
      var c = App.storage.currentConv();
      var id = item.getAttribute('data-mem-id');
      if (del.classList.contains('armed')){
        App.ctx.removeItem(c, id);
        App.storage.saveConvs();
        U.openContextModal();
      } else {
        del.classList.add('armed');
        del.textContent = '确认删';
        setTimeout(function(){ del.classList.remove('armed'); del.textContent = '删'; }, 3000);
      }
      return;
    }
    var lab = e.target.closest('.ctx-mem-label');
    if (lab){
      var item2 = e.target.closest('.ctx-mem-item');
      // 第一次点击：展开详情；已展开再点：改名
      if (!item2.classList.contains('open')){
        item2.classList.add('open');
        return;
      }
      var c2 = App.storage.currentConv();
      var id2 = item2.getAttribute('data-mem-id');
      var nv = window.prompt('修改标签（不超过 15 字）', lab.textContent);
      if (nv !== null && nv.trim()){
        App.ctx.renameItem(c2, id2, nv);
        App.storage.saveConvs();
        U.openContextModal();
      }
    }
  });
  C.$('btn-export-all').addEventListener('click', App.data.exportAll);
  C.$('btn-import').addEventListener('click', function(){ C.$('import-input').click(); });
  C.$('import-input').addEventListener('change', function(){
    App.data.handleImportFile(this.files && this.files[0]);
    this.value = '';
  });
  C.$('btn-imp-cancel').addEventListener('click', function(){ state.pendingMdImport = null; C.$('imp-mask').classList.remove('show'); });
  C.$('btn-imp-new').addEventListener('click', function(){ App.data.applyMdImport('new'); });
  C.$('btn-imp-append').addEventListener('click', function(){ App.data.applyMdImport('append'); });
  C.$('imp-mask').addEventListener('click', function(e){ if (e.target === this){ state.pendingMdImport = null; this.classList.remove('show'); } });
  C.$('btn-wipe').addEventListener('click', function(e){
    U.armAction('wipe', 'all', this, function(){
      state.convs = [];
      state.currentId = null;
      C.safeSet(consts.LS.convs, '[]');
      C.safeSet(consts.LS.cur, '');
      U.renderAll();
      U.toast('已清空所有对话记录');
    });
  });
  document.addEventListener('keydown', function(e){
    if (e.key === 'Escape'){ U.closeSettings(); if (C.$('imp-mask').classList.contains('show')){ state.pendingMdImport = null; C.$('imp-mask').classList.remove('show'); } }
  });
};

/* ---------- 启动 ---------- */
U.init = function(){
  U.bindEvents();
  App.resume.healInterruptedSupers();   // 刷新/崩溃残留的流水线标记为可恢复中断
  App.storage.ensureConv();
  U.syncControls();
  U.renderAll();
  U.autosize();
  U.updateBusyUI();
  U.scrollToBottom(true);
};
})();
