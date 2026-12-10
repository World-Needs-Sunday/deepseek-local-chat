/* context.js —— 普通模式上文压缩（参照 billion-context：区块化 + 增量 + 三层折叠）
 * 块（block）：一段连续消息折叠为一个摘要块 {blockId, tier, topic, summary,
 *   directMessageIds, directBlockIds, effectiveMessageIds, createdAt}；
 * 增量：只压缩"上次压缩后新增"的消息，旧块文本一生不重写（注入前缀稳定）；
 * 三层 LSM：tier-1 块超限折叠为 tier-2，tier-2 超限折叠为 tier-3，血统链可下钻原文；
 * 保护区：窗口内最近轮次 + 首条用户消息永不压缩；原文始终保留在 conv.messages。
 * 依赖：core、api、storage；压缩调用使用 flash（关闭思考）。
 */
'use strict';
(function(){
var App = window.App;
var C = App.core;
var X = App.ctx = {};
var consts = C.consts;

/* ---------- 窗口与基础 ---------- */
// 当前档位的窗口大小（轮数）= 保护区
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
// 估算 token（字符数 / 2 粗估）
X.estTok = function(s){ return Math.round(String(s || '').length / 2); };
X.msgText = function(m){ return String((m && m.content) || ''); };

/* ---------- 迁移（旧数据结构 → blocks） ---------- */
X.migrate = function(conv){
  if (!conv.ctxMemory) conv.ctxMemory = {};
  var mem = conv.ctxMemory;
  var allIds = (conv.messages || []).map(function(m){ return m.id; });
  // 旧单段摘要 → 单块
  if (conv.ctxDigest){
    var dText = String(conv.ctxDigest.text || '');
    if (dText){
      if (!Array.isArray(mem.blocks)) mem.blocks = [];
      X._newBlock(mem, { topic:'历史摘要', summary:dText, msgIds: allIds });
    }
    delete conv.ctxDigest;
  }
  // 旧三档记忆 items → 单块（标签+详情拼接为 summary）
  if (Array.isArray(mem.items) && mem.items.length){
    var sum = mem.items.map(function(it){ return '- ' + (it.label || '') + '：' + (it.detail || ''); }).join('\n');
    if (sum){
      if (!Array.isArray(mem.blocks)) mem.blocks = [];
      X._newBlock(mem, { topic:'历史记忆', summary:sum, msgIds: allIds });
    }
    delete mem.items;
  }
  if (!Array.isArray(mem.blocks)) mem.blocks = [];
  delete mem.coveredThrough;   // 旧游标字段废弃（增量游标由块血统推导）
  return mem;
};
// 清空上下文必须同时清空摘要，避免旧内容进入后续新对话
X.clearMemory = function(conv){
  delete conv.ctxMemory;
  delete conv.ctxDigest;
};
// 撤回消息后，删除任何覆盖到已撤回原文的块；血统仍完整的历史块继续复用
X.pruneMemory = function(conv){
  if (!conv.messages.length){ X.clearMemory(conv); return; }
  if (conv.ctxDigest){ X.clearMemory(conv); return; }
  var mem = X.migrate(conv), remaining = {};
  conv.messages.forEach(function(m){ remaining[m.id] = 1; });
  mem.blocks = mem.blocks.filter(function(b){
    var ids = (b.effectiveMessageIds && b.effectiveMessageIds.length) ? b.effectiveMessageIds : (b.directMessageIds || []);
    return ids.every(function(id){ return remaining[id]; });
  });
  mem.updatedAt = Date.now();
};
// 下一个块编号（b1、b2…，兼容旧编号续排）
X.nextBlockId = function(mem){
  var max = 0;
  (mem.blocks || []).forEach(function(b){
    var m = /^b(\d+)$/.exec(b.blockId || '');
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  return 'b' + (max + 1);
};
// 构造新块并 append（fold：折叠块时给 sourceIds，血统取其并集）
X._newBlock = function(mem, f){
  if (!Array.isArray(mem.blocks)) mem.blocks = [];   // 防御：mem 可能未经过 migrate
  var b = {
    blockId: X.nextBlockId(mem),
    tier: f.tier || 1,
    topic: String(f.topic || '').slice(0, 40),
    summary: String(f.summary || ''),
    directMessageIds: f.msgIds || [],
    directBlockIds: f.sourceIds || [],
    effectiveMessageIds: (f.msgIds || []).slice(),
    createdAt: Date.now()
  };
  if (f.sourceIds && f.sourceIds.length){
    var eff = {}, sourceBlocks = [];
    mem.blocks.forEach(function(x){
      if (f.sourceIds.indexOf(x.blockId) >= 0){
        sourceBlocks.push(x);   // 保留不可变来源快照；来源从活动清单移除后仍可下钻
        (x.effectiveMessageIds || []).forEach(function(id){ eff[id] = 1; });
      }
    });
    b.effectiveMessageIds = Object.keys(eff);
    if (sourceBlocks.length) b.sourceBlocks = sourceBlocks;
  }
  mem.blocks.push(b);
  return b;
};

/* ---------- 覆盖与候选（管线：filter + recommend） ---------- */
// 全部块覆盖的消息 id 集合
X.effectiveIds = function(conv){
  var set = {};
  (conv.ctxMemory && conv.ctxMemory.blocks || []).forEach(function(b){
    (b.effectiveMessageIds || []).forEach(function(id){ set[id] = 1; });
  });
  return set;
};
// 候选段：窗口外、未被任何块覆盖的消息，按连续轮切分（每段从 user 起）
X.candidates = function(conv){
  X.migrate(conv);
  var overflow = X.splitByWindow(conv.messages, X.windowSize()).overflow;
  if (!overflow.length) return [];
  var covered = X.effectiveIds(conv);
  var fresh = overflow.filter(function(m){ return !covered[m.id]; });
  if (!fresh.length) return [];
  var segs = [], cur = null;
  for (var i = 0; i < fresh.length; i++){
    var m = fresh[i];
    if (m.role === 'user' || !cur){
      if (cur) segs.push(cur);
      cur = { msgs: [m], startId: m.id, endId: m.id, estTokens: X.estTok(X.msgText(m)) };
    } else {
      cur.msgs.push(m); cur.endId = m.id; cur.estTokens += X.estTok(X.msgText(m));
    }
  }
  if (cur) segs.push(cur);
  // 每段附轮号范围（一次扫描建映射，O(n)）
  var rmap = X._roundMap(conv);
  segs.forEach(function(s){ s.rounds = X._roundsOf(rmap, s.msgs.map(function(x){ return x.id; })); });
  return segs;
};
// 消息序号 → user 轮号（从 1 起；非 user 消息返回 -1）
X.roundNo = function(conv, id){
  var no = 0;
  for (var i = 0; i < conv.messages.length; i++){
    if (conv.messages[i].role === 'user') no++;
    if (conv.messages[i].id === id) return no;
  }
  return -1;
};
// 一次扫描构建 id → 轮号映射（O(n)），避免批量轮号计算时每查一次都全量扫描（O(n²) 卡顿来源之一）
X._roundMap = function(conv){
  var map = {}, no = 0;
  for (var i = 0; i < conv.messages.length; i++){
    if (conv.messages[i].role === 'user') no++;
    map[conv.messages[i].id] = no;
  }
  return map;
};
// 用轮号映射计算一组消息覆盖的轮号范围
X._roundsOf = function(map, ids){
  var min = Infinity, max = -Infinity;
  for (var i = 0; i < ids.length; i++){
    var r = map[ids[i]];
    if (!r) continue;
    if (r < min) min = r;
    if (r > max) max = r;
  }
  return min === Infinity ? null : { from: min, to: max };
};
// 块覆盖的轮号范围（tier≥2 用血统 effectiveMessageIds 推导）
X.blockRounds = function(conv, b){
  return X._roundsOf(X._roundMap(conv), b.effectiveMessageIds || []);
};

/* ---------- 压缩执行（compress：折叠候选段 → 摘要块） ---------- */
X.compressPrompt = function(){
  return '你是对话历史压缩助手。把输入中的每段对话折叠为一个独立区块摘要，输出 JSON：{"blocks":[{"topic":"区块主题（≤20字，可空字符串）","summary":"详细摘要"}]}。\n要求：\n1. 每个「=== 段 N ===」对应输出数组中的一个块，按顺序一一对应，不要合并或拆分；\n2. summary 为详细摘要（200~600 字）：必须保留时间、日期、人名、产品名、数字、代码关键行与命令、明确的决定与结论、用户的偏好与要求；省略寒暄与重复内容；\n3. 已有区块已覆盖的信息不要重复写入新块，只写新增内容；\n4. 判断标准：如果后续对话还需要这段内容（做决定、写代码、回答问题），就必须保留；\n5. 只输出 JSON，不要输出其他内容。';
};
X.parseBlocks = function(text){
  var t = String(text || '').replace(/^```(json)?\s*/,'').replace(/```\s*$/,'').trim();
  try {
    var o = JSON.parse(t);
    if (o && Array.isArray(o.blocks)){
      var out = [];
      for (var i = 0; i < o.blocks.length; i++){
        var b = o.blocks[i];
        if (!b || !b.summary) continue;
        out.push({ topic: String(b.topic || '').slice(0, 40), summary: String(b.summary) });
      }
      if (out.length) return out;
    }
  } catch(e){}
  return null;
};
// 压缩指定候选段（手动/自动共用）；成功 append 块并检查三层折叠；失败保留旧块
// 压缩调用不重试、绝对超时（防发送前长时间阻塞）；失败进入冷却期（自动压缩暂停，手动不受限）
X._cooldownUntil = {};
X.compressRanges = async function(conv, ranges, signal){
  if (!ranges || !ranges.length || X._busy) return false;
  X._busy = true;
  try {
    var mem = X.migrate(conv);
    var bg = mem.blocks.map(function(b){
      return '[' + b.blockId + '] ' + (b.topic ? b.topic + '：' : '') + b.summary.slice(0, 120);
    }).join('\n');
    var input = '';
    if (bg) input += '【已有区块摘要（背景，避免重复）】\n' + bg + '\n\n';
    input += '【待压缩对话段】\n' + ranges.map(function(r, i){
      return '=== 段 ' + (i + 1) + '（消息 ' + r.startId + ' ~ ' + r.endId + '，约 ' + r.estTokens + ' token）===\n'
        + r.msgs.map(function(m){
          return (m.role === 'user' ? '用户' : 'AI') + '：' + C.truncText(X.msgText(m), 2000);
        }).join('\n');
    }).join('\n\n');
    var res = await App.api.superStageCall([
      { role:'system', content: X.compressPrompt() },
      { role:'user', content: C.truncText(input, 40000) }
    ], { model:'deepseek-flash', noThinking:true, json:true, stageId:'acp', signal:App.api.combineSignal(signal, consts.CTX_COMPRESS_TIMEOUT_MS), stallMs:consts.STALL_MS_SHORT, applyMaxTokens:false, maxAttempts:1 });
    var out = X.parseBlocks(res.content);
    if (!out || out.length !== ranges.length) throw new Error('压缩输出块数与候选段不一致');
    for (var i = 0; i < ranges.length; i++){
      X._newBlock(mem, {
        topic: out[i].topic, summary: out[i].summary,
        msgIds: ranges[i].msgs.map(function(m){ return m.id; })
      });
    }
    mem.updatedAt = Date.now();
    App.storage.saveConvs();
    delete X._cooldownUntil[conv.id];
    await X.mergeBlocks(conv, signal);   // 三层折叠（在 _busy 保护下串行执行）
    return true;
  } catch(e){
    if (X._busy) X._cooldownUntil[conv.id] = Date.now() + consts.CTX_COMPRESS_COOLDOWN_MS;   // 失败冷却：避免每轮发送前重试风暴
    return false;
  } finally {
    X._busy = false;
  }
};

/* ---------- 三层折叠（sync-blocks：T1→T2→T3） ---------- */
// tier-1 超限 → 折叠最旧一批为 tier-2；tier-2 超限 → 折叠为 tier-3
X.mergeBlocks = async function(conv, signal){
  var mem = X.migrate(conv), folded = false;
  // 同一次整理可连续处理 T1、T2，避免 T1 折叠后 T2 已超限却要再等下一轮压缩
  while (true){
    var t1 = mem.blocks.filter(function(b){ return b.tier === 1; });
    if (t1.length > consts.CTX_T1_MAX){
      if (!await X._foldTier(conv, t1.slice(0, consts.CTX_FOLD_BATCH), signal)) break;
      folded = true;
      continue;
    }
    var t2 = mem.blocks.filter(function(b){ return b.tier === 2; });
    if (t2.length > consts.CTX_T2_MAX){
      if (!await X._foldTier(conv, t2.slice(0, consts.CTX_FOLD_BATCH), signal)) break;
      folded = true;
      continue;
    }
    break;
  }
  return folded;
};
// 把一批块折叠为一个更高层块（摘要的摘要），保留血统；失败保留现状
X._foldTier = async function(conv, sources, signal){
  var input = sources.map(function(b){
    return '[' + b.blockId + '] ' + (b.topic ? '主题：' + b.topic + '\n' : '') + b.summary;
  }).join('\n\n');
  try {
    var res = await App.api.superStageCall([
      { role:'system', content: '你是对话历史分层压缩助手。把多个区块摘要折叠为一条更高层的合并摘要，输出 JSON：{"topic":"概括主题（≤20字，可空字符串）","summary":"合并摘要"}。要求：合并后必须保留时间、名称、数字、决定、用户偏好、代码关键行等关键信息；信息去重；只输出 JSON。' },
      { role:'user', content: C.truncText(input, 40000) }
    ], { model:'deepseek-flash', noThinking:true, json:true, stageId:'acp', signal:App.api.combineSignal(signal, consts.CTX_COMPRESS_TIMEOUT_MS), stallMs:consts.STALL_MS_SHORT, applyMaxTokens:false, maxAttempts:1 });
    var t = String(res.content || '').replace(/^```(json)?\s*/,'').replace(/```\s*$/,'').trim();
    var o = JSON.parse(t);
    var summary = String((o && o.summary) || '');
    if (!summary) return false;
    var mem = X.migrate(conv);
    var sourceIds = sources.map(function(b){ return b.blockId; });
    var merged = X._newBlock(mem, {
      tier: sources[0].tier + 1,
      topic: String((o && o.topic) || '').slice(0, 40),
      summary: summary,
      sourceIds: sourceIds
    });
    mem.blocks = mem.blocks.filter(function(b){ return b === merged || sourceIds.indexOf(b.blockId) < 0; });
    mem.updatedAt = Date.now();
    App.storage.saveConvs();
    return true;
  } catch(e){
    return false;
  }
};
// 手动块间折叠：同层、至少 2 块；T3 已是最高层，不再向上折叠
X.foldBlocks = async function(conv, blockIds, signal){
  if (X._busy || !Array.isArray(blockIds)) return false;
  var mem = X.migrate(conv), wanted = {};
  blockIds.forEach(function(id){ wanted[id] = 1; });
  var sources = mem.blocks.filter(function(b){ return wanted[b.blockId]; });
  if (sources.length < 2 || sources.length !== Object.keys(wanted).length) return false;
  var tier = sources[0].tier;
  if (tier >= 3 || sources.some(function(b){ return b.tier !== tier; })) return false;
  X._busy = true;
  try {
    return await X._foldTier(conv, sources, signal);
  } finally {
    X._busy = false;
  }
};

/* ---------- 每轮管线（发送前入口：growth-gate → 自动压缩） ---------- */
X.prepare = async function(conv, signal){
  if (C.state.settings.ctxAutoCompress === false) return false;
  // 失败冷却期内不再自动尝试（避免每轮发送前都卡一次压缩重试）
  if (X._cooldownUntil[conv.id] && Date.now() < X._cooldownUntil[conv.id]) return false;
  var segs = X.candidates(conv);
  if (!segs.length) return false;
  var total = 0;
  segs.forEach(function(s){ total += s.estTokens; });
  if (total < consts.CTX_GROWTH_GATE) return false;   // 增量未达门槛：不压（原文也在窗口外，不发送）
  return await X.compressRanges(conv, segs, signal);
};

/* ---------- 注入文本（prune 后的可见视图） ---------- */
// 块摘要按 tier 升序、同 tier 按 createdAt 升序 → 只增不改、前缀稳定
X.memoryText = function(conv){
  X.migrate(conv);
  var blocks = (conv.ctxMemory.blocks || []).slice().sort(function(a,b){
    if (a.tier !== b.tier) return a.tier - b.tier;
    return a.createdAt - b.createdAt;
  });
  if (!blocks.length) return null;
  var lines = ['【历史压缩摘要】（早期对话已按区块压缩，如需细节可要求展开对应编号区块）'];
  blocks.forEach(function(b){
    lines.push('[' + b.blockId + ']' + (b.topic ? ' ' + b.topic : ''));
    lines.push(b.summary);
  });
  return lines.join('\n');
};

/* ---------- 查看/搜索（decompress / search_context 的数据面） ---------- */
// 块的原文（tier-1：directMessageIds 对应消息；tier≥2：directMessageIds 为空）
X.blockMessages = function(conv, blockId){
  X.migrate(conv);
  var b = null;
  conv.ctxMemory.blocks.forEach(function(x){ if (x.blockId === blockId) b = x; });
  if (!b) return null;
  var ids = {};
  var msgIds = (b.effectiveMessageIds && b.effectiveMessageIds.length) ? b.effectiveMessageIds : (b.directMessageIds || []);
  msgIds.forEach(function(id){ ids[id] = 1; });
  return { block: b, messages: conv.messages.filter(function(m){ return ids[m.id]; }) };
};
// 块列表按 tier 分组排序（供面板）
X.sortedBlocks = function(conv){
  X.migrate(conv);
  return conv.ctxMemory.blocks.slice().sort(function(a,b){
    if (a.tier !== b.tier) return a.tier - b.tier;
    return a.createdAt - b.createdAt;
  });
};
// 关键词过滤（匹配 topic + summary）
X.searchBlocks = function(conv, q){
  var all = X.sortedBlocks(conv);
  q = String(q || '').trim().toLowerCase();
  if (!q) return all;
  return all.filter(function(b){
    return (b.topic + '\n' + b.summary).toLowerCase().indexOf(q) >= 0;
  });
};

/* ---------- 状态概览（acp_status 的数据面，供工具箱面板） ---------- */
X.inspect = function(conv){
  X.migrate(conv);
  var win = X.windowSize();
  var split = X.splitByWindow(conv.messages, win);
  var segs = X.candidates(conv);
  var pending = 0;
  segs.forEach(function(s){ pending += s.estTokens; });
  var blocks = X.sortedBlocks(conv);
  var stats = { t1: 0, t2: 0, t3: 0 };
  blocks.forEach(function(b){ if (b.tier === 1) stats.t1++; else if (b.tier === 2) stats.t2++; else stats.t3++; });
  var covered = X.effectiveIds(conv);
  var covTok = 0, winTok = 0, blockTok = 0;
  conv.messages.forEach(function(m){
    var t = X.estTok(X.msgText(m));
    if (covered[m.id]) covTok += t;
  });
  split.inWindow.forEach(function(m){ winTok += X.estTok(X.msgText(m)); });
  blocks.forEach(function(b){ blockTok += X.estTok(b.topic + b.summary); });
  var injectTok = winTok + blockTok;
  return {
    level: C.state.settings.ctxLevel,
    rounds: win,
    totalMsgs: conv.messages.length,
    inWindow: split.inWindow.length,
    overflow: split.overflow.length,
    blocks: blocks,
    candidates: segs,
    pendingTokens: pending,
    stats: {
      t1: stats.t1, t2: stats.t2, t3: stats.t3,
      coveredTokens: covTok,
      blockTokens: blockTok,
      savedPct: covTok > 0 ? Math.max(0, Math.round((1 - blockTok / covTok) * 100)) : 0,
      injectTokens: injectTok,
      safeTokens: consts.CTX_SAFE_TOKENS,
      usage: Math.min(1, injectTok / consts.CTX_SAFE_TOKENS)
    },
    autoCompress: C.state.settings.ctxAutoCompress !== false,
    updatedAt: conv.ctxMemory.updatedAt || null
  };
};
})();
