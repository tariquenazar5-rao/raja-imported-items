/* Raja Imported Items — customer chatbot (2026-12-07)
   Zero-cost, rule-based: reads the live catalog ONCE from Firestore REST
   (the same public read the storefront uses) and answers price/stock
   questions from it. Never invents a price. Admin-only (vape) items are
   excluded entirely. Any failure leaves the shop exactly as it was. */
(function () {
  'use strict';

  var API_KEY = 'AIzaSyAbAGGJGTbEJc36dl29yiDMFKo_9aXuwXE';
  var API = 'https://firestore.googleapis.com/v1/projects/raja-one-stop-shop/databases/(default)/documents/app-data/products?key=' + API_KEY;
  var WA_NUMBER = '923003318666';
  var CHIPS = ['Watches', 'Fragrance (Itr / Perfume)', 'Keychains', 'Cufflinks', 'Torches & Lights'];
  var CHIP_LABELS = { 'Watches': 'Watches', 'Fragrance (Itr / Perfume)': 'Fragrance', 'Keychains': 'Keychains', 'Cufflinks': 'Cufflinks', 'Torches & Lights': 'Torches & Lights' };
  var GREETING = 'Assalam-o-Alaikum! Raja Imported Items mein khush aamdeed. Kisi item ka naam ya code (masalan P704) likhein — main us ki price aur stock bata dunga.';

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
  function visibleOnly(products) {
    return (products || []).filter(function (p) { return p && !p.adminOnly; });
  }
  function money(n) { return 'Rs. ' + Number(n || 0).toLocaleString('en-US'); }
  function waLink(p) {
    var msg = 'Assalam-o-Alaikum! Mujhe ye item order karna hai: ' + p.name + ' (' + p.code + ') — ' + money(p.salePrice);
    return 'https://wa.me/' + WA_NUMBER + '?text=' + encodeURIComponent(msg);
  }
  function byStock(a, b) { return (Number(b.stock) > 0) - (Number(a.stock) > 0); }

  function searchProducts(products, rawQuery) {
    var list = visibleOnly(products);
    var q = String(rawQuery || '').trim().toLowerCase();
    if (!q) return [];
    var codeMatch = q.match(/\b[a-z]{1,2}\d{1,4}\b/);
    if (codeMatch) {
      var code = codeMatch[0].toUpperCase();
      var exact = list.filter(function (p) { return String(p.code || '').toUpperCase() === code; });
      if (exact.length) return exact;
    }
    var catHit = list.filter(function (p) { return String(p.category || '').toLowerCase() === q; });
    if (catHit.length) return catHit.slice().sort(byStock);
    var words = q.split(/[^a-z0-9]+/).filter(function (w) { return w.length >= 2; });
    if (!words.length) return [];
    var hits = list.filter(function (p) {
      var hay = (String(p.name || '') + ' ' + String(p.category || '')).toLowerCase();
      return words.every(function (w) { return hay.indexOf(w) !== -1; });
    });
    return hits.sort(byStock);
  }
  function categoryItems(products, category) {
    return visibleOnly(products)
      .filter(function (p) { return String(p.category || '') === category; })
      .sort(byStock);
  }
  function fixedAnswerFor(rawQuery) {
    var q = ' ' + String(rawQuery || '').toLowerCase() + ' ';
    if (/deliver|delivery|shipping|ship |courier|bhejna|pohanch/.test(q)) {
      return 'Delivery poore Pakistan mein hoti hai (Daraz/courier ke zariye). Delivery charges buyer advance pay karta hai.';
    }
    if (/return|refund|exchange|wapas|tabdeel/.test(q)) {
      return 'Return 2 din ke andar qabool hai. Mazeed tafseel ke liye WhatsApp par rabta karein: 03003318666.';
    }
    if (/discount|bargain|rate kam|kam kar|concession/.test(q)) {
      return 'Ye hamari final shop price hai; order ke liye WhatsApp par rabta karein: 03003318666.';
    }
    if (/contact|number|rabta|phone|timing|time|khul|address|pata|location|kahan/.test(q)) {
      return 'Hamara number: 03003318666 (WhatsApp bhi isi par hai). Shop: Raja Imported Items, Matli, District Badin, Sindh.';
    }
    return null;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { unwrap: unwrap, unwrapDoc: unwrapDoc, visibleOnly: visibleOnly, searchProducts: searchProducts, categoryItems: categoryItems, fixedAnswerFor: fixedAnswerFor, waLink: waLink, money: money, CHIPS: CHIPS, GREETING: GREETING };
  }
  if (typeof document === 'undefined') return;

  /* ---------- browser UI ---------- */
  try {
    var params = new URLSearchParams(location.search);
    if ((params.get('view') || '').toLowerCase() === 'admin') return;

    function esc(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }

    var catalog = null, catalogFailed = false, loading = false;

    var btn = document.createElement('button');
    btn.id = 'rtn-chat-btn';
    btn.setAttribute('aria-label', 'AI Help — price aur stock poochein');
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 8V4.6"/><circle cx="12" cy="3.4" r="1.1" fill="currentColor" stroke="none"/><rect x="4" y="8" width="16" height="11" rx="2.5"/><circle cx="9" cy="13" r="0.7" fill="currentColor" stroke="none"/><circle cx="15" cy="13" r="0.7" fill="currentColor" stroke="none"/><path d="M9.6 16.2h4.8"/></svg><span>AI Help</span>';

    var panel = document.createElement('div');
    panel.id = 'rtn-chat-panel';
    panel.innerHTML =
      '<div class="rtn-chat-head"><span>Raja Imported Items — Chat</span><button type="button" class="rtn-chat-close" aria-label="Band karein">×</button></div>' +
      '<div class="rtn-chat-body" id="rtn-chat-body"></div>' +
      '<div class="rtn-chat-chips" id="rtn-chat-chips"></div>' +
      '<form class="rtn-chat-form" id="rtn-chat-form"><input id="rtn-chat-input" type="text" placeholder="Item ka naam ya code likhein…" autocomplete="off" /><button type="submit">Bhejein</button></form>';

    document.body.appendChild(btn);
    document.body.appendChild(panel);
    var body = panel.querySelector('#rtn-chat-body');
    var chipsBox = panel.querySelector('#rtn-chat-chips');
    var form = panel.querySelector('#rtn-chat-form');
    var input = panel.querySelector('#rtn-chat-input');
    var open = false, greeted = false;

    CHIPS.forEach(function (cat) {
      var c = document.createElement('button');
      c.type = 'button';
      c.className = 'rtn-chip';
      c.textContent = CHIP_LABELS[cat] || cat;
      c.addEventListener('click', function () { showCategory(cat); });
      chipsBox.appendChild(c);
    });

    function addMsg(text, who) {
      var d = document.createElement('div');
      d.className = 'rtn-msg ' + who;
      d.textContent = text;
      body.appendChild(d);
      body.scrollTop = body.scrollHeight;
      return d;
    }
    function addCard(p) {
      var d = document.createElement('div');
      d.className = 'rtn-card';
      var inStock = Number(p.stock) > 0;
      var img = (typeof p.image === 'string' && /^https?:\/\//.test(p.image))
        ? '<img src="' + esc(p.image) + '" alt="" loading="lazy" onerror="this.style.display=\'none\'" />' : '';
      d.innerHTML = img +
        '<div class="rtn-card-info"><div class="rtn-card-name">' + esc(p.name) + '</div>' +
        '<div class="rtn-card-meta">' + esc(p.code) + ' · ' + esc(money(p.salePrice)) + '</div>' +
        '<div class="rtn-card-stock ' + (inStock ? 'in' : 'out') + '">' + (inStock ? 'Available' : 'Sold out') + '</div>' +
        (inStock ? '<a class="rtn-card-wa" target="_blank" rel="noopener" href="' + esc(waLink(p)) + '">Order on WhatsApp</a>' : '') +
        '</div>';
      body.appendChild(d);
      body.scrollTop = body.scrollHeight;
    }
    function addWaCta(text) {
      var d = document.createElement('div');
      d.className = 'rtn-msg bot';
      d.innerHTML = esc(text) + '<br/><a class="rtn-card-wa" target="_blank" rel="noopener" href="https://wa.me/' + WA_NUMBER + '?text=' + encodeURIComponent('Assalam-o-Alaikum! Mujhe ek item ke baare mein poochna hai.') + '">WhatsApp par rabta karein</a>';
      body.appendChild(d);
      body.scrollTop = body.scrollHeight;
    }

    function loadCatalog() {
      if (catalog || loading || catalogFailed) return;
      loading = true;
      fetch(API).then(function (r) { return r.json(); }).then(function (doc) {
        var data = unwrapDoc(doc);
        catalog = visibleOnly(Array.isArray(data.items) ? data.items : []);
        loading = false;
      }).catch(function () {
        catalogFailed = true; loading = false;
        addMsg('Maazrat, catalog abhi load nahi ho raha. Aap WhatsApp par pooch sakte hain: 03003318666.', 'bot');
      });
    }

    function showCategory(cat) {
      addMsg(CHIP_LABELS[cat] || cat, 'user');
      if (catalogFailed) { addWaCta('Catalog load nahi ho raha —'); return; }
      if (!catalog) { addMsg('Ek lamha, catalog load ho raha hai… phir se try karein.', 'bot'); loadCatalog(); return; }
      var items = categoryItems(catalog, cat);
      if (!items.length) { addMsg('Is category mein abhi koi item available nahi.', 'bot'); return; }
      addMsg(cat + ' — ' + Math.min(5, items.length) + ' item(s):', 'bot');
      items.slice(0, 5).forEach(addCard);
    }

    function answer(q) {
      addMsg(q, 'user');
      var fixed = fixedAnswerFor(q);
      if (fixed) { addMsg(fixed, 'bot'); return; }
      if (catalogFailed) { addWaCta('Catalog load nahi ho raha — WhatsApp par rabta karein:'); return; }
      if (!catalog) { addMsg('Ek lamha, catalog load ho raha hai… apna sawal dobara likhein.', 'bot'); loadCatalog(); return; }
      var hits = searchProducts(catalog, q);
      if (!hits.length) {
        addWaCta('Maazrat, ye item catalog mein nahi mila. Naam ya code (masalan P704) dobara check karein, ya WhatsApp par poochein:');
        return;
      }
      if (hits.length > 5) addMsg(hits.length + ' items mile — pehle 5 dikha raha hoon:', 'bot');
      hits.slice(0, 5).forEach(addCard);
    }

    btn.addEventListener('click', function () {
      open = !open;
      panel.classList.toggle('open', open);
      if (open) {
        loadCatalog();
        if (!greeted) { greeted = true; addMsg(GREETING, 'bot'); }
        setTimeout(function () { try { input.focus(); } catch (e) {} }, 60);
      }
    });
    panel.querySelector('.rtn-chat-close').addEventListener('click', function () {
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
      micBtn.className = 'rtn-chat-mic';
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
  } catch (e) { /* leave the shop exactly as it was */ }
})();
