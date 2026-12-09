/* super-files.js —— 超级思考结果文件生成与下载
 * 输出文件 / 思考过程文件 / 调研步骤文件（新增）/ 已完成部分文件
 * 依赖：core、storage；运行时使用 data.downloadFile、ui.toast
 */
'use strict';
(function(){
var App = window.App;
var C = App.core;
var F = App.superFiles = {};
var consts = C.consts;

F.superFileBase = function(m){
  var title = (m.super && m.super.planTitle) || '超级思考结果';
  return { title: C.safeFileName(title), stamp: C.fileStamp() };
};
F.findMessageById = function(id){
  var c = App.storage.currentConv();
  if (!c) return null;
  for (var i=0;i<c.messages.length;i++) if (c.messages[i].id === id) return c.messages[i];
  return null;
};
// 输出文件：最终成果的报告体 Markdown（结论前置：摘要 → 正文 → 说明 → 来源）
F.buildSuperOutputMd = function(m){
  var sp = m.super || {};
  var lines = [];
  lines.push('# ' + (sp.planTitle || '超级思考结果'));
  lines.push('');
  lines.push('> 由 DeepSeek 本地助手 · 超级思考（' + (sp.effort === 'max' ? 'max' : 'high') + ' 档）生成 · ' + C.nowDateStr() + ' · 总耗时 ' + C.fmtMs(sp.totalMs));
  lines.push('');
  lines.push('## 摘要');
  lines.push('');
  if (sp.taskText) lines.push('- 任务：' + sp.taskText.replace(/\n/g, ' '));
  var firstPara = String(m.content || '').split('\n').filter(function(l){ return l.trim() && !/^#{1,6}\s/.test(l.trim()); }).slice(0, 2).join(' ');
  if (firstPara) lines.push('- 内容概览：' + C.truncText(firstPara, 300));
  lines.push('');
  lines.push('## 成果正文');
  lines.push('');
  if (m.content) lines.push(m.content);
  lines.push('');
  lines.push('## 使用说明与注意事项');
  lines.push('');
  lines.push('本文件由 AI 流水线自动生成；如包含代码或配置，运行前请自行验证。');
  if (m.sources && m.sources.length){
    lines.push('');
    lines.push('## 参考来源');
    for (var i=0;i<m.sources.length;i++) lines.push((i+1) + '. [' + (m.sources[i].title || m.sources[i].url) + '](' + m.sources[i].url + ')');
  }
  return lines.join('\n');
};
// 思考过程文件：从需求分析到输出排版的完整流水线记录
F.buildSuperProcessMd = function(m){
  var sp = m.super || {};
  var sts = sp.stages || [];
  var a = sp.artifacts || {};
  var lines = [];
  lines.push('# 超级思考过程记录');
  lines.push('');
  lines.push('- 任务：' + (sp.taskText || '（未记录）').replace(/\n/g, ' '));
  lines.push('- 模式：' + (sp.effort === 'max' ? 'max 档（阈值 80，重做上限 3 次）' : 'high 档（阈值 70，重做上限 2 次）'));
  if (sp.startedAt) lines.push('- 开始时间：' + new Date(sp.startedAt).toLocaleString());
  lines.push('- 总耗时：' + C.fmtMs(sp.totalMs || (sp.startedAt ? Date.now() - sp.startedAt : 0)));
  if (m.usage) lines.push('- Tokens：输入 ' + (m.usage.prompt_tokens || 0) + ' · 输出 ' + (m.usage.completion_tokens || 0) + (typeof m.usage.prompt_cache_hit_tokens === 'number' && m.usage.prompt_cache_hit_tokens > 0 ? ' · 缓存命中 ' + m.usage.prompt_cache_hit_tokens : ''));
  lines.push('');
  var rs = sp.research;
  var rAnswers = (rs && Array.isArray(rs.answers)) ? rs.answers : [];
  if (rAnswers.length){
    lines.push('## 启动前用户调研');
    lines.push('');
    for (var ra = 0; ra < rAnswers.length; ra++){
      lines.push((ra+1) + '. 问：' + rAnswers[ra].q + '\n   答：' + (rAnswers[ra].a || '（未回答）'));
    }
    lines.push('');
  }
  lines.push('## 流水线总览');
  lines.push('');
  lines.push('| 阶段 | 模型 | 状态 | 尝试 | 耗时 |');
  lines.push('|---|---|---|---|---|');
  for (var i=0;i<sts.length;i++){
    var st = sts[i];
    var statusTxt = st.status === 'done' ? '完成' : (st.status === 'error' ? '出错' : ((st.status === 'running' || st.status === 'retry') ? '中断' : '未执行'));
    lines.push('| ' + st.name + ' | ' + (st.model === 'deepseek-v4-pro' ? 'pro' : 'flash') + ' | ' + statusTxt + ' | ' + (st.tries || 1) + ' | ' + (st.ms != null ? C.fmtMs(st.ms) : '—') + ' |');
  }
  lines.push('');
  if (a.req){ lines.push('## 需求分析'); lines.push(''); lines.push(a.req); lines.push(''); }
  if (a.search1){ lines.push('## 初步检索'); lines.push(''); lines.push(a.search1); lines.push(''); }
  if (a.plan || (a.planScores && a.planScores.length)){
    lines.push('## 方案制定与评审');
    lines.push('');
    if (sp.planTitle) lines.push('方案标题：' + sp.planTitle);
    if (a.plan){ lines.push(''); lines.push(a.plan); }
    if (a.planScores && a.planScores.length){ lines.push(''); lines.push('**评审记录**'); lines.push(''); lines.push(a.planScores.join('\n\n')); }
    lines.push('');
  }
  if (a.search2){ lines.push('## 深度检索（资料汇编）'); lines.push(''); lines.push(a.search2); lines.push(''); }
  if (a.verify){ lines.push('## 真实性核验'); lines.push(''); lines.push(a.verify); lines.push(''); }
  var mods = Array.isArray(a.modules) ? a.modules : [];
  if (mods.length){
    lines.push('## 模块制作与评审');
    lines.push('');
    for (var mi=0;mi<mods.length;mi++){
      var r = mods[mi];
      lines.push('### 模块 ' + (mi+1) + '：' + (r.name || '') + '（得分 ' + r.score + '，' + (r.passed ? '通过' : '未达标') + '）');
      if (r.goal) lines.push('目标：' + r.goal);
      if (r.accept) lines.push('验收标准：' + r.accept);
      lines.push('');
      if (r.content) lines.push(r.content);
      if (r.scores && r.scores.length){ lines.push(''); lines.push('**评审记录**'); lines.push(''); lines.push(r.scores.join('\n\n')); }
      lines.push('');
    }
  }
  if (a.integration){ lines.push('## 内容整合'); lines.push(''); lines.push(a.integration); lines.push(''); }
  if (a.smoke){ lines.push('## 沙箱执行报告'); lines.push(''); lines.push(a.smoke); lines.push(''); }
  if (a.finalScores && a.finalScores.length){ lines.push('## 整体验收'); lines.push(''); lines.push(a.finalScores.join('\n\n')); lines.push(''); }
  lines.push('## 输出排版（最终回答）');
  lines.push('');
  if (m.content) lines.push(m.content);
  if (m.sources && m.sources.length){
    lines.push('');
    lines.push('## 参考来源');
    for (var j=0;j<m.sources.length;j++) lines.push((j+1) + '. [' + (m.sources[j].title || m.sources[j].url) + '](' + m.sources[j].url + ')');
  }
  return lines.join('\n');
};
/* ---------- 调研步骤字典（静态说明 + 本次运行上下文） ---------- */
var STAGE_DOCS = {
  req:       { name:'需求分析',       model:'pro（含图片时 flash）', duty:'推测用户真实需求与深层意图', io:'输入：用户问题（含图片/附件）；输出：《需求评价报告》（核心需求/隐含需求/成功标准/约束与边界/期望输出形式）', gate:'无门禁，直接进入下一阶段' },
  search1:   { name:'初步检索',       model:'flash（联网）',         duty:'联网搜索相似案例与参考资料', io:'输入：原始问题 + 《需求评价报告》；输出：检索摘要（分条列出相似案例与来源标题）', gate:'检索失败自动降级为提示文本，不中断流水线' },
  plan:      { name:'方案制定',       model:'pro（含图片时 flash）', duty:'把任务拆分为 2~6 个可独立验收的模块并制定执行方案', io:'输入：《需求评价报告》+ 检索摘要；输出：JSON 方案（标题/概述/流程图/模块列表/整合标准/整体验收标准）', gate:'JSON 解析失败时使用兜底单模块方案；评审不通过则带上一版整改重做' },
  planScore: { name:'方案评分',       model:'flash',                duty:'对照需求报告评审执行方案', io:'输入：《需求评价报告》+ 方案 JSON；输出：JSON 评分（score/pass/issues/summary）', gate:'得分 ≥ 阈值通过；否则整改重做至上限（high 2 次 / max 3 次），取历史最高分版本' },
  search2:   { name:'深度检索',       model:'flash（联网）',         duty:'按执行方案检索详细信息并汇编资料', io:'输入：原始问题 + 需求报告 + 执行方案；输出：《资料汇编》', gate:'high 检索 1 轮；max 追加 1 轮独立来源交叉验证；失败降级不中断' },
  verify:    { name:'真实性核验',     model:'pro',                  duty:'核对资料可信度、剔除存疑内容', io:'输入：执行方案 + 《资料汇编》+ 来源列表；输出：《核验报告》（可信要点/存疑项/修正信息）', gate:'无门禁' },
  draft:     { name:'模块制作',       model:'pro（含图片时 flash）', duty:'逐模块制作成品内容（含原始材料对照与防回退约束）', io:'输入：用户原始材料 + 需求报告 + 方案 + 核验报告 + 前序模块产出 + 当前模块定义；输出：本模块成品内容', gate:'HTML 产物自动进沙箱执行验证；评审不通过则整改重做' },
  score:     { name:'模块评分',       model:'flash',                duty:'对照模块验收标准评审并检查是否回退', io:'输入：模块定义 + 前序模块摘要 + 模块产出 + 沙箱报告；输出：JSON 评分', gate:'得分 ≥ 阈值通过进入下一模块；否则整改重做至上限，取历史最高分版本' },
  integrate: { name:'内容整合',       model:'pro（含图片时 flash）', duty:'合并各模块产出为完整成品（统一风格、消除冲突、修复遗留问题）', io:'输入：原始材料 + 需求报告 + 方案 + 全部模块产出；输出：整合成品', gate:'HTML 产物自动进沙箱执行验证；整体验收不通过则整改重做' },
  finalCheck:{ name:'整体验收',       model:'flash',                duty:'对照需求报告与整体验收标准做最终评审并检查回退', io:'输入：需求报告 + 整体验收标准 + 原始材料 + 整合成品 + 沙箱报告；输出：JSON 评分', gate:'得分 ≥ 阈值通过；否则整改重做至上限，取历史最高分版本' },
  output:    { name:'输出排版',       model:'pro（含图片时 flash）', duty:'把整合成品排版为最终回答并流式输出', io:'输入：需求报告 + 方案 + 整合成品 + 来源列表；输出：最终回答正文（Markdown 排版 + 参考来源）', gate:'无门禁（流水线终点）' }
};
// 调研步骤说明文件：11 个步骤的编码字典 + 档位规则 + 本次运行上下文
F.buildSuperStagesMd = function(m){
  var sp = m.super || {};
  var effort = sp.effort === 'max' ? 'max' : 'high';
  var lines = [];
  lines.push('# 超级思考调研步骤说明');
  lines.push('');
  lines.push('> 生成时间：' + C.nowDateStr());
  lines.push('> 说明：超级思考流水线共 ' + consts.SUPER_STAGES.length + ' 个步骤，下表为每个步骤的名称、阶段编码与职责。');
  lines.push('');
  if (sp.taskText || sp.planTitle){
    lines.push('## 本次运行上下文');
    lines.push('');
    if (sp.taskText) lines.push('- 任务：' + sp.taskText.replace(/\n/g, ' '));
    if (sp.planTitle) lines.push('- 方案标题：' + sp.planTitle);
    lines.push('- 档位：' + (effort === 'max' ? 'max（阈值 80，重做上限 3 次，深搜 2 轮）' : 'high（阈值 70，重做上限 2 次，深搜 1 轮）'));
    if (sp.startedAt) lines.push('- 开始时间：' + new Date(sp.startedAt).toLocaleString());
    lines.push('- 总耗时：' + C.fmtMs(sp.totalMs || (sp.startedAt ? Date.now() - sp.startedAt : 0)));
    lines.push('');
  }
  lines.push('## 步骤总览');
  lines.push('');
  lines.push('| 序号 | 步骤名称 | 阶段编码 | 默认模型 | 含图片时模型 |');
  lines.push('|---|---|---|---|---|');
  consts.SUPER_STAGES.forEach(function(s, i){
    var imgModel = (s.id === 'req' || s.id === 'draft' || s.id === 'output') ? 'flash' : (s.model === 'pro' ? 'pro' : 'flash');
    lines.push('| ' + (i+1) + ' | ' + s.name + ' | `' + s.id + '` | ' + (s.model === 'pro' ? 'V4 Pro' : 'V4.1 Flash') + ' | ' + (imgModel === 'pro' ? 'V4 Pro' : 'V4.1 Flash') + ' |');
  });
  lines.push('');
  lines.push('> 模型分配规则：联网检索与打分环节固定用 Flash；需求分析/模块制作/输出排版在含图片时强制 Flash；其余重推理环节用 Pro。');
  lines.push('');
  lines.push('## 各步骤详细说明');
  lines.push('');
  consts.SUPER_STAGES.forEach(function(s, i){
    var d = STAGE_DOCS[s.id] || {};
    lines.push('### ' + (i+1) + '. ' + (d.name || s.name) + '（编码：`' + s.id + '`）');
    lines.push('');
    lines.push('- 职责：' + (d.duty || ''));
    lines.push('- 模型：' + (d.model || ''));
    lines.push('- ' + (d.io || ''));
    lines.push('- 门禁：' + (d.gate || ''));
    lines.push('');
  });
  lines.push('## 档位规则');
  lines.push('');
  lines.push('| 档位 | 评分阈值 | 每道门禁重做上限 | 深度检索轮数 |');
  lines.push('|---|---|---|---|');
  lines.push('| 高（high） | 70 分 | 2 次整改 | 1 轮 |');
  lines.push('| 超高（max） | 80 分 | 3 次整改 | 2 轮（含交叉验证） |');
  lines.push('');
  lines.push('## 任务流程图结构');
  lines.push('');
  lines.push('方案制定完成后，任务流程图按「模块一 → 模块二 → … → 内容整合 → 整体验收 → 输出」展开；每个节点实时显示状态（待处理/制作中/整改第 n 次/验收通过/停止/出错），断点恢复时已完成节点跳过。');
  return lines.join('\n');
};
F.downloadSuperOutput = function(id){
  var m = F.findMessageById(id);
  if (!m){ App.ui.toast('消息不存在'); return; }
  var b = F.superFileBase(m);
  App.data.downloadFile('输出_' + b.title + '_' + b.stamp + '.md', '\ufeff' + F.buildSuperOutputMd(m), 'text/markdown;charset=utf-8');
  App.ui.toast('已下载输出文件（Markdown）');
};
F.downloadSuperProcess = function(id){
  var m = F.findMessageById(id);
  if (!m){ App.ui.toast('消息不存在'); return; }
  var b = F.superFileBase(m);
  App.data.downloadFile('思考过程_' + b.title + '_' + b.stamp + '.md', '\ufeff' + F.buildSuperProcessMd(m), 'text/markdown;charset=utf-8');
  App.ui.toast('已下载思考过程文件（Markdown）');
};
F.downloadSuperStages = function(id){
  var m = F.findMessageById(id);
  if (!m){ App.ui.toast('消息不存在'); return; }
  var b = F.superFileBase(m);
  App.data.downloadFile('调研步骤_' + b.title + '_' + b.stamp + '.md', '\ufeff' + F.buildSuperStagesMd(m), 'text/markdown;charset=utf-8');
  App.ui.toast('已下载调研步骤文件（Markdown）');
};
// 提取已完成部分为 Markdown（未经过整合与整体验收）
F.buildSuperPartialMd = function(m){
  var a = (m.super && m.super.artifacts) || {};
  var mods = Array.isArray(a.modules) ? a.modules : [];
  var passed = [];
  for (var i=0;i<mods.length;i++) if (mods[i].passed) passed.push({ idx: i+1, r: mods[i] });
  var lines = [];
  lines.push('# 已完成部分（超级思考中断提取）');
  lines.push('');
  lines.push('> 任务：' + ((m.super && m.super.taskText) || '（未记录）').replace(/\n/g, ' '));
  lines.push('> 提取时间：' + C.nowDateStr());
  lines.push('> 注意：以下内容仅包含已通过验收的模块，未经过内容整合与整体验收。');
  lines.push('');
  if (!passed.length){
    lines.push('（暂无已验收通过的模块，可先「继续执行」）');
  }
  for (var k=0;k<passed.length;k++){
    lines.push('## 模块 ' + passed[k].idx + '：' + passed[k].r.name);
    lines.push('');
    if (passed[k].r.content) lines.push(passed[k].r.content);
    lines.push('');
  }
  return lines.join('\n');
};
F.downloadSuperPartial = function(id){
  var m = F.findMessageById(id);
  if (!m){ App.ui.toast('消息不存在'); return; }
  var b = F.superFileBase(m);
  App.data.downloadFile('已完成部分_' + b.title + '_' + b.stamp + '.md', '\ufeff' + F.buildSuperPartialMd(m), 'text/markdown;charset=utf-8');
  App.ui.toast('已下载已完成部分（Markdown）');
};
/* ---------- 调度过程记录（新增第三个文件） ---------- */
F.buildSuperTraceMd = function(m){
  var sp = m.super || {};
  var sts = sp.stages || [];
  var trace = Array.isArray(sp.trace) ? sp.trace : [];
  var events = Array.isArray(sp.traceEvents) ? sp.traceEvents : [];
  var lines = [];
  lines.push('# 超级思考调度记录');
  lines.push('');
  lines.push('- 任务：' + (sp.taskText || '（未记录）').replace(/\n/g, ' '));
  lines.push('- 档位：' + (sp.effort === 'max' ? 'max' : 'high'));
  if (sp.startedAt) lines.push('- 开始时间：' + new Date(sp.startedAt).toLocaleString());
  lines.push('- 总耗时：' + C.fmtMs(sp.totalMs || 0));
  lines.push('');
  lines.push('## 调度概览');
  lines.push('');
  lines.push('| 环节 | 模型 | 状态 | 尝试 | 耗时 |');
  lines.push('|---|---|---|---|---|');
  for (var i=0;i<sts.length;i++){
    var st = sts[i];
    var statusTxt = st.status === 'done' ? '完成' : (st.status === 'error' ? '出错' : ((st.status === 'running' || st.status === 'retry') ? '中断' : '未执行'));
    lines.push('| ' + st.name + ' | ' + (st.model === 'deepseek-v4-pro' ? 'pro' : 'flash') + ' | ' + statusTxt + ' | ' + (st.tries || 1) + ' | ' + (st.ms != null ? C.fmtMs(st.ms) : '—') + ' |');
  }
  lines.push('');
  if (!trace.length){
    lines.push('## 调用明细');
    lines.push('');
    lines.push('（本次运行的调用明细未采集：请在新任务中查看）');
    return lines.join('\n');
  }
  lines.push('## 调用明细（每次 API 请求一条）');
  lines.push('');
  lines.push('| # | 时刻 | 环节 | 模型 | 思考 | 输入tokens | 思考tokens | 输出tokens | 缓存命中 | 耗时 | 结果 |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (var j=0;j<trace.length;j++){
    var tr = trace[j];
    var u = tr.usage || {};
    var tt = tr.t ? new Date(tr.t).toLocaleTimeString() : '—';
    lines.push('| ' + (j+1) + ' | ' + tt + ' | `' + (tr.stage || '') + '` | ' + (tr.model === 'deepseek-v4-pro' ? 'pro' : 'flash') + ' | ' + (tr.effort || '') + ' | ' + (u.prompt_tokens || 0) + ' | ' + ((u.completion_tokens_details && u.completion_tokens_details.reasoning_tokens) || 0) + ' | ' + (u.completion_tokens || 0) + ' | ' + (u.prompt_cache_hit_tokens || 0) + ' | ' + C.fmtMs(tr.ms) + ' | ' + (tr.ok ? '成功' : '失败') + (tr.note ? '（' + tr.note + '）' : '') + ' |');
  }
  lines.push('');
  lines.push('## 事件时间线');
  lines.push('');
  if (!events.length) lines.push('（无事件记录）');
  for (var k=0;k<events.length;k++){
    var ev = events[k];
    var evT = ev.t ? new Date(ev.t).toLocaleTimeString() : '';
    lines.push('- ' + (evT ? '[' + evT + '] ' : '') + (ev.text || ''));
  }
  lines.push('');
  lines.push('## 资源统计');
  lines.push('');
  var byStage = {};
  var totP = 0, totR = 0, totC = 0, totHit = 0, failCount = 0;
  for (var s2=0;s2<trace.length;s2++){
    var t2 = trace[s2];
    var u2 = t2.usage || {};
    var key = t2.stage || 'unknown';
    byStage[key] = byStage[key] || { calls: 0, prompt: 0, reasoning: 0, completion: 0, hit: 0 };
    byStage[key].calls++;
    byStage[key].prompt += u2.prompt_tokens || 0;
    byStage[key].reasoning += (u2.completion_tokens_details && u2.completion_tokens_details.reasoning_tokens) || 0;
    byStage[key].completion += u2.completion_tokens || 0;
    byStage[key].hit += u2.prompt_cache_hit_tokens || 0;
    totP += u2.prompt_tokens || 0;
    totR += (u2.completion_tokens_details && u2.completion_tokens_details.reasoning_tokens) || 0;
    totC += u2.completion_tokens || 0;
    totHit += u2.prompt_cache_hit_tokens || 0;
    if (!t2.ok) failCount++;
  }
  lines.push('- 总输入 ' + totP + ' tokens（缓存命中 ' + totHit + '）· 总思考 ' + totR + ' · 总输出 ' + totC);
  lines.push('- API 调用 ' + trace.length + ' 次 · 失败 ' + failCount + ' 次');
  lines.push('');
  lines.push('| 环节 | 调用次数 | 输入 | 思考 | 输出 | 缓存命中 |');
  lines.push('|---|---|---|---|---|---|');
  for (var key2 in byStage){
    var b = byStage[key2];
    lines.push('| `' + key2 + '` | ' + b.calls + ' | ' + b.prompt + ' | ' + b.reasoning + ' | ' + b.completion + ' | ' + b.hit + ' |');
  }
  lines.push('');
  lines.push('## 异常与降级日志');
  lines.push('');
  var anomalies = trace.filter(function(t3){ return !t3.ok || t3.note; });
  if (!anomalies.length) lines.push('（无异常事件）');
  for (var a=0;a<anomalies.length;a++){
    lines.push('- `' + anomalies[a].stage + '`：' + (anomalies[a].note || '失败'));
  }
  return lines.join('\n');
};
F.downloadSuperTrace = function(id){
  var m = F.findMessageById(id);
  if (!m){ App.ui.toast('消息不存在'); return; }
  var b = F.superFileBase(m);
  App.data.downloadFile('调度记录_' + b.title + '_' + b.stamp + '.md', '\ufeff' + F.buildSuperTraceMd(m), 'text/markdown;charset=utf-8');
  App.ui.toast('已下载调度记录（Markdown）');
};
})();
