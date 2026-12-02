/* attachments.js —— 图片压缩与文本文件读取
 * 依赖：core.js；运行时使用 ui.renderAttachPreview/toast/updateSendEnabled
 */
'use strict';
(function(){
var App = window.App;
var C = App.core;
var A = App.attach = {};
var consts = C.consts;
var state = C.state;

A.fileToDataURL = function(file){
  return new Promise(function(resolve, reject){
    var fr = new FileReader();
    fr.onload = function(){ resolve(fr.result); };
    fr.onerror = reject;
    fr.readAsDataURL(file);
  });
};
A.loadImageEl = function(src){
  return new Promise(function(resolve, reject){
    var img = new Image();
    img.onload = function(){ resolve(img); };
    img.onerror = reject;
    img.src = src;
  });
};
A.hasAlpha = function(canvas){
  try {
    var ctx = canvas.getContext('2d');
    var d = ctx.getImageData(0,0,canvas.width,canvas.height).data;
    var step = Math.max(1, Math.floor(d.length/4/300000));
    for (var i=3;i<d.length;i+=4*step){
      if (d[i] < 250) return true;
    }
  } catch(e){}
  return false;
};
// 压缩图片：长边不超过 1280，JPEG(无透明)/PNG(有透明)
A.compressImage = function(dataUrl){
  return A.loadImageEl(dataUrl).then(function(img){
    var maxEdge = 1280;
    var w = img.naturalWidth, h = img.naturalHeight;
    if (Math.max(w,h) > maxEdge){
      var k = maxEdge / Math.max(w,h);
      w = Math.round(w*k); h = Math.round(h*k);
    }
    var canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    var ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    if (A.hasAlpha(canvas)) return canvas.toDataURL('image/png');
    return canvas.toDataURL('image/jpeg', 0.85);
  }).catch(function(){ return dataUrl; });
};
A.readFileText = function(file){
  return new Promise(function(resolve, reject){
    var fr = new FileReader();
    fr.onload = function(){ resolve(String(fr.result)); };
    fr.onerror = reject;
    fr.readAsText(file);
  });
};
A.addAttachments = async function(files){
  var list = Array.prototype.slice.call(files || []);
  for (var i=0;i<list.length;i++){
    var f = list[i];
    if (!f) continue;
    var isImage = f.type && f.type.indexOf('image/') === 0;
    if (isImage){
      if (state.pendingImages.length >= 4){ App.ui.toast('最多同时发送 4 张图片'); continue; }
      if (f.size > 30*1024*1024){ App.ui.toast('图片过大（超过 30MB）：' + f.name); continue; }
      try {
        var raw = await A.fileToDataURL(f);
        var compressed = await A.compressImage(raw);
        state.pendingImages.push(compressed);
        App.ui.renderAttachPreview();
      } catch(e){ App.ui.toast('图片读取失败：' + f.name); }
      continue;
    }
    var ext = C.fileExt(f.name);
    if (!(ext in consts.FILE_TEXT_EXTS)){ App.ui.toast('不支持的文件类型：' + (ext ? '.'+ext : f.name)); continue; }
    if (f.size > consts.FILE_READ_MAX){ App.ui.toast('文件过大（超过 10MB）：' + f.name); continue; }
    if (state.pendingFiles.length >= 4){ App.ui.toast('最多同时发送 4 个文件'); break; }
    try {
      var text = await A.readFileText(f);
      if (text.indexOf('\u0000') >= 0){ App.ui.toast('不是文本文件：' + f.name); continue; }
      if (!text.trim()){ App.ui.toast('文件内容为空：' + f.name); continue; }
      var truncated = text.length > consts.FILE_CONTENT_MAX;
      if (truncated) text = text.slice(0, consts.FILE_CONTENT_MAX);
      state.pendingFiles.push({ name: f.name, size: f.size, content: text, truncated: truncated });
      App.ui.renderAttachPreview();
    } catch(e){ App.ui.toast('文件读取失败：' + f.name); }
  }
  App.ui.updateSendEnabled();
};
})();
