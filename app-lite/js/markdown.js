/* markdown.js —— Markdown 渲染器（HTML 归一化/代码块）
 * 依赖：core.js
 */
'use strict';
(function(){
var App = window.App;
var C = App.core;
var M = App.md = {};

M.inlineMd = function(t){
  t = C.escapeHtml(t);
  t = t.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  t = t.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  t = t.replace(/(^|[\s(（])(https?:\/\/[^\s<>"'）)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
  // 白名单 HTML 直通：换行、表格与折叠块（normalizeHTML 已清洗为安全形态）
  t = t.replace(/&lt;(\/?)(table|thead|tbody|tr|td|th|details|summary|br)&gt;/g, '<$1$2>');
  return t;
};
// HTML 归一化：把 AI 输出中的常见 HTML 转成可渲染形态（白名单直通 / 转 markdown / 剥壳）
M.normalizeHTML = function(src){
  if (!src || src.indexOf('<') < 0) return src;
  // 换行
  src = src.replace(/<br\s*\/?>/gi, '\n');
  // 标题
  src = src.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, function(m, lv, t){
    return '\n\n' + '######'.slice(0, +lv) + ' ' + t.replace(/\s+/g, ' ').trim() + '\n\n';
  });
  // 列表
  src = src.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1');
  src = src.replace(/<\/?(ul|ol)[^>]*>/gi, '\n');
  // 行内语义 → markdown 等价
  src = src.replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**');
  src = src.replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*');
  src = src.replace(/<(del|s|strike)[^>]*>([\s\S]*?)<\/\1>/gi, '~~$2~~');
  src = src.replace(/<(u|mark|sub|sup|span|font)[^>]*>([\s\S]*?)<\/\1>/gi, '$2');
  src = src.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`');
  // 链接与图片
  src = src.replace(/<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)');
  src = src.replace(/<img\s+[^>]*src=["']([^"']+)["'][^>]*\/?>/gi, '\n\n![图片]($1)\n\n');
  // 段落/容器 → 空行分隔
  src = src.replace(/<\/?(p|div|section|article|blockquote|pre|center|form)[^>]*>/gi, '\n');
  // 表格与折叠块：白名单直通（仅保留标签名，丢弃属性）
  src = src.replace(/<(table|thead|tbody|tr|t[dh]|details|summary)\b[^>]*>/gi, function(tag){
    var m = /^<(\/?)([a-z]+)/i.exec(tag);
    return '<' + (m[1] || '') + m[2].toLowerCase() + '>';
  });
  // 分割线
  src = src.replace(/<hr\s*\/?>/gi, '\n\n---\n\n');
  // 其余未知标签剥壳保留内容（白名单表格/折叠块除外；如 <stdio.h> 含特殊字符不会被误伤）
  src = src.replace(/<\/?(?!(?:table|thead|tbody|tr|td|th|details|summary)\b)[a-zA-Z][a-zA-Z0-9-]*(\s[^<>]*)?\/?>/g, '');
  // 收敛多余空行
  src = src.replace(/\n{4,}/g, '\n\n\n');
  return src;
};
// 去除来源标题/摘要中残留的 HTML 标签
M.stripHtml = function(s){
  return String(s == null ? '' : s)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?(table|thead|tbody|tr|td|th|div|p|span|b|i|em|strong|a|li|ul|ol|h[1-6])\b[^>]*>/gi, '')
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(\s[^<>]*)?\/?>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
};
M.renderMarkdown = function(src){
  if (!src) return '';
  var codes = [];
  src = src.replace(/```([\w+#.-]*)[ \t]*\r?\n([\s\S]*?)(```|$)/g, function(m, lang, code){
    codes.push({ lang: lang||'', code: code.replace(/\n$/,'') });
    return '\u0000C'+(codes.length-1)+'\u0000';
  });
  // HTML 归一化
  src = M.normalizeHTML(src);
  var lines = src.split('\n');
  var out = [];
  var i = 0;
  function isBlockStart(l){
    var t = l.trim();
    return /^#{1,6}\s/.test(t) || /^\s*[-*+]\s+/.test(l) || /^\s*\d+[.)]\s+/.test(l)
        || t.startsWith('|') || t.startsWith('>') || /^(\s*[-*_])\s*(\1\s*){2,}$/.test(l) || t.startsWith('```');
  }
  while (i < lines.length){
    var line = lines[i].replace(/\r$/,'');
    if (!line.trim()){ i++; continue; }
    var m;
    // 标题
    m = line.match(/^(#{1,6})\s+(.*)$/);
    if (m){ var h = m[1].length; out.push('<h'+h+'>'+M.inlineMd(m[2])+'</h'+h+'>'); i++; continue; }
    // 分割线
    if (/^(\s*[-*_])\s*(\1\s*){2,}$/.test(line)){ out.push('<hr>'); i++; continue; }
    // 引用
    if (/^>\s?/.test(line)){
      var bq = [];
      while (i < lines.length){
        var bl = lines[i].replace(/\r$/,'');
        if (!/^>\s?/.test(bl)) break;
        bq.push(bl.replace(/^>\s?/,''));
        i++;
      }
      out.push('<blockquote>'+M.renderMarkdown(bq.join('\n'))+'</blockquote>');
      continue;
    }
    // 列表
    if (/^\s*[-*+]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)){
      var isUl = /^\s*[-*+]/.test(line);
      var items = [];
      while (i < lines.length){
        var ll = lines[i].replace(/\r$/,'');
        var it = isUl ? ll.match(/^\s*[-*+]\s+(.*)$/) : ll.match(/^\s*\d+[.)]\s+(.*)$/);
        if (!it) break;
        items.push(it[1]);
        i++;
      }
      var tag = isUl ? 'ul' : 'ol';
      out.push('<'+tag+'>'+items.map(function(x){ return '<li>'+M.inlineMd(x)+'</li>'; }).join('')+'</'+tag+'>');
      continue;
    }
    // 表格
    if (line.trim().startsWith('|') && i+1 < lines.length){
      var sep = lines[i+1].replace(/\r$/,'').trim();
      if (sep.indexOf('-') >= 0 && /^\|?[\s:|-]+\|?$/.test(sep)){
        function splitRow(l){ return l.trim().replace(/^\|/,'').replace(/\|$/,'').split('|').map(function(s){ return s.trim(); }); }
        var head = splitRow(line);
        i += 2;
        var rows = [];
        while (i < lines.length){
          var rl = lines[i].replace(/\r$/,'').trim();
          if (!rl.startsWith('|')) break;
          rows.push(splitRow(rl));
          i++;
        }
        var th = head.map(function(c){ return '<th>'+M.inlineMd(c)+'</th>'; }).join('');
        var trs = rows.map(function(r){
          return '<tr>'+r.map(function(c){ return '<td>'+M.inlineMd(c)+'</td>'; }).join('')+'</tr>';
        }).join('');
        out.push('<table><thead><tr>'+th+'</tr></thead><tbody>'+trs+'</tbody></table>');
        continue;
      }
    }
    // 段落
    var p = [line];
    i++;
    while (i < lines.length){
      var pl = lines[i].replace(/\r$/,'');
      if (!pl.trim()) break;
      if (isBlockStart(pl)) break;
      p.push(pl);
      i++;
    }
    out.push('<p>'+M.inlineMd(p.join('<br>'))+'</p>');
  }
  var html = out.join('');
  html = html.replace(/\u0000C(\d+)\u0000/g, function(mm, idx){
    var c = codes[+idx];
    return '<div class="codeblock"><div class="codeblock-head"><span>'+C.escapeHtml(c.lang||'text')+'</span>'
         + '<button class="code-copy" type="button">复制</button></div>'
         + '<pre><code>'+C.escapeHtml(c.code)+'</code></pre></div>';
  });
  return html;
};
})();
