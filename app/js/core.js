/* core.js —— 命名空间、常量、全局状态与通用工具
 * 依赖：无（必须最先加载）
 */
'use strict';
(function(){
var App = window.App = window.App || {};
var C = App.core = {};

/* ---------- 常量 ---------- */
C.consts = {
  API_BASE: 'https://api.deepseek.com',
  LS: { convs:'dsLocal_convs', cur:'dsLocal_current', set:'dsLocal_settings' },
  DEFAULT_SETTINGS: {
    apiKey: '',
    systemPrompt: '',
    model: 'deepseek-flash',
    effort: 'high',          // off | high | max  （低/中/高）
    webSearch: false,
    superThinking: false,    // 超级思考：多智能体流水线
    maxTokens: 0,            // 单次思考最多消耗 token（含思考 token），0 = 不限
    ctxLevel: 'high',        // 上下文窗口档位：low/mid/high（4/8/16 轮）= 压缩保护区（最近轮次永不压缩）
    ctxAutoCompress: true    // 超出窗口后是否自动按区块压缩（增量式，参照 billion-context）
  },
  MODEL_LABEL: { 'deepseek-flash': 'V4.1 Flash', 'deepseek-v4-pro': 'V4 Pro' },
  EFFORT_LABEL: { off:'快速模式（关闭思考）', high:'思考模式（推荐）', max:'深度思考（更慢更深入）' },
  FILE_TEXT_EXTS: { txt:'', md:'markdown', markdown:'markdown', cpp:'cpp', c:'c', h:'c', hpp:'cpp', cc:'cpp', js:'javascript', mjs:'javascript', ts:'typescript', jsx:'jsx', tsx:'tsx', py:'python', java:'java', kt:'kotlin', json:'json', csv:'', tsv:'', html:'html', htm:'html', css:'css', xml:'xml', yml:'yaml', yaml:'yaml', ini:'ini', cfg:'ini', log:'', sh:'bash', bat:'bat', ps1:'powershell', sql:'sql', go:'go', rs:'rust', php:'php', rb:'ruby', lua:'lua', toml:'toml', vue:'vue', r:'r', tex:'latex', ipynb:'json' },
  FILE_READ_MAX: 10 * 1024 * 1024,   // 文件读取上限 10MB
  FILE_CONTENT_MAX: 50000,           // 单个文件纳入上下文的最大字符数
  // 超级思考 11 个阶段（名称/默认模型/阶段编码），供流水线、UI 与调研步骤文档共用
  SUPER_STAGES: [
    { name:'需求分析', model:'pro', id:'req' },
    { name:'初步检索', model:'flash', id:'search1' },
    { name:'方案制定', model:'pro', id:'plan' },
    { name:'方案评分', model:'flash', id:'planScore' },
    { name:'深度检索', model:'flash', id:'search2' },
    { name:'真实性核验', model:'pro', id:'verify' },
    { name:'模块制作', model:'pro', id:'draft' },
    { name:'模块评分', model:'flash', id:'score' },
    { name:'内容整合', model:'pro', id:'integrate' },
    { name:'整体验收', model:'flash', id:'finalCheck' },
    { name:'输出排版', model:'pro', id:'output' }
  ],
  WEB_TOOL: [{ type:'deepseek_web_search' }],
  CTX_LEVELS: { low: 4, mid: 8, high: 16 },            // 上下文窗口档位（轮数）= 压缩保护区
  // 上文压缩（参照 billion-context：区块化 + 增量 + 三层折叠）
  CTX_GROWTH_GATE: 3000,   // 候选段累计估算 token 达此门槛才自动压缩（未达标保留原文不发也不压）
  CTX_T1_MAX: 30,          // tier-1 块数上限：超出折叠最旧一批为 tier-2
  CTX_T2_MAX: 10,          // tier-2 块数上限：超出折叠为 tier-3
  CTX_FOLD_BATCH: 10,      // 每次折叠的块数
  CTX_SAFE_TOKENS: 24000,  // 注入上下文安全线（工具箱用量条分母，估算值）
  CTX_COMPRESS_TIMEOUT_MS: 25000,    // 压缩调用绝对超时（不重试，防发送前长时间阻塞）
  CTX_COMPRESS_COOLDOWN_MS: 90000,   // 压缩失败后的自动重试冷却期（手动压缩不受限）
  STALL_MS_SHORT: 60000,   // 轻环节（检索/评分/核验）停滞阈值
  STALL_MS_LONG: 90000,    // 长生成环节（制作/整合/排版）停滞阈值
  HARD_TIMEOUT_MS: 15 * 60 * 1000,   // 兜底总超时（15 分钟，正常思考不受限）
  // 循环检测阈值（极端才封杀：宁可浪费、绝不误杀正常输出）
  LOOP: {
    RUN_MIN: 80,         // 同字符连续最小次数
    SEQ_COUNT_MIN: 8,    // 递增数字序列最少连续项数（如 123456789101112…）
    WORD_MIN: 25,        // 同词（1~4 字）连续最小次数
    PERIOD_MAX: 40,      // 周期长度上限
    PERIOD_SEGS: 6,      // 周期重复段数（6 段相似才判）
    PERIOD_SIM: 0.95,    // 周期段相似度阈值（几乎逐字相同）
    NGRAM_WIN: 800,      // n-gram 检测窗口
    NGRAM_RATIO: 0.05,   // 5-gram 去重比阈值（输出几乎全是同几个短语）
    TRIGGER_COUNT: 2     // 连续触发次数
  },
  // 双维评分参数（基础分一票否决 + 附加分按重要程度加权）
  SCORING: {
    FLOOR_INIT: { high: 85, max: 95 },   // 首轮基础分下限
    FLOOR_FLOOR: 60,     // 基础分保底下限（重试动态下调不低于此值）
    FLOOR_DECAY: 8,      // 每重试一轮下限降幅
    EXTRA_W: { 1: 0.40, 2: 0.30, 3: 0.15 },   // 附加分权重（按模块重要程度 1核心/2一般/3次要）
    RETRY_MAX: { high: 8, max: 16 }            // 每道门禁重做上限
  }
};

/* ---------- 全局状态 ---------- */
C.state = {
  settings: null,          // 由 storage.js 初始化
  convs: [],               // 由 storage.js 初始化
  currentId: null,
  pendingImages: [],       // 待发送图片 dataURL
  pendingFiles: [],        // 待发送文本文件 {name,size,content,truncated}
  streaming: false,
  activeAbort: null,
  liveEls: {},             // 流式消息的 DOM 引用
  armedAction: null,       // {kind, id, timer}
  userPinned: false,
  pendingMdImport: null,   // { title, createdAt, messages }
  CB: {}                   // 熔断器状态：{ stageId: { fails, openUntil } }
};

// 数学公式排版规范：随每轮请求注入，避免 AI 输出导致公式渲染失败
C.RENDER_RULES = [
  '1. 行内公式只用单对 $...$，块级公式只用 $$...$$；严禁使用 \\(...\\) 或 \\[...\\] 定界符；$ 必须成对出现，行内公式的 $ 与内容之间不要留空格；正文中的货币金额不要用 $（写成"美元"或"5 元"）。',
  '2. 行内公式里的 & 是 KaTeX 对齐符，必须写成 \\&（如 $nxt\\ \\&\\ mask$）；位运算「与」优先写 \\&\\ 或用文字描述。',
  '3. \\text{} 内不要使用下划线；确需使用时写成 \\_（如 \\text{\\_\\_builtin\\_clz}），或改为文字表述。',
  '4. 公式中的绝对值写 \\lvert x \\rvert；不要写 \\|（那是双竖线范数符号）；Markdown 表格单元格内的公式不要出现 |，否则表格会被拆散。',
  '5. 公式中的百分号是注释符，必须写成 \\%（如 50\\%）。',
  '6. 公式中的小于/大于号用 \\lt、\\gt；乘号用 \\times 或 \\cdot（不要用 *，易被当成斜体标记）。',
  '7. 下标必须带花括号：x_{i}；代码、文件名里的下划线放入反引号代码段，不要直接出现在正文中。',
  '8. 反引号代码段内不要写 LaTeX 公式（代码段内不会渲染公式）；代码与公式分开书写。',
  '9. 排版规范：多用标题、分点列表、表格、代码块分层组织内容，段落之间空行分隔；允许使用 <br>、<table>、<b>、<details> 等简单 HTML（可正常渲染，但不要粘贴网页样式与脚本）；行内公式不要跨行，多行公式用块级 $$...$$，公式内换行必须写 \\\\（建议配合 \\begin{aligned} 环境）。',
  '10. 输出前自查排版：确认标题层级、列表、表格、代码块、公式均规范且能正常渲染，无未闭合或错乱标记；参考来源逐条换行列出，每条一行，不要把网页中的表格标签直接粘进正文。'
].join('\n');

/* ---------- 工具 ---------- */
C.uid = function(){ return Date.now().toString(36) + Math.random().toString(36).slice(2,8); };
C.safeGet = function(k){ try { return localStorage.getItem(k); } catch(e){ return null; } };
C.safeSet = function(k, v){ try { localStorage.setItem(k, v); return true; } catch(e){ return false; } };
C.escapeHtml = function(s){
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
};
C.$ = function(id){ return document.getElementById(id); };
C.nowDateStr = function(){
  var d = new Date();
  var w = ['日','一','二','三','四','五','六'][d.getDay()];
  function p(n){ return String(n).padStart(2,'0'); }
  return d.getFullYear()+'年'+(d.getMonth()+1)+'月'+d.getDate()+'日 星期'+w+' '+p(d.getHours())+':'+p(d.getMinutes())+'（北京时间）';
};
C.formatTime = function(ts){
  var d = new Date(ts), n = new Date();
  var sameDay = d.toDateString() === n.toDateString();
  var p = function(x){ return String(x).padStart(2,'0'); };
  if (sameDay) return p(d.getHours())+':'+p(d.getMinutes());
  return (d.getMonth()+1)+'/'+d.getDate();
};
C.truncText = function(s, n){
  s = String(s == null ? '' : s);
  return s.length > n ? s.slice(0, n) + '\n…（内容过长已截断）' : s;
};
C.fmtMs = function(ms){
  ms = Math.max(0, Math.round(ms || 0));
  var s = Math.floor(ms / 1000);
  var m2 = Math.floor(s / 60);
  s = s % 60;
  if (m2 > 0) return m2 + ' 分 ' + s + ' 秒';
  return s + ' 秒';
};
C.fileStamp = function(){
  var d = new Date();
  function p(n){ return String(n).padStart(2,'0'); }
  return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())+'_'+p(d.getHours())+p(d.getMinutes());
};
C.safeFileName = function(s){
  return (s || '对话').replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 40);
};
C.fileExt = function(name){
  var m = /\.([A-Za-z0-9]+)$/.exec(name || '');
  return m ? m[1].toLowerCase() : '';
};
C.fmtSize = function(n){
  if (n < 1024) return n + ' B';
  if (n < 1024*1024) return (n/1024).toFixed(1) + ' KB';
  return (n/1024/1024).toFixed(1) + ' MB';
};
C.sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
C.backoffDelay = function(retry){
  var base = 2000 * Math.pow(2, retry);
  return Math.random() * Math.min(20000, base); // full jitter（AWS 公式）
};

/* ---------- 工具箱注册表（面板容器与渲染在 tools-panel.js） ---------- */
// 工具 = { id, name, icon, render(container) }；后续新工具只需 register 即可挂入面板
App.tools = {
  registry: {},
  register: function(def){ this.registry[def.id] = def; }
};
})();
