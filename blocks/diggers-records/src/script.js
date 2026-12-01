/**
 * Sitwell Diggers — список платівок
 *
 * Behavior:
 *   - Loads the published CSV of the DIGGERS_v2 sheet (client table) and
 *     renders it as a searchable, filterable list in the site's dark style.
 *   - Search by number / artist / title / label / catno, style chips, sorting,
 *     "Показати ще" paging, cards layout on mobile.
 *   - "Замовити" copies a ready order text to the clipboard and opens the
 *     Telegram chat with @sitwell17.
 *   - Optional columns: release_id / listing_id add a Discogs button,
 *     Status = "Резерв" replaces "Замовити" with a disabled "Резерв" pill.
 *
 * Config (window.DIGGERS_CONFIG, injected by build.js from config.json):
 *   CSV_URL    — "Publish to web → CSV" link of the DIGGERS_v2 sheet
 *   ORDER_URL  — where "Замовити" leads (Telegram)
 *   PAGE_SIZE  — rows shown per "Показати ще" step
 *   STYLES     — style chips shown above the list
 *
 * Google refreshes the published CSV with a delay of up to ~5 minutes.
 */

(function () {
  'use strict';

  // ==========================================================================
  //  Config
  // ==========================================================================

  var config = window.DIGGERS_CONFIG || {};
  var CSV_URL = config.CSV_URL;
  var ORDER_URL = config.ORDER_URL || 'https://t.me/sitwell17';
  var PAGE = config.PAGE_SIZE || 40;
  var STYLES = config.STYLES || [];

  var $ = function (id) {
    return document.getElementById(id);
  };
  if (!$('sd')) return;

  var state = { q: '', style: '', sort: 'num', shown: PAGE };
  var items = [];

  // ==========================================================================
  //  Helpers
  // ==========================================================================

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function norm(s) {
    return String(s || '').toLowerCase();
  }

  // "563-2" → 56302, so copies sort right after their base number
  function numKey(n) {
    var m = String(n).match(/^(\d+)(?:-(\d+))?/);
    return m ? +m[1] * 100 + +(m[2] || 0) : 1e9;
  }

  function plural(n) {
    var a = n % 10;
    var b = n % 100;
    if (a === 1 && b !== 11) return 'платівка';
    if (a >= 2 && a <= 4 && (b < 10 || b >= 20)) return 'платівки';
    return 'платівок';
  }

  function toast(text) {
    var el = $('sd-toast');
    el.textContent = text;
    el.classList.add('on');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () {
      el.classList.remove('on');
    }, 3200);
  }

  // ==========================================================================
  //  CSV
  // ==========================================================================

  function parseCSV(t) {
    var rows = [];
    var row = [];
    var f = '';
    var q = false;
    for (var i = 0; i < t.length; i++) {
      var c = t[i];
      if (q) {
        if (c === '"') {
          if (t[i + 1] === '"') {
            f += '"';
            i++;
          } else q = false;
        } else f += c;
      } else if (c === '"') q = true;
      else if (c === ',') {
        row.push(f);
        f = '';
      } else if (c === '\n') {
        row.push(f);
        rows.push(row);
        row = [];
        f = '';
      } else if (c !== '\r') f += c;
    }
    if (f || row.length) {
      row.push(f);
      rows.push(row);
    }
    return rows;
  }

  // Columns are matched by header name (case-insensitive), so their order
  // in the sheet does not matter.
  function fromCSV(text) {
    var rows = parseCSV(text);
    var head = rows.shift().map(function (h) {
      return norm(h).trim();
    });
    var ix = function (k) {
      return head.indexOf(k);
    };
    var col = {
      n: ix('№'),
      a: ix('artist'),
      t: ix('name'),
      l: ix('label'),
      c: ix('relise'),
      s: ix('style'),
      y: ix('year'),
      e: ix('price eur'),
      r: ix('release_id'),
      q: ix('listing_id'),
      st: ix('status'),
    };
    return rows
      .filter(function (x) {
        return x[col.n];
      })
      .map(function (x) {
        var g = function (k) {
          return col[k] >= 0 ? (x[col[k]] || '').trim() : '';
        };
        return {
          n: g('n'),
          a: g('a'),
          t: g('t'),
          l: g('l'),
          c: /^none$/i.test(g('c')) ? '' : g('c'),
          s: g('s'),
          y: g('y'),
          e: parseFloat(g('e').replace(',', '.')) || null,
          r: g('r'),
          q: g('q'),
          res: /резерв/i.test(g('st')),
        };
      });
  }

  function prep(list) {
    items = list.map(function (o) {
      o._k = norm([o.n, o.a, o.t, o.l, o.c].join(' '));
      o._s = norm(o.s);
      o._n = numKey(o.n);
      return o;
    });
  }

  // ==========================================================================
  //  Filter & sort
  // ==========================================================================

  var SORTS = {
    num: function (a, b) {
      return a._n - b._n;
    },
    new: function (a, b) {
      return b._n - a._n;
    },
    pa: function (a, b) {
      return (a.e || 0) - (b.e || 0);
    },
    pd: function (a, b) {
      return (b.e || 0) - (a.e || 0);
    },
    ya: function (a, b) {
      return (+a.y || 9999) - (+b.y || 9999);
    },
    yd: function (a, b) {
      return (+b.y || 0) - (+a.y || 0);
    },
  };

  function filtered() {
    var words = norm(state.q).trim().split(/\s+/).filter(Boolean);
    var st = norm(state.style);
    return items
      .filter(function (o) {
        var okQ = words.every(function (w) {
          return o._k.indexOf(w) > -1;
        });
        return okQ && (!st || o._s.indexOf(st) > -1);
      })
      .sort(SORTS[state.sort]);
  }

  // ==========================================================================
  //  Render
  // ==========================================================================

  function row(o) {
    var dz = o.q
      ? 'https://www.discogs.com/sell/item/' + o.q
      : o.r
        ? 'https://www.discogs.com/release/' + o.r
        : '';
    var price = o.e ? Math.round(o.e) + ' €' : '—';
    var meta = [o.l, o.y, o.s].filter(Boolean).map(esc).join(' · ');
    return (
      '<div class="sd-row">' +
      '<div class="sd-num sd-c-num">' + esc(o.n) + '</div>' +
      '<div class="sd-c-main"><div class="sd-artist">' + esc(o.a || '—') + '</div><div class="sd-rtitle">' + esc(o.t) + '</div></div>' +
      '<div class="sd-c-label"><div class="sd-label">' + esc(o.l) +
      '</div><div class="sd-cat">' + esc(o.c) + '</div></div>' +
      '<div class="sd-year sd-c-year">' + esc(o.y) + '</div>' +
      '<div class="sd-style sd-c-style">' + esc(o.s) + '</div>' +
      '<div class="sd-c-meta">' + meta + '</div>' +
      '<div class="sd-price sd-c-price">' + price + '</div>' +
      '<div class="sd-actions sd-c-act">' +
      // slot 1: Discogs (empty placeholder keeps the column aligned)
      (dz ? '<a class="sd-btn" href="' + dz + '" target="_blank" rel="noopener">Discogs</a>' : '<span></span>') +
      // slot 2: order, or a disabled "Резерв" pill for reserved records
      (o.res
        ? '<span class="sd-btn sd-btn--off" title="Платівка в резерві">Резерв</span>'
        : '<button class="sd-btn sd-btn--buy" type="button" data-n="' + esc(o.n) + '">Замовити</button>') +
      '</div></div>'
    );
  }

  var HEADER =
    '<div class="sd-row sd-th"><div>№</div><div>Артист / реліз</div><div>Лейбл</div>' +
    '<div>Рік</div><div>Стиль</div><div style="text-align:right">Ціна</div><div></div></div>';

  function render() {
    var list = filtered();
    var vis = list.slice(0, state.shown);
    $('sd-count').innerHTML =
      '<b>' + list.length + '</b> ' + plural(list.length) +
      (list.length !== items.length ? ' з ' + items.length : '');
    $('sd-list').innerHTML =
      HEADER +
      (vis.length
        ? vis.map(row).join('')
        : '<div class="sd-empty">Нічого не знайшли. Спробуйте інший запит або напишіть нам — можливо, платівка ще не внесена.</div>');
    $('sd-more').style.display = list.length > state.shown ? 'block' : 'none';
  }

  function showError() {
    $('sd-list').innerHTML =
      '<div class="sd-empty">Не вдалося завантажити список. Оновіть сторінку або напишіть нам у Telegram.</div>';
  }

  // ==========================================================================
  //  Events
  // ==========================================================================

  $('sd-chips').innerHTML = ['<button class="sd-chip" type="button" aria-pressed="true" data-s="">Усі</button>']
    .concat(
      STYLES.map(function (s) {
        return '<button class="sd-chip" type="button" aria-pressed="false" data-s="' + esc(s) + '">' + esc(s) + '</button>';
      })
    )
    .join('');

  $('sd-chips').addEventListener('click', function (e) {
    var b = e.target.closest('.sd-chip');
    if (!b) return;
    state.style = b.dataset.s;
    state.shown = PAGE;
    [].forEach.call(this.children, function (c) {
      c.setAttribute('aria-pressed', c === b);
    });
    render();
  });

  var typing;
  $('sd-q').addEventListener('input', function (e) {
    clearTimeout(typing);
    typing = setTimeout(function () {
      state.q = e.target.value;
      state.shown = PAGE;
      render();
    }, 120);
  });

  $('sd-sort').addEventListener('change', function (e) {
    state.sort = e.target.value;
    state.shown = PAGE;
    render();
  });

  $('sd-more').addEventListener('click', function () {
    state.shown += PAGE;
    render();
  });

  $('sd-list').addEventListener('click', function (e) {
    var b = e.target.closest('.sd-btn--buy');
    if (!b) return;
    var o = items.filter(function (x) {
      return x.n === b.dataset.n;
    })[0];
    var msg = 'Привіт! Хочу замовити #' + o.n + ' ' + o.a + ' – ' + o.t;
    try {
      navigator.clipboard.writeText(msg).then(
        function () {
          toast('Текст замовлення скопійовано — вставте його в чат');
        },
        function () {}
      );
    } catch (_e) {
      // clipboard is optional
    }
    window.open(ORDER_URL, '_blank', 'noopener');
  });

  // ==========================================================================
  //  Load
  // ==========================================================================

  if (!CSV_URL) {
    console.error('[diggers-records] DIGGERS_CONFIG.CSV_URL is missing');
    showError();
    return;
  }

  fetch(CSV_URL)
    .then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    })
    .then(function (text) {
      prep(fromCSV(text));
      render();
    })
    .catch(function (err) {
      console.error('[diggers-records] CSV load failed', err);
      showError();
    });
})();
