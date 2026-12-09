/* super-ui.js —— 超级思考消息渲染（阶段芯片/流程图/折叠面板/消息体）
 * 依赖：core、super-pipeline；运行时使用 md.renderMarkdown、ui.msgActions
 */
'use strict';
(function(){
var App = window.App;
var C = App.core;
var U = App.superUi = {};
var state = C.state;

U.currentRunningIdx = function(stages){
  for (var i=0;i<stages.length;i++){
    if (stages[i].status === 'running' || stages[i].status === 'retry') return i;
  }
  return -1;
};
U.superChipsHTML = function(m){
  var sts = (m.super && m.super.stages) || [];
  return sts.map(function(s, i){
    var ic;
    if (s.status === 'done') ic = '✓';
    else if (s.status === 'running') ic = '<span class="sp-spin"></span>';
    else if (s.status === 'retry') ic = '↻';
    else if (s.status === 'stopped') ic = '■';
    else if (s.status === 'error') ic = '!';
    else ic = '·';
    var extra = (s.status === 'retry' && s.tries > 1) ? ' 第' + s.tries + '次' : '';
    return '<span class="sp-chip ' + s.status + '"><i class="sp-ico">' + ic + '</i>' + C.escapeHtml(s.name) + extra + '<b class="sp-m">' + C.escapeHtml(s.model === 'deepseek-v4-pro' ? 'pro' : (s.model || 'flash')) + '</b></span>';
  }).join('');
};
U.superArtifactsHTML = function(m){
  var a = (m.super && m.super.artifacts) || {};
  var sts = (m.super && m.super.stages) || [];
  var defs = [
    ['req', '需求评价报告', a.req],
    ['search1', '初步检索摘要', a.search1],
    ['plan', '执行方案（最佳）', a.plan],
    ['planScores', '方案评审记录', Array.isArray(a.planScores) && a.planScores.length ? a.planScores.join('\n\n') : ''],
    ['search2', '资料汇编', a.search2],
    ['verify', '真实性核验报告', a.verify]
  ];
  var mods = Array.isArray(a.modules) ? a.modules : [];
  for (var mi2 = 0; mi2 < mods.length; mi2++){
    var r = mods[mi2];
    var rec = Array.isArray(r.scores) && r.scores.length ? r.scores.join('\n\n') : '';
    var scoreTxt = (typeof r.baseScore === 'number') ? ('基础分 ' + r.baseScore + ' · 附加分 ' + (r.extraScore || 0) + ' · 综合 ' + r.score) : ('得分 ' + r.score);
    defs.push(['mod_' + mi2, r.name + '（' + scoreTxt + (r.passed ? '，通过）' : '，未达标）'), (r.content || '') + (rec ? '\n\n【评审记录】\n' + rec : '')]);
  }
  defs.push(['integration', '整合成品（最佳）', a.integration]);
  defs.push(['smoke', '沙箱执行报告', a.smoke]);
  defs.push(['finalScores', '整体验收记录', Array.isArray(a.finalScores) && a.finalScores.length ? a.finalScores.join('\n\n') : '']);
  var curIdx = m.status === 'streaming' ? U.currentRunningIdx(sts) : -1;
  var out = [];
  for (var i=0;i<defs.length;i++){
    var title = defs[i][1], content = defs[i][2];
    if (!content) continue;
    var key = defs[i][0];
    var isLastMod = key === 'mod_' + (mods.length - 1);
    var open = curIdx >= 0 && (
      (key === 'req' && curIdx === 0) || (key === 'search1' && curIdx === 1) || (key === 'plan' && curIdx === 2) || (key === 'planScores' && curIdx === 3)
      || (key === 'search2' && curIdx === 4) || (key === 'verify' && curIdx === 5)
      || (isLastMod && (curIdx === 6 || curIdx === 7))
      || (key === 'integration' && curIdx === 8) || (key === 'finalScores' && curIdx === 9)
    );
    out.push('<div class="sp-art' + (open ? ' open' : '') + '"><button class="sp-art-head" type="button"><span>' + C.escapeHtml(title) + '</span><svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M3 6l5 5 5-5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button><div class="sp-art-body">' + C.escapeHtml(String(content)) + '</div></div>');
  }
  return out.join('');
};
U.updateSuperUI = function(m){
  var el = state.liveEls[m.id];
  if (!el) return;
  if (el.headEl) el.headEl.innerHTML = U.superHeadHTML(m);
  if (el.stepsEl) el.stepsEl.innerHTML = U.superChipsHTML(m);
  var fh = App.super.flowHTML(m);
  if (el.flowEl){
    el.flowEl.innerHTML = fh;
  } else if (fh && el.stepsEl && el.stepsEl.parentNode){
    el.stepsEl.insertAdjacentHTML('afterend', fh);
    el.flowEl = el.stepsEl.parentNode.querySelector('.sp-flow');
  }
  if (el.artsEl) el.artsEl.innerHTML = U.superArtifactsHTML(m);
  if (App.ui.nearBottom()) App.ui.scrollToBottom(false);
};
U.superHeadHTML = function(m){
  if (m.status === 'streaming'){
    var rs = m.super && m.super.research;
    if (rs && rs.phase !== 'done' && !(rs.answers && rs.answers.length)) return '<span class="sdot run"></span>正在了解需求（回答弹窗问题或跳过）';
    return '<span class="sdot run"></span>超级思考流水线运行中（约 1~3 分钟）';
  }
  if (m.super && m.super.stopSummary){
    var first = String(m.super.stopSummary).split('\n')[0];
    return '<span class="sdot stop"></span>' + C.escapeHtml(first);
  }
  return '<span class="sdot"></span>流水线完成';
};
U.superMessageHTML = function(m, name){
  var sp = m.super || {};
  var hasBox = !!(sp.stopSummary || (sp.stages && sp.stages.length) || (sp.artifacts && Object.keys(sp.artifacts).length) || (sp.flow && sp.flow.nodes && sp.flow.nodes.length));
  if (!hasBox){
    // 无过程数据（如从 Markdown 导入的超级思考消息）：按普通消息渲染
    var fh = '<div class="msg assistant" data-id="' + m.id + '">'
      + '<div class="msg-avatar"><svg width="15" height="15" viewBox="0 0 16 16" fill="none"><path d="M8 2l6 3.5v5L8 14 2 10.5v-5L8 2z" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg></div>'
      + '<div class="msg-body">'
      + '<div class="msg-name">' + name + '<span class="m-model">' + C.escapeHtml((m.model || '超级思考') + (m._continued ? ' → Flash 续写' : '')) + '</span></div>';
    if (m.status === 'error' && !m.content){
      fh += '<div class="msg-error"><b>出错了</b>' + C.escapeHtml(m.error || '未知错误') + '</div>';
    } else if (m.content){
      fh += '<div class="msg-content md">' + App.md.renderMarkdown(m.content) + '</div>';
    } else if (m.status === 'streaming'){
      fh += '<div class="msg-content"><span class="typing"><i></i><i></i><i></i></span></div>';
    }
    if (m.status !== 'streaming') fh += App.ui.msgActions(m);
    fh += '</div></div>';
    return fh;
  }
  var h = '<div class="msg assistant' + (m.super && m.super.stopSummary ? ' has-stop' : '') + '" data-id="' + m.id + '">'
    + '<div class="msg-avatar"><svg width="15" height="15" viewBox="0 0 16 16" fill="none"><path d="M8 2l6 3.5v5L8 14 2 10.5v-5L8 2z" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg></div>'
    + '<div class="msg-body">'
    + '<div class="msg-name">' + name + '<span class="m-model">' + C.escapeHtml((m.model || '超级思考') + (m._continued ? ' → Flash 续写' : '')) + '</span></div>'
    + '<div class="super-box">'
    + '<div class="super-head">' + U.superHeadHTML(m) + '</div>'
    + '<div class="super-steps">' + U.superChipsHTML(m) + '</div>'
    + (m.super && m.super.flow && m.super.flow.nodes.length ? App.super.flowHTML(m) : '')
    + (m.super && m.super.stopSummary ? '<div class="super-stop">' + C.escapeHtml(m.super.stopSummary) + '</div>' : '')
    + '<div class="super-arts">' + U.superArtifactsHTML(m) + '</div>'
    + '</div>';
  if (m.status === 'error' && !m.content){
    h += '<div class="msg-error"><b>出错了</b>' + C.escapeHtml(m.error || '未知错误') + '</div>';
  } else if (m.content){
    h += '<div class="msg-content md">' + App.md.renderMarkdown(m.content) + '</div>';
  } else if (m.status === 'streaming'){
    h += '<div class="msg-content"><span class="typing"><i></i><i></i><i></i></span></div>';
  }
  if (m.status === 'done' && m.sources && m.sources.length){
    h += '<div class="sources"><div class="sources-title">参考来源</div>'
      + m.sources.map(function(s, idx){
          return '<a href="' + C.escapeHtml(s.url) + '" target="_blank" rel="noopener noreferrer"><span class="s-idx">' + (idx+1) + '.</span><span class="s-t">' + C.escapeHtml(s.title) + '</span></a>';
        }).join('')
      + '</div>';
  }
  if (m.usage){
    var u = m.usage;
    var parts = ['输入 ' + u.prompt_tokens];
    if (u.completion_tokens_details && u.completion_tokens_details.reasoning_tokens) parts.push('思考 ' + u.completion_tokens_details.reasoning_tokens);
    parts.push('输出 ' + u.completion_tokens);
    if (typeof u.prompt_cache_hit_tokens === 'number' && u.prompt_cache_hit_tokens > 0) parts.push('缓存命中 ' + u.prompt_cache_hit_tokens);
    h += '<div class="usage-line">' + parts.join(' · ') + ' tokens（全程合计）</div>';
  }
  h += '</div>';
  if (m.status !== 'streaming') h += App.ui.msgActions(m);
  h += '</div>';
  return h;
};
})();
