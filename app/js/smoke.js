/* smoke.js —— HTML 沙箱执行验证（CSP + 错误探针 + iframe 冒烟测试）
 * 依赖：core.js
 */
'use strict';
(function(){
var App = window.App;
var K = App.smoke = {};

// CSP：禁网、禁外部资源，仅允许内联脚本/样式与本地 data/blob 资源
K.SMOKE_CSP = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; media-src data: blob:">';
// 探针：在产物代码执行前注册错误采集（window.onerror / unhandledrejection / console.error 劫持），
// 用内存版 localStorage/sessionStorage 替代（opaque origin 下访问会抛 SecurityError），
// load 后回发 ready 心跳，错误实时 postMessage 回父页面
K.SMOKE_PROBE = '<script>(function(){'
  + 'var __e=[];'
  + 'function __rep(t,m,s,l){__e.push({t:t,m:String(m==null?"":m).slice(0,500),s:String(s||"").slice(0,200),l:l||0});}'
  + 'window.onerror=function(m,s,l,c,e){__rep("error",m,s,l);return false;};'
  + 'window.addEventListener("unhandledrejection",function(ev){var r=ev&&ev.reason;__rep("rejection",(r&&r.message)||String(r));});'
  + 'try{var __ce=console.error.bind(console);console.error=function(){try{__ce.apply(null,arguments);}catch(x){}try{__rep("console",Array.prototype.slice.call(arguments).map(function(a){try{return typeof a==="string"?a:JSON.stringify(a);}catch(x2){return String(a);}}).join(" "));}catch(x3){}};}catch(x){}'
  + 'try{var __mem={};var __mk=function(){return {getItem:function(k){return Object.prototype.hasOwnProperty.call(__mem,k)?__mem[k]:null;},setItem:function(k,v){__mem[k]=String(v);},removeItem:function(k){delete __mem[k];},clear:function(){for(var k in __mem){delete __mem[k];}},key:function(i){return Object.keys(__mem)[i]||null;},get length(){return Object.keys(__mem).length;}};};Object.defineProperty(window,"localStorage",{configurable:true,get:__mk});Object.defineProperty(window,"sessionStorage",{configurable:true,get:__mk});}catch(x){}'
  + 'function __ping(){try{parent.postMessage({__smoke:{type:"ready",errs:__e.slice()}},"*");}catch(x){}}'
  + 'if(document.readyState==="complete"){setTimeout(__ping,0);}else{window.addEventListener("load",function(){setTimeout(__ping,0);});}'
  + 'setInterval(function(){if(__e.length){try{parent.postMessage({__smoke:{type:"errors",errs:__e}},"*");}catch(x){}}},200);'
  + '})();</scr' + 'ipt>';

K.isFullHtml = function(text){
  return /<html[\s>]/i.test(text || '') && /<body[\s>]/i.test(text || '');
};
K.wrapHtmlForSmoke = function(html){
  if (/<head[^>]*>/i.test(html)){
    return html.replace(/<head[^>]*>/i, function(h){ return h + K.SMOKE_CSP + K.SMOKE_PROBE; });
  }
  return K.SMOKE_CSP + K.SMOKE_PROBE + html;
};
// 沙箱冒烟执行：返回 { status: 'ok' | 'error' | 'timeout', errors: [...] }
K.runHtmlSmoke = function(html, timeoutMs){
  timeoutMs = timeoutMs || 10000;
  return new Promise(function(resolve){
    var iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.style.cssText = 'position:fixed;left:-99999px;top:0;width:800px;height:600px;border:0;visibility:hidden;';
    var done = false, errs = [], gotReady = false;
    var timer = setTimeout(function(){ finish('timeout'); }, timeoutMs);
    function finish(reason){
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      resolve({ status: reason, errors: errs.slice(0, 20) });
    }
    function onMsg(ev){
      if (!ev.data || !ev.data.__smoke) return;
      if (ev.source !== iframe.contentWindow) return;
      var d = ev.data.__smoke;
      if (d.type === 'ready'){
        gotReady = true;
        if (d.errs && d.errs.length) errs = d.errs;
        if (errs.length) { finish('error'); return; }
        // 启动正常后继续观察 2 秒，捕捉紧随启动的运行时错误
        clearTimeout(timer);
        timer = setTimeout(function(){ finish(errs.length ? 'error' : 'ok'); }, 2000);
      } else if (d.type === 'errors'){
        errs = d.errs || [];
      }
    }
    window.addEventListener('message', onMsg);
    document.body.appendChild(iframe);
    iframe.srcdoc = K.wrapHtmlForSmoke(html);
  });
};
K.smokeReportText = function(rep){
  if (!rep) return '【验证状态】产物未执行运行验证（不是完整 HTML，请以静态走查方式更严格地评审逻辑正确性）';
  var head = '【沙箱执行报告】产物已在浏览器沙箱中实际运行验证。';
  if (rep.status === 'ok') return head + '\n结果：正常启动运行，观察窗口内无任何错误。';
  if (rep.status === 'timeout') return head + '\n结果：超时无响应（加载后 10 秒内未进入运行状态，可能存在死循环或脚本卡死）。';
  var lines = [head, '结果：运行报错，共 ' + rep.errors.length + ' 条：'];
  rep.errors.forEach(function(e, i){
    lines.push((i+1) + '. [' + (e.t || 'unknown') + '] ' + (e.m || '') + (e.s ? '（位置：' + e.s + (e.l ? ':' + e.l : '') + '）' : ''));
  });
  return lines.join('\n');
};
})();
