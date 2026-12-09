/* super-pipeline.js —— 超级思考多智能体流水线（11 阶段编排与解析工具）
 * 依赖：core、storage、api、smoke；运行时使用 superUi.updateSuperUI
 */
'use strict';
(function(){
var App = window.App;
var C = App.core;
var S = App.super = {};
var consts = C.consts;
var state = C.state;
var STAGE_IDS = ['req','search1','plan','planScore','search2','verify','draft','score','integrate','finalCheck','output'];

// 按环节功能分配模型：联网检索与打分用 flash；含图片的环节强制 flash；重推理用 pro
S.superStageModel = function(stageId, hasImages){
  if (stageId === 'search1' || stageId === 'search2' || stageId === 'planScore' || stageId === 'score' || stageId === 'finalCheck') return 'deepseek-flash';
  if (hasImages && (stageId === 'req' || stageId === 'draft' || stageId === 'output')) return 'deepseek-flash';
  return 'deepseek-v4-pro';
};
// 用户原始材料（问题描述、原始代码等任务输入），供各环节参照
S.userMaterialText = function(userMsg){
  return C.truncText(S.userTextOf(userMsg), 60000);
};
// 已完成模块产出自适应截断：总量 80K 内全文保留；超出后单模块至少保留 20K
S.appendCompleted = function(acc, name, content){
  var next = acc + (acc ? '\n\n' : '') + '【已完成模块：' + name + '】\n' + String(content || '');
  if (next.length > 80000){
    var remain = Math.max(20000, 80000 - (acc ? acc.length : 0));
    next = acc + (acc ? '\n\n' : '') + '【已完成模块：' + name + '】\n' + C.truncText(content, remain);
  }
  return next;
};
// 已完成模块的结构化行为契约（制作/评分环节用，替代全文传递以省 token）：
// 结构化（目标+验收标准+产出概览）保留下游防回退所需信息，全文只在整合环节传递
S.buildModuleHandoff = function(modResults){
  if (!modResults || !modResults.length) return '';
  var lines = ['【已完成模块的行为契约】（已通过验收，后续修改不得破坏；只需了解对外行为，无需全文）'];
  for (var i=0;i<modResults.length;i++){
    var r = modResults[i];
    lines.push((i+1) + '. 模块「' + (r.name || '') + '」（得分 ' + r.score + '，验收通过）'
      + '\n   - 作用：' + (r.goal || '')
      + '\n   - 验收标准：' + (r.accept || '')
      + '\n   - 产出概览：' + C.truncText(String(r.content || '').replace(/\n+/g, ' '), 300));
  }
  return lines.join('\n');
};
// 解析方案智能体输出的 JSON 方案；失败返回 null
S.parsePlanJson = function(text){
  var t = String(text || '').replace(/^```(json)?\s*/,'').replace(/```\s*$/,'').trim();
  try {
    var o = JSON.parse(t);
    if (o && Array.isArray(o.modules) && o.modules.length) return o;
    if (o && o.title && !Array.isArray(o.modules)){
      o.modules = [{ name:'整体任务', goal: o.overview || '', accept: (o.final_check && o.final_check.accept) || '满足《需求评价报告》的成功标准', points: '' }];
      return o;
    }
  } catch(e){}
  return null;
};
S.fallbackPlan = function(){
  return {
    title: '（方案解析失败，按整体任务处理）',
    overview: '',
    flowchart: '整体任务 → 内容整合 → 整体验收 → 输出',
    modules: [{ name:'整体任务', goal:'', accept:'满足《需求评价报告》的成功标准', points:'', importance: 1 }],
    integration: { goal:'整理成完整成品', accept:'内容完整、格式统一、满足需求报告' },
    final_check: { accept:'满足《需求评价报告》的成功标准' }
  };
};
S.planSummaryText = function(pj){
  var parts = [];
  parts.push('【' + (pj.title || '执行方案') + '】' + (pj.overview ? '\n概述：' + pj.overview : ''));
  if (pj.flowchart) parts.push('流程：' + pj.flowchart);
  (pj.modules || []).forEach(function(md, i){
    parts.push('模块' + (i+1) + '：' + (md.name || '')
      + '\n  目标：' + (md.goal || '')
      + '\n  验收标准：' + (md.accept || '')
      + (md.points ? '\n  内容要点：' + md.points : ''));
  });
  if (pj.integration) parts.push('整合：' + (pj.integration.goal || '') + '（验收：' + (pj.integration.accept || '') + '）');
  if (pj.final_check) parts.push('整体验收标准：' + (pj.final_check.accept || ''));
  return parts.join('\n');
};
// 整改包：上一版 + 失败条目 + 相关资料 + 整改指令（优先修改，结构性问题可重写）
S.revisionPack = function(prevText, issues, related){
  var parts = ['【上一版内容】（请在此基础上修改，优先保留可用部分）\n' + prevText];
  if (issues && issues.length){
    parts.push('【评审未通过的问题条目】\n' + issues.map(function(x){
      return '- ' + (x && x.point || '') + (x && x.suggestion ? '（修改建议：' + x.suggestion + '）' : '');
    }).join('\n'));
  }
  if (related) parts.push('【相关检索资料】\n' + related);
  parts.push('【修改要求】先诊断上一版失败的根本原因；只针对上述问题做针对性修改，其余部分保持不动，尤其不得回退上一版已满足的验收点；修改后自查是否引入新的回归或冲突；若问题牵涉整体结构、修改比重写更费劲，可以重新生成，并在输出末尾简要说明重写原因。');
  return parts.join('\n\n');
};
S.flowHTML = function(m){
  var nodes = (m.super && m.super.flow && m.super.flow.nodes) || [];
  if (!nodes.length) return '';
  var out = [];
  for (var i=0;i<nodes.length;i++){
    var n = nodes[i];
    if (i) out.push('<span class="f-arrow">→</span>');
    var ic = n.status === 'done' ? '✓' : (n.status === 'running' ? '<span class="sp-spin"></span>' : (n.status === 'retry' ? '↻' : (n.status === 'warn' ? '⚠' : (n.status === 'stopped' ? '■' : (n.status === 'error' ? '!' : '·')))));
    var extra = (n.status === 'retry' && n.tries > 1) ? ' 第' + n.tries + '次' : '';
    out.push('<span class="f-node ' + n.status + '" title="' + C.escapeHtml(n.name) + '"><i class="sp-ico">' + ic + '</i>' + C.escapeHtml(n.name) + extra + '</span>');
  }
  return '<div class="sp-flow"><div class="sp-flow-head">任务流程图</div><div class="sp-flow-body">' + out.join('') + '</div></div>';
};
S.userContentBlocks = function(m, includeImages){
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
  if (includeImages !== false){
    var imgs = m.images || [];
    for (var j=0;j<imgs.length;j++) blocks.push({ type:'image_url', image_url:{ url: imgs[j] } });
  }
  return blocks;
};
S.userTextOf = function(m){
  var bs = S.userContentBlocks(m, false);
  return (bs.length && bs[0].type === 'text') ? bs[0].text : (m.content || '');
};
// 基础分下限：首轮 high 85 / max 95，每重试一轮降 8 分，保底 60
S.scoringFloor = function(effort, attempt){
  var init = consts.SCORING.FLOOR_INIT[effort === 'max' ? 'max' : 'high'];
  return Math.max(consts.SCORING.FLOOR_FLOOR, init - (attempt - 1) * consts.SCORING.FLOOR_DECAY);
};
// 附加分权重（按模块重要程度：1 核心 / 2 一般 / 3 次要）
S.extraWeight = function(importance){
  return consts.SCORING.EXTRA_W[importance] || consts.SCORING.EXTRA_W[2];
};
S.parseScoreJson = function(text, threshold, w){
  var t = String(text || '').replace(/^```(json)?\s*/,'').replace(/```\s*$/,'').trim();
  w = (typeof w === 'number') ? w : 0.30;
  try {
    var o = JSON.parse(t);
    // 新结构：双维评分（基础分一票否决 + 附加分加权）
    if (o && typeof o.baseScore === 'number'){
      var extra = (typeof o.extraScore === 'number') ? o.extraScore : 0;
      var score = Math.round(o.baseScore * (1 - w) + extra * w);
      var pass = o.basePass === true || o.baseScore >= threshold;
      var issues = Array.isArray(o.baseIssues) ? o.baseIssues.filter(function(x){ return x && (x.point || x.suggestion); }) : [];
      if (!pass && !issues.length){
        issues = [{ point: '基础功能未达标（基础分 ' + o.baseScore + ' 低于本轮下限 ' + threshold + '）', suggestion: (o.summary || '') }];
      }
      var reason = o.summary || '';
      if (o.extraComment) reason = (reason ? reason + '\n' : '') + '附加分点评：' + o.extraComment;
      if (issues.length){
        var parts = issues.map(function(x){
          return '- ' + (x.point || '') + (x.suggestion ? '（建议：' + x.suggestion + '）' : '');
        });
        reason = (reason ? reason + '\n' : '') + parts.join('\n');
      }
      return { baseScore: o.baseScore, basePass: pass, extraScore: extra, extraComment: o.extraComment || '',
               cont: o.continue !== false, contReason: o.continueReason || '',
               score: score, pass: pass, reason: reason, issues: issues };
    }
    // 旧结构兼容：score/pass/issues（旧检查点数据恢复）
    if (o && typeof o.score === 'number'){
      var passVal = (typeof o.pass === 'boolean') ? o.pass : (o.score >= threshold);
      var oldIssues = Array.isArray(o.issues) ? o.issues.filter(function(x){ return x && (x.point || x.suggestion); }) : [];
      var oldReason = o.summary || o.reason || '';
      if (oldIssues.length){
        var oldParts = oldIssues.map(function(x){
          return '- ' + (x.point || '') + (x.suggestion ? '（建议：' + x.suggestion + '）' : '');
        });
        oldReason = (oldReason ? oldReason + '\n' : '') + oldParts.join('\n');
      }
      return { baseScore: o.score, basePass: passVal, extraScore: 0, extraComment: '',
               cont: true, contReason: '',
               score: o.score, pass: passVal, reason: oldReason, issues: oldIssues };
    }
  } catch(e){}
  var m = t.match(/"baseScore"\s*:\s*(\d+)/);
  if (m){
    var p = t.match(/"basePass"\s*:\s*(true|false)/);
    var pass = p ? p[1] === 'true' : (+m[1] >= threshold);
    return { baseScore: +m[1], basePass: pass, extraScore: 0, extraComment: '', cont: true, contReason: '',
             score: +m[1], pass: pass, reason: t.slice(0, 200), issues: [] };
  }
  var m2 = t.match(/"score"\s*:\s*(\d+)/);   // 旧格式乱文本兜底
  if (m2){
    var p2 = t.match(/"pass"\s*:\s*(true|false)/);
    var pass2 = p2 ? p2[1] === 'true' : (+m2[1] >= threshold);
    return { baseScore: +m2[1], basePass: pass2, extraScore: 0, extraComment: '', cont: true, contReason: '',
             score: +m2[1], pass: pass2, reason: t.slice(0, 200), issues: [] };
  }
  return null;
};
S.extractSources = function(res){
  var seen = {}, list = [];
  function push(u, title, snip){
    if (!u || seen[u]) return;
    seen[u] = 1;
    var t = App.md.stripHtml(title);
    list.push({ url: u, title: t || u, snippet: App.md.stripHtml(snip) });
  }
  var ann = res.annotations;
  if (ann && ann.length){
    for (var i=0;i<ann.length;i++){
      var c = ann[i] && ann[i].url_citation;
      if (c) push(c.url, c.title, '');
    }
  }
  var sc = res.server_tool_calls;
  if (sc){
    for (var j=0;j<sc.length;j++){
      var calls = sc[j] && sc[j].calls;
      if (!calls) continue;
      for (var k=0;k<calls.length;k++){
        var srcs = calls[k] && calls[k].sources;
        if (!srcs) continue;
        for (var s=0;s<srcs.length;s++){
          if (srcs[s] && srcs[s].type === 'url') push(srcs[s].url, srcs[s].title, srcs[s].snippet);
          if (list.length >= 16) return list;
        }
      }
    }
  }
  return list.slice(0, 16);
};
S.sourcesText = function(list){
  if (!list || !list.length) return '（暂无来源）';
  return list.map(function(s, i){
    return '[' + (i+1) + '] ' + (s.title || s.url) + '（' + s.url + '）' + (s.snippet ? '\n摘要：' + s.snippet.slice(0, 300) : '');
  }).join('\n');
};
S.mergeSources = function(base, add){
  var seen = {}, out = [];
  (base || []).concat(add || []).forEach(function(s){
    if (!s || !s.url || seen[s.url]) return;
    seen[s.url] = 1;
    out.push(s);
  });
  return out.slice(0, 16);
};

/* ---------- 流水线主编排（支持断点恢复） ---------- */
S.runSuperPipeline = async function(conv, userMsg, asst, ctrl, opts){
  opts = opts || {};
  var resume = !!opts.resume;
  var effort = (resume && asst.super && asst.super.effort) ? asst.super.effort : state.settings.effort;  // 恢复沿用中断时的档位
  var maxRetry = consts.SCORING.RETRY_MAX[effort === 'max' ? 'max' : 'high'];  // high 8 轮 / max 16 轮（动态评判，不硬走满）
  var deepRounds = effort === 'max' ? 2 : 1;
  var hasImages = !!(userMsg.images && userMsg.images.length);
  var ctx = {
    totalUsage: (resume && asst.usage) ? JSON.parse(JSON.stringify(asst.usage)) : null,
    allSources: (resume && Array.isArray(asst.sources)) ? asst.sources.map(function(s){ return { url: s.url, title: s.title }; }) : []
  };
  var env = '【环境信息】今天是 ' + C.nowDateStr() + '。';
  // 过程记录元数据（供末尾导出「思考过程」文件）
  if (resume){
    asst.super.stopSummary = null;
    if (!asst.super.startedAt) asst.super.startedAt = Date.now();
  } else {
    asst.super.startedAt = Date.now();
    asst.super.effort = effort;
    asst.super.taskText = C.truncText(S.userTextOf(userMsg), 200);
  }
  // 调度记录（供「调度记录」文件）：调用明细与事件时间线，随检查点持久化
  asst.super.trace = Array.isArray(asst.super.trace) ? asst.super.trace : [];
  asst.super.traceEvents = Array.isArray(asst.super.traceEvents) ? asst.super.traceEvents : [];
  function noteEvent(text){
    asst.super.traceEvents.push({ t: Date.now(), text: text });
  }
  noteEvent('流水线' + (resume ? '恢复执行' : '开始') + '（' + effort + ' 档）');

  function setStage(i, status, tries){
    var st = asst.super.stages[i];
    var now = Date.now();
    if ((status === 'running' || status === 'retry') && st.status !== status) st._t0 = now;
    if (status === 'done' && st._t0){ st.ms = now - st._t0; delete st._t0; }
    st.status = status;
    if (tries != null) st.tries = tries;
    st.model = S.superStageModel(STAGE_IDS[i], hasImages);
    if (asst.super.traceEvents){
      var evTxt = st.name + (status === 'running' ? ' 开始' : (status === 'retry' ? ' 第 ' + (tries || 2) + ' 次尝试' : (status === 'done' ? ' 完成' + (st.ms ? '（耗时 ' + C.fmtMs(st.ms) + '）' : '') : (status === 'stopped' ? ' 停止' : (status === 'error' ? ' 出错' : '')))));
      if (evTxt) asst.super.traceEvents.push({ t: now, text: evTxt });
    }
    App.superUi.updateSuperUI(asst);
    if (status === 'done' || status === 'stopped') App.storage.saveConvs();  // 阶段级检查点持久化（刷新可恢复）
  }
  function setArtifact(k, v){ asst.super.artifacts[k] = v; }
  function addUsage(u){
    if (!u) return;
    if (!ctx.totalUsage) ctx.totalUsage = { prompt_tokens:0, completion_tokens:0, total_tokens:0, completion_tokens_details:{ reasoning_tokens:0 } };
    ctx.totalUsage.prompt_tokens += u.prompt_tokens || 0;
    ctx.totalUsage.completion_tokens += u.completion_tokens || 0;
    ctx.totalUsage.total_tokens += u.total_tokens || 0;
    if (u.completion_tokens_details) ctx.totalUsage.completion_tokens_details.reasoning_tokens += u.completion_tokens_details.reasoning_tokens || 0;
  }
  var sts = asst.super.stages;
  function phaseDone(i){ return !!(sts[i] && sts[i].status === 'done'); }
  // 流水线中间环节调用的公共配置：不应用用户设置的 max_tokens（中间产物截断会破坏流水线）
  function midCfg(stageId, extra){
    return Object.assign({ stageId: stageId, signal: ctrl.signal, applyMaxTokens: false }, extra || {});
  }

  try {
    // ① 需求猜测
    var reqRes;
    if (phaseDone(0)){
      reqRes = { content: asst.super.artifacts.req || '', usage: null };
    } else {
      setStage(0, 'running', 1);
      var reqSys = env + '\n\n你是需求分析专家。请根据用户的问题' + (hasImages ? '（可能包含图片，请结合图片内容）' : '') + '推测用户的真实需求与深层意图，输出《需求评价报告》，包含：\n1. 核心需求\n2. 隐含需求\n3. 成功标准（尽量具体、可验证；优先给出可在代码层面自检或逻辑推理验证的标准，例如无报错、逻辑正确、含自测用例、静态检查通过，不要依赖真实设备实测、性能录制、截图等无法自动执行的验证）\n4. 约束与边界\n5. 期望输出形式。\n若问题中包含【用户调研问答】段落，请把其中的关键信息整合进《需求评价报告》各节，确保报告贴合用户真实意图。\n只输出报告本身，不要执行任务。';
      var reqBlocks = App.research.injectIntoReqBlocks(S.userContentBlocks(userMsg, true), App.research.researchUserText(asst));
      reqRes = await App.api.superStageCall([{ role:'system', content: reqSys }, { role:'user', content: reqBlocks }], { model: S.superStageModel('req', hasImages), effort: effort, stageId: 'req', signal: ctrl.signal, applyMaxTokens: false, trace: asst.super.trace });
      setArtifact('req', reqRes.content); addUsage(reqRes.usage); setStage(0, 'done');
    }

    // ② 初步检索（联网，优先相似案例）
    var search1Res = null;
    if (!phaseDone(1)){
      setStage(1, 'running', 1);
      try {
        var s1Sys = env + '\n\n你是信息检索助手。请联网搜索与《需求评价报告》相关的资料，**优先查找网上相似的案例、范例、教程、参考实现**，并对检索结果做摘要整理：分条列出找到的相似案例与关键信息，注明来源标题。';
        search1Res = await App.api.superStageCall([{ role:'system', content: s1Sys }, { role:'user', content: '原始问题：\n' + S.userTextOf(userMsg) + '\n\n《需求评价报告》：\n' + reqRes.content }], { model: 'deepseek-flash', tools: consts.WEB_TOOL, effort: 'low', stageId: 'search1', signal: ctrl.signal, applyMaxTokens: false, trace: asst.super.trace });
        setArtifact('search1', search1Res.content);
        ctx.allSources = S.mergeSources(ctx.allSources, S.extractSources(search1Res));
      } catch(e){ if (App.api.isUserAbort(e)) throw e; setArtifact('search1', '（检索失败：' + e.message + '）'); }
      addUsage(search1Res && search1Res.usage); setStage(1, 'done');
    }

    // ③④ 方案制定（结构化 JSON + 流程图）+ 方案评分（整改式重做，取最优）
    var bestPlan = { pj: null, text: '', score: -1, issues: [], reason: '' };
    var planPrevText = '', planIssues = null;
    var planScores = [];
    var planJson, planSummary;
    if (phaseDone(2) && phaseDone(3) && asst.super.planJson){
      // 恢复：直接复用已持久化的方案结构
      planJson = asst.super.planJson;
      planSummary = S.planSummaryText(planJson);
      bestPlan = { pj: planJson, text: asst.super.artifacts.plan || '', score: -1, issues: [], reason: '' };
      planScores = Array.isArray(asst.super.artifacts.planScores) ? asst.super.artifacts.planScores : [];
    } else {
      for (var t = 1; t <= maxRetry + 1; t++){
        setStage(2, t > 1 ? 'retry' : 'running', t);
        var pSys = env + '\n\n你是方案架构师。基于《需求评价报告》与检索摘要，制定一份执行方案，输出 JSON 对象（不要输出其他内容）：\n{"title":"方案标题","overview":"一句话概述","flowchart":"文字流程：模块一 → 模块二 → … → 内容整合 → 整体验收 → 输出","modules":[{"name":"模块名称","goal":"模块目标","accept":"模块验收标准","points":"内容要点","importance":1}],"integration":{"goal":"整合目标","accept":"整合验收标准"},"final_check":{"accept":"整体验收标准"}}\n要求：把任务拆分为 2~6 个可独立验收的模块，按执行顺序排列；长任务必须拆分，简单任务可只分 1 个模块；importance 为该模块的重要程度——1=核心功能（必须做好）、2=一般、3=次要/附加功能；每个模块的验收标准必须具体且可在纯代码层面自检或逻辑推理验证（如无 console 报错、逻辑正确、含自测用例、静态检查通过、参数一致性），不得把真实设备实测、性能录制、截图、长时间运行观察等无法自动执行的验证作为硬性验收项（可作为可选建议）。';
        var pUser = '《需求评价报告》：\n' + reqRes.content + '\n\n检索摘要：\n' + (asst.super.artifacts.search1 || '（无）')
          + (planPrevText ? '\n\n' + S.revisionPack(planPrevText, planIssues, null) : '');
        var planRes = await App.api.superStageCall([{ role:'system', content: pSys }, { role:'user', content: pUser }], { model: S.superStageModel('plan', hasImages), json: true, effort: effort, stageId: 'plan', signal: ctrl.signal, applyMaxTokens: false, trace: asst.super.trace });
        planPrevText = planRes.content;
        var pj = S.parsePlanJson(planRes.content) || S.fallbackPlan();
        setArtifact('plan', S.planSummaryText(pj)); addUsage(planRes.usage);
        setStage(2, 'done');
        setStage(3, 'running', t);
        var scSys = env + '\n\n你是方案评审员。对照《需求评价报告》评审执行方案，输出 JSON 对象：\n{"baseScore": 0到100整数,"basePass": true或false,"baseIssues": [{"point": "基础问题点","suggestion": "修改建议"}],"extraScore": 0到100整数,"extraComment": "附加分点评（舒适度与细节）","continue": true或false,"continueReason": "是否值得继续整改及理由","summary": "总体简评"}\n评审规则：baseScore 只评基础达标情况——方案是否满足需求报告的核心要求、模块拆分是否合理、验收标准是否可验证、流程是否完整（不受附加分影响，基础未达标即使附加分满分也不能通过）；extraScore 评方案的舒适度与细节（流程优化、风险预案、可维护性等）；continue 综合判断是否值得继续整改——考虑方案的重要程度、基础分距达标差距与改进空间，改进空间不大时应尽早建议停止。';
        var scRes = null, scoreCallErr = '';
        try {
          scRes = await App.api.superStageCall([{ role:'system', content: scSys }, { role:'user', content: '《需求评价报告》：\n' + reqRes.content + '\n\n执行方案：\n' + planRes.content }], { model: 'deepseek-flash', json: true, effort: 'low', stageId: 'planScore', signal: ctrl.signal, applyMaxTokens: false, trace: asst.super.trace });
        } catch(e){ if (App.api.isUserAbort(e)) throw e; scoreCallErr = (e && e.message) || '评分调用失败'; }
        addUsage(scRes && scRes.usage);
        var pFloor = S.scoringFloor(effort, t);
        var p = S.parseScoreJson(scRes ? scRes.content : '', pFloor, 0.30);
        if (!p) p = { baseScore: 0, basePass: false, extraScore: 0, cont: true, score: 0, pass: false, reason: scoreCallErr || '（评分解析失败，按未通过处理）', issues: [] };
        planScores.push('第' + t + '次：基础分 ' + p.baseScore + ' / 附加分 ' + (p.extraScore || 0) + '（综合 ' + p.score + '，本轮下限 ' + pFloor + '）' + (p.pass ? '，通过' : '，未通过') + (p.reason ? '\n—— ' + p.reason : ''));
        setArtifact('planScores', planScores);
        if (p.score > bestPlan.score) bestPlan = { pj: pj, text: planPrevText, score: p.score, issues: p.issues || [], reason: p.reason || '' };
        setStage(3, 'done');
        if (p.pass || t > maxRetry) break;
        if (p.cont === false){ planScores.push('评审建议停止整改：' + (p.contReason || '改进空间不足')); break; }
        planIssues = (p.issues && p.issues.length) ? p.issues : [{ point: p.reason || '方案需改进', suggestion: '' }];
      }
      planJson = bestPlan.pj;
      planSummary = S.planSummaryText(planJson);
      asst.super.planTitle = (planJson && planJson.title) ? String(planJson.title).slice(0, 60) : '';
      asst.super.planJson = planJson;   // 持久化方案结构（断点恢复需要）
      // 初始化任务流程图（模块 → 整合 → 整体验收 → 输出）
      asst.super.flow = {
        nodes: planJson.modules.map(function(md){ return { name: md.name || '模块', status: 'pending', tries: 0 }; })
          .concat([ { name:'内容整合', status:'pending', tries:0 }, { name:'整体验收', status:'pending', tries:0 }, { name:'输出', status:'pending', tries:0 } ])
      };
      App.superUi.updateSuperUI(asst);
    }

    // ⑤ 深度检索（high 1 轮 / max 2 轮交叉验证）
    var search2Text = '';
    if (phaseDone(4)){
      search2Text = asst.super.artifacts.search2 || '';
    } else {
      setStage(4, 'running', 1);
      for (var r = 1; r <= deepRounds; r++){
        var s2Sys, s2User;
        if (r === 1){
          s2Sys = env + '\n\n你是信息检索助手。请联网搜索执行方案所需的详细信息，**优先查找相似案例与参考实现**，输出《资料汇编》：关键信息分条列出并注明来源标题。';
          s2User = '原始问题：\n' + S.userTextOf(userMsg) + '\n\n《需求评价报告》：\n' + reqRes.content + '\n\n执行方案：\n' + planSummary;
        } else {
          s2Sys = env + '\n\n请针对上一轮《资料汇编》中的关键事实做交叉验证：另找独立来源核对，指出哪些可信、哪些存疑，并补充来源。';
          s2User = '上一轮《资料汇编》：\n' + search2Text;
        }
        var s2Res = null;
        try {
          s2Res = await App.api.superStageCall([{ role:'system', content: s2Sys }, { role:'user', content: s2User }], { model: 'deepseek-flash', tools: consts.WEB_TOOL, effort: 'low', stageId: 'search2', signal: ctrl.signal, applyMaxTokens: false, trace: asst.super.trace });
          search2Text += (r > 1 ? '\n\n【第' + r + '轮 · 交叉验证】\n' : '') + s2Res.content;
          setArtifact('search2', search2Text);
          ctx.allSources = S.mergeSources(ctx.allSources, S.extractSources(s2Res));
          addUsage(s2Res.usage);
        } catch(e){
          if (App.api.isUserAbort(e)) throw e;
          search2Text += '\n\n【第' + r + '轮检索失败：' + e.message + '】';
          setArtifact('search2', search2Text);
        }
      }
      setStage(4, 'done');
    }

    // ⑥ 真实性核验
    var vRes;
    if (phaseDone(5)){
      vRes = { content: asst.super.artifacts.verify || '', usage: null };
    } else {
      setStage(5, 'running', 1);
      var vSys = env + '\n\n你是事实核查员。请基于《资料汇编》与来源列表核对关键事实的可靠性，剔除存疑或矛盾内容，输出《核验报告》：\n1. 可信要点\n2. 存疑项及处理建议\n3. 修正后的关键信息。';
      vRes = await App.api.superStageCall([{ role:'system', content: vSys }, { role:'user', content: '执行方案：\n' + planSummary + '\n\n《资料汇编》：\n' + search2Text + '\n\n来源列表：\n' + S.sourcesText(ctx.allSources.slice(0, 12)) }], { model: S.superStageModel('verify', hasImages), effort: 'low', stageId: 'verify', signal: ctrl.signal, applyMaxTokens: false, trace: asst.super.trace });
      setArtifact('verify', vRes.content); addUsage(vRes.usage); setStage(5, 'done');
    }

    // ⑦⑧ 逐模块制作-验收循环（整改式重做，通过后进入下一模块）
    var userMat = S.userMaterialText(userMsg);
    var relatedMat = C.truncText(search2Text + '\n\n来源列表：\n' + S.sourcesText(ctx.allSources.slice(0, 12)), 4000);
    // 恢复：已验收模块直接复用产物，从下一个未完成模块继续
    var modResults = Array.isArray(asst.super.artifacts.modules) ? asst.super.artifacts.modules : [];
    var handoffText = S.buildModuleHandoff(modResults);   // 结构化行为契约（省 token，防回退仍有效）
    for (var mi = modResults.length; mi < planJson.modules.length; mi++){
      var md = planJson.modules[mi];
      asst.super.flow.nodes[mi].status = 'running'; asst.super.flow.nodes[mi].tries = 1;
      App.superUi.updateSuperUI(asst);
      setStage(6, 'running', mi + 1);
      var bestMod = { content:'', score:-1, issues:[], reason:'' };
      var modPrev = '', modIssues = null;
      var modScores = [];
      var prevBase = -1, stallCount = 0;
      for (var mt = 1; mt <= maxRetry + 1; mt++){
        if (mt > 1){
          asst.super.flow.nodes[mi].status = 'retry'; asst.super.flow.nodes[mi].tries = mt;
          setStage(6, 'retry', mt);
        }
        var dSys = env + '\n\n你是模块制作专家。请完成当前模块的制作任务，只输出该模块的成品内容，不要输出其他模块的内容，不要解释过程。\n重要约束：1) 必须基于用户提供的原始材料进行制作，不得凭空假设；2) 不得破坏前序模块已通过验收的行为与参数（如物理手感、功能逻辑、视觉风格），只改动本模块负责的部分；3) 改动后自查是否引入新问题。';
        var dUser = '【用户原始材料（任务输入，请以此为准）】\n' + userMat
          + '\n\n《需求评价报告》：\n' + reqRes.content
          + '\n\n执行方案：\n' + planSummary
          + '\n\n《核验报告》：\n' + vRes.content
          + (handoffText ? '\n\n' + handoffText : '')
          + '\n\n【当前模块】\n名称：' + (md.name || '')
          + '\n目标：' + (md.goal || '')
          + '\n内容要点：' + (md.points || '')
          + '\n验收标准：' + (md.accept || '')
          + (modPrev ? '\n\n' + S.revisionPack(modPrev, modIssues, relatedMat) : '');
        var dMsgs = [{ role:'system', content: dSys }, { role:'user', content: dUser }];
        if (hasImages && mi === 0) dMsgs.push({ role:'user', content: S.userContentBlocks(userMsg, true) });
        var dRes = await App.api.superStageCall(dMsgs, { model: S.superStageModel('draft', hasImages), effort: effort, stageId: 'draft', signal: ctrl.signal, applyMaxTokens: false, trace: asst.super.trace });
        modPrev = dRes.content; addUsage(dRes.usage);
        setStage(6, 'done');
        setStage(7, 'running', mt);
        var imp = (typeof md.importance === 'number') ? md.importance : 1;
        var cSys = env + '\n\n你是模块评审员。对照该模块的验收标准评审模块产出，输出 JSON 对象：\n{"baseScore": 0到100整数,"basePass": true或false,"baseIssues": [{"point": "基础问题点","suggestion": "修改建议"}],"extraScore": 0到100整数,"extraComment": "附加分点评（舒适度与细节）","continue": true或false,"continueReason": "是否值得继续整改及理由","summary": "总体简评"}\n评审规则：该模块重要程度为 ' + imp + '（1=核心/2=一般/3=次要）。baseScore 只评基础达标情况——是否满足模块目标与验收标准、内容准确（不受附加分影响，基础未达标即使附加分满分也不能通过）；同时检查是否相对用户原始材料或前序模块引入了回退（如原功能被破坏、参数被改坏），有回退必须列为基础问题。extraScore 评舒适度与细节（健壮性、边界处理、排版、可维护性等）。continue 综合判断是否值得继续整改——重要程度越高越值得继续，基础分距达标差距大且有明确改进方向时继续，改进空间不大或已基本完善时尽早建议停止。';
        var modSmoke = App.smoke.isFullHtml(dRes.content) ? await App.smoke.runHtmlSmoke(dRes.content) : null;
        var cRes = null, cScoreErr = '';
        try {
          cRes = await App.api.superStageCall([{ role:'system', content: cSys }, { role:'user', content: '【模块】\n' + (md.name || '') + '\n目标：' + (md.goal || '') + '\n验收标准：' + (md.accept || '') + '\n\n' + (handoffText ? handoffText + '\n\n' : '') + '【模块产出】\n' + dRes.content + '\n\n' + App.smoke.smokeReportText(modSmoke) }], { model: 'deepseek-flash', json: true, effort: 'low', stageId: 'score', signal: ctrl.signal, applyMaxTokens: false, trace: asst.super.trace });
        } catch(e){ if (App.api.isUserAbort(e)) throw e; cScoreErr = (e && e.message) || '评分调用失败'; }
        addUsage(cRes && cRes.usage);
        var cFloor = S.scoringFloor(effort, mt);
        var cp = S.parseScoreJson(cRes ? cRes.content : '', cFloor, S.extraWeight(imp));
        if (!cp) cp = { baseScore: 0, basePass: false, extraScore: 0, cont: true, score: 0, pass: false, reason: cScoreErr || '（评分解析失败，按未通过处理）', issues: [] };
        modScores.push('第' + mt + '次：基础分 ' + cp.baseScore + ' / 附加分 ' + (cp.extraScore || 0) + '（综合 ' + cp.score + '，本轮下限 ' + cFloor + '）' + (cp.pass ? '，通过' : '，未通过') + (cp.reason ? '\n—— ' + cp.reason : ''));
        if (cp.score > bestMod.score) bestMod = { content: dRes.content, score: cp.score, issues: cp.issues || [], reason: cp.reason || '', baseScore: cp.baseScore, extraScore: cp.extraScore, pass: cp.pass };
        setStage(7, 'done');
        if (cp.pass || mt > maxRetry) break;
        if (cp.cont === false){ modScores.push('评审建议停止整改：' + (cp.contReason || '改进空间不足')); break; }
        if (typeof cp.baseScore === 'number'){
          if (cp.baseScore <= prevBase){ stallCount++; } else { stallCount = 0; }
          prevBase = cp.baseScore;
        }
        if (stallCount >= 2){ modScores.push('连续 2 轮基础分无提升，停止整改（接受当前最优版）'); break; }
        modIssues = (cp.issues && cp.issues.length) ? cp.issues : [{ point: cp.reason || '需改进', suggestion: '' }];
      }
      var modPassed = bestMod.pass === true;
      asst.super.flow.nodes[mi].status = modPassed ? 'done' : 'warn';
      modResults.push({ name: md.name || ('模块' + (mi+1)), goal: md.goal || '', accept: md.accept || '', content: bestMod.content, score: bestMod.score, baseScore: bestMod.baseScore || 0, extraScore: bestMod.extraScore || 0, scores: modScores, passed: modPassed });
      setArtifact('modules', modResults);
      handoffText = S.buildModuleHandoff(modResults);
      App.superUi.updateSuperUI(asst);
    }

    // ⑨ 内容整合 + ⑩ 整体验收（整改式重做，取最优）
    var integIdx = planJson.modules.length;
    var bestInteg = { content:'', score:-1, issues:[], reason:'' };
    var integPrev = '', integIssues = null;
    var finalScores = [];
    var prevBase2 = -1, stallCount2 = 0;
    var modsText = modResults.map(function(r){ return '【' + r.name + '】\n' + r.content; }).join('\n\n');
    var integDone = phaseDone(8) && phaseDone(9) && !!asst.super.artifacts.integration;
    if (!integDone){
      for (var it = 1; it <= maxRetry + 1; it++){
        if (it === 1){
          asst.super.flow.nodes[integIdx].status = 'running'; asst.super.flow.nodes[integIdx].tries = 1;
          setStage(8, 'running', 1);
        } else {
          asst.super.flow.nodes[integIdx].status = 'retry'; asst.super.flow.nodes[integIdx].tries = it;
          setStage(8, 'retry', it);
        }
        var itSys = env + '\n\n你是内容整合专家。请把各模块的产出整合为一份完整成品：统一格式与风格、补充模块间过渡、消除重复与冲突，达到整合验收标准。\n重要约束：1) 对照用户原始材料检查整体行为是否正确（如核心功能、关键参数不应被改坏）；2) 发现模块间冲突、参数不一致或遗留 bug 时，先修复再整合；3) 不得破坏各模块已通过验收的部分。直接输出整合后的完整成品。';
        var itUser = '【用户原始材料（任务输入，供对照检查）】\n' + userMat + '\n\n《需求评价报告》：\n' + reqRes.content + '\n\n执行方案：\n' + planSummary
          + '\n\n整合验收标准：\n' + ((planJson.integration && planJson.integration.accept) || '内容完整、格式统一')
          + '\n\n各模块产出：\n' + modsText
          + (integPrev ? '\n\n' + S.revisionPack(integPrev, integIssues, null) : '');
        var integRes = await App.api.superStageCall([{ role:'system', content: itSys }, { role:'user', content: itUser }], { model: S.superStageModel('integrate', hasImages), effort: effort, stageId: 'integrate', signal: ctrl.signal, applyMaxTokens: false, trace: asst.super.trace });
        integPrev = integRes.content; addUsage(integRes.usage);
        setStage(8, 'done');
        setStage(9, 'running', it);
        asst.super.flow.nodes[integIdx + 1].status = 'running'; asst.super.flow.nodes[integIdx + 1].tries = it;
        var fcSys = env + '\n\n你是整体验收评审员。对照《需求评价报告》与整体验收标准评审整合成品，输出 JSON 对象：\n{"baseScore": 0到100整数,"basePass": true或false,"baseIssues": [{"point": "基础问题点","suggestion": "修改建议"}],"extraScore": 0到100整数,"extraComment": "附加分点评（舒适度与细节）","continue": true或false,"continueReason": "是否值得继续整改及理由","summary": "总体简评"}\n评审规则：baseScore 只评基础达标情况——内容完整准确、各模块衔接自然、达到整体验收标准（不受附加分影响，基础未达标即使附加分满分也不能通过）；同时对照用户原始材料检查核心行为是否被改坏（如关键参数、核心功能回退），有回退必须列为基础问题。extraScore 评舒适度与细节。continue 综合判断是否值得继续整改——考虑整体成品的重要程度、距达标差距与改进空间，改进空间不大时尽早建议停止。';
        var integSmoke = App.smoke.isFullHtml(integRes.content) ? await App.smoke.runHtmlSmoke(integRes.content) : null;
        setArtifact('smoke', App.smoke.smokeReportText(integSmoke));
        var fcRes = null, fcErr = '';
        try {
          fcRes = await App.api.superStageCall([{ role:'system', content: fcSys }, { role:'user', content: '《需求评价报告》：\n' + reqRes.content + '\n\n整体验收标准：\n' + ((planJson.final_check && planJson.final_check.accept) || '') + '\n\n【用户原始材料前 20000 字符】（用于检查回退）\n' + C.truncText(userMat, 20000) + '\n\n整合成品：\n' + integRes.content + '\n\n' + App.smoke.smokeReportText(integSmoke) }], { model: 'deepseek-flash', json: true, effort: 'low', stageId: 'finalCheck', signal: ctrl.signal, applyMaxTokens: false, trace: asst.super.trace });
        } catch(e){ if (App.api.isUserAbort(e)) throw e; fcErr = (e && e.message) || '评分调用失败'; }
        addUsage(fcRes && fcRes.usage);
        var fFloor = S.scoringFloor(effort, it);
        var fp = S.parseScoreJson(fcRes ? fcRes.content : '', fFloor, S.extraWeight(1));   // 整体验收视为核心（importance=1）
        if (!fp) fp = { baseScore: 0, basePass: false, extraScore: 0, cont: true, score: 0, pass: false, reason: fcErr || '（评分解析失败，按未通过处理）', issues: [] };
        finalScores.push('第' + it + '次：基础分 ' + fp.baseScore + ' / 附加分 ' + (fp.extraScore || 0) + '（综合 ' + fp.score + '，本轮下限 ' + fFloor + '）' + (fp.pass ? '，通过' : '，未通过') + (fp.reason ? '\n—— ' + fp.reason : ''));
        if (fp.score > bestInteg.score) bestInteg = { content: integRes.content, score: fp.score, issues: fp.issues || [], reason: fp.reason || '', pass: fp.pass };
        setStage(9, 'done');
        asst.super.flow.nodes[integIdx + 1].status = 'pending';
        if (fp.pass || it > maxRetry) break;
        if (fp.cont === false){ finalScores.push('评审建议停止整改：' + (fp.contReason || '改进空间不足')); break; }
        if (typeof fp.baseScore === 'number'){
          if (fp.baseScore <= prevBase2){ stallCount2++; } else { stallCount2 = 0; }
          prevBase2 = fp.baseScore;
        }
        if (stallCount2 >= 2){ finalScores.push('连续 2 轮基础分无提升，停止整改（接受当前最优版）'); break; }
        integIssues = (fp.issues && fp.issues.length) ? fp.issues : [{ point: fp.reason || '需改进', suggestion: '' }];
      }
    } else {
      bestInteg = { content: asst.super.artifacts.integration, score: -1, issues: [], reason: '' };
      finalScores = Array.isArray(asst.super.artifacts.finalScores) ? asst.super.artifacts.finalScores : [];
    }
    var integPassed = integDone ? (asst.super.flow.nodes[integIdx].status === 'done') : (bestInteg.pass === true);
    asst.super.flow.nodes[integIdx].status = integPassed ? 'done' : 'warn';
    asst.super.flow.nodes[integIdx + 1].status = integPassed ? 'done' : 'warn';
    setArtifact('integration', bestInteg.content);
    setArtifact('finalScores', finalScores);
    App.superUi.updateSuperUI(asst);

    // ⑪ 输出排版（流式输出最终结果）
    setStage(10, 'running', 1);
    asst.super.flow.nodes[integIdx + 2].status = 'running'; asst.super.flow.nodes[integIdx + 2].tries = 1;
    App.superUi.updateSuperUI(asst);
    var iSys = env + '\n\n你是输出编辑。请把整合成品排版为最终回答：内容以整合成品为准，按《需求评价报告》检查完整性，用清晰的 Markdown 排版；成品末尾如有参考来源，请保留为"参考来源"列表。\n'
      + (function(){
          var mt = parseInt(state.settings.maxTokens, 10);
          return mt > 0 ? '【输出长度要求】本次回答请控制在 ' + mt + ' token 以内；优先输出完整核心内容与结论，细节、示例、格式可酌情省略。\n' : '';
        })()
      + '\n输出格式要求（必须遵守）：\n1. 使用多级标题与分点组织内容，层级清晰，禁止大段连续文字；\n2. 段落之间空行分隔，关键信息优先用列表或表格；\n3. 代码块必须注明语言；\n4. 公式按《数学公式排版规范》书写；\n5. 参考来源逐条换行列出（每条一行：序号 + 标题 + 链接），不要把网页中的表格或样式标签粘进正文；\n6. 输出前自查一遍：确认所有标题、列表、表格、代码块、公式均可正常渲染，无错乱标记。\n直接输出最终回答正文。';
    var iMsgs = [{ role:'system', content: iSys }, { role:'user', content: '《需求评价报告》：\n' + reqRes.content + '\n\n执行方案：\n' + planSummary + '\n\n整合成品：\n' + bestInteg.content + '\n\n来源列表：\n' + S.sourcesText(ctx.allSources.slice(0, 12)) }];
    if (hasImages) iMsgs.push({ role:'user', content: S.userContentBlocks(userMsg, true) });
    var iBody = {
      model: S.superStageModel('output', hasImages),
      messages: iMsgs,
      stream: true,
      thinking: { type: 'enabled' },
      reasoning_effort: effort
    };
    var maxTok = parseInt(state.settings.maxTokens, 10);
    if (maxTok > 0) iBody.max_tokens = maxTok;   // 最终回答：应用用户设置的单次思考上限
    var outT0 = Date.now();
    var resp9 = await fetch(consts.API_BASE + '/chat/completions', {
      method:'POST',
      headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer ' + state.settings.apiKey },
      body: JSON.stringify(iBody),
      signal: ctrl.signal
    });
    if (!resp9.ok){
      var errJson9 = null;
      try { errJson9 = await resp9.json(); } catch(e){}
      asst.super.trace.push({ t: outT0, stage: 'output', model: iBody.model, effort: effort, usage: null, ms: Date.now() - outT0, ok: false, note: App.api.apiErrorMessage(resp9.status, errJson9) });
      throw new Error(App.api.apiErrorMessage(resp9.status, errJson9));
    }
    var outReason = await App.api.consumeStream(resp9, asst);
    asst.super.trace.push({ t: outT0, stage: 'output', model: iBody.model, effort: effort, usage: asst.usage, ms: Date.now() - outT0, ok: true, note: (outReason === 'loop' || outReason === 'stall') ? (outReason === 'loop' ? '循环截断' : '停滞截断') : '' });
    if (App.api.shouldContinue(asst, outReason)){
      // 最终回答的思考被截断：换 Flash 关思考，基于已有思考直接输出结果
      asst._continued = true;
      try {
        App.ui.toast('思考达到上限，已自动换用 Flash 直接生成结果');
        var cont = await App.api.continueTruncated(iMsgs, asst.reasoning, ctrl.signal, asst.super.trace);
        var contText = String(cont.content || '').trim();
        asst.content = contText ? (contText + '\n\n> （思考达到上限，已由 Flash 基于思考直接生成结果）') : '> （思考达到上限，续写失败，请调高上限后重试）';
        addUsage(cont.usage);
      } catch(e){
        if (App.api.isUserAbort(e)) throw e;
        asst.content = '> （思考达到上限，续写失败，请调高上限后重试）';
      }
    } else if (outReason === 'loop' || outReason === 'stall'){
      asst.content += '\n\n> （检测到' + (outReason === 'loop' ? '无意义重复输出' : '响应停滞') + '，已保留已生成内容并提前停止）';
    }
    setStage(10, 'done');
    asst.super.flow.nodes[integIdx + 2].status = 'done';

    asst.status = 'done';
    asst.sources = ctx.allSources.slice(0, 10).map(function(s){ return { url: s.url, title: s.title }; });
    asst.usage = ctx.totalUsage;
    asst.super.totalMs = Date.now() - (asst.super.startedAt || Date.now());
    App.superUi.updateSuperUI(asst);
  } catch(e){
    var userStop = App.api.isUserAbort(e);
    var cur = asst.super.stages;
    for (var i=0;i<cur.length;i++){
      if (cur[i].status === 'running' || cur[i].status === 'retry') cur[i].status = userStop ? 'stopped' : 'error';
    }
    var fNodes = (asst.super.flow && asst.super.flow.nodes) || [];
    for (var fi=0;fi<fNodes.length;fi++){
      if (fNodes[fi].status === 'running' || fNodes[fi].status === 'retry') fNodes[fi].status = userStop ? 'stopped' : 'error';
    }
    App.storage.saveConvs();
    App.superUi.updateSuperUI(asst);
    throw e;
  }
};
})();
