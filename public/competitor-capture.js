/* FoodHive competitor menu capture (bookmarklet). Run it on a delivery-app menu
   page that is open in your own browser. It reads only what is on screen: each
   price with the nearest dish name above it and the last section heading. The
   result opens in a box to check and copy into the dashboard's Update menu
   window. Nothing is sent anywhere by this script.
   Keep this file free of comment lines starting with two slashes: it is built
   into a single bookmarklet line. */
(function () {
  var PRICE = /^\s*(?:AED|Dhs\.?)?\s*(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:AED|Dhs\.?)?\s*$/i;
  var NAME_OK = /[a-z]{3}/i;
  var items = [], seen = {}, heading = 'Other', lastName = null;
  var all = document.body ? document.body.querySelectorAll('*') : [];
  for (var i = 0; i < all.length; i++) {
    var el = all[i];
    if (el.children.length) continue;
    var text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (/^H[1-4]$/.test(el.tagName) && text.length <= 40) {
      if (el.tagName === 'H2' || el.tagName === 'H3') heading = text;
      lastName = null;
      continue;
    }
    var m = text.match(PRICE);
    if (m && lastName) {
      var price = parseFloat(m[1].replace(',', '.'));
      var key = lastName.toLowerCase();
      if (price > 0 && price <= 10000 && !seen[key]) {
        seen[key] = true;
        items.push({ item: lastName, category: heading, price: price });
      }
      lastName = null;
      continue;
    }
    if (!m && text.length >= 3 && text.length <= 80 && NAME_OK.test(text) && !/^\d/.test(text)) lastName = text;
  }
  var payload = JSON.stringify({ platform: location.hostname.replace(/^www\./, ''), capturedAt: Date.now(), items: items });
  var box = document.createElement('div');
  box.style.cssText = 'position:fixed;top:10px;right:10px;z-index:2147483647;width:360px;max-height:80vh;background:#fff;color:#1d1d1d;border:2px solid #1d1d1d;border-radius:10px;padding:12px;font:12px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25);';
  box.innerHTML = '<div style="font-weight:700;margin-bottom:6px">FoodHive competitor capture · ' + items.length + ' items</div>' +
    '<div style="margin-bottom:6px">Check the list, then copy it into the dashboard (Competitor Menus → Update menu). Dish names and categories are read from the page and may need a fix.</div>' +
    '<textarea style="width:100%;height:160px;font:11px monospace"></textarea>' +
    '<div style="margin-top:6px;display:flex;gap:6px"><button type="button" data-copy style="padding:4px 10px;background:#FDCB3C;border:1px solid #1d1d1d;border-radius:6px;cursor:pointer">Copy</button>' +
    '<button type="button" data-close style="padding:4px 10px;border:1px solid #1d1d1d;border-radius:6px;background:#fff;cursor:pointer">Close</button></div>';
  document.body.appendChild(box);
  var ta = box.querySelector('textarea');
  ta.value = payload;
  ta.select();
  box.querySelector('[data-copy]').onclick = function () { ta.select(); try { document.execCommand('copy'); } catch (e) {} };
  box.querySelector('[data-close]').onclick = function () { box.remove(); };
})();
