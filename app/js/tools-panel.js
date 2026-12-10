/* tools-panel.js —— 工具箱面板：可扩展工具注册 + 右侧滑出面板容器
 * 依赖：core（App.tools 注册表）、context、storage；工具页渲染在此模块。
 * 新工具接入：App.tools.register({ id, name, render(container) }) 即可挂入面板。
 */
'use strict';
(function(){
var App = window.App;
var C = App.core;
var P = App.toolsPanel = {};
var consts = C.consts;

/* ---------- 面板框架 ---------- */
P.current = null;
// 打开面板（不传 id 打开当前或第一个工具）
P.open = function(id){
  if (!id) id = P.current;
  if (!id) id = Object.keys(App.tools.registry)[0];
  if (!App.tools.registry[id]) return;
  P.current = id;
  P.render();
  var mask = C.$('tools-mask');
  if (mask) mask.classList.add('show');
};
P.close = function(){
  var mask = C.$('tools-mask');
  if (mask) mask.classList.remove('show');
};
P.isOpen = function(){
  var mask = C.$('tools-mask');
  return !!(mask && mask.classList.contains('show'));
};
// 重渲染当前工具页（数据变化后刷新）
P.refresh = function(){
  if (P.current) P.render();
};
P.render = function(){
  var tabs = C.$('tools-tabs'), body = C.$('tools-body');
  if (!tabs || !body) return;
  var ids = Object.keys(App.tools.registry);
  var html = '';
  for (var i = 0; i < ids.length; i++){
    var def = App.tools.registry[ids[i]];
    html += '<button class="tools-tab' + (ids[i] === P.current ? ' on' : '') + '" data-tool="' + ids[i] + '">'
          + C.escapeHtml(def.name || ids[i]) + '</button>';
  }
  tabs.innerHTML = html;
  body.innerHTML = '';
  var cur = App.tools.registry[P.current];
  if (cur && cur.render) cur.render(body);
};

/* ---------- 面板事件（委托，绑定一次） ---------- */
P.bind = function(){
  var tabs = C.$('tools-tabs');
  if (tabs) tabs.addEventListener('click', function(e){
    var t = e.target.closest('.tools-tab');
    if (t && t.getAttribute('data-tool')) P.open(t.getAttribute('data-tool'));
  });
  var body = C.$('tools-body');
  if (body) body.addEventListener('click', function(e){
    // 手动折叠选中的同层区块
    if (e.target.closest('[data-fold]')){
      P.foldSelected();
      return;
    }
    // 勾选框只负责选择，不同时触发展开/收起
    if (e.target.closest('.acp-block-check')) return;
    // 区块展开/收起（点击头部）
    var head = e.target.closest('.acp-block-head');
    if (head){
      var item = e.target.closest('.acp-block');
      if (item) item.classList.toggle('open');
      return;
    }
    // 查看原文（decompress）
    var orig = e.target.closest('[data-orig]');
    if (orig){
      var conv = App.storage.currentConv();
      var res = conv ? App.ctx.blockMessages(conv, orig.getAttribute('data-orig')) : null;
      if (res && res.messages.length){
        var d = orig.parentElement.querySelector('.acp-orig-body');
        if (d){
          d.innerHTML = '<pre>' + C.escapeHtml(res.messages.map(function(m){
            return (m.role === 'user' ? '用户' : 'AI') + '：' + m.content;
          }).join('\n\n')) + '</pre>';
          d.style.display = d.style.display === 'block' ? 'none' : 'block';
        }
      }
      return;
    }
    // tier≥2 下钻：展开来源块
    var src = e.target.closest('[data-src]');
    if (src){
      var d2 = src.parentElement.querySelector('.acp-src-body');
      if (d2) d2.style.display = d2.style.display === 'block' ? 'none' : 'block';
      return;
    }
    // 手动压缩选中段
    if (e.target.closest('[data-compress]')){
      P.compressSelected();
      return;
    }
  });
  // 搜索框：body 委托（render 会重建 innerHTML，直接绑定会丢失）
  if (body) body.addEventListener('input', function(e){
    if (e.target && e.target.id === 'tools-search') P.renderBlockList();
  });
  var mask = C.$('tools-mask');
  if (mask) mask.addEventListener('click', function(e){ if (e.target === mask) P.close(); });
};

/* ---------- 工具：上下文压缩（id:'context'） ---------- */
App.tools.register({
  id: 'context',
  name: '上下文压缩',
  render: function(container){
    var conv = App.storage.currentConv();
    if (!conv){
      container.innerHTML = '<div class="tools-empty">当前没有对话</div>';
      return;
    }
    var info = App.ctx.inspect(conv);
    var lvName = { low:'低（4 轮）', mid:'中（8 轮）', high:'高（16 轮）' }[info.level] || info.level;
    var html = '<div class="acp-status">'
      + '<div class="acp-line"><b>保护区</b>：保留最近 ' + info.rounds + ' 轮（' + lvName + '）· 首条消息永不被压缩</div>'
      + '<div class="acp-line"><b>注入量</b>：约 ' + info.stats.injectTokens + ' / ' + info.stats.safeTokens + ' tokens（窗口 ' + info.stats.injectTokens + ' → 含块摘要）</div>'
      + '<div class="acp-usage-bar"><div class="acp-usage-fill" style="width:' + Math.round(info.stats.usage * 100) + '%"></div></div>'
      + '<div class="acp-line">区块：T1 ×' + info.stats.t1 + ' · T2 ×' + info.stats.t2 + ' · T3 ×' + info.stats.t3
      + '｜已压缩原文约 ' + info.stats.coveredTokens + ' tokens，驻留摘要 ' + info.stats.blockTokens + ' tokens（节省 ' + info.stats.savedPct + '%）</div>'
      + '<div class="acp-line">自动压缩：' + (info.autoCompress ? '开启（增量达 ' + consts.CTX_GROWTH_GATE + ' token 自动折叠）' : '关闭') + '｜待压缩增量：约 ' + info.pendingTokens + ' tokens</div>'
      + '</div>';
    // 候选范围
    html += '<div class="acp-cand-title">可压缩范围（候选）</div>';
    if (info.candidates.length){
      html += '<div class="acp-cand">';
      info.candidates.forEach(function(s, i){
        var rng = s.rounds ? '第 ' + s.rounds.from + (s.rounds.to > s.rounds.from ? '~' + s.rounds.to : '') + ' 轮' : '消息段';
        html += '<label class="acp-cand-item"><input type="checkbox" class="acp-cand-check" data-seg="' + i + '" checked>'
          + '<span>' + rng + ' · 约 ' + s.estTokens + ' tok · ' + s.msgs.length + ' 条消息</span></label>';
      });
      html += '<div class="acp-cand-foot"><button class="btn primary acp-compress-btn" data-compress>压缩选中段</button></div>';
      html += '</div>';
    } else {
      html += '<div class="acp-line">暂无未压缩的窗口外消息。</div>';
    }
    // 搜索 + 块间折叠 + 区块清单
    html += '<input id="tools-search" class="acp-search-input" placeholder="搜索区块摘要…">';
    if (info.blocks.length >= 2){
      html += '<div class="acp-block-actions"><button class="acp-mini-btn" data-fold>折叠选中块</button><span>选择同一层级的至少 2 个块</span></div>';
    }
    html += '<div id="acp-list">' + P.blockListHtml(conv, '') + '</div>';
    container.innerHTML = html;
  }
});
P.blockListHtml = function(conv, q){
  var blocks = App.ctx.searchBlocks(conv, q);
  if (!blocks.length) return '<div class="tools-empty">暂无压缩区块</div>';
  var names = { 1:'区块清单（T1 · 直接折叠对话）', 2:'区块清单（T2 · 摘要的摘要）', 3:'区块清单（T3 · 更高层摘要）' };
  var html = '', lastTier = 0;
  for (var i = 0; i < blocks.length; i++){
    var b = blocks[i];
    var sourceBlocks = Array.isArray(b.sourceBlocks) ? b.sourceBlocks : [];
    if (!sourceBlocks.length && b.directBlockIds && b.directBlockIds.length){
      sourceBlocks = conv.ctxMemory.blocks.filter(function(x){ return b.directBlockIds.indexOf(x.blockId) >= 0; });
    }
    if (b.tier !== lastTier){
      html += '<div class="acp-tier-title">' + names[b.tier] + '（' + blocks.filter(function(x){ return x.tier === b.tier; }).length + '）</div>';
      lastTier = b.tier;
    }
    var rng = App.ctx.blockRounds(conv, b);
    var rngTxt = rng ? '第 ' + rng.from + (rng.to > rng.from ? '~' + rng.to : '') + ' 轮' : '';
    html += '<div class="acp-block" data-block="' + b.blockId + '">'
      + '<div class="acp-block-head">'
      + '<input type="checkbox" class="acp-block-check" data-block-check="' + b.blockId + '" title="选择用于折叠"' + (b.tier >= 3 ? ' disabled' : '') + '>'
      + '<span class="acp-block-id">' + b.blockId + '</span>'
      + '<span class="acp-block-topic">' + C.escapeHtml(b.topic || '（无主题）') + '</span>'
      + '<span class="acp-block-range">' + rngTxt + '</span>'
      + '</div>'
      + '<div class="acp-block-body">'
      + '<div class="acp-block-sum">' + C.escapeHtml(b.summary) + '</div>'
      + '<div class="acp-block-ops">';
    if (b.effectiveMessageIds && b.effectiveMessageIds.length){
      html += '<button class="acp-mini-btn" data-orig="' + b.blockId + '">查看原文</button>';
    }
    if (sourceBlocks.length){
      html += '<button class="acp-mini-btn" data-src="' + b.blockId + '">来源块（' + sourceBlocks.length + '）</button>';
    }
    html += '</div>';
    if (sourceBlocks.length){
      html += '<div class="acp-src-body">' + sourceBlocks.map(function(sb){
        return '<div class="acp-src-item"><b>' + sb.blockId + '</b> ' + C.escapeHtml(sb.topic || '') + '<div class="acp-src-sum">' + C.escapeHtml(sb.summary) + '</div></div>';
      }).join('') + '</div>';
    }
    if (b.effectiveMessageIds && b.effectiveMessageIds.length){
      html += '<div class="acp-orig-body"></div>';
    }
    html += '</div></div>';
  }
  return html;
};
P.renderBlockList = function(){
  var list = C.$('acp-list'), search = C.$('tools-search');
  if (!list || !search) return;
  var conv = App.storage.currentConv();
  if (!conv){ list.innerHTML = '<div class="tools-empty">当前没有对话</div>'; return; }
  list.innerHTML = P.blockListHtml(conv, search.value);
};
// 手动压缩：收集勾选候选段 → compressRanges → 刷新面板与角标
P.compressSelected = async function(){
  var conv = App.storage.currentConv();
  if (!conv){ return; }
  var info = App.ctx.inspect(conv);
  var checks = document.querySelectorAll('.acp-cand-check');
  var ranges = [];
  for (var i = 0; i < checks.length; i++){
    if (checks[i].checked && info.candidates[parseInt(checks[i].getAttribute('data-seg'), 10)]){
      ranges.push(info.candidates[parseInt(checks[i].getAttribute('data-seg'), 10)]);
    }
  }
  if (!ranges.length){ if (App.ui && App.ui.toast) App.ui.toast('请先选择要压缩的范围'); return; }
  var btn = document.querySelector('[data-compress]');
  if (btn){ btn.disabled = true; btn.textContent = '压缩中…'; }
  var ok = await App.ctx.compressRanges(conv, ranges, null);
  if (App.ui && App.ui.toast) App.ui.toast(ok ? '已生成 ' + ranges.length + ' 个区块' : '压缩失败，请检查网络后重试');
  if (App.ui && App.ui.updateToolsBadge) App.ui.updateToolsBadge();
  P.refresh();
};
// 手动块间折叠：面板先给出明确校验反馈，数据层再次校验防竞态
P.foldSelected = async function(){
  var conv = App.storage.currentConv();
  if (!conv) return;
  var checks = document.querySelectorAll('.acp-block-check');
  var ids = [];
  for (var i = 0; i < checks.length; i++){
    if (checks[i].checked) ids.push(checks[i].getAttribute('data-block-check'));
  }
  if (ids.length < 2){ if (App.ui && App.ui.toast) App.ui.toast('请至少选择 2 个同层区块'); return; }
  var selected = App.ctx.sortedBlocks(conv).filter(function(b){ return ids.indexOf(b.blockId) >= 0; });
  var tier = selected.length && selected[0].tier;
  if (selected.length !== ids.length || selected.some(function(b){ return b.tier !== tier; })){
    if (App.ui && App.ui.toast) App.ui.toast('只能选择同一层级的区块');
    return;
  }
  if (tier >= 3){ if (App.ui && App.ui.toast) App.ui.toast('T3 已是最高层，无需继续折叠'); return; }
  var btn = document.querySelector('[data-fold]');
  if (btn){ btn.disabled = true; btn.textContent = '折叠中…'; }
  var ok = await App.ctx.foldBlocks(conv, ids, null);
  if (App.ui && App.ui.toast) App.ui.toast(ok ? '已折叠为 T' + (tier + 1) + ' 区块' : '折叠失败，请检查网络后重试');
  if (App.ui && App.ui.updateToolsBadge) App.ui.updateToolsBadge();
  P.refresh();
};
})();
