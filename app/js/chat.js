/* chat.js —— 消息发送/停止/错误处理（普通聊天与超级思考的入口）
 * 依赖：core、storage、api；运行时使用 super.runSuperPipeline、resume.buildSuperStopSummary、ui.*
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

  var superMode = !!state.settings.superThinking;
  if (superMode && state.settings.effort === 'off'){
    state.settings.effort = 'high';
    App.storage.saveSettings(); App.ui.syncControls();
  }

  var model = state.settings.model;
  if (!superMode){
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

  var asst = { id: C.uid(), role:'assistant', content:'', reasoning:'', status:'streaming', time: Date.now(),
               model: model, effort: state.settings.effort, search: !!state.settings.webSearch, searchEvents:[], annotations:null, serverCalls:null, usage:null };
  if (superMode){
    asst.kind = 'super';
    asst.model = '超级思考 · ' + (state.settings.effort === 'max' ? 'max' : 'high') + ' 档';
    asst.super = {
      stages: consts.SUPER_STAGES.map(function(s){ return { name: s.name, status: 'pending', tries: 0, model: s.model }; }),
      artifacts: {},
      flow: { nodes: [] },
      research: { questions: [], answers: [], phase: 'asking' }   // 启动前用户调研（phase: asking/done，可跳过，随检查点持久化）
    };
  }
  conv.messages.push(asst);

  App.storage.saveConvs();
  state.streaming = true;
  App.ui.updateBusyUI();
  App.ui.renderAll();
  App.ui.scrollToBottom(true);

  var ctrl = new AbortController();
  state.activeAbort = ctrl;

  if (superMode){
    try {
      // 启动前用户调研：AI 动态生成澄清问题（high 单轮 / max 两轮），可跳过；
      // 答案注入需求分析阶段，确保报告贴合用户意图。生成失败自动跳过，不阻塞。
      var answers = await App.ui.runUserResearch(userMsg, asst, ctrl.signal);
      if (answers) asst.super.research.answers = answers;
      await App.super.runSuperPipeline(conv, userMsg, asst, ctrl);
    } catch(e){
      H.handleSendError(e, conv, asst);
    }
  } else {
    // 上下文管理：billion-context 式区块压缩（窗口=保护区；窗口外增量达门槛自动折叠为区块摘要注入）
    var digestText = null;
    if (state.settings.ctxAutoCompress !== false){
      asst._compressing = true;
      App.ui.updateLiveMsg(asst);   // 状态行显示"正在压缩早期对话…"，避免误以为卡死
      await App.ctx.prepare(conv, ctrl.signal);
      asst._compressing = false;
      digestText = App.ctx.memoryText(conv);
    }
    var winMsgs = App.ctx.splitByWindow(conv.messages, App.ctx.windowSize()).inWindow;
    var apiMessages = [{ role:'system', content: App.api.buildSystemPrompt() }];
    if (digestText) apiMessages.push({ role:'system', content: digestText });
    apiMessages = apiMessages.concat(App.api.toApiMessages(winMsgs));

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
      var streamReason = await App.api.consumeStream(resp, asst);
      if (App.api.shouldContinue(asst, streamReason)){
        // 思考被截断（API 上限或循环/停滞）：换 Flash 关思考，基于已有思考直接输出结果
        asst._continued = true;
        try {
          App.ui.toast('思考达到上限，已自动换用 Flash 直接生成结果');
          var cont = await App.api.continueTruncated(apiMessages, asst.reasoning, ctrl.signal, null);
          var contText = String(cont.content || '').trim();
          asst.content = contText || '> （续写失败，请调高上限后重试）';
          asst.usage = cont.usage;
        } catch(e){
          if (e && e.name === 'AbortError') throw e;   // 用户在续写中点了停止
          asst.content = '> （续写失败，请调高上限后重试）';
        }
      } else if (streamReason === 'loop' || streamReason === 'stall'){
        asst.content += '\n\n> （检测到' + (streamReason === 'loop' ? '无意义重复输出' : '响应停滞') + '，已保留已生成内容并提前停止）';
      }
      asst.status = 'done';
      asst.sources = App.api.deriveSources(asst);
    } catch(e){
      H.handleSendError(e, conv, asst);
    }
  }
  state.streaming = false;
  state.activeAbort = null;
  App.ui.updateBusyUI();
  App.storage.saveConvs();
  // 增量收尾：只完整渲染当前消息（不再全量重建全部历史，避免长对话每次回答完都卡顿）
  var stillLast = conv.messages.length && conv.messages[conv.messages.length - 1] === asst;
  if (stillLast){
    App.ui.renderSidebar();
    App.ui.renderTopbar();
    if (asst.kind === 'super') App.superUi.updateSuperUI(asst);   // super 头部状态收尾（运行中 → 完成）
    App.ui.updateLiveMsg(asst);   // status 已为 done → 一次性完整 markdown 渲染
  } else {
    App.ui.renderAll();   // 消息被弹出等异常路径：全量重建
  }
  App.ui.autosize();
};
H.handleSendError = function(e, conv, asst){
  if (e && e.name === 'AbortError'){
    var hasArtifacts = asst.super && Object.keys(asst.super.artifacts || {}).length;
    if (asst.kind === 'super' && asst.super && hasArtifacts){
      // 用户主动停止：生成中断摘要，标记为可恢复
      asst.super.stopSummary = App.resume.buildSuperStopSummary(asst);
      asst.status = 'done';
      asst.sources = asst.sources || App.api.deriveSources(asst);
    } else if (asst.content || asst.reasoning || hasArtifacts){
      asst.status = 'done';
      if (asst.kind === 'super' && !asst.content){
        asst.content = '（生成已停止，中间过程保留在下方）';
      }
      asst.sources = asst.sources || App.api.deriveSources(asst);
    } else {
      conv.messages.pop();
    }
  } else {
    asst.status = 'error';
    asst.error = (e && e.message) || '未知错误';
    if (asst.content) asst.status = 'done';
  }
};
})();
