/* research.js —— 超级思考启动前的用户调研（AI 动态生成澄清问题）
 * 依赖：core、api；运行时使用 ui 渲染弹窗
 * 档位规则：high 单轮 3 问；max 第一轮 3 问 + 第二轮追问 2 问（均可跳过）
 */
'use strict';
(function(){
var App = window.App;
var C = App.core;
var R = App.research = {};

// 生成一轮调研问题：返回 { questions: [...] }；失败返回 null（调用方降级为跳过调研）
R.genQuestions = async function(userText, prevAnswers, round, signal, trace){
  var prevTxt = '';
  if (prevAnswers && prevAnswers.length){
    prevTxt = '\n\n【用户上一轮的回答】\n' + prevAnswers.map(function(a){
      return '问：' + a.q + '\n答：' + (a.a || '（未回答）');
    }).join('\n') + '\n\n请基于这些回答，追问尚未明确、对任务结果影响大的关键点。';
  }
  var sys = '你是需求调研助手。用户即将开启一个多智能体流水线任务。请根据用户的任务描述' + (prevTxt ? '与上一轮回答' : '') + '，生成 ' + (round === 2 ? 2 : 3) + ' 个澄清问题，帮助准确理解用户的真实意图。问题聚焦：目标与使用场景、期望输出形式、约束与限制、成功/验收标准。要求：问题具体、开放（避免只能回答是/否的封闭问题），每个问题不超过 40 字。只输出 JSON 对象：{"questions":["问题1","问题2"]}，不要输出其他内容。';
  var usr = '用户任务描述：\n' + C.truncText(userText, 1500) + prevTxt;
  try {
    var res = await App.api.superStageCall([{ role:'system', content: sys }, { role:'user', content: usr }], { model: 'deepseek-flash', json: true, stageId: 'research', signal: signal, timeoutMs: 30000, applyMaxTokens: false, trace: trace });
    var o = JSON.parse(String(res.content || '').replace(/^```(json)?\s*/,'').replace(/```\s*$/,'').trim());
    var qs = (o && Array.isArray(o.questions)) ? o.questions.map(function(q){ return String(q).trim(); }).filter(function(q){ return q.length > 0; }).slice(0, round === 2 ? 2 : 3) : [];
    if (qs.length) return { questions: qs };
  } catch(e){}
  return null;
};
// 把调研问答组装为需求分析阶段的补充输入；无回答返回空字符串
R.researchUserText = function(asst){
  var rs = asst && asst.super && asst.super.research;
  var answers = (rs && Array.isArray(rs.answers)) ? rs.answers : [];
  if (!answers.length) return '';
  var lines = ['【用户调研问答】（用户在任务开始前的补充说明，请把其中的关键信息整合进《需求评价报告》各节）'];
  for (var i=0;i<answers.length;i++){
    lines.push((i+1) + '. 问：' + answers[i].q + '\n   答：' + (answers[i].a || '（未回答）'));
  }
  return lines.join('\n');
};
// 把调研文本注入需求分析阶段的消息块（文本块在前）；无调研文本时原样返回
R.injectIntoReqBlocks = function(blocks, text){
  if (!text) return blocks;
  var out = blocks.slice();
  if (out.length && out[0].type === 'text'){
    out[0] = { type:'text', text: text + '\n\n' + out[0].text };
  } else {
    out.unshift({ type:'text', text: text });
  }
  return out;
};
})();
