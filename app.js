/* Lancet's Log - app code
   Plain JavaScript, no frameworks, no servers. Everything is saved in the
   browser's own storage ("localStorage") on this device only.

   Map of this file:
     1. Saved data       2. Small helpers     3. Stock / insulin maths
     4. Today screen     5. Logging pop-up    6. Reports + charts
     7. Pens screen      8. Settings          9. Start-up
*/
(function () {
  'use strict';

  /* ================================================================
     1. SAVED DATA
     ================================================================ */
  var KEY = 'lancetsLog.v1';
  var NHS_URL = 'https://www.nhsapp.service.nhs.uk/login';
  var TAGS = ['Before driving', 'Feeling low', 'Feeling unwell', 'After a meal', 'Before bed', 'Exercise'];

  function defaults() {
    return {
      v: 1,
      entries: [],          // every reading: {id,date,slot,glucose,units,tag,note,ts,stockCost,demo}
      stockUnits: 0,        // units of insulin left in total
      settings: {
        low: 4.0, high: 10.0,           // target range, mmol/L
        size: 'large',                  // text size
        theme: 'default',               // default | bright | calm | contrast
        incognito: false,               // chose to carry on without saving name/NHS number
        stockSet: false, stockSetAt: '', unitsPerPen: 300, prime: 0,
        remindMode: 'days', remindDays: 7, remindPens: 1,
        demo: false, demoNo: false, installDismissed: false,
        me: { name: '', nhs: '' }       // optional, kept on this phone only
      }
    };
  }

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return defaults();
      var o = JSON.parse(raw), d = defaults();
      return {
        v: 1,
        entries: Array.isArray(o.entries) ? o.entries : [],
        stockUnits: Number(o.stockUnits) || 0,
        settings: Object.assign(d.settings, o.settings || {})
      };
    } catch (e) { return defaults(); }
  }

  var firstRun = false;
  try { firstRun = !localStorage.getItem(KEY); } catch (e) { }
  var S = load();
  // Tidy-up: remove any leftover sample entries from earlier test versions.
  var hadSample = S.entries.some(function (e) { return e.demo; }) || S.settings.demo;
  if (hadSample && S.settings.demoV !== 2) {
    S.entries = S.entries.filter(function (e) { return !e.demo; });
    S.settings.demo = false; delete S.settings.demoVer;
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { }
  }
  // Tidy-up: test strips are no longer tracked, so drop any old strip figures.
  if (S.settings.sup && S.settings.sup.strips) delete S.settings.sup.strips;
  S.entries.forEach(function (e) { if (e.stripCost !== undefined) delete e.stripCost; });
  // New card added later: switch it on once for people who already had the app.

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); return true; }
    catch (e) { toast('Could not save. Storage may be full or blocked.'); return false; }
  }

  /* ================================================================
     2. SMALL HELPERS
     ================================================================ */
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var pad = function (n) { return String(n).padStart(2, '0'); };
  var ymd = function (d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  var fromYmd = function (s) { var p = s.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
  var addDays = function (d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; };
  var startOfToday = function () { var d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  var fmtLong = function (d) { return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); };
  var fmtShort = function (d) { return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };
  var fmtTime = function (iso) { return new Date(iso).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }); };
  var fmtG = function (g) { return Number(g).toFixed(1); };
  var fmtU = function (u) { return Number.isInteger(u) ? String(u) : Number(u).toFixed(1); };
  var fmtN = function (n) { return Number(n).toLocaleString('en-GB'); };
  var newId = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var SLOT_NAME = { AM: 'Morning', PM: 'Evening', EXTRA: 'Extra' };

  var toastTimer;
  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  /* Is a glucose number low, high or in range? Uses the user's own targets. */
  var STATUS = { low: { label: 'Low', icon: '▼' }, high: { label: 'High', icon: '▲' }, 'in': { label: 'In range', icon: '✓' } };
  function status(g) { return g < S.settings.low ? 'low' : (g > S.settings.high ? 'high' : 'in'); }
  function chip(g) {
    var s = status(g);
    return '<span class="chip chip-' + s + '"><span aria-hidden="true">' + STATUS[s].icon + '</span> ' + STATUS[s].label + '</span>';
  }

  var todayEntries = function () { var t = ymd(new Date()); return S.entries.filter(function (e) { return e.date === t; }); };
  var findSlot = function (slot) { return todayEntries().filter(function (e) { return e.slot === slot; })[0]; };
  var findId = function (id) { return S.entries.filter(function (e) { return e.id === id; })[0]; };

  /* ================================================================
     3. STOCK / INSULIN MATHS
     ================================================================ */
  // Does this entry count against the pen stock? Not sample data, and not
  // anything logged before the stock was last counted.
  function counts(e) {
    return !e.demo && S.settings.stockSet && e.ts >= S.settings.stockSetAt;
  }
  function costOf(units) { return units > 0 ? units + (Number(S.settings.prime) || 0) : 0; }

  // Set an entry's units and adjust the stock by the difference.
  function setUnits(e, units) {
    var newCost = (units != null && counts(e)) ? costOf(units) : 0;
    var oldCost = e.stockCost || 0;
    if (counts(e) || oldCost) { S.stockUnits = Math.max(0, S.stockUnits - (newCost - oldCost)); }
    e.units = units;
    e.stockCost = newCost;
    supAdjust('needles', e, 'needleCost', (units > 0 && supCounts('needles', e)) ? 1 : 0);
  }
  function removeEntry(e) {
    if (e.stockCost) S.stockUnits += e.stockCost;
    SUPPLIES.forEach(function (s) { if (e[s.field]) supCfg(s.k).count += e[s.field]; });
    S.entries = S.entries.filter(function (x) { return x.id !== e.id; });
  }

  // Average units used per day over the last 14 days (real entries only).
  function avgDaily() {
    var today = startOfToday(), cutoff = addDays(today, -13);
    var recent = S.entries.filter(function (e) { return !e.demo && e.units > 0 && fromYmd(e.date) >= cutoff; });
    if (!recent.length) return 0;
    var first = recent.reduce(function (m, e) { var d = fromYmd(e.date); return d < m ? d : m; }, today);
    var span = Math.min(14, Math.round((today - first) / 86400000) + 1);
    var sum = recent.reduce(function (s, e) { return s + e.units + (Number(S.settings.prime) || 0); }, 0);
    return sum / span;
  }


  // ---- Needles: one per injection, counted down automatically like the insulin ----
  var SUPPLIES = [
    { k: 'needles', name: 'Needles', field: 'needleCost' }   // one needle per injection
  ];
  function supCfg(k) {
    var s = S.settings.sup; if (!s) s = S.settings.sup = {};
    if (!s[k]) s[k] = { set: false, count: 0, setAt: '' };
    return s[k];
  }
  function supCounts(k, e) { var c = supCfg(k); return c.set && !e.demo && e.ts >= c.setAt; }
  function supAdjust(k, e, field, newCost) {
    var c = supCfg(k), old = e[field] || 0;
    if (newCost !== old) c.count = Math.max(0, c.count - (newCost - old));
    e[field] = newCost;
  }
  function supAvg(k) {
    var today = startOfToday(), cutoff = addDays(today, -13);
    var rec = S.entries.filter(function (e) { return !e.demo && fromYmd(e.date) >= cutoff && e.units > 0; });
    if (!rec.length) return 0;
    var first = rec.reduce(function (m, e) { var d = fromYmd(e.date); return d < m ? d : m; }, today);
    return rec.length / Math.min(14, Math.round((today - first) / 86400000) + 1);
  }
  function supRemindDays() { return Number(S.settings.supRemindDays) || 14; }
  function supInfo(k) {
    var c = supCfg(k), avg = supAvg(k), days = avg > 0 ? c.count / avg : null, low = false;
    if (c.set) low = c.count <= 0 || (days !== null ? days <= supRemindDays() : c.count <= 10);
    return { set: c.set, count: c.count, avg: avg, days: days, low: low };
  }
  var dayTxt = function (d) { var n = Math.floor(d); return n + ' day' + (n === 1 ? '' : 's'); };
  // One list for insulin and needles. Sample data shows made-up figures (never saved).
  function stockItems() {
    var i = stockInfo(), out = [], demo = !!S.settings.demo;
    var insText = i.units <= 0 ? 'none left' : (i.days !== null ? 'about ' + dayTxt(i.days) + ' left' : fmtPens(i.pens) + ' pens left');
    if (i.set) out.push({ k: 'insulin', name: 'Insulin', set: true, low: i.low, text: insText + (i.days !== null && i.units > 0 ? ' · ' + fmtPens(i.pens) + ' pens' : '') });
    else out.push({ k: 'insulin', name: 'Insulin', set: false, low: false, text: 'not counted yet' });
    SUPPLIES.forEach(function (s) {
      var x = supInfo(s.k);
      if (x.set) out.push({ k: s.k, name: s.name, set: true, low: x.low, text: x.count <= 0 ? 'none left' : fmtN(Math.round(x.count)) + ' left' + (x.days !== null ? ' \u00b7 about ' + dayTxt(x.days) : '') });
      else out.push({ k: s.k, name: s.name, set: false, low: false, text: 'not counted yet' });
    });
    return out;
  }
  var lowItems = function () { return stockItems().filter(function (x) { return x.low; }); };
  function stockRowsHtml(items) {
    return '<ul class="stk">' + items.map(function (x) {
      return '<li class="' + (x.low ? 'low' : (x.set ? '' : 'unset')) + '"><span class="stk-name">' + (x.low ? '<span aria-hidden="true">▲</span> ' : '') + esc(x.name) + '</span><span class="stk-text">' + esc(x.text) + '</span></li>';
    }).join('') + '</ul>';
  }

  function stockInfo() {
    var size = Number(S.settings.unitsPerPen) || 300;
    var avg = avgDaily();
    var units = S.stockUnits;
    var pens = units / size;
    var days = avg > 0 ? units / avg : null;
    var low = false;
    if (S.settings.stockSet) {
      if (units <= 0) low = true;
      else if (S.settings.remindMode === 'pens') low = pens <= Number(S.settings.remindPens);
      else low = days !== null && days <= Number(S.settings.remindDays);
    }
    return { set: S.settings.stockSet, units: units, pens: pens, size: size, avg: avg, days: days, low: low };
  }
  var fmtPens = function (p) { var r = Math.round(p * 10) / 10; return Number.isInteger(r) ? String(r) : r.toFixed(1); };

  function lowStockHtml(items, compact) {
    if (!items || !items.length) return '';
    var names = items.map(function (x) { return x.name; }).join(', ');
    if (compact) return '<div class="notice notice-warn compact" role="alert"><strong>Low: ' + esc(names) + '</strong><a class="btn btn-primary" href="' + NHS_URL + '" target="_blank" rel="noopener noreferrer">Order now</a></div>';
    return '<div class="notice notice-warn" role="alert"><h2>Time to order more</h2>' + stockRowsHtml(items) +
      '<a class="btn btn-primary btn-wide" href="' + NHS_URL + '" target="_blank" rel="noopener noreferrer">Open NHS App to order</a></div>';
  }

  /* ================================================================
     4. TODAY SCREEN
     ================================================================ */
  function slotHtml(slot) {
    var e = findSlot(slot);
    var name = slot, sub = SLOT_NAME[slot];
    if (!e) {
      return '<article class="slot slot-' + slot + '"><div class="slot-head"><span class="slot-name">' + name + '</span><span class="slot-sub">' + sub + '</span></div>' +
        '<p class="muted slot-mid">Not logged yet</p>' +
        '<div class="slot-btns"><button class="btn btn-primary slot-tap" type="button" data-act="log" data-slot="' + slot + '">Log ' + name + '</button></div></article>';
    }
    var units = e.units != null ?
      '<p class="meta"><strong>' + fmtU(e.units) + ' unit' + (e.units === 1 ? '' : 's') + '</strong></p>' :
      '<p class="meta muted">No insulin yet</p>';
    var addBtn = e.units != null ? '' : '<button class="btn btn-primary btn-small" type="button" data-act="units" data-id="' + e.id + '">Add units</button>';
    return '<article class="slot done slot-' + slot + '"><div class="slot-head"><span class="slot-name">' + name + '</span><span class="slot-sub">' + sub + ' \u2713</span></div>' +
      '<div class="slot-mid"><p class="reading">' + fmtG(e.glucose) + ' <small>mmol/L</small></p><div class="slot-line">' + chip(e.glucose) + units + '</div></div>' +
      '<div class="slot-btns">' + addBtn + '<button class="btn btn-secondary btn-small" type="button" data-act="edit" data-id="' + e.id + '" aria-label="Edit ' + name + ' reading">Edit</button></div></article>';
  }

  function renderToday() {
    $('#today-date').textContent = fmtLong(new Date());
    $('#slots').innerHTML = slotHtml('AM') + slotHtml('PM');
    $('#low-stock-banner').innerHTML = '';   // warnings live in the carousel (see fitApplet for tiny phones)
    var n = todayEntries().filter(function (e) { return e.slot === 'EXTRA'; }).length;
    $('#extra-count').textContent = n ? n + ' extra today' : '';
    renderApplet();
  }


  /* ---- Try it with sample data first ----
     Made-up readings for the last 14 days, marked demo:true. They never count against stock,
     are left out of backups, and one tap erases them. Your own entries are never touched. */
  var hasDemo = function () { return S.entries.some(function (e) { return e.demo; }); };
  function demoHtml() {
    if (hasDemo()) {
      return '<h2 class="section-title">You are looking at sample data</h2>' +
        '<p>The readings from the last 14 days are made up. Open <strong>Reports</strong> to see the chart, averages and the print view. When you have seen enough, erase them and start with your own. Anything you add yourself is kept.</p>' +
        '<button type="button" class="btn btn-danger btn-wide" data-act="demo-erase">Erase the sample data</button>';
    }
    if (!S.entries.length && !S.settings.demoNo) {
      return '<h2 class="section-title">New here? Try it with sample data first</h2>' +
        '<p>Load 14 days of made-up readings so you can see the chart, the averages and the printed report before you put any of your own readings in. It is the quickest way to find out if Lancet’s Log suits you before you add it to your Home Screen. One tap erases it again. Nothing is sent anywhere.</p>' +
        '<button type="button" class="btn btn-primary btn-wide" data-act="demo-try">Try with sample data</button> ' +
        '<button type="button" class="btn btn-secondary btn-wide" data-act="demo-no">No thanks, start blank</button>';
    }
    return '';
  }
  function loadDemo() {
    var am = [6.8, 7.4, 5.9, 8.2, 9.6, 7.1, 6.3, 10.4, 7.8, 6.6, 8.9, 5.4, 7.2, 6.9];
    var pm = [8.1, 9.3, 7.7, 11.2, 8.4, 6.8, 9.9, 12.3, 8.8, 7.5, 10.1, 9.2, 6.7, 8.6];
    for (var i = 0; i < 14; i++) {
      var d = new Date(); d.setDate(d.getDate() - (14 - i));
      ['AM', 'PM'].forEach(function (slot) {
        var t = new Date(d); t.setHours(slot === 'AM' ? 7 : 18, slot === 'AM' ? 40 : 30, 0, 0);
        S.entries.push({ id: newId(), date: ymd(d), slot: slot, glucose: (slot === 'AM' ? am : pm)[i], units: slot === 'AM' ? 10 : 8, tag: '', note: '', ts: t.toISOString(), stockCost: 0, demo: true });
      });
    }
    S.settings.demo = true; S.settings.demoV = 2; save();
  }
  function eraseDemo() {
    S.entries = S.entries.filter(function (e) { return !e.demo; });
    S.settings.demo = false; delete S.settings.demoV; save();
  }

  // The "More" menu holds everything that is not AM, PM or Extra.
  function renderMore() {
    var dbx = $('#demo-box'); if (dbx) { dbx.innerHTML = demoHtml(); dbx.hidden = !dbx.innerHTML; }
    $('#more-low-banner').innerHTML = lowStockHtml(lowItems());
    var extras = todayEntries().filter(function (e) { return e.slot === 'EXTRA'; }).sort(function (a, b) { return a.ts < b.ts ? 1 : -1; });
    $('#extras-list').innerHTML = extras.length ? extras.map(function (e) {
      var bits = [fmtTime(e.ts)];
      if (e.units != null) bits.push(fmtU(e.units) + ' unit' + (e.units === 1 ? '' : 's'));
      if (e.tag) bits.push(esc(e.tag));
      if (e.note) bits.push(esc(e.note));
      return '<div class="list-item"><div><div class="main">' + fmtG(e.glucose) + ' mmol/L ' + chip(e.glucose) + '</div><div class="sub">' + bits.join(' &middot; ') + '</div></div>' +
        '<button class="btn btn-secondary btn-small" type="button" data-act="edit" data-id="' + e.id + '" aria-label="Edit extra reading from ' + fmtTime(e.ts) + '">Edit</button></div>';
    }).join('') : '<p class="empty-note">No extra readings today.</p>';
    renderInstallBanner();
  }


  /* ================================================================
     4b. HOME SCREEN APPLET: swipeable cards at the bottom of Today.
     You choose which ones appear in Settings. Tips and food ideas are
     short summaries of public NHS and Diabetes UK advice, each with a
     link to where it came from.
     ================================================================ */
  var NHS_GEN = 'https://www.nhs.uk/conditions/diabetes/', DUK_GEN = 'https://www.diabetes.org.uk/about-diabetes',
    DUK_HYPO = 'https://www.diabetes.org.uk/hypo', DUK_INJ = 'https://www.diabetes.org.uk/about-diabetes/looking-after-diabetes/treatments/insulin/injecting',
    DUK_15 = 'https://www.diabetes.org.uk/15-essentials', DUK_EAT = 'https://www.diabetes.org.uk/guide-to-diabetes/enjoy-food/eating-with-diabetes/10-eating-tips-manage-diabetes',
    DUK_EATWELL = 'https://www.diabetes.org.uk/living-with-diabetes/eating/the-eatwell-guide', DUK_FOOT = 'https://www.diabetes.org.uk/node/1344',
    DUK_CHECKS = 'https://www.diabetes.org.uk/node/1374', DUK_CARE = 'https://www.diabetes.org.uk/about-diabetes/looking-after-diabetes/care-to-expect',
    DUK_PLANT = 'https://www.diabetes.org.uk/about-diabetes/type-2-diabetes/preventing/ten-tips-for-healthy-eating',
    NHS_ACTIVE = 'https://www.nhs.uk/conditions/type-2-diabetes/food-and-keeping-active', NHS_CHECKUPS = 'https://www.nhs.uk/conditions/type-2-diabetes/going-regular-check-ups/',
    KENT = 'https://www.kentcht.nhs.uk/leaflet/healthy-eating-diabetes/', LANARK = 'https://www.nhslanarkshire.scot.nhs.uk/patient-information-leaflets/nutrition-dietetics/pil-htheat-77991-l/',
    KINGSTON = 'https://kingstonandrichmond.nhs.uk/patients-and-families/patient-leaflets/healthy-eating-type-2-diabetes', SUSSEX_FOOD = 'https://www.uhsussex.nhs.uk/resources/food-fact-diabetes-first-steps/',
    SUSSEX_HYPO = 'https://www.uhsussex.nhs.uk/resources/dietary-advice-for-hypoglycaemia/', SCOT_HYPO = 'https://mydiabetesmyway.scot.nhs.uk/resources/internal/hypoglycaemia/',
    SCOT_DIET = 'https://mydiabetesmyway.scot.nhs.uk/resources/internal/diet-key-information-for-healthy-eating/', NNUH = 'https://www.nnuh.nhs.uk/departments/diabetes-and-endocrinology/diabetes/living-with-diabetes/medications/insulin/',
    YORK = 'https://www.valeofyorkccg.nhs.uk/seecmsfile/?id=5882', DEVON = 'https://www.royaldevon.nhs.uk/media/iuzgkfbl/a-reminder-list-for-patients-starting-insulin-rd-19-217-003.pdf';

  var TIPS = [
    { c: 'Low blood sugar', t: 'Below 4 mmol/L is a hypo. Treat it straight away with 15–20g of fast-acting carbs.', s: 'Diabetes UK', u: DUK_HYPO },
    { c: 'Low blood sugar', t: 'After treating a hypo, rest 10–15 minutes then test again. Still under 4? Have another 15–20g.', s: 'Diabetes UK', u: DUK_HYPO },
    { c: 'Low blood sugar', t: 'Back above 4 after a hypo? You may need a slower carb, like toast or a piece of fruit, to stop another drop.', s: 'Diabetes UK', u: DUK_HYPO },
    { c: 'Low blood sugar', t: 'Keep fast-acting carbs on you at all times, such as glucose tablets or juice.', s: 'NHS Sussex', u: SUSSEX_HYPO },
    { c: 'Driving', t: 'Hypo while driving? Stop as soon as it is safe, then take fast-acting carbs.', s: 'NHS My Diabetes My Way', u: SCOT_HYPO },
    { c: 'Driving', t: 'Do you get hypos? You may need to contact the DVLA.', s: 'NHS', u: NHS_ACTIVE },
    { c: 'Injections', t: 'Rotate your injection sites. Using the same spot can cause lumps under the skin.', s: 'NHS Norfolk & Norwich', u: NNUH },
    { c: 'Injections', t: 'Move each injection about a finger’s width (1cm) from the last one.', s: 'NHS Vale of York', u: YORK },
    { c: 'Injections', t: 'Insulin injected into a lumpy spot may not work as expected.', s: 'NHS Vale of York', u: YORK },
    { c: 'Injections', t: 'Press the plunger, then count to 10 before removing the needle.', s: 'NHS Royal Devon', u: DEVON },
    { c: 'Injections', t: 'Used needles go in a sharps bin.', s: 'Diabetes UK', u: DUK_INJ },
    { c: 'Injections', t: 'Ask your team to check your injection sites at your annual review.', s: 'Diabetes UK', u: DUK_INJ },
    { c: 'Health checks', t: 'Diabetes can damage your eyes before you notice any change. Never skip your diabetic eye check.', s: 'Diabetes UK', u: DUK_15 },
    { c: 'Health checks', t: 'A diabetic eye check is not the same as a sight test at the optician.', s: 'Diabetes UK', u: DUK_CHECKS },
    { c: 'Health checks', t: 'Last eye check clear? It may be offered every two years instead of every year.', s: 'Diabetes UK', u: DUK_CARE },
    { c: 'Health checks', t: 'Everyone with diabetes should have an annual foot check.', s: 'Diabetes UK', u: DUK_FOOT },
    { c: 'Health checks', t: 'Know who to contact if you spot a foot problem, before you need them.', s: 'Diabetes UK', u: DUK_FOOT },
    { c: 'Health checks', t: 'The checks most often missed: urine (kidneys), eye and foot. Make sure you get yours.', s: 'Diabetes UK', u: DUK_15 },
    { c: 'Health checks', t: 'Regular check-ups help spot problems early.', s: 'NHS', u: NHS_CHECKUPS },
    { c: 'Daily life', t: 'Being active lowers your blood sugar. On insulin? Ask your team how to plan around exercise.', s: 'NHS', u: NHS_ACTIVE },
    { c: 'Eating', t: 'Diabetes doesn’t mean cutting sugar out completely, but do limit sugary foods and drinks.', s: 'NHS My Diabetes My Way', u: SCOT_DIET },
    { c: 'Eating', t: 'Skip “diabetic” foods. There is no evidence they are better than healthy eating.', s: 'Diabetes UK', u: DUK_EAT },
    { c: 'Eating', t: 'Aim for five portions of fruit and veg a day.', s: 'Diabetes UK', u: DUK_EATWELL },
    { c: 'Eating', t: 'Plain water is the best drink.', s: 'Diabetes UK', u: DUK_EATWELL },
    { c: 'Eating', t: 'Regular meals help keep blood sugar steady and keep hunger in check.', s: 'NHS Lanarkshire', u: LANARK },
    { c: 'Eating', t: 'Plate guide: half veg or salad, a quarter lean meat or fish, a quarter starchy food.', s: 'NHS Lanarkshire', u: LANARK },
    { c: 'Eating', t: 'No more than 6g of salt a day, about one teaspoon. Check the labels.', s: 'Diabetes UK', u: DUK_EAT },
    { c: 'Eating', t: 'Choose wholegrain versions of starchy foods where you can.', s: 'NHS Kingston & Richmond', u: KINGSTON },
    { c: 'Eating', t: 'Two portions of oily fish a week: mackerel, sardines, salmon or pilchards.', s: 'NHS Kent', u: KENT },
    { c: 'Eating', t: 'Keep alcohol within the recommended limits, and ideally have it with a meal.', s: 'NHS Kent', u: KENT },
    { c: "Injections", t: "Insulin injected into a lumpy spot may not work as expected.", s: "NHS", u: NHS_GEN },
    { c: "Hypos", t: "Treat a hypo (under 4 mmol/L) immediately with 15–20g of fast-acting carbs.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Hypos", t: "Wait 15 minutes after treating a hypo before re-testing your blood sugar.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Hypos", t: "Avoid treating a hypo with chocolate; the fat slows down sugar absorption.", s: "NHS", u: NHS_GEN },
    { c: "Injections", t: "Rotate your injection sites every time to prevent fatty lumps from forming.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Injections", t: "Always use a brand-new needle for every single insulin injection.", s: "NHS", u: NHS_GEN },
    { c: "Injections", t: "Count slowly to 10 before removing your insulin pen needle to get the full dose.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Injections", t: "Prime your insulin pen with 2 units before injecting to clear any air bubbles.", s: "NHS", u: NHS_GEN },
    { c: "Medication", t: "Store unopened insulin in the fridge between 2°C and 8°C, away from the freezer.", s: "NHS", u: NHS_GEN },
    { c: "Medication", t: "Keep your in-use insulin pen at room temperature for up to 28 days.", s: "NHS", u: NHS_GEN },
    { c: "Medication", t: "Never use insulin that has been frozen or exposed to direct sunlight.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Foot care", t: "Check your feet every day for cuts, blisters, redness, or swelling.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Foot care", t: "Use a mirror to check the soles of your feet if you struggle to reach them.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Foot care", t: "Test bath water with your elbow before stepping in to avoid accidental burns.", s: "NHS", u: NHS_GEN },
    { c: "Foot care", t: "Dry carefully between your toes after washing, and avoid putting cream there.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Foot care", t: "Cut toenails straight across and file the edges gently to prevent ingrown nails.", s: "NHS", u: NHS_GEN },
    { c: "Foot care", t: "Avoid walking barefoot indoors or outdoors to protect your feet from hidden injuries.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Choose high-fibre carbs like wholegrains, pulses, and oats for steadier blood sugars.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Swap sugary fruit juices and smoothies for whole pieces of fresh fruit.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Aim for at least two portions of oily fish, like salmon or mackerel, each week.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Limit salt to under 6g (one teaspoon) a day to help protect your blood pressure.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Swap red and processed meats for beans, lentils, eggs, fish, or unsalted nuts.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Sick days", t: "Illness can raise your blood sugars even if you are eating less than usual.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Sick days", t: "Never stop taking your insulin when you are unwell, even if you cannot eat.", s: "NHS", u: NHS_GEN },
    { c: "Sick days", t: "Check your blood glucose every 2 to 4 hours when you are feeling unwell.", s: "NHS", u: NHS_GEN },
    { c: "Sick days", t: "Stay hydrated by sipping at least 100ml of sugar-free fluids every hour when ill.", s: "NHS", u: NHS_GEN },
    { c: "Driving", t: "Always check your blood sugar is above 5 mmol/L before you start driving.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Driving", t: "Keep fast-acting hypo treatments within easy reach in your car at all times.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Driving", t: "Test your blood sugar every 2 hours on long journeys to stay safe on the road.", s: "NHS", u: NHS_GEN },
    { c: "Travel", t: "Always pack insulin and diabetes supplies in your hand luggage, never the hold.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Travel", t: "Bring twice as much medication and testing supplies as you think you will need.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Travel", t: "Carry a doctor's letter and a copy of your prescription when flying with medical gear.", s: "NHS", u: NHS_GEN },
    { c: "Exercise", t: "Aim for 150 minutes of moderate activity, like brisk walking, spread across the week.", s: "NHS", u: NHS_GEN },
    { c: "Exercise", t: "Check your blood sugar before, during, and after exercise to spot delayed hypos.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Exercise", t: "Hot baths or exercise right after injecting can speed up insulin absorption.", s: "NHS", u: NHS_GEN },
    { c: "Check-ups", t: "Attend your annual diabetic eye screening; it spots changes before your sight blurs.", s: "NHS", u: NHS_GEN },
    { c: "Check-ups", t: "Get your HbA1c checked every 3 to 6 months to track your average blood glucose.", s: "NHS", u: NHS_GEN },
    { c: "Check-ups", t: "Book regular dental check-ups, as high blood sugar increases gum disease risk.", s: "NHS", u: NHS_GEN },
    { c: "Monitoring", t: "Wash and dry your hands with warm water before doing a finger-prick blood test.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Monitoring", t: "Prick the side of your fingertip rather than the pad for a less painful blood test.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Alcohol", t: "Never drink alcohol on an empty stomach, as it increases your risk of a hypo.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Alcohol", t: "Carry medical ID when drinking, as hypo symptoms can be mistaken for being drunk.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Lifestyle", t: "Stopping smoking improves blood circulation and lowers your risk of complications.", s: "NHS", u: NHS_GEN },
    { c: "Hydration", t: "Drink plenty of water throughout the day to help your kidneys flush excess glucose.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Medication", t: "Take SGLT2 inhibitors with plenty of water and pause them if you are vomiting.", s: "NHS", u: NHS_GEN },
    { c: "Technology", t: "Keep finger-prick test strips as a backup in case your CGM sensor fails.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Wellbeing", t: "Feeling overwhelmed by diabetes is common; speak to your care team for support.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Sharps", t: "Dispose of used needles and lancets in a proper sharps bin, never household waste.", s: "NHS", u: NHS_GEN },
    { c: "Foot care", t: "Check inside your shoes for small stones or rough seams before putting them on.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Hypos", t: "Eat a small starchy snack, like toast or biscuits, if your next meal is over an hour away.", s: "NHS", u: NHS_GEN },
    { c: "Injections", t: "Space each insulin injection at least 1cm (one finger width) apart from the last one.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Injections", t: "Avoid injecting insulin within 5cm (two inches) of your belly button.", s: "NHS", u: NHS_GEN },
    { c: "Injections", t: "Inspect cloudy insulin before use; roll it gently between your palms until evenly mixed.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Injections", t: "Never shake insulin pens vigorously, as this creates air bubbles and affects dosing.", s: "NHS", u: NHS_GEN },
    { c: "Injections", t: "Remove your pen needle right after injecting to stop air entering or insulin leaking.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Injections", t: "Let cold insulin warm to room temperature for 30 minutes before injecting to reduce stinging.", s: "NHS", u: NHS_GEN },
    { c: "Injections", t: "Check the clarity of rapid-acting insulin; discard it if it looks cloudy or has particles.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Injections", t: "Avoid injecting through clothing, as this can bend the needle and cause bruising.", s: "NHS", u: NHS_GEN },
    { c: "Injections", t: "Injecting into the tummy generally absorbs insulin faster than the thighs or buttocks.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Injections", t: "Keep a simple diagram or mental map to track which injection area you used last.", s: "NHS", u: NHS_GEN },
    { c: "Hypos", t: "Four or five jelly babies or 150–200ml of pure fruit juice is an ideal hypo treatment.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Hypos", t: "Glucose tablets or gel work faster to raise low blood sugar than sugary biscuits.", s: "NHS", u: NHS_GEN },
    { c: "Hypos", t: "Tell close friends, family, and coworkers how to spot and treat a hypo.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Hypos", t: "If you keep having hypos, ask your care team to review your medication doses.", s: "NHS", u: NHS_GEN },
    { c: "Hypos", t: "Watch out for early hypo signs like shaking, sweating, hunger, or sudden irritability.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Hypos", t: "Never leave someone having a severe hypo unattended; place them in the recovery position.", s: "NHS", u: NHS_GEN },
    { c: "Hypos", t: "Check your blood sugar before bed if you have been active during the day to prevent night hypos.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Hypos", t: "Always carry fast-acting sugar in your pocket or bag whenever you leave the house.", s: "NHS", u: NHS_GEN },
    { c: "Hypos", t: "If someone is unconscious from a hypo, never put food or drink in their mouth.", s: "NHS", u: NHS_GEN },
    { c: "Hypos", t: "Check the expiry date on your glucagon emergency kit and show family how to use it.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Hypos", t: "Repeated hypos can dull your warning signs; speak to your nurse if you lose hypo awareness.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Hypos", t: "Diet fizzy drinks contain no sugar and will not treat a hypo—check the label carefully.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Fill half your plate with non-starchy vegetables like broccoli, spinach, or peppers.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Swap white bread, rice, and pasta for wholegrain, brown, or seeded varieties.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Use herbs, spices, garlic, and lemon juice to flavour food instead of extra salt.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Be mindful of portion sizes for starchy carbs like potatoes, rice, and chapatis.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Swap sugary breakfast cereals for plain porridge oats topped with fresh berries.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Choose unsweetened natural or Greek yoghurt instead of flavoured, sugar-heavy pots.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Eat regular meals throughout the day to help keep your blood glucose levels steady.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Watch out for hidden sugars in ketchup, jarred pasta sauces, and salad dressings.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Snack on a small handful of unsalted nuts, vegetable sticks, or a piece of whole fruit.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Avoid \"diabetic\" labelled foods; they are expensive and can still affect blood sugar.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Cook with healthier unsaturated oils like olive, rapeseed, or sunflower oil instead of butter.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Add lentils, chickpeas, or kidney beans to stews and curries to boost fibre and protein.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Read food labels using the traffic light system; aim mostly for greens and ambers.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Pair carbs with protein or healthy fats to slow down how quickly glucose enters your blood.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Keep a food and blood sugar diary for a few days to spot how specific meals affect you.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Limit sweet treats like cakes and biscuits to occasional small portions rather than daily habits.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Trim visible fat off meat and remove skin from poultry before cooking.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Swap full-sugar fizzy drinks and squashes for water, sugar-free squash, or unsweetened tea.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Check total carbohydrate content on nutrition labels, not just the \"of which sugars\" line.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Batch-cook healthy meals and freeze portions so you have quick options on busy days.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Foot care", t: "Never use corn plasters or sharp blades to remove hard skin; see a podiatrist instead.", s: "NHS", u: NHS_GEN },
    { c: "Foot care", t: "Moisturise dry skin on your feet daily, avoiding the areas between your toes.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Foot care", t: "Wear well-fitting, cushioned shoes with plenty of room for your toes to move.", s: "NHS", u: NHS_GEN },
    { c: "Foot care", t: "Break in new shoes gradually by wearing them for an hour at a time at first.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Foot care", t: "Avoid sitting with your legs crossed for long periods, as this restricts blood flow.", s: "NHS", u: NHS_GEN },
    { c: "Foot care", t: "Wiggle your toes and circle your ankles for a few minutes daily to boost circulation.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Foot care", t: "Wear seamless socks without tight elastic tops that could dig into your ankles.", s: "NHS", u: NHS_GEN },
    { c: "Foot care", t: "Keep your feet warm in winter with wool socks, never directly against a hot radiator.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Foot care", t: "Avoid hot water bottles or electric blankets on your feet if you have reduced sensation.", s: "NHS", u: NHS_GEN },
    { c: "Foot care", t: "Contact your GP or foot team immediately if you notice a new ulcer, cut, or colour change.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Foot care", t: "Attend your annual diabetic foot check to test nerve sensation and blood supply.", s: "NHS", u: NHS_GEN },
    { c: "Foot care", t: "Wear protective water shoes on hot sand or pebbly beaches when on holiday.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Foot care", t: "Wash your feet daily in lukewarm water using a mild soap, then pat them dry gently.", s: "NHS", u: NHS_GEN },
    { c: "Driving", t: "Tell the DVLA and your car insurer if you are treated with insulin or certain tablets.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Driving", t: "If you have a hypo while driving, pull over safely, remove the keys, and move seats.", s: "NHS", u: NHS_GEN },
    { c: "Driving", t: "Wait at least 45 minutes after your blood sugar returns above 5 mmol/L before driving again.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Driving", t: "Always check your blood sugar with a finger-prick if your CGM alerts you while driving.", s: "NHS", u: NHS_GEN },
    { c: "Driving", t: "Keep spare blood testing strips and batteries in your glovebox in case you run out.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Driving", t: "Never rely solely on how you feel before getting behind the wheel; always test first.", s: "NHS", u: NHS_GEN },
    { c: "Sick days", t: "Check for blood or urine ketones if you have Type 1 diabetes and high blood sugars when ill.", s: "NHS", u: NHS_GEN },
    { c: "Sick days", t: "Keep a written sick-day rules plan from your diabetes team somewhere easy to find.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Sick days", t: "Seek urgent medical help if you are vomiting and cannot keep fluids or medication down.", s: "NHS", u: NHS_GEN },
    { c: "Sick days", t: "Sip small amounts of sugary drinks or milk if you are ill and cannot keep solid food down.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Sick days", t: "Ask your pharmacist for sugar-free cough syrups and cold remedies when you have a bug.", s: "NHS", u: NHS_GEN },
    { c: "Sick days", t: "Even mild infections like a cold or urine infection can push your blood glucose higher.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Sick days", t: "Pause ACE inhibitors or diuretics during severe dehydration illness if advised by your GP.", s: "NHS", u: NHS_GEN },
    { c: "Sick days", t: "Rest as much as possible when unwell; physical stress releases hormones that raise glucose.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Sick days", t: "Make sure your ketone test strips are in date before an illness catches you off guard.", s: "NHS", u: NHS_GEN },
    { c: "Travel", t: "Use a cooling pouch like a FRIO wallet to keep insulin at a safe temperature in hot climates.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Travel", t: "Split your diabetes supplies across two bags when travelling with a companion.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Travel", t: "Ask airport security for a manual inspection rather than putting insulin pumps through X-rays.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Travel", t: "Adjusting insulin doses across time zones takes planning; ask your team before flying long-haul.", s: "NHS", u: NHS_GEN },
    { c: "Travel", t: "Check your blood sugar more often on holiday, as heat and extra walking affect glucose levels.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Travel", t: "Make sure your travel insurance policy explicitly covers diabetes as a pre-existing condition.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Travel", t: "Keep a list of all your medications and doses in your wallet when abroad.", s: "NHS", u: NHS_GEN },
    { c: "Travel", t: "Never leave insulin in a parked car, where temperatures can quickly soar or freeze.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Travel", t: "Carry extra snacks on flights and train journeys in case meals are delayed.", s: "NHS", u: NHS_GEN },
    { c: "Travel", t: "Learn how to say \"I have diabetes\" and \"sugar please\" in the local language when abroad.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Exercise", t: "Break up long periods of sitting by standing or stretching every 30 minutes.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Exercise", t: "Include strength exercises like squats, yoga, or lifting weights twice a week.", s: "NHS", u: NHS_GEN },
    { c: "Exercise", t: "Regular physical activity helps your body use insulin much more effectively.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Exercise", t: "Wear comfortable, supportive trainers with cushioned soles when exercising.", s: "NHS", u: NHS_GEN },
    { c: "Exercise", t: "Keep a fast-acting glucose drink or sweets in your gym bag during every workout.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Exercise", t: "Avoid vigorous exercise if your blood sugar is above 15 mmol/L and ketones are present.", s: "NHS", u: NHS_GEN },
    { c: "Exercise", t: "A brisk 15-minute walk after meals can help smooth out post-meal blood sugar spikes.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Exercise", t: "Start slowly with new activities and build up your duration and intensity gradually.", s: "NHS", u: NHS_GEN },
    { c: "Exercise", t: "Heavy resistance exercise can sometimes cause a temporary rise in blood sugar due to adrenaline.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Exercise", t: "Stay well hydrated with water before, during, and after any physical activity.", s: "NHS", u: NHS_GEN },
    { c: "Check-ups", t: "Get your blood pressure checked at least once a year to protect your heart and kidneys.", s: "NHS", u: NHS_GEN },
    { c: "Check-ups", t: "Have a yearly blood test for cholesterol to help reduce your risk of heart disease.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Check-ups", t: "Provide a urine sample annually so your team can check your kidney health early.", s: "NHS", u: NHS_GEN },
    { c: "Check-ups", t: "Get your annual flu jab and stay up to date with COVID-19 and pneumonia vaccines.", s: "NHS", u: NHS_GEN },
    { c: "Check-ups", t: "Write down your top three questions before every diabetes clinic appointment.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Check-ups", t: "Know your target HbA1c range and ask your team what your latest result means.", s: "NHS", u: NHS_GEN },
    { c: "Check-ups", t: "Ask your GP surgery about free structured education courses like DESMOND or DAFNE.", s: "NHS", u: NHS_GEN },
    { c: "Check-ups", t: "Eye screening uses special drops to widen your pupils; bring sunglasses and don't drive home.", s: "NHS", u: NHS_GEN },
    { c: "Check-ups", t: "Report any sudden floaters, flashing lights, or blurred vision to your optician promptly.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Check-ups", t: "Brush your teeth twice a day and floss daily to help prevent gum inflammation.", s: "NHS", u: NHS_GEN },
    { c: "Monitoring", t: "Food residue like fruit juice on your fingers can give a falsely high blood sugar reading.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Monitoring", t: "Avoid squeezing your fingertip hard for blood, as tissue fluid can dilute the sample.", s: "NHS", u: NHS_GEN },
    { c: "Monitoring", t: "Change your lancet regularly so finger-pricks stay sharp, clean, and less painful.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Monitoring", t: "Warm up cold hands before testing to improve blood flow to your fingertips.", s: "NHS", u: NHS_GEN },
    { c: "Monitoring", t: "Store blood glucose test strips in their original sealed pot to protect them from humidity.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Monitoring", t: "Check the expiry date on your test strip pot; expired strips can give inaccurate readings.", s: "NHS", u: NHS_GEN },
    { c: "Monitoring", t: "Testing before and 2 hours after a meal shows how that specific food affects your glucose.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Monitoring", t: "Look for overall patterns in your readings rather than stressing over a single high number.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Monitoring", t: "Keep a spare battery for your blood glucose meter in your testing kit.", s: "NHS", u: NHS_GEN },
    { c: "Monitoring", t: "Avoid pricking your thumb or index finger too often so you protect your most-used fingers.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Technology", t: "Check your CGM site daily for redness, itching, or signs that the adhesive is peeling.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Technology", t: "Finger-prick to confirm if your CGM reading doesn't match how you actually feel.", s: "NHS", u: NHS_GEN },
    { c: "Technology", t: "CGM readings lag behind blood sugar by 5–10 minutes when levels are changing fast.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Technology", t: "Use barrier wipes or extra adhesive patches if your CGM sensor loosens from sweat.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Technology", t: "Always carry a spare insulin pen and needles in case your insulin pump fails.", s: "NHS", u: NHS_GEN },
    { c: "Technology", t: "Change your insulin pump cannula every 2 to 3 days to prevent site infections or blockages.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Technology", t: "High doses of vitamin C or paracetamol can affect the accuracy of some older sensors.", s: "NHS", u: NHS_GEN },
    { c: "Technology", t: "Review your CGM time-in-range reports with your diabetes team to fine-tune your care.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Technology", t: "Keep pump tubing tucked neatly inside clothing to prevent it catching on door handles.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Technology", t: "Make sure your phone notifications are loud enough to hear CGM low-glucose alarms at night.", s: "NHS", u: NHS_GEN },
    { c: "Medication", t: "Take metformin with or just after a meal to help reduce stomach upset or nausea.", s: "NHS", u: NHS_GEN },
    { c: "Medication", t: "Ask your GP about slow-release metformin if standard tablets upset your tummy.", s: "NHS", u: NHS_GEN },
    { c: "Medication", t: "Long-term metformin use can lower vitamin B12 levels; ask for a check if you feel tired.", s: "NHS", u: NHS_GEN },
    { c: "Medication", t: "Set a daily phone alarm to help you remember to take your diabetes tablets on time.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Medication", t: "Never double up on a missed dose of diabetes tablets unless your doctor tells you to.", s: "NHS", u: NHS_GEN },
    { c: "Medication", t: "Some steroids and decongestants can raise blood sugar; check with a pharmacist first.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Medication", t: "If you take insulin or sulfonylureas in England, you are entitled to free NHS prescriptions.", s: "NHS", u: NHS_GEN },
    { c: "Medication", t: "Apply for your NHS Medical Exemption Certificate through your GP if you qualify.", s: "NHS", u: NHS_GEN },
    { c: "Medication", t: "Use a weekly pill organiser box if you take several different medications each day.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Medication", t: "Order repeat prescriptions at least a week before you run out to avoid gaps in treatment.", s: "NHS", u: NHS_GEN },
    { c: "Alcohol", t: "Stick to the UK guideline of no more than 14 units of alcohol a week, spread over 3+ days.", s: "NHS", u: NHS_GEN },
    { c: "Alcohol", t: "Eat a carb-containing meal or snack before bed after drinking alcohol to prevent night hypos.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Alcohol", t: "Your liver stops releasing glucose while processing alcohol, raising your risk of delayed hypos.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Alcohol", t: "Choose diet mixers like slimline tonic or diet cola instead of full-sugar versions.", s: "NHS", u: NHS_GEN },
    { c: "Alcohol", t: "Alternate alcoholic drinks with glasses of water or sparkling water with lime.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Alcohol", t: "Low-alcohol beers and sweet wines can still be high in carbs; check the nutrition label.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Alcohol", t: "The hypo risk from drinking alcohol can last for up to 24 hours the next day.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Wellbeing", t: "Poor sleep can increase insulin resistance and make blood sugars harder to manage.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Wellbeing", t: "Stress hormones like cortisol and adrenaline naturally push your blood glucose higher.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Wellbeing", t: "Connect with local Diabetes UK support groups to share tips with people who truly get it.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Wellbeing", t: "Try five minutes of deep breathing or mindfulness when diabetes stress feels heavy.", s: "NHS", u: NHS_GEN },
    { c: "Wellbeing", t: "Remember there is no such thing as \"perfect\" blood sugars—aim for progress, not perfection.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Wellbeing", t: "Ask your diabetes team if specialist psychological support is available in your area.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Wellbeing", t: "Keep a consistent bedtime routine to help improve your sleep quality and energy levels.", s: "NHS", u: NHS_GEN },
    { c: "Wellbeing", t: "Celebrate small wins, whether that is a brisk walk, a balanced meal, or attending a check-up.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Lifestyle", t: "Contact free NHS Stop Smoking services; you are three times more likely to quit with support.", s: "NHS", u: NHS_GEN },
    { c: "Lifestyle", t: "Even a 5% to 10% weight loss can significantly improve blood glucose and blood pressure.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Lifestyle", t: "Wear a medical alert bracelet or carry a diabetes ID card in your purse or wallet.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Lifestyle", t: "Set up your Medical ID on your smartphone lock screen so paramedics can see it in an emergency.", s: "NHS", u: NHS_GEN },
    { c: "Lifestyle", t: "Hot weather can make your body absorb insulin faster, increasing the risk of hypos.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Lifestyle", t: "Cold winter weather can make blood sugars rise slightly as your body works harder to stay warm.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Lifestyle", t: "Planning a pregnancy? Speak to your diabetes team early for specialist pre-conception care.", s: "NHS", u: NHS_GEN },
    { c: "Lifestyle", t: "Hormonal changes during your menstrual cycle can temporarily raise or lower insulin sensitivity.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Lifestyle", t: "If you are fasting for Ramadan, discuss safe medication adjustments with your GP beforehand.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Lifestyle", t: "Use high-factor sunscreen on holiday; sunburn stresses the body and can raise blood glucose.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Sharps", t: "Never recap used pen needles with the tiny inner cap, as this causes accidental needle-sticks.", s: "NHS", u: NHS_GEN },
    { c: "Sharps", t: "Lock your sharps bin permanently once it reaches the fill line and contact your council for collection.", s: "NHS", u: NHS_GEN },
    { c: "Sharps", t: "Keep your sharps bin stored safely out of reach of children and pets.", s: "NHS", u: NHS_GEN },
    { c: "Sharps", t: "Use a needle clipper device if you are out and about and cannot carry a sharps bin.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Frozen and tinned vegetables are just as nutritious as fresh ones—choose tins in water.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Choose tinned fruit in natural juice rather than heavy syrup, and drain it before eating.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Roasting vegetables with a drizzle of olive oil brings out their natural sweetness without sugar.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Swap creamy pasta sauces for tomato-based sauces packed with extra veggies.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Keep portion sizes of dried fruit like raisins small, as their natural sugars are concentrated.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Use a smaller dinner plate to naturally help keep meal portions balanced and satisfying.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Eat slowly and give your brain 20 minutes to register that you are full.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Swap salted crisps for plain popcorn, roasted chickpeas, or oatcakes with hummus.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Choose lean cuts of meat like skinless chicken breast, turkey, or lean mince.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Check restaurant menus online beforehand so you can pick balanced options without rushing.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Ask for sauces and dressings on the side when eating out so you control how much you add.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Porridge made with semi-skimmed milk or water gives slow-release energy all morning.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Add chia seeds or flaxseeds to yoghurt or porridge for an easy boost of healthy fibre.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Limit takeaway meals to occasional treats, as they are often high in salt, fat, and hidden sugar.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Green leafy vegetables like kale, cabbage, and spinach have very little impact on blood sugar.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Swap sweetened iced coffees and frappes for an Americano or flat white with no syrup.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Hypos", t: "Keep a small stash of glucose tablets by your bed so you don't have to walk downstairs at night.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Hypos", t: "Check your blood sugar 15 minutes after a hypo; repeat fast-acting carbs if still under 4 mmol/L.", s: "NHS", u: NHS_GEN },
    { c: "Hypos", t: "Nightmares, waking up with a headache, or damp sheets can be signs of a night-time hypo.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Hypos", t: "Keep hypo treatments in your desk drawer at work as well as in your coat pocket.", s: "NHS", u: NHS_GEN },
    { c: "Hypos", t: "Check that your hypo sweets haven't melted or gone hard in the bottom of your bag.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Hypos", t: "If you treat a hypo with juice, choose full-sugar fruit juice rather than \"no added sugar\" varieties.", s: "NHS", u: NHS_GEN },
    { c: "Hypos", t: "Rest quietly for 10–15 minutes after treating a hypo while your blood sugar recovers.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Hypos", t: "Talk to your diabetes nurse if you regularly wake up with low blood sugar readings.", s: "NHS", u: NHS_GEN },
    { c: "Injections", t: "Gently pinch a fold of skin if you are slim or using longer needles to avoid injecting into muscle.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Injections", t: "Injecting insulin into muscle instead of fat makes it absorb too fast and can cause hypos.", s: "NHS", u: NHS_GEN },
    { c: "Injections", t: "Check your insulin pen dose window carefully before pressing the plunger down.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Injections", t: "Always keep a spare insulin pen in the fridge in case your current one breaks or gets lost.", s: "NHS", u: NHS_GEN },
    { c: "Injections", t: "Write the date on your insulin pen when you start using it so you know when 28 days are up.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Injections", t: "Avoid rubbing the skin vigorously right after injecting insulin, as it can speed up absorption.", s: "NHS", u: NHS_GEN },
    { c: "Injections", t: "Check injection sites regularly by gently feeling the skin for any firm or rubbery lumps.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Foot care", t: "Never pop blisters on your feet yourself; cover them with a sterile dressing and seek advice.", s: "NHS", u: NHS_GEN },
    { c: "Foot care", t: "Check the heels of your feet daily, as dry skin there can crack and let in infection.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Foot care", t: "Wear breathable leather or canvas shoes rather than tight synthetic materials that trap sweat.", s: "NHS", u: NHS_GEN },
    { c: "Foot care", t: "Change your socks every day to keep your feet clean, dry, and fresh.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Foot care", t: "Avoid sitting too close to open fires or heaters, as nerve damage can mask burns on your feet.", s: "NHS", u: NHS_GEN },
    { c: "Foot care", t: "Know your foot risk score (low, moderate, or high) from your annual foot screening.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Foot care", t: "Keep a clean pair of slippers by your bed so you never walk barefoot on hard floors at night.", s: "NHS", u: NHS_GEN },
    { c: "Foot care", t: "Tell your podiatrist or GP straight away if a foot injury isn't starting to heal after a few days.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Check-ups", t: "Ask for copies of your blood test results so you can track your progress over time.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Check-ups", t: "Check that your annual diabetes review covers all 8 essential NHS care checks.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Check-ups", t: "Discuss your target blood pressure with your GP; for most with diabetes it is under 140/80.", s: "NHS", u: NHS_GEN },
    { c: "Check-ups", t: "Don't skip your eye screening even if you had a routine sight test at the high-street optician.", s: "NHS", u: NHS_GEN },
    { c: "Check-ups", t: "Tell your dentist you have diabetes so they can monitor your gum health closely.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Check-ups", t: "Ask your care team about weight management or remission programmes if you have Type 2 diabetes.", s: "NHS", u: NHS_GEN },
    { c: "Exercise", t: "Gardening, vacuuming, and washing the car all count towards your weekly physical activity.", s: "NHS", u: NHS_GEN },
    { c: "Exercise", t: "Take the stairs instead of the lift or get off the bus one stop early for easy daily movement.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Exercise", t: "Walking with a friend or joining a local walking group helps keep exercise fun and consistent.", s: "NHS", u: NHS_GEN },
    { c: "Exercise", t: "Check your feet after long walks or runs to make sure your shoes haven't caused any rubbing.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Exercise", t: "Evening exercise can lower your blood sugars overnight; adjust bedtime snacks if advised.", s: "NHS", u: NHS_GEN },
    { c: "Exercise", t: "Keep a record of how different workouts affect your glucose so you can plan ahead confidently.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Hydration", t: "Carry a reusable water bottle with you during the day as a visual reminder to stay hydrated.", s: "NHS", u: NHS_GEN },
    { c: "Hydration", t: "High blood sugars make you pass urine more often, so drinking extra water helps prevent dehydration.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Hydration", t: "Add slices of lemon, cucumber, or fresh mint to tap water if you find plain water boring.", s: "NHS", u: NHS_GEN },
    { c: "Hydration", t: "Dark yellow urine is often a sign you need to drink more water throughout the day.", s: "NHS", u: NHS_GEN },
    { c: "Monitoring", t: "Keep your blood glucose meter out of direct sunlight and away from extreme cold.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Monitoring", t: "Clean your blood glucose meter gently with a slightly damp cloth if it gets dusty or sticky.", s: "NHS", u: NHS_GEN },
    { c: "Monitoring", t: "Test your blood sugar before bed to give yourself peace of mind overnight.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Monitoring", t: "If you get an unexpected blood sugar result, wash your hands and re-test to be sure.", s: "NHS", u: NHS_GEN },
    { c: "Monitoring", t: "Share your blood sugar logbook or app data with your nurse so they can spot trends faster.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Medication", t: "Ask your pharmacist for a free Medicines Use Review if you are unsure how any tablet works.", s: "NHS", u: NHS_GEN },
    { c: "Medication", t: "Keep a list of all over-the-counter vitamins and herbal supplements to show your doctor.", s: "NHS", u: NHS_GEN },
    { c: "Medication", t: "Store all tablets in a cool, dry cupboard rather than a steamy bathroom cabinet.", s: "NHS", u: NHS_GEN },
    { c: "Medication", t: "If you get side effects from a new diabetes medicine, speak to your GP before stopping it.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Travel", t: "Pack your diabetes gear in a clear bag so airport security checks go smoothly.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Travel", t: "Keep a spare blood glucose meter and lancets in your hand luggage on every trip.", s: "NHS", u: NHS_GEN },
    { c: "Travel", t: "Order a UK Global Health Insurance Card (GHIC) for free before travelling to Europe.", s: "NHS", u: NHS_GEN },
    { c: "Travel", t: "Check your accommodation has a fridge in the room if you are travelling with spare insulin.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Travel", t: "Avoid storing insulin directly against ice packs in a cool bag, as freezing ruins it.", s: "NHS", u: NHS_GEN },
    { c: "Driving", t: "Keep a card in your car detailing your diabetes medication and emergency contact number.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Driving", t: "Renew your medical driving licence on time when the DVLA sends your reminder letter.", s: "NHS", u: NHS_GEN },
    { c: "Driving", t: "Never drive if you feel unwell or suspect your blood sugar might be dropping.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Sick days", t: "High blood sugars plus ketones can lead to DKA; seek urgent medical care if ketones are high.", s: "NHS", u: NHS_GEN },
    { c: "Sick days", t: "Keep sugar-free electrolyte sachets in your medicine cabinet in case of tummy bugs.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Sick days", t: "Ask a friend or family member to check in on you if you live alone and are unwell.", s: "NHS", u: NHS_GEN },
    { c: "Wellbeing", t: "Call the Diabetes UK Helpline if you need someone knowledgeable to talk through a worry.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Wellbeing", t: "Take a 10-minute screen break before bed to help your mind unwind for deeper sleep.", s: "NHS", u: NHS_GEN },
    { c: "Wellbeing", t: "Be kind to yourself on days when blood sugars feel unpredictable despite your best efforts.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Technology", t: "Set your CGM high and low alert thresholds to sensible levels so you don't get alarm fatigue.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Technology", t: "Apply new CGM sensors a few hours before your old one expires if you like a smoother warm-up.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Technology", t: "Check your phone's Bluetooth stays switched on so your CGM readings update continuously.", s: "NHS", u: NHS_GEN },
    { c: "Lifestyle", t: "Keep a small emergency diabetes kit in your car, workplace, and everyday backpack.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Lifestyle", t: "Teach your children or partner how to call 999 and explain that you have diabetes.", s: "NHS", u: NHS_GEN },
    { c: "Lifestyle", t: "Stay cool in heatwaves by wearing loose cotton clothes and staying in the shade at midday.", s: "NHS", u: NHS_GEN },
    { c: "Lifestyle", t: "Check your blood sugar more frequently during major life changes, busy shifts, or exams.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Swap sweetened yoghurts and desserts for fresh berries topped with a spoon of Greek yoghurt.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Keep tins of beans, lentils, and chopped tomatoes in the cupboard for quick, healthy meals.", s: "NHS", u: NHS_GEN },
    { c: "Nutrition", t: "Cinnamon and vanilla add natural warmth and sweetness to porridge without needing sugar.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Nutrition", t: "Eat your vegetables and protein first at meals to help blunt post-meal glucose spikes.", s: "Diabetes UK", u: DUK_GEN },
    { c: "Check-ups", t: "Update your emergency contact details at your GP surgery whenever your number changes.", s: "NHS", u: NHS_GEN },
    { c: "Lifestyle", t: "Small, consistent daily habits add up to big long-term wins for your diabetes health.", s: "Diabetes UK", u: DUK_GEN }
  ];



  // The carousel shows a handful of random tips. They come from a shuffled "deck", so nothing repeats
  // until every tip has been seen, and the whole set is swapped for new ones every 30 seconds.
  var SLIDES = 5, REFRESH_MS = 30000, appletIdx = -1, tipDeck = [], tipSet = [], lastTouch = 0;
  function nextTip() {
    var tries = 0, x;
    do {
      if (!tipDeck.length) {
        tipDeck = TIPS.map(function (_, i) { return i; });
        for (var i = tipDeck.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = tipDeck[i]; tipDeck[i] = tipDeck[j]; tipDeck[j] = t; }
      }
      x = tipDeck.pop(); tries++;
    } while (tipSet.indexOf(x) !== -1 && tries < 8);
    return x;
  }
  function newTipSet() { tipSet = []; for (var i = 0; i < SLIDES; i++) tipSet.push(nextTip()); }
  function srcLine(o) { return '<span>Source: <a href="' + o.u + '" target="_blank" rel="noopener noreferrer">' + esc(o.s) + '</a></span>'; }
  function slide(id, label, headRight, body, i, n) {
    return '<section class="slide slide-' + id + '" role="group" aria-roledescription="slide" aria-label="' + esc(label) + (n > 1 ? ', ' + (i + 1) + ' of ' + n : '') + '">' +
      '<div class="slide-head"><span>' + esc(label) + '</span>' + (headRight || '') + '</div><div class="slide-body">' + body + '</div></section>';
  }
  function alertBody() { return stockRowsHtml(lowItems()); }
  function tipBody(t) { return '<p class="tip-text">' + esc(t.t) + '</p><p class="tip-sub">' + srcLine(t) + '</p>'; }

  function renderApplet() {
    var box = $('#applet'); if (!box) return;
    if (!tipSet.length) newTipSet();
    var low = lowItems().length > 0, slides = [];
    if (low) slides.push({ alert: true });           // order warnings always come first
    tipSet.forEach(function (ti) { slides.push({ ti: ti }); });
    var n = slides.length;
    if (appletIdx < 0) appletIdx = low ? 0 : Math.floor(Math.random() * n);   // random card at start-up (a warning wins)
    if (appletIdx >= n) appletIdx = 0;
    var html = '<div class="applet-track" tabindex="0" aria-label="Diabetes tips. Swipe sideways or use the arrow keys to see more.">' + slides.map(function (w, i) {
      if (w.alert) return slide('alert', 'Time to order', '<a class="link-btn" href="' + NHS_URL + '" target="_blank" rel="noopener noreferrer">Open NHS App &rsaquo;</a>', alertBody(), i, n);
      var t = TIPS[w.ti];
      return slide('tip', 'Tip \u00b7 ' + t.c, '<button type="button" class="link-btn" data-act="tip-next">New tips &#8635;</button>', tipBody(t), i, n);
    }).join('') + '</div>';
    html += '<div class="dots" role="group" aria-label="Choose a card">' + slides.map(function (w, i) {
      return '<button type="button" data-act="dot" data-i="' + i + '" aria-label="Show card ' + (i + 1) + '" aria-current="' + (i === appletIdx) + '"></button>';
    }).join('') + '</div>';
    box.innerHTML = html;
    var tr = $('.applet-track', box);
    if (tr.clientWidth) tr.scrollLeft = appletIdx * (tr.clientWidth + 9.6);
    tr.addEventListener('scroll', function () {
      var idx = Math.round(tr.scrollLeft / (tr.clientWidth + 9.6));
      if (idx !== appletIdx) { appletIdx = idx; $$('.dots button', box).forEach(function (b, j) { b.setAttribute('aria-current', String(j === idx)); }); }
    });
    fitApplet();
  }

  var fitTries = 0;
  function fitApplet() {
    var a = $('#applet'), vt = $('#view-today'); if (!a || !vt) return;
    // Taller AM/PM panels only on phones with room to spare (short phones keep the compact size so the tips still fit).
    var vpEl = $('#vp'); if (vpEl) vpEl.classList.toggle('roomy', vpEl.clientHeight >= 740);
    // Room left for the carousel = the Today screen minus everything else on it
    // (the small-phone warning banner is not counted, so it cannot flip the result).
    var used = 0, kids = 0, i;
    for (i = 0; i < vt.children.length; i++) { var k = vt.children[i]; if (k !== a && k.id !== 'low-stock-banner' && k.offsetHeight) { used += k.offsetHeight; kids++; } }
    var gap = parseFloat(getComputedStyle(vt).rowGap) || 0, avail = vt.clientHeight - used - gap * kids;
    var tight = view === 'today' && vt.clientHeight > 0 && avail < 105;
    a.classList.toggle('tight', tight);
    a.classList.toggle('compact', !tight && avail < 215);
    // Safety net: if the carousel has to hide (very small phone), an order warning still shows as a slim banner.
    var ban = $('#low-stock-banner');
    if (ban) { var want = tight ? lowStockHtml(lowItems(), true) : ''; if (ban.innerHTML !== want) ban.innerHTML = want; }
    if (!tight) fitSlides();
  }

  // Make every card's text fit its box without scrolling: shrink it a little at a time.
  // A tip that still will not fit is swapped for another one.
  function fitSlides() {
    var box = $('#applet'); if (!box || box.classList.contains('tight')) return;
    var again = false, all = $$('.slide', box), off = all.length - tipSet.length;
    $$('.slide-body', box).forEach(function (b) {
      var fs = 1; b.style.setProperty('--fs', '1');
      while (b.scrollHeight > b.clientHeight + 1 && fs > 0.66) { fs -= 0.04; b.style.setProperty('--fs', fs.toFixed(2)); }
      if (b.scrollHeight > b.clientHeight + 1 && fitTries < 10) {
        var sl = b.closest('.slide'), si = all.indexOf(sl) - off;
        if (sl && sl.classList.contains('slide-tip') && si >= 0) { tipSet[si] = nextTip(); again = true; }
      }
    });
    if (again) { fitTries++; return renderApplet(); }
    fitTries = 0;
  }

  // Every 30 seconds, swap in fresh random tips (unless you are in the middle of swiping or tapping).
  (function startTipTimer() {
    var box = $('#applet');
    ['pointerdown', 'touchstart', 'wheel', 'keydown', 'focusin'].forEach(function (ev) { if (box) box.addEventListener(ev, function () { lastTouch = Date.now(); }, { passive: true }); });
    setInterval(function () {
      if (view !== 'today' || document.hidden || Date.now() - lastTouch < 10000) return;
      newTipSet(); renderApplet();
    }, REFRESH_MS);
  })();

  /* ================================================================
     5. LOGGING POP-UP (the "sheet")
     ================================================================ */
  var sh = null;            // the sheet's current state
  var sheetOpener = null;   // remember what was tapped, to return focus

  function openSheet(slot, id, step) {
    sheetOpener = document.activeElement;
    var e = id ? findId(id) : null;
    if (!e && slot !== 'EXTRA' && findSlot(slot)) e = findSlot(slot);
    if (e) {
      sh = { entryId: e.id, slot: e.slot, step: step || 'glucose', gVal: String(e.glucose), uVal: e.units != null ? String(e.units) : '', tag: e.tag || '', note: e.note || '', isNew: false };
    } else {
      sh = { entryId: null, slot: slot, step: 'glucose', gVal: '', uVal: '', tag: '', note: '', isNew: true };
    }
    $('#sheet-backdrop').hidden = false;
    document.body.classList.add('sheet-open');
    renderSheet();
  }

  function closeSheet() {
    $('#sheet-backdrop').hidden = true;
    document.body.classList.remove('sheet-open');
    sh = null;
    if (sheetOpener && document.contains(sheetOpener)) { try { sheetOpener.focus(); } catch (e) { } }
    sheetOpener = null;
  }

  function keypadHtml() {
    var keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'];
    return '<div class="keypad" role="group" aria-label="Number keypad">' + keys.map(function (k) {
      if (k === 'back') return '<button type="button" class="key-btn fn" data-act="key" data-k="back" aria-label="Delete last digit">&#9003;</button>';
      return '<button type="button" class="key-btn" data-act="key" data-k="' + k + '">' + (k === '.' ? '.<span class="visually-hidden"> point</span>' : k) + '</button>';
    }).join('') + '</div>';
  }

  function displayHtml(which) {
    var val = which === 'g' ? sh.gVal : sh.uVal;
    var unit = which === 'g' ? 'mmol/L' : 'units';
    var ph = which === 'g' ? '0.0' : '0';
    return (val ? esc(val) : '<span class="placeholder">' + ph + '</span>') + '<span class="unit">' + unit + '</span>';
  }

  function sheetTop(title, sub) {
    return '<div class="sheet-top"><div><h2 id="sheet-title" class="sheet-title">' + title + '</h2>' + (sub ? '<p class="muted">' + sub + '</p>' : '') + '</div>' +
      '<button type="button" class="sheet-close" data-act="cancel">Cancel</button></div>';
  }

  function renderSheet() {
    var box = $('#sheet'), html = '';
    var e = sh.entryId ? findId(sh.entryId) : null;
    if (sh.step === 'glucose') {
      var title = sh.slot === 'AM' ? 'Morning (AM) blood sugar' : (sh.slot === 'PM' ? 'Evening (PM) blood sugar' : 'Extra blood sugar reading');
      html = sheetTop(title, 'Type your reading in mmol/L.') +
        '<div class="display" id="disp" aria-live="polite">' + displayHtml('g') + '</div>';
      html += '<div class="error" id="sheet-err" role="alert"></div>' + keypadHtml() +
        '<div class="sheet-actions"><button type="button" class="btn btn-primary" data-act="save-glucose">Save reading</button>' +
        (!sh.isNew ? '<button type="button" class="btn btn-danger" data-act="delete-ask">Delete this entry</button>' : '') + '</div>';
    } else if (sh.step === 'why') {
      html = sheetTop('Why did you check?', e ? ('Reading of ' + fmtG(e.glucose) + ' mmol/L. Pick one if it helps (optional).') : '') +
        '<div class="tags why-tags" id="tags" role="group" aria-label="Why are you checking?">' +
        TAGS.map(function (t) { return '<button type="button" class="tag" data-act="tag" data-t="' + esc(t) + '" aria-pressed="' + (sh.tag === t) + '">' + esc(t) + '</button>'; }).join('') + '</div>' +
        '<div class="field"><label for="note-in" class="visually-hidden">Note (optional)</label><input id="note-in" class="input" type="text" maxlength="80" placeholder="Or type your own note (optional)" value="' + esc(sh.note) + '" autocomplete="off"></div>' +
        '<div class="sheet-actions two why-actions"><button type="button" class="btn btn-primary" data-act="save-why">Save</button>' +
        '<button type="button" class="btn btn-secondary" data-act="skip-why">Skip</button></div>';
    } else if (sh.step === 'units') {
      html = sheetTop('How many units of insulin did you inject?', e ? ('For your ' + (e.slot === 'EXTRA' ? 'extra' : e.slot) + ' reading of ' + fmtG(e.glucose) + ' mmol/L.') : '') +
        '<div class="display" id="disp" aria-live="polite">' + displayHtml('u') + '</div>' +
        '<div class="error" id="sheet-err" role="alert"></div>' + keypadHtml() +
        '<div class="sheet-actions two"><button type="button" class="btn btn-primary" data-act="save-units">Save Units</button>' +
        '<button type="button" class="btn btn-secondary" data-act="skip-units">None Taken</button></div>' +
        (e && e.units != null ? '<div class="sheet-actions"><button type="button" class="btn btn-danger btn-small" data-act="clear-units">Remove the units I logged</button></div>' : '');
    } else if (sh.step === 'confirm-delete') {
      html = sheetTop('Delete this entry?', 'This removes the reading' + (e && e.units != null ? ' and its insulin units' : '') + '. Any insulin counted for it goes back into your pen stock. This cannot be undone.') +
        '<div class="sheet-actions two"><button type="button" class="btn btn-danger" data-act="delete-yes">Yes, delete</button>' +
        '<button type="button" class="btn btn-secondary" data-act="close">Keep it</button></div>';
    } else if (sh.step === 'welcome') {
      html = '<div class="welcome"><h2 id="sheet-title" class="sheet-title">Your data never leaves your phone</h2>' +
        '<p class="welcome-big">Everything you enter stays on <strong>this device only</strong>. Nothing is sent, shared or uploaded. There is no account, no server and no tracking.</p>' +
        '<ul class="welcome-list">' +
        '<li><strong>You can disconnect.</strong> Once this page has loaded, switch on Airplane mode or turn off Wi-Fi and mobile data. Every feature still works.</li>' +
        '<li><strong>Your details are optional.</strong> You never have to enter a name or NHS number.</li>' +
        '<li><strong>You are in control.</strong> Settings has an &ldquo;Erase all my data&rdquo; button.</li>' +
        '</ul>' +
        '<p class="small muted">Lancet&rsquo;s Log is not a medical tool. It only records what you enter, and its tips are not medical advice.</p>' +
        '<div class="sheet-actions"><button type="button" class="btn btn-primary btn-wide" data-act="welcome-ok">OK, I understand</button>' +
        (S.entries.length ? '' : '<button type="button" class="btn btn-secondary btn-wide" data-act="welcome-demo">Try it with sample data first</button>') + '</div>' +
        (S.entries.length ? '' : '<p class="small muted">Sample data is 14 days of made-up readings, so you can see the chart and reports before deciding to use the app for real. One tap erases it.</p>') + '</div>';
    } else if (sh.step === 'detailsask') {
      html = '<div class="welcome"><h2 id="sheet-title" class="sheet-title">Add your details?</h2>' +
        '<p class="welcome-big">Your name and NHS number can appear at the top of printed reports for your GP or nurse. They stay on this device only.</p>' +
        '<p class="small muted">You can change your mind at any time in Settings.</p>' +
        '<div class="sheet-actions"><button type="button" class="btn btn-primary btn-wide" data-act="details-add">Add my details</button>' +
        '<button type="button" class="btn btn-secondary btn-wide" data-act="details-skip">Carry on incognito</button></div></div>';
    } else if (sh.step === 'confirm') {
      html = sheetTop(esc(sh.cfg.title), esc(sh.cfg.text)) +
        '<div class="sheet-actions two"><button type="button" class="btn ' + (sh.cfg.danger ? 'btn-danger' : 'btn-primary') + '" data-act="confirm-yes">' + esc(sh.cfg.ok) + '</button>' +
        '<button type="button" class="btn btn-secondary" data-act="close">Cancel</button></div>';
    }
    box.dataset.step = sh.step;
    box.innerHTML = html;
    box.scrollTop = 0;
    box.focus();
  }

  // Typing on the on-screen keypad (or a real keyboard)
  function pressKey(k) {
    if (!sh) return;
    var which = sh.step === 'glucose' ? 'g' : (sh.step === 'units' ? 'u' : null);
    if (!which) return;
    var val = which === 'g' ? sh.gVal : sh.uVal;
    var maxInt = which === 'g' ? 2 : 3;
    if (k === 'back') val = val.slice(0, -1);
    else if (k === '.') { if (val.indexOf('.') === -1) val = val === '' ? '0.' : val + '.'; }
    else {
      var parts = val.split('.');
      if (val.indexOf('.') !== -1) { if (parts[1].length < 1) val += k; }
      else if (val === '0') val = k;
      else if (parts[0].length < maxInt) val += k;
    }
    if (which === 'g') sh.gVal = val; else sh.uVal = val;
    $('#disp').innerHTML = displayHtml(which);
    $('#sheet-err').textContent = '';
  }

  function showErr(msg) { var el = $('#sheet-err'); if (el) el.textContent = msg; }

  function saveGlucose() {
    var g = parseFloat(sh.gVal);
    if (sh.gVal === '' || !isFinite(g)) return showErr('Please type your reading first.');
    if (g < 1 || g > 40) return showErr('That does not look right. Readings are usually between 1.0 and 40.0. Please check it.');
    g = Math.round(g * 10) / 10;
    var e = sh.entryId ? findId(sh.entryId) : null;
    if (e) {
      e.glucose = g;
    } else {
      e = { id: newId(), date: ymd(new Date()), slot: sh.slot, glucose: g, units: null, tag: '', note: '', ts: new Date().toISOString(), stockCost: 0, demo: false };
      S.entries.push(e);
      sh.entryId = e.id;
    }
    sh.isNew = false;
    if (!save()) return;
    renderCurrent();
    sh.step = sh.slot === 'EXTRA' ? 'why' : 'units';   // extra readings ask "why" first, then insulin
    renderSheet();
  }

  function saveWhy() {
    var e = findId(sh.entryId);
    if (e) { e.tag = sh.tag; e.note = (sh.note || '').trim(); save(); renderCurrent(); }
    sh.step = 'units';
    renderSheet();
  }

  function saveUnits() {
    var u = parseFloat(sh.uVal);
    if (sh.uVal === '' || !isFinite(u)) return showErr('Please type the number of units, or tap None Taken.');
    if (u < 0 || u > 200) return showErr('Please check that number. Units should be between 0 and 200.');
    u = Math.round(u * 10) / 10;
    var e = findId(sh.entryId);
    if (!e) return closeSheet();
    setUnits(e, u);
    if (save()) { toast('Saved ✓'); }
    closeSheet();
    renderCurrent();
  }

  function openConfirm(cfg) {
    sheetOpener = document.activeElement;
    sh = { step: 'confirm', cfg: cfg };
    $('#sheet-backdrop').hidden = false;
    document.body.classList.add('sheet-open');
    renderSheet();
  }

  /* ================================================================
     6. REPORTS + CHARTS
     ================================================================ */
  var R = { range: 'week', offset: 0 };
  var chart = null;
  var COL = { low: '#d64545', high: '#e08a1e', 'in': '#2e9a5c' };

  function periodInfo() {
    var now = startOfToday(), start, end, label;
    if (R.range === 'day') {
      start = end = addDays(now, R.offset);
      label = R.offset === 0 ? 'Today' : (R.offset === -1 ? 'Yesterday' : fmtLong(start));
    } else if (R.range === 'week') {
      end = addDays(now, R.offset * 7); start = addDays(end, -6);
      label = fmtShort(start) + ' – ' + fmtShort(end) + ' ' + end.getFullYear();
    } else if (R.range === 'month') {
      start = new Date(now.getFullYear(), now.getMonth() + R.offset, 1);
      end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
      label = start.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    } else {
      var y = now.getFullYear() + R.offset;
      start = new Date(y, 0, 1); end = new Date(y, 11, 31); label = String(y);
    }
    var a = ymd(start), b = ymd(end);
    var list = S.entries.filter(function (e) { return e.date >= a && e.date <= b; }).sort(function (x, y) { return x.ts < y.ts ? -1 : 1; });
    return { start: start, end: end, label: label, list: list };
  }

  var avg = function (arr) { return arr.length ? arr.reduce(function (s, v) { return s + v; }, 0) / arr.length : null; };

  function buildBuckets(p) {
    var out = [], i;
    if (R.range === 'day') {
      p.list.forEach(function (e) { out.push({ label: fmtTime(e.ts), g: e.glucose, u: e.units || null }); });
    } else if (R.range === 'year') {
      var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      for (i = 0; i < 12; i++) {
        var inM = p.list.filter(function (e) { return fromYmd(e.date).getMonth() === i; });
        var gs = inM.map(function (e) { return e.glucose; });
        var us = inM.reduce(function (s, e) { return s + (e.units || 0); }, 0);
        out.push({ label: months[i], g: avg(gs) === null ? null : Math.round(avg(gs) * 10) / 10, u: us || null });
      }
    } else {
      var days = Math.round((p.end - p.start) / 86400000) + 1;
      for (i = 0; i < days; i++) {
        var d = addDays(p.start, i), key = ymd(d);
        var inD = p.list.filter(function (e) { return e.date === key; });
        var g2 = inD.map(function (e) { return e.glucose; });
        var u2 = inD.reduce(function (s, e) { return s + (e.units || 0); }, 0);
        out.push({
          label: R.range === 'week' ? d.toLocaleDateString('en-GB', { weekday: 'short' }) + ' ' + d.getDate() : String(d.getDate()),
          g: avg(g2) === null ? null : Math.round(avg(g2) * 10) / 10, u: u2 || null
        });
      }
    }
    return out;
  }

  // Draws the green "target range" band behind the glucose line.
  var bandPlugin = {
    id: 'targetBand',
    beforeDatasetsDraw: function (c) {
      var y = c.scales.y, a = c.chartArea, ctx = c.ctx;
      var top = y.getPixelForValue(S.settings.high), bot = y.getPixelForValue(S.settings.low);
      ctx.save();
      ctx.fillStyle = 'rgba(46,154,92,0.13)';
      ctx.fillRect(a.left, Math.max(a.top, top), a.right - a.left, Math.min(a.bottom, bot) - Math.max(a.top, top));
      ctx.restore();
    }
  };

  function renderReports() {
    $$('.segmented [data-range]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.range === R.range)); });
    var p = periodInfo();
    $('#period-label').textContent = p.label;
    $('#period-next').disabled = R.offset >= 0;
    var me = S.settings.me || {}, meBits = [];
    if (me.name) meBits.push('Name: ' + me.name);
    if (me.nhs) meBits.push('NHS number: ' + me.nhs);
    $('#print-me').textContent = meBits.join('   |   ');
    $('#print-me').hidden = !meBits.length;
    $('#print-meta').textContent = 'Period: ' + p.label + ' (' + R.range + ' view)  |  Printed ' + fmtLong(new Date());
    $('#print-range').textContent = fmtG(S.settings.low) + ' to ' + fmtG(S.settings.high) + ' mmol/L';

    var gl = p.list.map(function (e) { return e.glucose; });
    var n = gl.length;
    var totalU = p.list.reduce(function (s, e) { return s + (e.units || 0); }, 0);
    var daysWithU = {}; p.list.forEach(function (e) { if (e.units) daysWithU[e.date] = 1; });
    var nd = Object.keys(daysWithU).length;
    var cnt = { low: 0, high: 0, 'in': 0 };
    gl.forEach(function (g) { cnt[status(g)]++; });
    var average = avg(gl);

    $('#report-summary').innerHTML = n ?
      tile('Average glucose', fmtG(average) + ' <small>mmol/L</small>', chip(average)) +
      tile('Readings', String(n), 'in this period') +
      tile('Highest', fmtG(Math.max.apply(null, gl)), 'mmol/L') +
      tile('Lowest', fmtG(Math.min.apply(null, gl)), 'mmol/L') +
      tile('Insulin total', fmtN(Math.round(totalU * 10) / 10) + ' <small>units</small>', nd ? 'about ' + fmtN(Math.round(totalU / nd)) + ' per day' : 'none logged') +
      tile('In target range', Math.round(cnt['in'] / n * 100) + '%', fmtG(S.settings.low) + '–' + fmtG(S.settings.high))
      : '<p class="muted card" style="grid-column:1/-1">No readings in this period yet.</p>';

    $('#report-indicators').innerHTML = n ? '<div class="indicators"><div class="bar-split" role="img" aria-label="' + cnt.low + ' low, ' + cnt['in'] + ' in range, ' + cnt.high + ' high">' +
      '<i class="b-low" style="width:' + cnt.low / n * 100 + '%"></i><i class="b-in" style="width:' + cnt['in'] / n * 100 + '%"></i><i class="b-high" style="width:' + cnt.high / n * 100 + '%"></i></div>' +
      '<div class="chips-row"><span class="chip chip-low"><span aria-hidden="true">▼</span> Low: ' + cnt.low + '</span><span class="chip chip-in"><span aria-hidden="true">✓</span> In range: ' + cnt['in'] +
      '</span><span class="chip chip-high"><span aria-hidden="true">▲</span> High: ' + cnt.high + '</span></div></div>' : '';

    drawChart(p, n);
    drawTable(p);
  }
  function tile(label, big, small) { return '<div class="tile"><span>' + label + '</span><strong>' + big + '</strong><em>' + (small || '') + '</em></div>'; }

  function drawChart(p, n) {
    var canvas = $('#chart');
    if (chart) { chart.destroy(); chart = null; }
    $('#chart-empty').hidden = n > 0;
    canvas.style.display = n ? '' : 'none';
    if (!n) return;
    if (typeof Chart === 'undefined') { $('#chart-empty').hidden = false; $('#chart-empty').textContent = 'The chart could not load, but your table below is complete.'; canvas.style.display = 'none'; return; }
    var b = buildBuckets(p);
    var gData = b.map(function (x) { return x.g; });
    var cols = gData.map(function (g) { return g == null ? COL['in'] : COL[status(g)]; });
    var styles = gData.map(function (g) { return g == null ? 'circle' : (status(g) === 'high' ? 'triangle' : (status(g) === 'low' ? 'rectRot' : 'circle')); });
    var few = b.length <= 14;
    chart = new Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: b.map(function (x) { return x.label; }),
        datasets: [
          { type: 'line', label: 'Blood glucose (mmol/L)', data: gData, yAxisID: 'y', borderColor: '#0b6f77', borderWidth: 3, tension: 0.2, spanGaps: true,
            pointRadius: few ? 6 : 3, pointHoverRadius: 8, pointBackgroundColor: cols, pointBorderColor: '#ffffff', pointBorderWidth: 1.5, pointStyle: styles, order: 1 },
          { type: 'bar', label: 'Insulin (units)', data: b.map(function (x) { return x.u; }), yAxisID: 'y1', backgroundColor: 'rgba(36,87,166,0.45)', borderColor: 'rgba(36,87,166,0.9)', borderWidth: 1, maxBarThickness: 26, order: 2 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        interaction: { mode: 'index', intersect: false },
        scales: {
          y: { position: 'left', min: 0, suggestedMax: Math.max(12, S.settings.high + 2), title: { display: true, text: 'mmol/L' }, ticks: { font: { size: 13 } } },
          y1: { position: 'right', min: 0, grid: { drawOnChartArea: false }, title: { display: true, text: 'units' }, ticks: { font: { size: 13 } } },
          x: { ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 10, font: { size: 12 } }, grid: { display: false } }
        },
        plugins: { legend: { display: false }, tooltip: { titleFont: { size: 14 }, bodyFont: { size: 14 } } }
      },
      plugins: [bandPlugin]
    });
    canvas.setAttribute('aria-label', 'Chart of blood glucose and insulin units for ' + p.label + '. The same numbers are in the table below.');
  }

  function drawTable(p) {
    var tbl = $('#report-table'), rows = '';
    if (!p.list.length) { tbl.innerHTML = '<tbody><tr><td class="muted">Nothing logged in this period.</td></tr></tbody>'; $('#table-title').textContent = 'Readings'; return; }
    if (R.range === 'year') {
      $('#table-title').textContent = 'Month by month';
      var names = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
      for (var m = 0; m < 12; m++) {
        var inM = p.list.filter(function (e) { return fromYmd(e.date).getMonth() === m; });
        if (!inM.length) continue;
        var g = inM.map(function (e) { return e.glucose; });
        var a = avg(g), inr = g.filter(function (x) { return status(x) === 'in'; }).length;
        rows += '<tr><td>' + names[m] + '</td><td class="num">' + g.length + '</td><td class="num"><span class="st-' + status(a) + '">' + fmtG(a) + '</span></td><td class="num">' + fmtG(Math.min.apply(null, g)) + '</td><td class="num">' + fmtG(Math.max.apply(null, g)) +
          '</td><td class="num">' + Math.round(inr / g.length * 100) + '%</td><td class="num">' + fmtN(Math.round(inM.reduce(function (s, e) { return s + (e.units || 0); }, 0))) + '</td></tr>';
      }
      tbl.innerHTML = '<thead><tr><th>Month</th><th class="num">Readings</th><th class="num">Average</th><th class="num">Lowest</th><th class="num">Highest</th><th class="num">In range</th><th class="num">Units</th></tr></thead><tbody>' + rows + '</tbody>';
      return;
    }
    $('#table-title').textContent = 'Readings in this period';
    p.list.forEach(function (e) {
      var s = status(e.glucose);
      var note = [e.tag, e.note].filter(Boolean).map(esc).join(' – ');
      rows += '<tr><td class="nowrap">' + fromYmd(e.date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) + '</td><td class="nowrap">' + fmtTime(e.ts) + '</td><td>' + (e.slot === 'EXTRA' ? 'Extra' : e.slot) +
        '</td><td class="num"><span class="st-' + s + '">' + fmtG(e.glucose) + ' <span aria-hidden="true">' + STATUS[s].icon + '</span><span class="visually-hidden"> ' + STATUS[s].label + '</span></span></td><td class="num">' + (e.units != null ? fmtU(e.units) : '–') + '</td><td>' + note + '</td></tr>';
    });
    tbl.innerHTML = '<thead><tr><th>Date</th><th>Time</th><th>Type</th><th class="num">mmol/L</th><th class="num">Units</th><th>Note</th></tr></thead><tbody>' + rows + '</tbody>';
  }

  /* ================================================================
     7. PENS SCREEN
     ================================================================ */
  function renderPens() {
    var info = stockInfo();
    var st = $('#pens-status');
    if (!info.set) {
      st.innerHTML = '<div class="notice notice-info"><h2>Let&rsquo;s count your insulin</h2><p>Fill in &ldquo;My insulin stock&rdquo; below. After that, every dose you log is taken off automatically.</p></div>';
    } else {
      var daysTxt = info.days === null ? 'Log a few doses to see this' : (Math.floor(info.days) + ' day' + (Math.floor(info.days) === 1 ? '' : 's'));
      st.innerHTML = '<div class="card"><h2 class="card-title">What you have left</h2><div class="big-number">' + fmtPens(info.pens) + ' pen' + (Math.round(info.pens * 10) / 10 === 1 ? '' : 's') + '</div>' +
        '<div class="stat-row"><div><span>Units left</span><strong>' + fmtN(Math.round(info.units * 10) / 10) + '</strong></div><div><span>Days left (approx.)</span><strong>' + daysTxt + '</strong></div>' +
        '<div><span>Average use per day</span><strong>' + (info.avg ? fmtN(Math.round(info.avg * 10) / 10) + ' units' : '–') + '</strong></div></div></div>';
    }
    $('#pens-low-banner').innerHTML = lowStockHtml(lowItems());
    var sup = SUPPLIES.map(function (s) { var x = supInfo(s.k); return '<div><span>' + s.name + '</span><strong>' + (x.set ? fmtN(Math.round(x.count)) : '\u2013') + '</strong></div>'; }).join('');
    st.innerHTML += '<div class="card"><h2 class="card-title">Needles</h2><div class="stat-row">' + sup + '</div></div>';
    $('#sup-needles').value = supCfg('needles').set ? Math.round(supCfg('needles').count) : '';
    $('#sup-days').value = supRemindDays();

    // fill the forms
    var size = info.size;
    $('#st-size').value = size;
    $('#st-prime').value = S.settings.prime || 0;
    if (info.set) {
      $('#st-full').value = Math.floor(info.units / size + 1e-9);
      $('#st-open').value = Math.round((info.units % size) * 10) / 10;
    } else { $('#st-full').value = ''; $('#st-open').value = 0; }
    $$('input[name="remindMode"]').forEach(function (r) { r.checked = r.value === S.settings.remindMode; });
    $('#rm-days').value = S.settings.remindDays;
    $('#rm-pens').value = S.settings.remindPens;
    updateRemindFields();
  }
  function updateRemindFields() {
    var mode = ($('input[name="remindMode"]:checked') || {}).value || 'days';
    $('#rm-days').closest('.field').hidden = mode !== 'days';
    $('#rm-pens').closest('.field').hidden = mode !== 'pens';
  }

  /* ================================================================
     8. SETTINGS + INSTALL
     ================================================================ */
  var deferredPrompt = null;
  var isStandalone = function () { return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; };
  var isIOS = function () { return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); };

  function renderSettings() {
    $('#set-low').value = S.settings.low;
    $('#set-high').value = S.settings.high;
    var me0 = S.settings.me || {};
    $('#me-name').value = me0.name || ''; $('#me-nhs').value = me0.nhs || '';
    $$('#size-group [data-size]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.size === S.settings.size)); });
    $$('#theme-group [data-theme-pick]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.themePick === (S.settings.theme || 'default'))); });
    var help = $('#install-help'), btn = $('#btn-install');
    btn.hidden = !deferredPrompt;
    var guide =
      '<h3 class="inst-h">Why put it on your Home Screen?</h3>' +
      '<ul class="inst-list"><li>It opens full screen, like any other app, with its own icon.</li><li>It works with no signal and no Wi-Fi.</li><li>Free. No app store. No account.</li></ul>' +
      '<h3 class="inst-h">iPhone or iPad <span>(use Safari)</span></h3>' +
      '<ol class="inst-list"><li>Tap <strong>Share</strong> (the square with an arrow).</li><li>Scroll down. Tap <strong>Add to Home Screen</strong>.</li><li>Tap <strong>Add</strong>.</li></ol>' +
      '<h3 class="inst-h">Android <span>(use Chrome)</span></h3>' +
      '<ol class="inst-list"><li>Tap the <strong>three dots</strong> at the top right.</li><li>Tap <strong>Install app</strong> (or <strong>Add to Home screen</strong>).</li><li>Tap <strong>Install</strong>.</li></ol>' +
      '<h3 class="inst-h">Computer <span>(Chrome or Edge)</span></h3>' +
      '<ol class="inst-list"><li>Look at the right-hand end of the address bar for the <strong>install icon</strong> (a screen with a down arrow).</li><li>Click it, then click <strong>Install</strong>.</li></ol>' +
      '<p class="inst-tip"><strong>Do this first.</strong> Install before you log anything, then always open Lancet&rsquo;s Log from its icon. Readings saved in a browser tab may not appear in the installed app. If that happens, use Download backup in the tab, then Restore in the app.</p>' +
      '<p class="small muted">Can&rsquo;t see the option? Open this page in Safari (iPhone) or Chrome (Android). Other browsers often hide it.</p>';
    help.innerHTML = (isStandalone() ? '<p class="inst-done">Lancet&rsquo;s Log is installed on this device. \u2713</p>' : (deferredPrompt ? '<p><strong>Tap the button below to install.</strong></p>' : '')) + (isStandalone() ? '' : guide);
  }

  function renderInstallBanner() {
    var el = $('#install-banner');
    var show = !isStandalone() && !S.settings.installDismissed && (deferredPrompt || isIOS());
    el.hidden = !show;
    if (!show) { el.innerHTML = ''; return; }
    el.innerHTML = '<h2>Put Lancet&rsquo;s Log on your Home Screen</h2>' +
      (deferredPrompt ? '<p>It will open like any other app, even with no internet.</p><button type="button" class="btn btn-primary btn-wide" data-act="install">Add to Home Screen</button>' :
        '<p>In Safari, tap the <strong>Share</strong> button (a square with an arrow), then <strong>Add to Home Screen</strong>.</p>') +
      '<button type="button" class="notice-dismiss" data-act="dismiss-install">Not now</button>';
  }

  function doInstall() {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    deferredPrompt.userChoice.then(function () { deferredPrompt = null; renderCurrent(); });
  }

  // Backups never include sample data, and leave out name/NHS number unless the box is ticked.
  function bkSettings() {
    var s = Object.assign({}, S.settings, { demo: false });
    var box = $('#bk-me');
    if (!(box && box.checked)) delete s.me;
    return s;
  }

  function downloadBackup() {
    var data = { app: 'lancets-log', exported: new Date().toISOString(), data: { v: 1, entries: S.entries.filter(function (e) { return !e.demo; }), stockUnits: S.stockUnits, settings: bkSettings() } };
    var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'lancets-log-backup-' + ymd(new Date()) + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    toast('Backup downloaded');
  }

  function restoreFrom(file) {
    var fr = new FileReader();
    fr.onload = function () {
      try {
        var o = JSON.parse(fr.result);
        var d = o && o.data ? o.data : o;
        if (!d || !Array.isArray(d.entries)) throw new Error('bad');
        openConfirm({
          title: 'Restore this backup?', text: 'This replaces everything now on this device with the ' + d.entries.length + ' entries in the backup file.', ok: 'Yes, restore', danger: true,
          onOk: function () {
            var keepMe = (S.settings && S.settings.me) || { name: '', nhs: '' };
            var base = defaults();
            S = { v: 1, entries: d.entries.filter(function (x) { return !x.demo; }), stockUnits: Number(d.stockUnits) || 0, settings: Object.assign(base.settings, d.settings || {}, { demo: false }) };
            if (!(d.settings && d.settings.me)) S.settings.me = keepMe;
            save(); applyTextSize(); toast('Backup restored ✓'); renderCurrent();
          }
        });
      } catch (e) { toast('That file is not a Lancet’s Log backup.'); }
    };
    fr.readAsText(file);
  }

  function applyTextSize() { document.documentElement.setAttribute('data-size', S.settings.size); applyTheme(); }
  function applyTheme() {
    var t = S.settings.theme || 'default';
    if (['default', 'bright', 'calm', 'contrast'].indexOf(t) < 0) t = 'default';
    document.documentElement.setAttribute('data-theme', t);
  }

  /* ================================================================
     9. START-UP AND EVENTS
     ================================================================ */
  var view = 'today';
  function setView(v) {
    view = v;
    $$('.view').forEach(function (el) { el.hidden = el.id !== 'view-' + v; });
    document.body.className = document.body.className.replace(/\bview-\S+/g, '').trim() + ' view-' + v;
    $$('.tabbar button').forEach(function (b) { if (b.dataset.view === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    renderCurrent();
    setY(0);
  }

  function renderCurrent() {
    $('#today-date').textContent = fmtLong(new Date());
    if (view === 'today') renderToday();
    else if (view === 'more') renderMore();
    else if (view === 'reports') renderReports();
    else if (view === 'pens') renderPens();
    else if (view === 'settings') renderSettings();
  }

  function numField(id) { var v = parseFloat($(id).value); return isFinite(v) ? v : NaN; }

  document.addEventListener('click', function (ev) {
    var t = ev.target.closest('[data-act], [data-view], [data-range], #size-group [data-size], #theme-group [data-theme-pick], #btn-extra, #btn-print, #period-prev, #period-next, #btn-add-pens, #btn-backup, #btn-erase, #btn-install');
    if (!t) return;
    var act = t.dataset.act;

    if (t.dataset.view) return setView(t.dataset.view);
    if (t.dataset.range) { R.range = t.dataset.range; R.offset = 0; return renderReports(); }
    if (t.dataset.themePick) { S.settings.theme = t.dataset.themePick; save(); applyTheme(); return renderSettings(); }
    if (t.dataset.size) { S.settings.size = t.dataset.size; save(); applyTextSize(); return renderSettings(); }
    if (t.id === 'btn-extra') return openSheet('EXTRA');
    if (t.id === 'btn-print') return window.print();
    if (t.id === 'period-prev') { R.offset--; return renderReports(); }
    if (t.id === 'period-next') { if (R.offset < 0) R.offset++; return renderReports(); }
    if (t.id === 'btn-backup') return downloadBackup();
    if (t.id === 'btn-install') return doInstall();
    if (t.id === 'btn-add-pens') {
      var np = Math.round(numField('#add-pens')) || 0, nn = Math.round(numField('#add-needles')) || 0;
      if (np < 1 && nn < 1) return toast('Type how many you collected first.');
      if (np >= 1 && !S.settings.stockSet) return toast('Please save your insulin stock first (below).');
      if (nn >= 1 && !supCfg('needles').set) return toast('Please save your needle count first (below).');
      if (np >= 1) S.stockUnits += np * (Number(S.settings.unitsPerPen) || 300);
      if (nn >= 1) supCfg('needles').count += nn;
      save(); toast('Added to your stock \u2713');
      ['#add-pens', '#add-needles'].forEach(function (id) { $(id).value = 0; });
      return renderPens();
    }
    if (t.id === 'btn-erase') {
      return openConfirm({
        title: 'Erase everything?', text: 'All readings, insulin records and settings on this device will be deleted. This cannot be undone. Download a backup first if you might need it.', ok: 'Yes, erase it all', danger: true,
        onOk: function () { try { localStorage.removeItem(KEY); } catch (e) { } S = defaults(); applyTextSize(); toast('All data erased'); renderCurrent(); }
      });
    }

    switch (act) {
      case 'log': return openSheet(t.dataset.slot);
      case 'edit': return openSheet(null, t.dataset.id);
      case 'units': return openSheet(null, t.dataset.id, 'units');
      case 'close': return closeSheet();
      case 'welcome-ok': closeSheet(); return askDetails();
      case 'welcome-demo': loadDemo(); closeSheet(); setView('more'); return toast('Sample data loaded. Open Reports to see it.');
      case 'demo-try': loadDemo(); renderCurrent(); return toast('Sample data loaded. Open Reports to see it.');
      case 'demo-no': S.settings.demoNo = true; save(); return renderCurrent();
      case 'demo-erase':
        return openConfirm({ title: 'Erase the sample data?', text: 'Only the made-up readings are removed. Anything you added yourself is kept.', ok: 'Yes, erase it', danger: true,
          onOk: function () { eraseDemo(); toast('Sample data erased'); renderCurrent(); } });
      case 'details-skip': S.settings.incognito = true; save(); return closeSheet();
      case 'details-add': closeSheet(); setView('settings'); setTimeout(function () { var f = $('#me-name'); if (f) { try { f.scrollIntoView({ block: 'center' }); f.focus(); } catch (e) { } } }, 80); return;
      case 'cancel': closeSheet(); if (view !== 'today') setView('today'); return;
      case 'key': return pressKey(t.dataset.k);
      case 'tag': sh.tag = sh.tag === t.dataset.t ? '' : t.dataset.t; $$('#tags .tag').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.t === sh.tag)); }); return;
      case 'save-glucose': return saveGlucose();
      case 'save-units': return saveUnits();
      case 'skip-units': return closeSheet();
      case 'save-why': return saveWhy();
      case 'skip-why': sh.step = 'units'; return renderSheet();
      case 'clear-units': { var e1 = findId(sh.entryId); if (e1) { setUnits(e1, null); save(); toast('Units removed'); renderCurrent(); } return closeSheet(); }
      case 'delete-ask': sh.step = 'confirm-delete'; return renderSheet();
      case 'delete-yes': { var e2 = findId(sh.entryId); if (e2) { removeEntry(e2); save(); toast('Entry deleted'); } closeSheet(); return renderCurrent(); }
      case 'confirm-yes': { var cb = sh.cfg.onOk; closeSheet(); return cb && cb(); }
      case 'dismiss-install': S.settings.installDismissed = true; save(); return renderMore();
      case 'install': return doInstall();
      case 'tip-next': newTipSet(); return renderApplet();
      case 'dot': { var tr = $('.applet-track'); appletIdx = Number(t.dataset.i); if (tr) tr.scrollTo({ left: appletIdx * (tr.clientWidth + 9.6), behavior: 'smooth' }); $$('.dots button').forEach(function (b, j) { b.setAttribute('aria-current', String(j === appletIdx)); }); return; }
    }
  });

  document.addEventListener('input', function (ev) {
    if (ev.target.id === 'note-in' && sh) sh.note = ev.target.value;
  });

  document.addEventListener('change', function (ev) {
    var t = ev.target;
    if (t.name === 'remindMode') updateRemindFields();
    else if (t.id === 'file-restore' && t.files[0]) { restoreFrom(t.files[0]); t.value = ''; }
  });

  document.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var id = ev.target.id;
    if (id === 'stock-form') {
      var full = numField('#st-full'), open = numField('#st-open'), size = numField('#st-size'), prime = numField('#st-prime');
      if (!(full >= 0)) return toast('Please enter how many full pens you have (0 is fine).');
      if (!(size >= 1)) return toast('Please enter the units in each pen.');
      if (isNaN(open)) open = 0; if (isNaN(prime)) prime = 0;
      S.stockUnits = Math.round((Math.round(full) * size + open) * 10) / 10;
      S.settings.unitsPerPen = size; S.settings.prime = Math.max(0, Math.round(prime));
      S.settings.stockSet = true; S.settings.stockSetAt = new Date().toISOString();
      save(); toast('Stock saved ✓'); renderPens();
    } else if (id === 'sup-form') {
      var nd = $('#sup-needles').value.trim(), dy = numField('#sup-days');
      var nowIso = new Date().toISOString();
      [['needles', nd]].forEach(function (p) {
        var c = supCfg(p[0]), v = parseFloat(p[1]);
        if (p[1] === '' || !isFinite(v) || v < 0) { c.set = false; c.count = 0; c.setAt = ''; }
        else { c.set = true; c.count = Math.round(v); c.setAt = nowIso; }
      });
      if (dy >= 1) S.settings.supRemindDays = Math.round(dy);
      save(); toast('Saved \u2713'); renderPens();
    } else if (id === 'remind-form') {
      var mode = ($('input[name="remindMode"]:checked') || {}).value || 'days';
      var d = numField('#rm-days'), p = numField('#rm-pens');
      if (mode === 'days' && !(d >= 1)) return toast('Please enter a number of days.');
      if (mode === 'pens' && !(p > 0)) return toast('Please enter a number of pens.');
      S.settings.remindMode = mode; if (d >= 1) S.settings.remindDays = Math.round(d); if (p > 0) S.settings.remindPens = p;
      save(); toast('Reminder saved ✓'); renderPens();
    } else if (id === 'me-form') {
      var nm = ($('#me-name').value || '').trim().slice(0, 60);
      var nh = ($('#me-nhs').value || '').replace(/[^0-9 ]/g, '').trim();
      var digits = nh.replace(/\s/g, '');
      if (digits && digits.length !== 10) return toast('An NHS number has 10 digits.');
      if (digits) nh = digits.slice(0, 3) + ' ' + digits.slice(3, 6) + ' ' + digits.slice(6);
      S.settings.me = { name: nm, nhs: nh };
      save(); toast('Details saved \u2713'); renderSettings();
    } else if (id === 'range-form') {
      var lo = numField('#set-low'), hi = numField('#set-high');
      if (!(lo >= 1 && lo <= 15) || !(hi >= 3 && hi <= 30)) return toast('Please check the two numbers.');
      if (lo >= hi) return toast('"Low below" must be smaller than "High above".');
      S.settings.low = Math.round(lo * 10) / 10; S.settings.high = Math.round(hi * 10) / 10;
      save(); toast('Target range saved ✓'); renderSettings();
    }
  });

  // Real keyboard support inside the pop-up, plus Esc to close and Tab kept inside.
  document.addEventListener('keydown', function (ev) {
    if (!sh) return;
    if (ev.key === 'Escape') return closeSheet();
    if (ev.key === 'Tab') {
      var f = $$('#sheet button, #sheet input').filter(function (x) { return !x.disabled && x.offsetParent !== null; });
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (ev.shiftKey && (document.activeElement === first || document.activeElement === $('#sheet'))) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
      return;
    }
    if (ev.target && ev.target.tagName === 'INPUT') return;
    if (/^[0-9.]$/.test(ev.key)) { ev.preventDefault(); pressKey(ev.key); }
    else if (ev.key === 'Backspace') { ev.preventDefault(); pressKey('back'); }
  });
  $('#sheet-backdrop').addEventListener('click', function (ev) { if (ev.target.id === 'sheet-backdrop') closeSheet(); });

  window.addEventListener('beforeinstallprompt', function (ev) { ev.preventDefault(); deferredPrompt = ev; renderCurrent(); });
  window.addEventListener('appinstalled', function () { deferredPrompt = null; toast('Installed ✓'); renderCurrent(); });

  // Keep the date right if the app is left open past midnight.
  var shownDay = ymd(new Date());
  function checkDay() { if (ymd(new Date()) !== shownDay && !sh) { shownDay = ymd(new Date()); renderCurrent(); } }
  setInterval(checkDay, 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) checkDay(); });

  /* ================================================================
     VIEW SWITCH: Normal view / Phone Mode (a drawn phone)
     "Points" are the units phones use for screen size (393 x 852 and so on).
     Phone Mode only adds a CSS class; the app itself is never rebuilt, so
     whatever you typed and whichever screen you are on is kept.
     ================================================================ */
  var PHONES = [
    { n: 'iPhone 14 Pro (393×852)', w: 393, h: 852, k: 'island', t: 59, b: 34 },
    { n: 'iPhone 17 (402×874)', w: 402, h: 874, k: 'island', t: 62, b: 34 },
    { n: 'iPhone 17 Pro Max (440×956)', w: 440, h: 956, k: 'island', t: 62, b: 34 },
    { n: 'iPhone 16 Plus (430×932)', w: 430, h: 932, k: 'island', t: 59, b: 34 },
    { n: 'iPhone 17e (390×844)', w: 390, h: 844, k: 'notch', t: 47, b: 34 },
    { n: 'iPhone 11 (414×896)', w: 414, h: 896, k: 'notch', t: 48, b: 34 },
    { n: 'iPhone 13 mini (375×812)', w: 375, h: 812, k: 'notch', t: 50, b: 34 },
    { n: 'iPhone SE (375×667)', w: 375, h: 667, k: 'se', t: 20, b: 0 },
    { n: 'Samsung Galaxy S26 (360×780)', w: 360, h: 780, k: 'punch', t: 36, b: 24 },
    { n: 'Samsung large, approx. (384×832)', w: 384, h: 832, k: 'punch', t: 36, b: 24 },
    { n: 'Google Pixel 10, approx. (412×923)', w: 412, h: 923, k: 'punch', t: 40, b: 24 }
  ];
  var STEPS = [50, 60, 75, 90, 100, 110, 125, 150, 175, 200];
  var VKEY = 'lancetsLog.view';
  var V = { phone: false, model: 0, zoom: 'fit' };      // always start in Normal view
  var realPhone = false;
  try { realPhone = window.matchMedia('(pointer:coarse)').matches && Math.min(screen.width, screen.height) <= 600; } catch (e) { }
  try { var vs = JSON.parse(localStorage.getItem(VKEY) || '{}'); if (vs.model >= 0 && vs.model < PHONES.length) V.model = vs.model; } catch (e) { }

  var vpEl = $('#vp');
  function getY() { return vpEl.scrollTop; }
  function setY(y) { vpEl.scrollTop = y; }

  var SVG_SIG = '<svg viewBox="0 0 18 12"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5" width="3" height="7" rx="1"/><rect x="10" y="2.5" width="3" height="9.5" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg>';
  var SVG_WIFI = '<svg viewBox="0 0 17 12"><path d="M8.5 2.2c2.4 0 4.6.9 6.2 2.5l1.2-1.3A10.6 10.6 0 0 0 8.5.4C5.6.4 3 1.5 1.1 3.4l1.2 1.3A8.8 8.8 0 0 1 8.5 2.2zm0 3.7c1.4 0 2.7.5 3.7 1.5l1.2-1.3a7 7 0 0 0-9.8 0l1.2 1.3c1-1 2.3-1.5 3.7-1.5zm0 3.6a2 2 0 0 0-1.4.6l1.4 1.5 1.4-1.5a2 2 0 0 0-1.4-.6z"/></svg>';
  var SVG_BAT = '<svg viewBox="0 0 27 12"><rect x="0.5" y="0.5" width="22" height="11" rx="3.2" fill="none" stroke="#1f2d3a" opacity=".5"/><rect x="2" y="2" width="17" height="8" rx="2"/><rect x="24" y="4" width="2.2" height="4" rx="1" opacity=".5"/></svg>';

  function clockText(android) {
    var d = new Date(), m = pad(d.getMinutes());
    if (android) return pad(d.getHours()) + ':' + m;
    var h = d.getHours() % 12; if (h === 0) h = 12;
    return h + ':' + m;
  }
  function drawStatusBar() {
    var m = PHONES[V.model], android = m.k === 'punch';
    $('#sbar').innerHTML = '<span id="sclock">' + clockText(android) + '</span><span class="ic">' + SVG_SIG + SVG_WIFI + SVG_BAT + '</span>';
  }

  function layoutPhone() {
    var m = PHONES[V.model], dev = $('#device'), glass = $('#glass'), sizer = $('#sizer');
    var se = m.k === 'se', bz = se ? 16 : 12, bt = se ? 96 : bz;
    var dw = m.w + 2 * bz, dh = m.h + bt * 2;
    dev.className = 'k-' + m.k + (m.k === 'punch' ? ' android' : '');
    dev.style.width = dw + 'px'; dev.style.height = dh + 'px';
    dev.style.borderRadius = (se ? 40 : (m.k === 'punch' ? 44 : 58)) + 'px';
    glass.style.left = bz + 'px'; glass.style.top = bt + 'px'; glass.style.width = m.w + 'px'; glass.style.height = m.h + 'px';
    glass.style.borderRadius = (se ? 0 : (m.k === 'punch' ? 32 : 46)) + 'px';
    vpEl.style.setProperty('--sat', m.t + 'px'); vpEl.style.setProperty('--sab', m.b + 'px');
    var sb = $('#sbar'); sb.style.height = (m.k === 'island' ? 58 : m.t) + 'px';
    var vbh = $('#viewbar').offsetHeight || 0;
    var fit = Math.min(1, (window.innerHeight - vbh - 28) / dh, (window.innerWidth - 24) / dw);
    var s = V.zoom === 'fit' ? fit : V.zoom / 100;
    dev.style.transform = 'scale(' + s + ')';
    sizer.style.width = dw * s + 'px'; sizer.style.height = dh * s + 'px';
    $('#zoomPct').textContent = Math.round(s * 100) + '%';
    V.scale = s;
    drawStatusBar();
  }

  function applyView() {
    var y = getY();
    document.body.classList.toggle('phone', V.phone);
    $$('#viewbar [data-vmode]').forEach(function (b) { b.setAttribute('aria-pressed', String((b.dataset.vmode === 'phone') === V.phone)); });
    $('#vModel').closest('label').hidden = !V.phone;
    $('#viewbar .vb-zoom').hidden = !V.phone;
    if (V.phone) layoutPhone();
    else {
      ['#device', '#glass', '#sizer'].forEach(function (s) { var el = $(s); el.removeAttribute('style'); });
      $('#device').className = '';
      vpEl.style.removeProperty('--sat'); vpEl.style.removeProperty('--sab');
    }
    setY(y);
    fitApplet();
    if (chart) { try { chart.resize(); } catch (e) { } }
  }

  (function initViewBar() {
    return;                                // bare app: no preview bar or phone frame
    var bar = $('#viewbar'); bar.hidden = false;
    $('#vModel').innerHTML = PHONES.map(function (p, i) { return '<option value="' + i + '">' + p.n + '</option>'; }).join('');
    $('#vModel').value = String(V.model);
    bar.addEventListener('click', function (ev) {
      var b = ev.target.closest('button'); if (!b) return;
      if (b.dataset.vmode) { V.phone = b.dataset.vmode === 'phone'; }
      else if (b.id === 'zoomFit') V.zoom = 'fit';
      else if (b.id === 'zoomIn' || b.id === 'zoomOut') {
        var cur = Math.round((V.scale || 1) * 100), next;
        if (b.id === 'zoomIn') next = STEPS.filter(function (x) { return x > cur; })[0] || 200;
        else next = STEPS.filter(function (x) { return x < cur; }).pop() || 50;
        V.zoom = next;
      } else return;
      applyView();
    });
    $('#vModel').addEventListener('change', function (ev) {
      V.model = Number(ev.target.value);
      try { localStorage.setItem(VKEY, JSON.stringify({ model: V.model })); } catch (e) { }
      applyView();
    });
    window.addEventListener('resize', function () { if (V.phone) layoutPhone(); });
    setInterval(function () { var c = $('#sclock'); if (c && V.phone) c.textContent = clockText(PHONES[V.model].k === 'punch'); }, 20000);
  })();

  try { new ResizeObserver(fitApplet).observe(vpEl); } catch (e) { }
  applyTextSize();
  setView('today');
  // If there are no personal details on this device (and the person has not chosen incognito), ask once per visit.
  function askDetails() {
    var me = S.settings.me || {};
    if (me.name || me.nhs || S.settings.incognito) return;
    sheetOpener = null; sh = { step: 'detailsask' };
    $('#sheet-backdrop').hidden = false; document.body.classList.add('sheet-open'); renderSheet();
  }
  // One-time privacy reassurance the first time the app is opened.
  if (!S.settings.welcomed) {
    S.settings.welcomed = true; save();
    sheetOpener = null; sh = { step: 'welcome' };
    $('#sheet-backdrop').hidden = false; document.body.classList.add('sheet-open'); renderSheet();
  } else { askDetails(); }

  // Ask the browser to keep our data safe from automatic clean-ups.
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { }

  // Offline support
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () { }); });
  }
})();
