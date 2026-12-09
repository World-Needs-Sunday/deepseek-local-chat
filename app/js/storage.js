/* storage.js —— localStorage 存取层与状态初始化
 * 依赖：core.js
 */
'use strict';
(function(){
var App = window.App;
var C = App.core;
var S = App.storage = {};
var consts = C.consts;

S.loadSettings = function(){
  var s = Object.assign({}, consts.DEFAULT_SETTINGS);
  try {
    var raw = C.safeGet(consts.LS.set);
    if (raw) s = Object.assign(s, JSON.parse(raw));
  } catch(e){}
  return s;
};
S.saveSettings = function(){
  if (!C.safeSet(consts.LS.set, JSON.stringify(C.state.settings))) App.ui.toast('设置保存失败：本地存储不可用');
};
S.loadConvs = function(){
  try {
    var raw = C.safeGet(consts.LS.convs);
    if (raw) {
      var arr = JSON.parse(raw);
      if (Array.isArray(arr)){
        // 清理上次会话中断的流式消息（超级思考消息除外，由其自愈逻辑标记为可恢复中断）
        for (var i=0;i<arr.length;i++){
          var ms = arr[i] && arr[i].messages;
          if (!ms) continue;
          for (var j=0;j<ms.length;j++){
            if (ms[j] && ms[j].role === 'assistant' && ms[j].status === 'streaming' && ms[j].kind !== 'super'){
              ms[j].status = 'error';
              ms[j].error = '生成被中断（页面刷新或关闭）';
            }
          }
        }
        return arr;
      }
    }
  } catch(e){}
  return [];
};
/* 会话持久化节流：首次立即写入（不丢数据），400ms 内的后续调用合并为一次尾写，
 * 避免压缩/流水线检查点连续全量序列化大对象造成主线程卡顿 */
var _convT = null;
S._flushConvs = function(){
  if (!C.safeSet(consts.LS.convs, JSON.stringify(C.state.convs))) App.ui.toast('本地存储空间不足！请删除部分对话或图片');
};
S.saveConvs = function(){
  if (_convT) return;
  S._flushConvs();
  _convT = setTimeout(function(){
    _convT = null;
    S._flushConvs();
  }, 400);
};
if (typeof window !== 'undefined' && window.addEventListener){
  window.addEventListener('beforeunload', function(){
    if (_convT){ clearTimeout(_convT); _convT = null; S._flushConvs(); }
  });
}
S.getConv = function(id){ var cs = C.state.convs; for (var i=0;i<cs.length;i++) if (cs[i].id===id) return cs[i]; return null; };
S.currentConv = function(){
  var st = C.state;
  if (st.currentId && S.getConv(st.currentId)) return S.getConv(st.currentId);
  if (st.convs.length) { st.currentId = st.convs[0].id; C.safeSet(consts.LS.cur, st.currentId); return st.convs[0]; }
  return null;
};
S.ensureConv = function(){
  var c = S.currentConv();
  if (!c) {
    c = { id: C.uid(), title:'新对话', createdAt:Date.now(), updatedAt:Date.now(), messages:[] };
    C.state.convs.unshift(c);
    C.state.currentId = c.id;
    C.safeSet(consts.LS.cur, c.id);
    S.saveConvs();
  }
  return c;
};

/* ---------- 状态初始化 ---------- */
C.state.settings = S.loadSettings();
C.state.convs = S.loadConvs();
C.state.currentId = C.safeGet(consts.LS.cur) || null;
})();
