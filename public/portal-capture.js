/* FoodHive portal capture. Run it on a Keeta, noon or Careem payout page
   while signed in. The first press starts recording the JSON responses the
   page itself loads (fetch and XHR). The next press copies the recorded
   responses to the clipboard, as { portal, captures }, for the dashboard to
   save with POST /api/portal-capture. Only the page's own responses are read:
   cookies, tokens and request headers are never copied, and nothing is sent
   from here. Responses that do not look like money or payout data are skipped.

   Comments are stripped when the bookmarklet is built, so keep code lines
   free of // comments. */
(function () {
  var KEY = '__fhPortalCap';
  var WANT = /settle|statement|payout|wallet|payment|earning|billing|finance|invoice|fund|transfer|bank/i;
  var st = window[KEY];
  if (st) {
    var text = JSON.stringify({ portal: st.portal, captures: st.items });
    if (st.items.length === 0) { console.log('[FoodHive] No payout responses recorded yet. Open the payout list, then press again.'); return; }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text);
    console.log('[FoodHive] Copied ' + st.items.length + ' payout responses for ' + st.portal + '.');
    return;
  }
  var host = location.hostname;
  var portal = /mykeeta/.test(host) ? 'keeta' : /noon/.test(host) ? 'noon' : /careem/.test(host) ? 'careem' : null;
  if (!portal) { console.log('[FoodHive] Open Keeta, noon or Careem and click this bookmark again.'); return; }
  st = window[KEY] = { portal: portal, items: [], seen: {} };

  function keep(url, method, status, raw) {
    var path;
    try { path = new URL(url, location.href).pathname; } catch (e) { return; }
    if (!WANT.test(path)) return;
    var body;
    try { body = JSON.parse(raw); } catch (e) { return; }
    if (!body || typeof body !== 'object') return;
    var key = method + ' ' + path + ' ' + status + ' ' + raw.length;
    if (st.seen[key]) return;
    st.seen[key] = true;
    st.items.push({ path: path, method: method, status: status, body: body });
  }

  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      return origFetch.apply(this, arguments).then(function (res) {
        var copy = res.clone();
        copy.text().then(function (t) { keep(url, method, res.status, t); }).catch(function () {});
        return res;
      });
    };
  }

  var XHR = window.XMLHttpRequest;
  if (XHR) {
    var open = XHR.prototype.open;
    var send = XHR.prototype.send;
    XHR.prototype.open = function (method, url) {
      this.__fhMeta = { method: String(method).toUpperCase(), url: String(url) };
      return open.apply(this, arguments);
    };
    XHR.prototype.send = function () {
      var self = this;
      this.addEventListener('loadend', function () {
        var m = self.__fhMeta;
        if (m && typeof self.responseText === 'string') keep(m.url, m.method, self.status, self.responseText);
      });
      return send.apply(this, arguments);
    };
  }
  console.log('[FoodHive] Recording payout responses on ' + portal + '. Open the payout list, then press this bookmark again to copy them.');
})();
