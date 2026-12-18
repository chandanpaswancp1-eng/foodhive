// ---------------- render & navigation ----------------
// ================= BRANCH (kitchen) SELECTION =================
// One dashboard, two branches: Motor City (GrubCENTER) and Jaddaf
// (UrbanPiper). The branch is a normal filter (S.f.location), chosen from the
// Branch filter on Order Details or a kitchen comparison table's header.
function lsGet(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (_) {} }
// The branch used to be remembered per browser; a stale saved choice would
// now filter silently, so drop it.
try { localStorage.removeItem('fh_kitchen_v1'); } catch (_) {}
function setKitchen(k) {
  S.f.location = k;
  S.selLocs.clear();
  syncFilterUI();
  render();
}

// ================= NAV SECTIONS =================
// Collapsible groups; the open/closed state is remembered per browser. The
// active page stays visible even inside a closed group.
(function initNavSections() {
  const KEY = 'fh_nav_closed_v1';
  let closed = [];
  try { closed = JSON.parse(lsGet(KEY) || '[]'); } catch (_) {}
  $$('#nav .nav-sec').forEach(sec => {
    if (closed.includes(sec.dataset.sec)) sec.classList.add('closed');
    const h = $('.nav-sec-h', sec);
    h.setAttribute('aria-expanded', String(!sec.classList.contains('closed')));
    h.onclick = () => {
      sec.classList.toggle('closed');
      h.setAttribute('aria-expanded', String(!sec.classList.contains('closed')));
      lsSet(KEY, JSON.stringify($$('#nav .nav-sec.closed').map(x => x.dataset.sec)));
    };
  });
})();

