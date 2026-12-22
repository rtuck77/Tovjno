// За по-стари Android терминали: дребни липси се допълват, при твърде стара система се казва ясно.
(function () {
  if (!window.CSS || !CSS.supports('width', 'clamp(1px,2vw,3px)')) document.getElementById('css').href = 'style-old.css';
  if (!Array.prototype.findLast) Array.prototype.findLast = function (f) { for (var i = this.length - 1; i >= 0; i--) if (f(this[i], i, this)) return this[i]; };
  if (!Array.prototype.at) Array.prototype.at = function (i) { return this[i < 0 ? this.length + i : i]; };
  if (!String.prototype.replaceAll) String.prototype.replaceAll = function (a, b) { return this.split(a).join(b); };
  if (window.crypto && !crypto.randomUUID) crypto.randomUUID = function () { return Array.from(crypto.getRandomValues(new Uint8Array(16)), function (b) { return b.toString(16).padStart(2, '0'); }).join(''); };
  if (!('HTMLDialogElement' in window) || !('Worker' in window) || !window.crypto || !crypto.subtle || !('WebAssembly' in window)) document.body.innerHTML = '<p style="padding:24px;font:20px sans-serif">Системата на това устройство е твърде стара. Обнови „Android System WebView“ и отвори програмата пак.</p>';
})();
