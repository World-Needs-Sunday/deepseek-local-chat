/* context.js —— 普通模式上下文管理（三档窗口 + 三档记忆系统）
 * 记忆 = 条目数组（标签短句 + 详情 + 档位 important/mid/low），AI 压缩生成，
 * 用户可在弹窗中移动档位/删除/改名；三档统一注入"标签+详情"（存什么注入什么）。
 * 依赖：core、api；压缩调用使用 flash（关闭思考）
 */
'use strict';
(function(){
var App = window.App;
var C = App.core;
var X = App.ctx = {};
var consts = C.consts;

// 当前档位的窗口大小（轮数）
X.windowSize = function(){
  return consts.CTX_LEVELS[C.state.settings.ctxLevel] || 16;
};
// 按窗口轮数裁剪消息：返回 { inWindow, overflow }（overflow 为窗口外的旧消息，按时间顺序）
X.splitByWindow = function(messages, rounds){
  var userCount = 0, cut = 0;
  for (var i = messages.length - 1; i >= 0; i--){
    if (messages[i].role === 'user'){
      userCount++;
      if (userCount >= rounds){ cut = i; break; }   // 窗口内恰好保留 rounds 轮（整轮裁剪）
    }
  }
  return { inWindow: messages.slice(cut), overflow: messages.slice(0, cut) };
};
// 旧单段摘要迁移为单条"重要"记忆
X.migrateDigest = function(conv){
  if (conv.ctxDigest && !conv.ctxMemory){
    var text = String(conv.ctxDigest.text || '');
    conv.ctxMemory = {
      items: [{ id: C.uid(), label: text.slice(0, 15) || '历史摘要', detail: text, importance: 'high', updatedAt: conv.ctxDigest.updatedAt || Date.now() }]
    };
    delete conv.ctxDigest;
  }
  return conv.ctxMemory;
};
X.memoryPrompt = function(detail){
  var dText = detail === 'low' ? 'detail 精炼（1~2 句，省略次要细节）' : (detail === 'high' ? 'detail 完整（尽量保留原意与细节）' : 'detail 适中（保留要点）');
  return '你是对话记忆整理助手。请把以下对话历史提炼为多条独立记忆，输出 JSON 对象：{"items":[{"label":"标签短句","detail":"详情","importance":"high|mid|low"}]}。\n要求：\n1. label 为不超过 15 字的标签短句，一句话概括这条记忆（如"用户要求回答使用中文"）；\n2. ' + dText + '，必须保留时间、名称等专有信息；\n3. importance 为重要程度——high=影响后续所有回答的用户偏好/身份/长期要求；mid=与任务相关的决定与关键事实；low=次要细节/临时信息；\n4. 已有记忆要与新增内容合并去重（同一件事只保留一条，取信息更全的版本），不要简单堆叠；\n5. 只输出 JSON，不要输出其他内容。';
};
// 压缩输入：现有记忆（标签+详情）+ 新增溢出消息
X.memoryInput = function(conv, overflow){
  var parts = [];
  if (conv.ctxMemory && conv.ctxMemory.items && conv.ctxMemory.items.length){
    parts.push('【已有记忆】\n' + conv.ctxMemory.items.map(function(it){
      return '[' + it.importance + '] ' + it.label + '：' + it.detail;
    }).join('\n'));
  }
  parts.push('【新增对话内容】\n' + overflow.map(function(m){
    return (m.role === 'user' ? '用户' : 'AI') + '：' + String(m.content || '').slice(0, 2000);
  }).join('\n'));
  return parts.join('\n\n');
};
X.parseItems = function(text){
  var t = String(text || '').replace(/^```(json)?\s*/,'').replace(/```\s*$/,'').trim();
  try {
    var o = JSON.parse(t);
    if (o && Array.isArray(o.items)){
      var items = [];
      for (var i=0;i<o.items.length;i++){
        var it = o.items[i];
        if (!it || !it.label) continue;
        items.push({
          id: C.uid(),
          label: String(it.label).slice(0, 20),
          detail: String(it.detail || it.label),
          importance: (it.importance === 'high' || it.importance === 'low') ? it.importance : 'mid',
          updatedAt: Date.now()
        });
      }
      if (items.length) return items;
    }
  } catch(e){}
  return null;
};
X.capItems = function(items){
  if (items.length <= consts.CTX_MEM_MAX) return items;
  // 超出上限：保留最近的，最旧的合并进最相近条目
  return items.slice(items.length - consts.CTX_MEM_MAX);
};
// 自动压缩：窗口外有新消息时触发；失败降级保留旧记忆，不阻塞发送
X.compress = async function(conv, signal){
  X.migrateDigest(conv);
  var split = X.splitByWindow(conv.messages, X.windowSize());
  var overflow = split.overflow;
  if (!overflow.length) return;
  var lastId = overflow[overflow.length - 1].id;
  if (conv.ctxMemory && conv.ctxMemory.coveredThrough === lastId) return;   // 已覆盖到最新
  var input = X.memoryInput(conv, overflow);
  try {
    var res = await App.api.superStageCall([{ role:'system', content: X.memoryPrompt(C.state.settings.ctxCompressDetail || 'high') }, { role:'user', content: C.truncText(input, 30000) }], { model:'deepseek-flash', noThinking: true, json: true, stageId: 'digest', signal: signal, stallMs: consts.STALL_MS_SHORT, applyMaxTokens: false });
    var items = X.parseItems(res.content);
    if (items){
      conv.ctxMemory = { items: X.capItems(items), coveredThrough: lastId, updatedAt: Date.now() };
    }
  } catch(e){}
};
// 每轮注入文本：三档统一"标签+详情"（存什么注入什么），档位仅用于分区展示
X.memoryText = function(conv){
  X.migrateDigest(conv);
  var items = (conv.ctxMemory && conv.ctxMemory.items) || [];
  if (!items.length) return null;
  var groups = { high: [], mid: [], low: [] };
  for (var i=0;i<items.length;i++) groups[items[i].importance || 'mid'].push(items[i]);
  var names = { high: '记忆·重要', mid: '记忆·比较重要', low: '记忆·不太重要' };
  var lines = ['【对话记忆】（由早期对话压缩而来，请结合使用）'];
  for (var k=0;k<['high','mid','low'].length;k++){
    var g = groups[['high','mid','low'][k]];
    if (!g.length) continue;
    lines.push('【' + names[['high','mid','low'][k]] + '】');
    for (var j=0;j<g.length;j++) lines.push('- ' + g[j].label + '：' + g[j].detail);
  }
  return lines.join('\n');
};
// 手动操作：移动档位 / 删除 / 改名
X.moveItem = function(conv, id, importance){
  var items = (conv.ctxMemory && conv.ctxMemory.items) || [];
  for (var i=0;i<items.length;i++){
    if (items[i].id === id){ items[i].importance = (importance === 'high' || importance === 'low') ? importance : 'mid'; items[i].updatedAt = Date.now(); return true; }
  }
  return false;
};
X.removeItem = function(conv, id){
  if (!conv.ctxMemory) return false;
  var before = conv.ctxMemory.items.length;
  conv.ctxMemory.items = conv.ctxMemory.items.filter(function(it){ return it.id !== id; });
  return conv.ctxMemory.items.length !== before;
};
X.renameItem = function(conv, id, label){
  label = String(label || '').trim();
  if (!label) return false;
  var items = (conv.ctxMemory && conv.ctxMemory.items) || [];
  for (var i=0;i<items.length;i++){
    if (items[i].id === id){ items[i].label = label.slice(0, 20); items[i].updatedAt = Date.now(); return true; }
  }
  return false;
};
// 查看上下文（供 UI 弹窗）
X.inspect = function(conv){
  X.migrateDigest(conv);
  var win = X.windowSize();
  var split = X.splitByWindow(conv.messages, win);
  var totalChars = 0;
  conv.messages.forEach(function(m){ totalChars += (m.content || '').length + (m.reasoning || '').length; });
  return {
    level: C.state.settings.ctxLevel,
    rounds: win,
    totalMsgs: conv.messages.length,
    inWindow: split.inWindow.length,
    overflow: split.overflow.length,
    items: ((conv.ctxMemory && conv.ctxMemory.items) || []).slice().sort(function(a,b){ return b.updatedAt - a.updatedAt; }),
    memoryUpdatedAt: (conv.ctxMemory && conv.ctxMemory.updatedAt) || null,
    autoCompress: C.state.settings.ctxAutoCompress !== false,
    detail: C.state.settings.ctxCompressDetail || 'high',
    estTokens: Math.round(totalChars / 2)
  };
};
})();
