/* FoodHive brand status capture. The dashboard turns this file into a
   bookmarklet (Brand Status page > Update status). Run it on a partner portal
   page that lists each store with its online / offline state while signed in.
   It reads the stores, shows what it found, and puts JSON in a box for pasting
   into the dashboard. Nothing is sent anywhere from the portal tab.

   Per-portal readers go in READERS once each portal's store list is known; until
   then the generic table reader is used. Comments are stripped when the
   bookmarklet is built, so keep code lines free of // comments. */
(function () {
  var CHANNELS = [['talabat', 'Talabat'], ['deliveroo', 'Deliveroo'], ['careem', 'Careem'], ['keeta', 'Keeta 2.0'], ['noon', 'Noon']];
  var STATE_WORDS = { online: 'online', open: 'online', live: 'online', active: 'online', 'accepting orders': 'online', offline: 'offline', closed: 'offline', unavailable: 'offline', inactive: 'offline', paused: 'paused', busy: 'paused', 'temporarily closed': 'paused', 'on hold': 'paused' };
  var host = location.hostname.toLowerCase();
  var channel = null;
  for (var i = 0; i < CHANNELS.length; i++) if (host.indexOf(CHANNELS[i][0]) >= 0) { channel = CHANNELS[i][1]; break; }

  var READERS = {};

  function stateOf(text) {
    var t = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
    return STATE_WORDS[t] || null;
  }

  /* Generic reader: table rows (or ARIA rows) with a store name cell and a
     cell whose text is one of the state words. */
  function generic() {
    var out = [], seen = {};
    var rows = document.querySelectorAll('tr, [role="row"]');
    for (var r = 0; r < rows.length; r++) {
      var cells = rows[r].querySelectorAll('td, th, [role="cell"], [role="gridcell"]');
      if (cells.length < 2) continue;
      var name = null, state = null;
      for (var c = 0; c < cells.length; c++) {
        var t = (cells[c].innerText || '').trim();
        if (!t) continue;
        var st = stateOf(t);
        if (st && state == null) { state = st; continue; }
        if (name == null && /[a-zA-Z]{3,}/.test(t) && t.length < 120 && !st) name = t.split('\n')[0];
      }
      if (name && state && !seen[name]) { seen[name] = 1; out.push({ store: name, state: state }); }
    }
    return out;
  }

  function show(payload, note) {
    var json = JSON.stringify(payload);
    var box = document.createElement('div');
    box.setAttribute('style', 'position:fixed;z-index:2147483647;top:16px;right:16px;width:380px;max-height:80vh;overflow:auto;background:#fff;color:#1d1d1d;border:3px solid #FDCB3C;border-radius:8px;padding:12px;font:13px system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25)');
    var list = payload.rows.slice(0, 60).map(function (r) { return '<tr><td>' + String(r.store).replace(/</g, '&lt;') + '</td><td style="text-align:right">' + r.state + '</td></tr>'; }).join('');
    box.innerHTML = '<b>FoodHive status: ' + (payload.channel || 'unknown aggregator') + '</b><div style="margin:6px 0">' + note + '</div>' +
      (payload.rows.length ? '<table style="width:100%;border-collapse:collapse;font-size:12px">' + list + '</table>' : '') +
      '<textarea style="width:100%;height:70px;margin-top:6px;font:11px monospace"></textarea>' +
      '<button style="margin-top:6px;padding:4px 10px;background:#1d1d1d;color:#FDCB3C;border:0;border-radius:4px;cursor:pointer">Close</button>';
    box.querySelector('textarea').value = json;
    box.querySelector('button').onclick = function () { box.remove(); };
    document.body.appendChild(box);
    box.querySelector('textarea').select();
  }

  if (!channel) { show({ channel: null, rows: [] }, 'This page is not a known aggregator (Talabat, Deliveroo, Careem, Keeta or Noon). Open its store list and run this again.'); return; }
  var rows = (READERS[channel] || generic)();
  var payload = { channel: channel, capturedAt: Date.now(), rows: rows };
  show(payload, rows.length ? rows.length + ' stores found. Copy the text below and paste it into the dashboard.' : 'No stores with a status were found on this page. Open the store list, then run this again.');
})();
