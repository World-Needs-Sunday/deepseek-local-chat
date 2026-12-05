/* context.js —— 普通模式对话上下文管理（三档窗口 + 自动摘要压缩）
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
// 压缩输入：已有摘要 + 新增溢出消息（合并式，避免"摘要的摘要"渐进失真）
X.buildDigestInput = function(oldDigest, msgs){
  var parts = [];
  if (oldDigest) parts.push('【已有摘要】\n' + oldDigest);
  parts.push('【新增对话内容】\n' + msgs.map(function(m){
    return (m.role === 'user' ? '用户' : 'AI') + '：' + String(m.content || '').slice(0, 2000);
  }).join('\n'));
  return parts.join('\n\n');
};
X.digestPrompt = function(detail){
  var len = consts.CTX_DETAIL_LEN[detail] || 500;
  var detailText = detail === 'high' ? '尽量保留原意与细节' : (detail === 'low' ? '省略次要细节，只保留关键事实与决定' : '保留要点，适度省略');
  return '你是对话摘要助手。请把以下对话历史合并压缩成一段摘要（' + detailText + '，目标 ' + len + ' 字以内）。必须保留：用户明确的偏好与要求、双方做出的决定、关键事实与参数、待办事项；时间、名称等专有信息不得丢失。已有摘要要与新增内容合并去重，不要简单堆叠。只输出摘要正文，不要解释。';
};
// 自动压缩：窗口外有新消息时触发；返回摘要文本或 null（无溢出/失败降级）
X.compress = async function(conv, signal){
  var split = X.splitByWindow(conv.messages, X.windowSize());
  var overflow = split.overflow;
  if (!overflow.length) return null;
  var lastId = overflow[overflow.length - 1].id;
  var old = conv.ctxDigest;
  if (old && old.coveredThrough === lastId && old.text) return old.text;   // 已覆盖到最新，无需重复压缩
  var input = X.buildDigestInput(old && old.text, overflow);
  var detail = C.state.settings.ctxCompressDetail || 'high';
  try {
    var res = await App.api.superStageCall([{ role:'system', content: X.digestPrompt(detail) }, { role:'user', content: C.truncText(input, 30000) }], { model:'deepseek-flash', noThinking: true, stageId: 'digest', signal: signal, stallMs: consts.STALL_MS_SHORT, applyMaxTokens: false });
    var text = String(res.content || '').trim();
    if (text){
      conv.ctxDigest = { text: text, coveredThrough: lastId, updatedAt: Date.now() };
      return text;
    }
  } catch(e){}
  return old ? old.text : null;   // 压缩失败：降级为旧摘要，不阻塞发送
};
// 查看上下文（供 UI 弹窗）：返回描述对象
X.inspect = function(conv){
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
    digest: conv.ctxDigest ? conv.ctxDigest.text : null,
    digestUpdatedAt: conv.ctxDigest ? conv.ctxDigest.updatedAt : null,
    autoCompress: C.state.settings.ctxAutoCompress !== false,
    detail: C.state.settings.ctxCompressDetail || 'high',
    estTokens: Math.round(totalChars / 2)
  };
};
})();
