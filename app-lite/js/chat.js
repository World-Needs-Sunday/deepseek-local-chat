/* chat.js —— 消息发送/停止/错误处理
 * 依赖：core、storage、api；运行时使用 ui.*
 */
'use strict';
(function(){
var App = window.App;
var C = App.core;
var H = App.chat = {};
var consts = C.consts;
var state = C.state;

H.sendMessage = async function(){
  if (state.streaming) return;
  var conv = App.storage.ensureConv();
  var text = C.$('msg-input').value.trim();
  var images = state.pendingImages.slice();
  var files = state.pendingFiles.slice();
  if (!text && !images.length && !files.length) return;
  if (images.length && images.join('').length > 40*1024*1024){ App.ui.toast('图片总大小过大，请压缩后再试'); return; }

  var model = state.settings.model;
  if (images.length && model !== 'deepseek-flash'){
    model = 'deepseek-flash';
    state.settings.model = model; App.storage.saveSettings(); App.ui.syncControls();
    App.ui.toast('图片输入需使用 Flash 模型，已自动切换');
  }
  if (state.settings.webSearch && model !== 'deepseek-flash'){
    model = 'deepseek-flash';
    state.settings.model = model; App.storage.saveSettings(); App.ui.syncControls();
    App.ui.toast('联网搜索已自动切换到 Flash 模型（Pro 模型搜索效果不佳）');
  }

  var userMsg = { id: C.uid(), role:'user', content:text, images:images, files:files, time:Date.now() };
  conv.messages.push(userMsg);
  if (!conv.title || conv.title === '新对话') conv.title = (text || (files.length ? files[0].name : '') || '图片消息').replace(/\s+/g,' ').slice(0,24);
  conv.updatedAt = Date.now();

  state.pendingImages = [];
  state.pendingFiles = [];
  C.$('msg-input').value = '';
  App.ui.renderAttachPreview();
  App.ui.autosize();

  var asst = { id: C.uid(), role:'assistant', content:'', reasoning:'', status:'streaming',
               model: model, searchEvents:[], annotations:null, serverCalls:null, usage:null };
  conv.messages.push(asst);

  App.storage.saveConvs();
  state.streaming = true;
  App.ui.updateBusyUI();
  App.ui.renderAll();
  App.ui.scrollToBottom(true);

  var ctrl = new AbortController();
  state.activeAbort = ctrl;

  var apiMessages = [{ role:'system', content: App.api.buildSystemPrompt() }].concat(App.api.toApiMessages(conv.messages));
  var body = App.api.buildPayload(apiMessages, model, state.settings);

  try {
    var resp = await fetch(consts.API_BASE + '/chat/completions', {
      method:'POST',
      headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer ' + state.settings.apiKey },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    if (!resp.ok){
      var errJson = null;
      try { errJson = await resp.json(); } catch(e){}
      throw new Error(App.api.apiErrorMessage(resp.status, errJson));
    }
    await App.api.consumeStream(resp, asst);
    asst.status = 'done';
    asst.sources = App.api.deriveSources(asst);
  } catch(e){
    if (e && e.name === 'AbortError'){
      if (asst.content || asst.reasoning){
        asst.status = 'done';
        asst.sources = App.api.deriveSources(asst);
      } else {
        conv.messages.pop();
      }
    } else {
      asst.status = 'error';
      asst.error = (e && e.message) || '未知错误';
      if (asst.content) asst.status = 'done';
      else if (!asst.reasoning){ /* 保留错误信息展示 */ }
    }
  } finally {
    state.streaming = false;
    state.activeAbort = null;
    App.ui.updateBusyUI();
    App.storage.saveConvs();
    App.ui.renderAll();
    App.ui.autosize();
  }
};
})();
