/* Raja Imported Items — ADMIN chatbot (2026-12-07)
   Admin sibling of the storefront chatbot: loads ONLY on ?view=admin and
   answers from the shop's own records (products, customers, invoices)
   read ONCE per session from Firestore REST. READ-ONLY — it never writes
   anything. Every figure comes from the fetched records; dues and totals
   mirror the app's own helpers (invoiceDue.ts / derivedTotals.ts):
   settled total = grandTotal − payment-time concessions;
   amount due = max(0, grandTotal − paidAmount − concessions). */
(function () {
  'use strict';

  var API_KEY = 'AIzaSyAbAGGJGTbEJc36dl29yiDMFKo_9aXuwXE';
  var BASE = 'https://firestore.googleapis.com/v1/projects/raja-one-stop-shop/databases/(default)/documents/app-data/';
  var GREETING = 'Assalam-o-Alaikum! Admin AI Help hazir hai. Item ka code ya naam, customer ka naam, ya \'aaj ki sale\' likhein — main record se jawab dunga.';
  var CHIPS = ['Aaj ki Sale', 'Is Month ki Sale', 'Total Bakaya'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /* ---------- pure helpers (also used by the offline node test) ---------- */
  function unwrap(v) {
    if (v === null || typeof v !== 'object') return v;
    if ('stringValue' in v) return v.stringValue;
    if ('integerValue' in v) return parseInt(v.integerValue, 10);
    if ('doubleValue' in v) return v.doubleValue;
    if ('booleanValue' in v) return v.booleanValue;
    if ('nullValue' in v) return null;
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(unwrap);
    if ('mapValue' in v) { var o = {}, f = v.mapValue.fields || {}; for (var k in f) o[k] = unwrap(f[k]); return o; }
    return v;
  }
  function unwrapDoc(doc) {
    var fields = (doc && doc.fields) || {};
    var out = {};
    for (var k in fields) out[k] = unwrap(fields[k]);
    return out;
  }
  function itemsOf(doc) {
    var data = unwrapDoc(doc);
    return Array.isArray(data.items) ? data.items : [];
  }
  function money(n) { return 'Rs. ' + Number(n || 0).toLocaleString('en-US'); }

  /* --- money logic mirrored from src/utils/invoiceDue.ts --- */
  function concessionsTotal(inv) {
    return (inv.concessions || []).reduce(function (sum, c) { return sum + (c.amount || 0); }, 0);
  }
  function invoiceSettledTotal(inv) {
    return (inv.grandTotal || 0) - concessionsTotal(inv);
  }
  function invoiceAmountDue(inv) {
    return Math.max(0, (inv.grandTotal || 0) - (inv.paidAmount || 0) - concessionsTotal(inv));
  }

  /* --- products --- */
  function searchProducts(products, rawQuery) {
    var list = products || [];
    var q = String(rawQuery || '').trim().toLowerCase();
    if (!q) return [];
    var codeMatch = q.match(/\b[a-z]{1,2}\d{1,4}\b/);
    if (codeMatch) {
      var code = codeMatch[0].toUpperCase();
      var exact = list.filter(function (p) { return String(p.code || '').toUpperCase() === code; });
      if (exact.length) return exact;
    }
    var catHit = list.filter(function (p) { return String(p.category || '').toLowerCase() === q; });
    if (catHit.length) return catHit;
    var words = q.split(/[^a-z0-9]+/).filter(function (w) { return w.length >= 2; });
    if (!words.length) return [];
    return list.filter(function (p) {
      var hay = (String(p.name || '') + ' ' + String(p.category || '') + ' ' + String(p.code || '')).toLowerCase();
      return words.every(function (w) { return hay.indexOf(w) !== -1; });
    });
  }

  /* --- customers (derivedTotals.ts: group invoices by customerId) --- */
  function invoicesOfCustomer(invoices, customer) {
    return (invoices || []).filter(function (inv) { return inv.customerId && inv.customerId === customer.id; });
  }
  function customerStats(customer, invoices) {
    var list = invoicesOfCustomer(invoices, customer);
    var spent = 0, due = 0;
    list.forEach(function (inv) { spent += invoiceSettledTotal(inv); due += invoiceAmountDue(inv); });
    return { orders: list.length, totalSpent: spent, bakaya: due };
  }
  function searchCustomers(customers, rawQuery) {
    var q = String(rawQuery || '').trim().toLowerCase().replace(/\bbakaya\b/g, ' ').trim();
    if (!q) return [];
    var words = q.split(/[^a-z0-9]+/).filter(function (w) { return w.length >= 2; });
    if (!words.length) return [];
    return (customers || []).filter(function (c) {
      var name = String(c.name || '').toLowerCase();
      return name.indexOf(q) !== -1 || words.every(function (w) { return name.indexOf(w) !== -1; });
    });
  }
  function totalBakaya(customers, invoices) {
    var total = 0, count = 0, rows = [];
    (customers || []).forEach(function (c) {
      var s = customerStats(c, invoices);
      if (s.bakaya > 0) { total += s.bakaya; count += 1; rows.push({ name: c.name, bakaya: s.bakaya }); }
    });
    rows.sort(function (a, b) { return b.bakaya - a.bakaya; });
    return { total: total, count: count, top: rows.slice(0, 5) };
  }

  /* --- sales totals (invoice date = createdAt date part, dd/mm/yyyy) --- */
  function parseInvoiceDate(inv) {
    var s = String((inv && (inv.createdAt || inv.date)) || '').split(',')[0].trim();
    var m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!m) return null;
    return { d: parseInt(m[1], 10), m: parseInt(m[2], 10), y: parseInt(m[3], 10) };
  }
  function salesTotals(invoices, mode, ref) {
    var count = 0, total = 0;
    (invoices || []).forEach(function (inv) {
      var d = parseInvoiceDate(inv);
      if (!d) return;
      if (mode === 'today' && !(d.d === ref.d && d.m === ref.m && d.y === ref.y)) return;
      if (mode === 'month' && !(d.m === ref.m && d.y === ref.y)) return;
      count += 1; total += invoiceSettledTotal(inv);
    });
    return { count: count, total: total };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      unwrap: unwrap, unwrapDoc: unwrapDoc, itemsOf: itemsOf, money: money,
      concessionsTotal: concessionsTotal, invoiceSettledTotal: invoiceSettledTotal,
      invoiceAmountDue: invoiceAmountDue, searchProducts: searchProducts,
      invoicesOfCustomer: invoicesOfCustomer, customerStats: customerStats,
      searchCustomers: searchCustomers, totalBakaya: totalBakaya,
      parseInvoiceDate: parseInvoiceDate, salesTotals: salesTotals,
      GREETING: GREETING, CHIPS: CHIPS
    };
  }
  if (typeof document === 'undefined') return;

  /* ---------- browser UI (admin view only) ---------- */
  try {
    var params = new URLSearchParams(location.search);
    if ((params.get('view') || '').toLowerCase() !== 'admin') return;

    function esc(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }
    function pktToday() {
      var parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(new Date());
      var o = {};
      parts.forEach(function (p) { if (p.type !== 'literal') o[p.type] = parseInt(p.value, 10); });
      return { d: o.day, m: o.month, y: o.year };
    }

    var data = null, loadFailed = false, loading = false;

    var btn = document.createElement('button');
    btn.id = 'rtn-admin-btn';
    btn.setAttribute('aria-label', 'AI Help — admin record se jawab');
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 8V4.6"/><circle cx="12" cy="3.4" r="1.1" fill="currentColor" stroke="none"/><rect x="4" y="8" width="16" height="11" rx="2.5"/><circle cx="9" cy="13" r="0.7" fill="currentColor" stroke="none"/><circle cx="15" cy="13" r="0.7" fill="currentColor" stroke="none"/><path d="M9.6 16.2h4.8"/></svg><span>AI Help</span>';

    var panel = document.createElement('div');
    panel.id = 'rtn-admin-panel';
    panel.innerHTML =
      '<div class="rtn-admin-head"><span>Raja Imported Items — Admin AI Help</span><button type="button" class="rtn-admin-close" aria-label="Band karein">×</button></div>' +
      '<div class="rtn-admin-body" id="rtn-admin-body"></div>' +
      '<div class="rtn-admin-chips" id="rtn-admin-chips"></div>' +
      '<form class="rtn-admin-form" id="rtn-admin-form"><input id="rtn-admin-input" type="text" placeholder="Code, item ya customer ka naam likhein…" autocomplete="off" /><button type="submit">Bhejein</button></form>';

    document.body.appendChild(btn);
    document.body.appendChild(panel);
    var body = panel.querySelector('#rtn-admin-body');
    var chipsBox = panel.querySelector('#rtn-admin-chips');
    var form = panel.querySelector('#rtn-admin-form');
    var input = panel.querySelector('#rtn-admin-input');
    var open = false, greeted = false;

    CHIPS.forEach(function (label) {
      var c = document.createElement('button');
      c.type = 'button';
      c.className = 'rtn-admin-chip';
      c.textContent = label;
      c.addEventListener('click', function () { chipAction(label); });
      chipsBox.appendChild(c);
    });

    function addMsg(text, who) {
      var d = document.createElement('div');
      d.className = 'rtn-admin-msg ' + who;
      d.textContent = text;
      body.appendChild(d);
      body.scrollTop = body.scrollHeight;
      return d;
    }
    function addProductCard(p) {
      var d = document.createElement('div');
      d.className = 'rtn-admin-card';
      var img = (typeof p.image === 'string' && /^https?:\/\//.test(p.image))
        ? '<img src="' + esc(p.image) + '" alt="" loading="lazy" onerror="this.style.display=\'none\'" />' : '';
      d.innerHTML = img +
        '<div class="rtn-admin-card-info"><div class="rtn-admin-card-name">' + esc(p.name) + '</div>' +
        '<div class="rtn-admin-card-meta">' + esc(p.code) + ' · ' + esc(p.category || '') + '</div>' +
        '<div class="rtn-admin-card-line">Sale: <b>' + esc(money(p.salePrice)) + '</b> · Purchase: <b>' + esc(money(p.purchasePrice)) + '</b></div>' +
        '<div class="rtn-admin-card-line">Stock: <b>' + esc(p.stock == null ? '—' : p.stock) + '</b> · Vendor: ' + esc(p.vendor || '—') + '</div>' +
        '</div>';
      body.appendChild(d);
      body.scrollTop = body.scrollHeight;
    }
    function addCustomerCard(c) {
      var s = customerStats(c, data.invoices);
      var d = document.createElement('div');
      d.className = 'rtn-admin-card';
      d.innerHTML =
        '<div class="rtn-admin-card-info"><div class="rtn-admin-card-name">' + esc(c.name) + '</div>' +
        '<div class="rtn-admin-card-meta">' + esc(c.phone || '') + '</div>' +
        '<div class="rtn-admin-card-line">Orders: <b>' + s.orders + '</b> · Total khareedari: <b>' + esc(money(s.totalSpent)) + '</b></div>' +
        '<div class="rtn-admin-card-line">Bakaya: <span class="rtn-admin-due ' + (s.bakaya > 0 ? 'yes' : 'no') + '">' + esc(money(s.bakaya)) + '</span></div>' +
        '</div>';
      body.appendChild(d);
      body.scrollTop = body.scrollHeight;
    }

    function loadData() {
      if (data || loading || loadFailed) return;
      loading = true;
      function get(name) {
        return fetch(BASE + name + '?key=' + API_KEY).then(function (r) { return r.json(); }).then(itemsOf);
      }
      Promise.all([get('products'), get('customers'), get('invoices')]).then(function (res) {
        data = { products: res[0], customers: res[1], invoices: res[2] };
        loading = false;
      }).catch(function () {
        loadFailed = true; loading = false;
        addMsg('Maazrat, records abhi load nahi ho rahe. Thodi der baad dobara try karein.', 'bot');
      });
    }
    function ready() {
      if (loadFailed) { addMsg('Maazrat, records load nahi ho rahe. Thodi der baad dobara try karein.', 'bot'); return false; }
      if (!data) { addMsg('Ek lamha, records load ho rahe hain… apna sawal dobara likhein.', 'bot'); loadData(); return false; }
      return true;
    }

    function showSales(mode) {
      var ref = pktToday();
      var t = salesTotals(data.invoices, mode, ref);
      if (mode === 'today') {
        addMsg('Aaj ki sale (' + ref.d + '/' + ref.m + '/' + ref.y + '): ' + t.count + ' invoice(s) — ' + money(t.total) + '.', 'bot');
      } else if (mode === 'month') {
        addMsg('Is month (' + MONTHS[ref.m - 1] + ' ' + ref.y + ') ki sale: ' + t.count + ' invoice(s) — ' + money(t.total) + '.', 'bot');
      } else {
        addMsg('Total sale (ab tak): ' + t.count + ' invoice(s) — ' + money(t.total) + '.', 'bot');
      }
    }
    function showTotalBakaya() {
      var t = totalBakaya(data.customers, data.invoices);
      if (!t.count) { addMsg('MashAllah, kisi customer par koi bakaya nahi — total bakaya Rs. 0 hai.', 'bot'); return; }
      var txt = 'Total Bakaya: ' + money(t.total) + ' — ' + t.count + ' customer(s) par bakaya hai.';
      if (t.top.length) {
        txt += '\nSab se zyada bakaya:';
        t.top.forEach(function (r) { txt += '\n• ' + r.name + ' — ' + money(r.bakaya); });
      }
      addMsg(txt, 'bot');
    }
    function chipAction(label) {
      addMsg(label, 'user');
      if (!ready()) return;
      if (label === 'Aaj ki Sale') showSales('today');
      else if (label === 'Is Month ki Sale') showSales('month');
      else showTotalBakaya();
    }

    function answer(q) {
      addMsg(q, 'user');
      if (!ready()) return;
      var lq = ' ' + q.toLowerCase() + ' ';
      if (/\bbakaya\b/.test(lq)) {
        var named = searchCustomers(data.customers, q);
        if (named.length) {
          if (named.length > 5) addMsg(named.length + ' customers mile — pehle 5 dikha raha hoon:', 'bot');
          named.slice(0, 5).forEach(addCustomerCard);
        } else {
          showTotalBakaya();
        }
        return;
      }
      if (/\bsale\b|\bsales\b/.test(lq)) {
        if (/\baaj\b|\btoday\b/.test(lq)) { showSales('today'); return; }
        if (/\bmonth\b|\bmahine\b|\bmahina\b/.test(lq)) { showSales('month'); return; }
        showSales('total');
        return;
      }
      var hits = searchProducts(data.products, q);
      if (hits.length) {
        if (hits.length > 5) addMsg(hits.length + ' items mile — pehle 5 dikha raha hoon:', 'bot');
        hits.slice(0, 5).forEach(addProductCard);
        return;
      }
      var custs = searchCustomers(data.customers, q);
      if (custs.length) {
        if (custs.length > 5) addMsg(custs.length + ' customers mile — pehle 5 dikha raha hoon:', 'bot');
        custs.slice(0, 5).forEach(addCustomerCard);
        return;
      }
      addMsg('Maazrat, is sawal ka jawab record mein nahi mila. Main ye bata sakta hoon:\n• Item ki sale/purchase price aur stock — masalan \'P746\' ya \'torch\'\n• Customer ke orders, total khareedari aur bakaya — masalan \'Prince Baba\'\n• \'aaj ki sale\', \'is month ki sale\', \'total sale\'\n• \'total bakaya\'', 'bot');
    }

    btn.addEventListener('click', function () {
      open = !open;
      panel.classList.toggle('open', open);
      if (open) {
        loadData();
        if (!greeted) { greeted = true; addMsg(GREETING, 'bot'); }
        setTimeout(function () { try { input.focus(); } catch (e) {} }, 60);
      }
    });
    panel.querySelector('.rtn-admin-close').addEventListener('click', function () {
      open = false; panel.classList.remove('open');
    });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var q = input.value.trim();
      if (!q) return;
      input.value = '';
      answer(q);
    });

    /* --- mic (voice input): Web Speech API — the button is only added
       when the browser actually supports speech recognition. --- */
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SR) {
      var micBtn = document.createElement('button');
      micBtn.type = 'button';
      micBtn.className = 'rtn-admin-mic';
      micBtn.setAttribute('aria-label', 'Bol kar poochein');
      micBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21"/><path d="M8.5 21h7"/></svg>';
      form.insertBefore(micBtn, form.querySelector('button[type="submit"]'));
      var rec = null, listening = false;
      function setListening(on) {
        listening = on;
        micBtn.classList.toggle('listening', on);
      }
      function micFail() {
        setListening(false);
        addMsg('Mic nahi chala — likh kar pooch lein.', 'bot');
      }
      function submitQuery() {
        if (!input.value.trim()) return;
        if (typeof form.requestSubmit === 'function') { form.requestSubmit(); return; }
        var ev;
        try { ev = new Event('submit', { cancelable: true }); }
        catch (e) { ev = document.createEvent('Event'); ev.initEvent('submit', true, true); }
        form.dispatchEvent(ev);
      }
      micBtn.addEventListener('click', function () {
        if (listening) {
          if (rec) { try { rec.stop(); } catch (e) {} }
          setListening(false);
          return;
        }
        try {
          rec = new SR();
          rec.lang = 'ur-PK';
          rec.interimResults = true;
          rec.continuous = false;
          rec.onresult = function (ev) {
            var interim = '', finalText = '';
            for (var i = ev.resultIndex; i < ev.results.length; i++) {
              if (ev.results[i].isFinal) finalText += ev.results[i][0].transcript;
              else interim += ev.results[i][0].transcript;
            }
            if (interim) input.value = interim;
            if (finalText) { input.value = finalText; setListening(false); submitQuery(); }
          };
          rec.onerror = function () { micFail(); };
          rec.onend = function () { setListening(false); };
          setListening(true);
          rec.start();
        } catch (e) { micFail(); }
      });
    }
  } catch (e) { /* leave the portal exactly as it was */ }
})();
