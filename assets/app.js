/* ==========================================================================
   NutriBoii dashboard
   Reads the Google Sheet live on every load. No build step, no backend.

   Two rules that drive most of this file:
     1. The date axis is generated from the CALENDAR, then rows are matched
        onto it. A day with no row is "no data logged" — never zero.
     2. A blank cell parses to null, never 0. null is rendered as an em dash
        and is excluded from every average.
   ========================================================================== */
(function () {
'use strict';

var CFG = window.NUTRIBOII_CONFIG || {};
var TZ  = CFG.timezone || 'Asia/Singapore';
var LS_KEY = 'nutriboii.sheetId';

/* ======================================================================
   0. Small utilities
   ====================================================================== */

function $(sel, root) { return (root || document).querySelector(sel); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function nf(n, dp) {
  if (n == null || !isFinite(n)) return '—';
  return Number(n).toLocaleString('en-GB', {
    minimumFractionDigits: dp || 0, maximumFractionDigits: dp == null ? 0 : dp
  });
}
function signed(n, dp) {
  if (n == null || !isFinite(n)) return '—';
  return (n > 0 ? '+' : n < 0 ? '−' : '') + nf(Math.abs(n), dp);
}
function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
function mean(arr) {
  var v = arr.filter(function (x) { return x != null && isFinite(x); });
  return v.length ? v.reduce(function (a, b) { return a + b; }, 0) / v.length : null;
}

/* --- dates: everything is a 'YYYY-MM-DD' string in SGT ----------------- */
var ymdFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit'
});
function todayYMD() { return ymdFmt.format(new Date()); }
function parseYMD(s) {
  var p = String(s).split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2]));
}
function toYMD(d) { return d.toISOString().slice(0, 10); }
function addDays(s, n) {
  var d = parseYMD(s); d.setUTCDate(d.getUTCDate() + n); return toYMD(d);
}
function daysBetween(a, b) {
  return Math.round((parseYMD(b) - parseYMD(a)) / 86400000);
}
/** The calendar axis: every date from `start` to `end`, gaps included. */
function calendarRange(start, end) {
  var out = [], d = start, guard = 0;
  while (d <= end && guard++ < 4000) { out.push(d); d = addDays(d, 1); }
  return out;
}
function fmtDay(s, opts) {
  var d = parseYMD(s);
  return new Intl.DateTimeFormat('en-GB', Object.assign(
    { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }, opts || {}
  )).format(d);
}
function relDay(s) {
  var t = todayYMD();
  if (s === t) return 'Today';
  if (s === addDays(t, -1)) return 'Yesterday';
  var n = daysBetween(s, t);
  return n > 0 ? n + ' days ago' : fmtDay(s);
}

/* ======================================================================
   1. CSV parsing + value coercion
   ====================================================================== */

/** RFC4180-ish parser: handles quoted fields containing commas/newlines. */
function parseCSV(text) {
  var rows = [], row = [], field = '', q = false, i = 0;
  text = text.replace(/^﻿/, '');
  while (i < text.length) {
    var c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        q = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { q = true; i++; continue; }
    if (c === ',') { row.push(field); field = ''; i++; continue; }
    if (c === '\r') { i++; continue; }
    if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
    field += c; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(function (r) { return r.some(function (c) { return String(c).trim() !== ''; }); });
}

/** Header row -> array of objects, keyed by a normalised header name. */
function toObjects(rows) {
  if (!rows.length) return [];
  var head = rows[0].map(function (h) {
    return String(h).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  });
  return rows.slice(1).map(function (r) {
    var o = {};
    head.forEach(function (h, i) { if (h) o[h] = r[i] == null ? '' : String(r[i]).trim(); });
    return o;
  });
}

/** Blank -> null. Never 0. */
function num(v) {
  if (v == null) return null;
  var s = String(v).trim().replace(/,/g, '').replace(/[^0-9.\-+]/g, '');
  if (s === '' || s === '-' || s === '+' || s === '.') return null;
  var n = parseFloat(s);
  return isFinite(n) ? n : null;
}
function str(v) { var s = String(v == null ? '' : v).trim(); return s === '' ? null : s; }

/** Tolerant date coercion -> 'YYYY-MM-DD' or null. */
function coerceDate(v) {
  var s = String(v == null ? '' : v).trim();
  if (!s) return null;
  var m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1] + '-' + pad(m[2]) + '-' + pad(m[3]);
  m = s.match(/^Date\((\d+),(\d+),(\d+)/);                 // gviz native date
  if (m) return m[1] + '-' + pad(+m[2] + 1) + '-' + pad(m[3]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);           // D/M/YYYY (sheet locale)
  if (m) return m[3] + '-' + pad(m[2]) + '-' + pad(m[1]);
  var d = new Date(s);
  return isNaN(d) ? null : ymdFmt.format(d);
}
function pad(n) { return String(n).padStart(2, '0'); }

/* ======================================================================
   2. Fetching the Sheet
   ====================================================================== */

var DEFAULT_SHEET = CFG.sheetId ? String(CFG.sheetId).trim() : '';
function savedSheet() { try { return (localStorage.getItem(LS_KEY) || '').trim(); } catch (e) { return ''; } }

/** Where the sheet ID comes from, in order: a ?sheet= link, a choice saved in
 *  this browser, then the default in config.js. The saved choice used to lose
 *  to config.js, so "Sheet settings" quietly reverted on the next reload. */
function sheetId() {
  var url = new URLSearchParams(location.search).get('sheet');
  if (url) { try { localStorage.setItem(LS_KEY, url.trim()); } catch (e) {} return url.trim(); }
  return savedSheet() || DEFAULT_SHEET;
}

function tabUrl(tabName, key) {
  var pub = CFG.publishedCsv && CFG.publishedCsv[key];
  if (pub) return pub + (pub.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now();
  return 'https://docs.google.com/spreadsheets/d/' + encodeURIComponent(sheetId()) +
         '/gviz/tq?tqx=out:csv&sheet=' + encodeURIComponent(tabName) + '&t=' + Date.now();
}

function fetchTab(tabName, key, required, needs) {
  return fetch(tabUrl(tabName, key), { credentials: 'omit', cache: 'no-store' })
    .then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    })
    .then(function (t) {
      // gviz hands back HTML when the sheet isn't public, or when the tab is missing.
      if (/^\s*</.test(t)) throw new Error('not-public');
      if (/google\.visualization\.Query\.setResponse/.test(t)) throw new Error('bad-tab');
      var rows = toObjects(parseCSV(t));
      // ASK FOR A TAB THAT DOES NOT EXIST AND GVIZ HANDS BACK THE FIRST SHEET,
      // with no hint that it did. Asking for "Body Log" returned the Daily Log,
      // which parsed happily into 16 empty weigh-ins. So every tab has to prove
      // it is the right one by carrying at least one column only it has.
      if (rows.length && needs && !needs.some(function (k) { return k in rows[0]; })) {
        throw new Error('bad-tab');
      }
      return rows;
    })
    .catch(function (e) {
      if (required) throw e;
      return [];   // optional tabs degrade quietly to "use fallbacks"
    });
}

/* ======================================================================
   Theme: Auto (follows the phone), Light, Dark. The <head> of index.html
   applies the same choice before first paint, so there is no light flash.

   There was a fourth, "Night", which went dark between two Singapore hours
   of its own. It duplicated Auto — a phone's dark mode is already scheduled
   — while being free to disagree with it, and it was the only mode that
   changed appearance while you were looking at the page. Anyone still
   holding it is moved to Auto below.
   ====================================================================== */
var THEME_KEY = 'nutriboii.theme';
var THEMES = ['system', 'light', 'dark'];
var THEME_NAMES = { system: 'Auto', light: 'Light', dark: 'Dark' };
var themeMemory = null;           // used when localStorage is unavailable

function themeMode() {
  var m = themeMemory;
  try { m = localStorage.getItem(THEME_KEY) || m; } catch (e) {}
  if (m === 'night') {            // retired: settle them on Auto, once
    themeMemory = 'system';
    try { localStorage.setItem(THEME_KEY, 'system'); } catch (e) {}
    return 'system';
  }
  return THEMES.indexOf(m) >= 0 ? m : 'system';
}
function sgtClock() {
  var parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date());
  var get = function (t) { return +(parts.filter(function (p) { return p.type === t; })[0] || { value: 0 }).value; };
  return { h: get('hour'), m: get('minute') };
}
function applyTheme() {
  var m = themeMode();
  var dark = m === 'dark' ? true : m === 'light' ? false
           : !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  var root = document.documentElement, next = dark ? 'dark' : 'light';
  if (root.getAttribute('data-theme') !== next) root.setAttribute('data-theme', next);
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#121210' : '#E9E4D8');
  var label = $('#themeText'), btn = $('#themeBtn');
  if (label) label.textContent = THEME_NAMES[m];
  if (btn) {
    var what = m === 'system' ? 'Auto: follows your phone' : THEME_NAMES[m];
    btn.title = what;
    btn.setAttribute('aria-label', 'Theme ' + what + '. Tap to change.');
  }
}
function cycleTheme() {
  var next = THEMES[(THEMES.indexOf(themeMode()) + 1) % THEMES.length];
  themeMemory = next;
  try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
  applyTheme();
}
if (window.matchMedia) {
  var darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
  if (darkQuery.addEventListener) darkQuery.addEventListener('change', applyTheme);
}

/* ======================================================================
   3. Model
   ====================================================================== */

var M = {          // the resolved model, rebuilt on every load
  days: {},        // ymd -> day object
  dates: [],       // sorted logged dates
  scans: [],       // InBody scans, ascending
  scale: [],       // daily scale readings, ascending
  targets: {},
  first: null, last: null, today: todayYMD()
};

function resolveTargets(rows) {
  var t = Object.assign({}, CFG.targets || {});
  // Targets tab is a plain key/value table: Key | Value | Notes
  rows.forEach(function (r) {
    var k = (r.key || r.metric || r.setting || '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
    var v = num(r.value);
    if (k && v != null) t[k] = v;
  });
  return t;
}

function buildScans(rows) {
  return rows.map(function (r) {
    var date = coerceDate(r.date || r.scan_date);
    if (!date) return null;
    var weight = num(r.weight_kg || r.weight);
    var bf     = num(r.bodyfat_pct || r.body_fat_pct || r.bodyfat || r.body_fat);
    var fm     = num(r.bodyfatmass_kg || r.body_fat_mass_kg || r.fat_mass_kg || r.bodyfatmass);
    if (fm == null && weight != null && bf != null) fm = weight * bf / 100;
    if (bf == null && weight != null && fm != null && weight > 0) bf = fm / weight * 100;
    return {
      date: date, weight: weight, bf: bf, fatMass: fm,
      muscle: num(r.skeletalmuscle_kg || r.skeletal_muscle_kg || r.muscle_kg),
      bmr: num(r.bmr), notes: str(r.notes)
    };
  }).filter(Boolean).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
}

/** The daily scale (Mi Body Composition through Zepp Life), one row a day.
 *  Deliberately a separate series from the InBody: the scale is frequent and
 *  noisy, the InBody is occasional and trusted. */
function buildScale(rows) {
  return rows.map(function (r) {
    var date = coerceDate(r.date);
    if (!date) return null;
    var weight = num(r.weight_kg || r.weight);
    var bf = num(r.bodyfat_pct || r.body_fat_pct || r.bodyfat);
    return {
      date: date, weight: weight, bf: bf,
      fatMass: weight != null && bf != null ? weight * bf / 100 : null,
      muscle: num(r.leanmass_kg || r.lean_mass_kg || r.leanmass),
      bone: num(r.bonemass_kg), water: num(r.bodywater_kg), bmi: num(r.bmi),
      source: str(r.source), measured: str(r.measured), device: str(r.device)
    };
  }).filter(Boolean).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
}

/** Foods that push fat up, most specific first so "olive oil" is claimed
 *  before "oil" and "carrot cake" before "cake". Any food may carry a "fried"
 *  prefix, so "fried carrot cake" is one item rather than two.
 *
 *  Matched on WORD boundaries: plain substring matching reported "oil" for
 *  boiled eggs and "nuts" for doughnuts. Weighted toward what is actually
 *  eaten here, since hawker food is where most of the hidden fat sits. */
var FAT_FOODS = [
  'char kway teow', 'nasi lemak', 'nasi goreng', 'mee goreng', 'roti prata', 'prata', 'murtabak',
  'carrot cake', 'chai tow kway', 'fried rice', 'curry puffs?', 'goreng pisang', 'banana fritters?',
  'you ?tiao', 'laksa', 'rendang', 'satay', 'peanut sauce', 'sambal oil', 'chill?i oil', 'sambal',
  'ikan bilis', 'otah', 'char si(?:u|ew)', 'siew yuk', 'roast pork', 'crispy pork', 'pork belly',
  'luncheon meat', 'spam', 'chicken skin', 'chicken thighs?', 'roast duck', 'duck', 'fried chicken',
  'coconut milk', 'coconut cream', 'santan', 'kaya butter', 'kaya toast', 'condensed milk',
  'peanut butter', 'olive oil', 'sesame oil', 'ice ?cream', 'chocolates?', 'cashews?', 'almonds?',
  'walnuts?', 'pistachios?', 'macadamias?', 'peanuts?', 'mixed nuts', 'nuts', 'doughnuts?', 'donuts?',
  'croissants?', 'pastry', 'pastries', 'cakes?', 'cookies?', 'biscuits?', 'chips', 'crisps', 'fries',
  'ghee', 'butter', 'cheese', 'cheddar', 'mozzarella', 'parmesan', 'cream', 'avocados?', 'bacon',
  'sausages?', 'salami', 'pepperoni', 'hot ?dogs?', 'mayo(?:nnaise)?', 'tahini', 'sesame', 'salmon',
  'egg yolks?', 'yolks?', 'fried eggs?', 'coconuts?', 'curry', 'oil', '(?:deep[- ])?fried'
];
// "-free", "-less" and "-off" negate: oil-free dressing, skin-off thigh.
var FAT_RES = FAT_FOODS.map(function (p) {
  return new RegExp('\\b(?:(?:deep[- ])?fried )?(?:' + p + ')\\b(?![- ]?(?:free|less|off)\\b)', 'g');
});

function escRe(t) { return String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
/** True when `word` sits inside `text` as a whole word or phrase. */
function wordIn(text, word) { return new RegExp('\\b' + escRe(word) + '\\b').test(text); }

/** Tidy one named item. Quantities and filler are stripped, so "2 tbsp olive
 *  oil" becomes "olive oil" instead of being discarded for starting with a digit. */
function cleanItem(t) {
  t = String(t || '').toLowerCase().replace(/\s+/g, ' ').trim();
  for (var i = 0; i < 3; i++) {
    t = t.replace(/^(?:~|about|approx\.?|around|roughly)\s*/, '')
         .replace(/^\d[\d.,\/]*\s*(?:g|gm|grams?|kg|ml|l|tbsps?|tsps?|cups?|pcs?|pieces?|slices?|servings?|scoops?|x)?\s+(?:of\s+)?/, '')
         .replace(/^(?:a|an|the|some|half|extra|one|two|three|four|little|bit of)\s+/, '')
         .trim();
  }
  t = t.replace(/\s*[x×]\s*\d+$/, '').replace(/\s*\([^)]*\)$/, '').replace(/[\s,;:]+$/, '').trim();
  return /[a-z]/.test(t) && t.length <= 32 ? t : '';
}

function fatDrivers(notes) {
  if (!notes) return [];
  var n = String(notes).toLowerCase(), named = [];

  // 1. The note names the culprits itself: "fat over from chocolate + cashews",
  //    "fat near ceiling from x, y", "driven by: x, y". Those are the writer's
  //    own words, so they win outright. Read line by line, every such line and
  //    never a meal: reading past the end of the line named the next meal's
  //    calories as a food, and stopping at the first missed the later ones.
  n.split(/\r?\n/).forEach(function (line) {
    if (/^\s*[-•*]\s/.test(line)) return;
    var m = line.match(/(?:\bdriven by\b|\bfat\b(?![- ]?free)[^.;|]*?\bfrom\b)\s*:?\s*([^.;|]+)/);
    if (!m) return;
    // "omelette (eggs + tuna) + pizza" is a list inside a list
    m[1].replace(/\(([^()]*[+,&][^()]*)\)/g, ' + $1 + ').split(/\s*(?:,|\+|&|\/|\band\b|\bwith\b)\s*/).forEach(function (part) {
      var item = cleanItem(part);
      if (item && named.indexOf(item) < 0) named.push(item);
    });
  });
  if (named.length) return named.slice(0, 10);

  // 2. Otherwise sweep for known fat sources, reported in the order written.
  //    "no butter" and "without oil" are skipped.
  var hits = [];
  FAT_RES.forEach(function (re) {
    re.lastIndex = 0;
    var mm;
    while ((mm = re.exec(n))) {
      var before = n.slice(Math.max(0, mm.index - 14), mm.index);
      if (/\b(?:no|without|skip(?:ped)?|zero|minus)\s+$/.test(before)) continue;
      var text = mm[0];
      if (hits.some(function (h) { return wordIn(h.text, text); })) continue;
      hits.push({ at: mm.index, text: text });
    }
  });
  return hits.sort(function (a, b) { return a.at - b.at; })
    .map(function (h) { return h.text; }).slice(0, 5);
}

/** The day's activity above resting, in kcal:
 *
 *    workouts  Samsung's workout calories, less the resting burn for the
 *              workouts' actual duration (BMR / 1440 a minute) - those minutes
 *              are already paid for by the BMR
 *    steps     the steps taken OUTSIDE workouts x 0.0004 x body weight; the
 *              steps inside a workout are already inside its calories
 *
 *  ADDED, not the larger of the two: 10,000 steps and a gym session are two
 *  activities. A day recorded before workout minutes were keeps the old rule
 *  (the larger of workout x 0.7 and all steps) rather than being reinterpreted.
 *
 *  Keep this in step with dayActivity() in sheet/api.gs: the sheet's TDEE
 *  column is written by that one, and the two must agree to the calorie. */
function dayActivity(bmr, steps, exCal, exMin, workoutSteps, weight) {
  var tf = CFG.tdee || {};
  var perStep = (tf.stepKcalPerKg == null ? 0.0004 : tf.stepKcalPerKg) * (weight || 75);
  var legacyF = tf.exerciseFactor == null ? 0.7 : tf.exerciseFactor;
  steps = steps || 0;
  exCal = exCal || 0;
  if (exCal > 0 && !(exMin > 0)) {
    var w = exCal * legacyF, st = steps * perStep;
    return { total: Math.max(w, st), workouts: w >= st ? w : 0, steps: w >= st ? 0 : st,
             outsideSteps: w >= st ? 0 : steps, legacy: true };
  }
  var net = exCal > 0 ? Math.max(0, exCal - ((bmr || 0) / 1440) * exMin) : 0;
  var inside = exCal > 0 ? (workoutSteps != null ? workoutSteps : 60 * exMin) : 0;
  var outside = Math.max(0, steps - Math.min(steps, inside));
  return { total: net + outside * perStep, workouts: net, steps: outside * perStep,
           outsideSteps: outside, legacy: false };
}

/** Weigh-ins fit to price a step with: MORNING readings within 1 kg of their
 *  neighbouring morning readings. An evening reading carries the day's food
 *  and water; one far from its neighbours is usually someone else on the
 *  scale. The same rule as cleanMorningWeights() in sheet/api.gs. */
function cleanMorningWeights(scale) {
  var am = scale.filter(function (r) { return r.weight != null && isMorningStamp(r.measured); })
    .map(function (r) { return { date: r.date, kg: r.weight, source: r.source || '', device: r.device || null }; })
    .sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : 0; });
  // Each reading is judged against the SAME scale's neighbours: the Mi scale
  // and the InBody H30 read a few hundred grams apart, and the switch from one
  // to the other (28 Nov to 5 Dec 2026) must not look like an outlier.
  var bySrc = {}, out = [];
  am.forEach(function (x) { var k = scaleKey(x.source); (bySrc[k] = bySrc[k] || []).push(x); });
  Object.keys(bySrc).forEach(function (k) {
    var same = bySrc[k];
    same.forEach(function (x, i) {
      var near = same.slice(Math.max(0, i - 3), i).concat(same.slice(i + 1, i + 4))
        .map(function (y) { return y.kg; }).sort(function (a, b) { return a - b; });
      var med = near.length ? near[Math.floor(near.length / 2)] : x.kg;
      if (Math.abs(x.kg - med) <= 1.0) out.push(x);
    });
  });
  return out.sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : 0; });
}

/** Was a weigh-in's "Measured" stamp in the morning, 4 AM to noon? Just after
 *  midnight is still the night before, as in sheet/api.gs. It is written as
 *  "2026-09-24 8:19 AM"; a 24-hour "20:19" is read by its hour too, so a
 *  reformatted cell cannot silently throw every weigh-in away. */
function isMorningStamp(v) {
  var m = String(v || '').match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?/i);
  if (!m) return false;
  var h = m[3] ? +m[1] % 12 + (m[3].toUpperCase() === 'PM' ? 12 : 0) : +m[1];
  return h >= 4 && h < 12;
}

/** How much of the activity burn to count: Targets' activity_factor_pct, 100
 *  when unset. The watch's workouts and steps are an estimate; his weight is
 *  the outcome, and the scale check below says what share of them it
 *  supports. BMR is measured and is never scaled, so a day's burn cannot fall
 *  below it. Same rule as activityFactor() in sheet/api.gs. */
function activityFactor(targets) {
  var pct = targets ? targets.activity_factor_pct : null;
  return pct != null && pct >= 10 && pct <= 150 ? pct / 100 : 1;
}

/* --- the adjustment for estimated meals ---------------------------------
 * Since 30 Nov 2026 the gap between the burn and what his weight does is put
 * on the meals whose numbers are a guess, not on the activity. Each meal
 * line ends with where its numbers came from:
 *
 *    label     a nutrition label, or made at home from known ingredients
 *    chain     a chain that publishes its nutrition: a third of the adjustment
 *    estimate  hawker, restaurant, cafe, bakery, takeaway, cooked by others
 *
 * and a line that does not say, or calories no line accounts for, count as
 * estimate. The day's own EstAdjPct says which method it is on: blank is the
 * old activity adjustment, which is how days before the switch stay exactly
 * as they were. Today follows estimate_adjust_pct in the Targets tab.
 *
 *    added   = pct% x (estimate kcal + chain kcal / 3)
 *    its fat = added / 9 (the hidden calories are cooking oil)
 *    the activity counts in full
 *
 * The same rule as writeDerived() and mealSplit() in sheet/api.gs. */
var CHAIN_SHARE = 1 / 3;
function estimateAdjustPct(targets) {
  return adjPctValue(targets ? targets.estimate_adjust_pct : null);
}
/** A percentage as typed, made safe; null when it cannot be one. 0.15 is
 *  15: a cell formatted as a percentage holds 0.15 for "15%", and reading
 *  that as 0.15% would add nothing. 0 is a real setting. Outside 0-50, null.
 *  The same rule as adjPctValue() in sheet/api.gs. */
function adjPctValue(v) {
  var n = typeof v === 'number' ? v : num(v);
  if (n == null || isNaN(n)) return null;
  if (n > 0 && n < 1) n = Math.round(n * 1000) / 10;
  return n >= 0 && n <= 50 ? n : null;
}
/** The same bracket as MEAL_TAIL in sheet/api.gs: "(520 kcal, P32 F18 C60,
 *  estimate)"; before 31 Oct 2026 "(520 kcal)"; before the adjustment for
 *  estimated meals, no source. */
var MEAL_TAIL = /\s*\((\d+(?:\.\d+)?)\s*kcal((?:[,\s]*[PFC]\d+(?:\.\d+)?)*)(?:[,\s]+(label|chain|estimate))?\s*\)\s*$/i;
/** One diary bullet taken apart, or null for a line that is not a meal. */
function parseMealLine(line) {
  var b = String(line).match(/^\s*[-•*]\s+(.*)$/);
  if (!b) return null;
  var body = b[1], out = { text: '', time: '', kcal: null, mac: {}, source: null };
  var tail = body.match(MEAL_TAIL);
  if (tail) {
    out.kcal = Number(tail[1]);
    body = body.slice(0, tail.index);
    (tail[2].match(/[PFC]\d+(?:\.\d+)?/gi) || []).forEach(function (x) { out.mac[x.charAt(0).toUpperCase()] = Number(x.slice(1)); });
    if (tail[3]) out.source = tail[3].toLowerCase();
  }
  var tm = body.match(/^(\d{1,2}:\d{2}\s*[AP]M)\s+/i);
  if (tm) { out.time = tm[1]; body = body.slice(tm[0].length); }
  out.text = body.trim();
  return out;
}
/** A day's calories by where they came from. */
function mealSplit(notes, cal) {
  var out = { estimate: 0, chain: 0, label: 0 }, lined = 0;
  String(notes == null ? '' : notes).split(/\r?\n/).forEach(function (l) {
    var m = parseMealLine(l);
    if (!m || m.kcal == null) return;
    lined += m.kcal;
    out[m.source || 'estimate'] += m.kcal;
  });
  if (cal != null && cal - lined > 0) out.estimate += cal - lined;
  return out;
}
function mealAdjustKcal(pct, split) {
  return Math.round(pct / 100 * (split.estimate + split.chain * CHAIN_SHARE));
}
/** "15%, chain meals 5%" */
function adjustPctWords(pct) {
  var pc = function (x) { return nf(x, x % 1 ? 1 : 0) + '%'; };
  return pc(pct) + ', chain meals ' + pc(Math.round(pct * CHAIN_SHARE * 10) / 10);
}

function buildDays(rows, scans, targets, today, scale) {
  var actK = activityFactor(targets), nowPct = estimateAdjustPct(targets);
  // The BMR a date had: the latest scan on or before it, the oldest for a day
  // before every scan. The same rule as scanBmrOn() in sheet/api.gs.
  var bmrScans = scans.filter(function (s) { return s.bmr != null; });
  var scanBmrOn = function (date) {
    var best = null;
    for (var k = 0; k < bmrScans.length; k++) if (bmrScans[k].date <= date) best = bmrScans[k].bmr;
    return best != null ? best : (bmrScans.length ? bmrScans[0].bmr : null);
  };

  // Each day's steps are priced at that day's body weight: the latest clean
  // morning weigh-in on or before it, else the newest InBody weight, else 75.
  // Exactly the rule in api.gs, so the dashboard and the sheet agree.
  var scanWeight = null;
  for (var w = scans.length - 1; w >= 0; w--) { if (scans[w].weight != null) { scanWeight = scans[w].weight; break; } }
  var weighIns = cleanMorningWeights(scale || []);
  var weightOn = function (date) {
    var best = null;
    for (var k = 0; k < weighIns.length; k++) if (weighIns[k].date <= date) best = weighIns[k].kg;
    return best || scanWeight || 75;
  };
  var map = {};

  rows.forEach(function (r) {
    var date = coerceDate(r.date);
    if (!date) return;
    var d = {
      date: date,
      dayType: normDayType(r.daytype || r.day_type),
      // Cal_Eaten was Calories until the sheet was migrated; read either
      cal: num(r.cal_eaten) != null ? num(r.cal_eaten) : num(r.calories),
      protein: num(r.protein_g), fat: num(r.fat_g), carbs: num(r.carbs_g),
      steps: num(r.steps),
      exercise: num(r.exercisecal || r.exercise_cal),
      exMin: num(r.exercisemin), workoutSteps: num(r.workoutsteps),
      bmr: num(r.bmr), gym: str(r.gymday || r.gym_day), notes: str(r.notes),
      logged: true
    };
    if (d.bmr == null) d.bmr = scanBmrOn(date);
    // Today follows the scans until midnight, so a scan this morning counts
    // today even though the row was made before it; a finished day keeps the
    // BMR it was given. As writeDerived() in sheet/api.gs does.
    if (date === today && bmrScans.length) d.bmr = scanBmrOn(date);
    if (d.bmr == null) d.bmr = targets.bmr_fallback || null;

    // TDEE and Deficit are RECOMPUTED from source whenever the inputs exist,
    // and the Sheet's own columns are only a fallback. The API writes those
    // columns so the sheet reads sensibly on its own, but if a number is then
    // edited by hand the stored total goes stale — recomputing means the
    // dashboard is never wrong, whatever is sitting in those two cells.
    // Which correction the day is on: today follows the Targets tab until
    // midnight, a finished day keeps what its row says, and a row with none
    // is on the activity adjustment. As writeDerived() in sheet/api.gs.
    // Today falls back to its row when the Targets tab has no value: if the
    // tab failed to load, today must not lose its adjustment and show the
    // most generous numbers there are.
    var rowPct = adjPctValue(r.estadjpct);
    d.adjPct = date === today && nowPct != null ? nowPct : rowPct;
    d.actK = d.adjPct != null ? 1 : actK;
    // What was logged stays as logged; cal and fat become what COUNTS, so
    // every total, average and chart downstream carries the adjustment.
    d.calLogged = d.cal;
    d.fatLogged = d.fat;
    d.adjKcal = null; d.adjFat = null; d.split = null;
    if (d.adjPct != null && d.cal != null) {
      d.split = mealSplit(d.notes, d.cal);
      d.adjKcal = mealAdjustKcal(d.adjPct, d.split);
      d.adjFat = Math.round(d.adjKcal / 9 * 10) / 10;
      d.cal = d.calLogged + d.adjKcal;
      if (d.fat != null) d.fat = Math.round((d.fatLogged + d.adjFat) * 10) / 10;
    }

    d.stepWeight = weightOn(date);
    var a = dayActivity(d.bmr, d.steps, d.exercise, d.exMin, d.workoutSteps, d.stepWeight);
    d.activityRaw  = a.total;                  // as the formula prices it
    d.activity     = a.total * d.actK;
    d.burnWorkouts = a.workouts * d.actK;
    d.burnSteps    = a.steps * d.actK;
    // the same parts before the adjustment, for the breakdown a stranger can add up
    d.rawWorkouts  = a.workouts;
    d.rawSteps     = a.steps;
    d.outsideSteps = a.outsideSteps;
    d.legacyBurn   = a.legacy;
    if (d.bmr != null) {
      d.tdee = Math.round(d.bmr + d.activity);
    } else {
      d.tdee = num(r.tdee) != null ? num(r.tdee) : num(r.tdee_target);   // TDEE was TDEE_Target
    }
    d.deficit = (d.tdee != null && d.cal != null)
      ? Math.round(d.tdee - d.cal)
      : num(r.deficit);

    // A day with no calories logged isn't a logged day for averaging purposes.
    d.hasIntake = d.cal != null;

    // Today is open until midnight, full stop. Nothing to close by hand.
    //
    // It used to close when the day type was logged, which meant a day nobody
    // labelled stayed "open" for ever and never reached the 7-day average —
    // and it made a label into a chore. The clock is the honest signal: while
    // the date is today, food is still arriving meal by meal and activity
    // every hour, so both halves of the deficit are partial. At midnight the
    // day is done and counts with whatever was logged; a late meal logged
    // after midnight still lands on its own date and corrects it.
    d.inProgress = date === today;
    d.countable  = d.hasIntake && !d.inProgress;

    // Fat has three states, not two. A hard line made 72g look as bad as
    // 118g, which trains you to ignore the colour. Amber is a heads-up
    // between the ceiling and the red threshold; red is a real overshoot.
    var ceil = targets.fat_ceiling_g, red = targets.fat_red_g;
    d.fatState = 'ok';
    if (d.fat != null && ceil != null) {
      if (red != null && d.fat > red) d.fatState = 'over';
      else if (d.fat > ceil) d.fatState = 'caution';
    }
    d.fatOver    = d.fatState === 'over';
    d.fatOverBy  = d.fatState === 'ok' || ceil == null ? null : Math.round(d.fat - ceil);
    d.proteinLow = d.protein != null && targets.protein_floor_g != null && d.protein < targets.protein_floor_g;
    // Low protein is only a WARNING once the day is done; at lunchtime it is
    // just protein still to eat. Fat stays live all day, because it only
    // ever goes up.
    d.proteinWarn = d.proteinLow && !d.inProgress;
    // Drivers are worth surfacing on amber too — that is the point at which
    // naming the foods can still change the day.
    d.drivers    = d.fatState === 'ok' ? [] : fatDrivers(d.notes);
    d.flagged    = d.fatOver || d.proteinWarn;    // amber is not a "flag"
    map[date] = d;
  });
  return map;
}

function normDayType(v) {
  var s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s) return null;
  var canon = CFG.dayTypes || ['Rest', 'Busy', 'Gym', 'Treat'];
  for (var i = 0; i < canon.length; i++) if (canon[i].toLowerCase() === s) return canon[i];
  return null;   // vocabulary is locked — anything else is not a day type
}

/** A placeholder for a calendar date with no row. Explicitly not zero. */
function voidDay(date) {
  return { date: date, logged: false, hasIntake: false, inProgress: false, countable: false,
           cal: null, protein: null, fat: null, carbs: null, steps: null,
           exercise: null, exMin: null, workoutSteps: null,
           calLogged: null, fatLogged: null, adjPct: null, adjKcal: null, adjFat: null, split: null, actK: 1,
           deficit: null, tdee: null, dayType: null, gym: null, notes: null,
           activity: 0, burnWorkouts: 0, burnSteps: 0, outsideSteps: 0, legacyBurn: false,
           drivers: [], fatState: 'ok', proteinLow: false, proteinWarn: false, flagged: false };
}
function getDay(date) { return M.days[date] || voidDay(date); }

/** The day's burn as lines a stranger can add up, every figure traceable:
 *
 *    BMR                                 1,685
 *    Workouts (731, less 129 resting)     +602
 *    Steps outside workouts (3,081)       +123
 *    Total burn before adjustment        2,410
 *    Adjustment                           −275   (i)
 *    Burn                                2,135
 *
 *  Each line is rounded as shown, the total is the sum of the lines as shown,
 *  and the Adjustment is the true burn less that total, so the column adds up
 *  exactly and the burn stays the real figure. At 100% there is no
 *  adjustment: the parts add straight to the burn. A day from before workout
 *  minutes were recorded has one activity line, the old rule's.
 *
 *  Today is not over, so it starts from the resting burn so far and ends at
 *  the burn so far: the figure the Today card shows.
 *
 *  Returns [{label, value, kind}], kind one of 'part', 'total', 'adj', 'burn';
 *  null when the burn cannot be worked out. */
function burnLines(d) {
  if (d.bmr == null || d.tdee == null) return null;
  // the day's own share: 1 on the adjustment for estimated meals
  var k = d.actK == null ? activityFactor(M.targets) : d.actK, parts = [], burn;
  if (d.inProgress) {
    parts.push({ n: Math.round(d.bmr * dayFraction()), label: function () {
      return 'Resting so far (BMR ' + nf(Math.round(d.bmr)) + ' × ' + Math.round(dayFraction() * 100) + '% of the day)';
    } });
    burn = burnedSoFar(d);
  } else {
    parts.push({ n: Math.round(d.bmr), label: function () { return 'BMR'; } });
    burn = d.tdee;
  }
  if (d.legacyBurn) {
    if (d.rawWorkouts) parts.push({ n: Math.round(d.rawWorkouts), label: function () { return 'Workout × 0.7'; } });
    else if (d.rawSteps) parts.push({ n: Math.round(d.rawSteps), label: function () { return 'Steps'; } });
  } else {
    if (d.exercise > 0) {
      var gross = Math.round(d.exercise), rest = Math.round(d.bmr / 1440 * (d.exMin || 0));
      parts.push({ n: Math.max(0, gross - rest), label: function () {
        // the resting figure is whatever makes the line add up: gross less net
        var r = this.n > 0 ? gross - this.n : rest;
        return this.n > 0 ? 'Workouts (' + nf(gross) + ', less ' + nf(r) + ' resting)'
                          : 'Workouts (' + nf(gross) + ', under the ' + nf(r) + ' resting)';
      } });
    }
    if (d.rawSteps) parts.push({ n: Math.round(d.rawSteps), label: function () {
      return (d.exercise > 0 ? 'Steps outside workouts (' : 'Steps (') + nf(d.outsideSteps) + ')';
    } });
  }
  var sum = parts.reduce(function (s, p) { return s + p.n; }, 0);
  var adjusted = k !== 1 && parts.length > 1;
  // With no Adjustment line to carry it, each part's own rounding would leave
  // the column a calorie off the burn. The last activity line takes it up:
  // still within a calorie of its true value, and now the column adds up.
  if (!adjusted && parts.length > 1 && sum !== burn && parts[parts.length - 1].n + burn - sum >= 0) {
    parts[parts.length - 1].n += burn - sum;
    sum = burn;
  }
  var lines = parts.map(function (p, i) {
    return { label: p.label(), value: (i ? '+' : '') + nf(p.n), kind: 'part' };
  });
  if (adjusted) {
    lines.push({ label: 'Total burn before adjustment', value: nf(sum), kind: 'total' });
    lines.push({ label: 'Adjustment', value: signed(burn - sum), kind: 'adj' });
  }
  lines.push({ label: d.inProgress ? 'Burned so far' : 'Burn', value: nf(burn), kind: 'burn' });
  return lines;
}

/** What the Adjustment is, behind its (i). Only days from before the
 *  adjustment for estimated meals have one. */
function adjustmentNote() {
  var pct = Math.round(activityFactor(M.targets) * 100);
  return 'Workouts and steps are counted at ' + pct + '% on this day. Your weight moved less than the full ' +
    'figures said it should, so the activity was scaled to what your weight supported. Days since the adjustment ' +
    'for estimated meals began count the activity in full and correct the food instead. The BMR is measured and ' +
    'is never adjusted. The figure is activity_factor_pct in the Targets tab.';
}

/** What the adjustment for estimated meals is, behind its (i). */
function estimateNote(d) {
  var s = d.split || { estimate: 0, chain: 0 };
  return 'Meals whose numbers are an estimate (hawker, restaurant, cafe, takeaway, cooked by someone else) are ' +
    'counted ' + nf(d.adjPct, d.adjPct % 1 ? 1 : 0) + '% higher, and meals from chains that publish their nutrition ' +
    'a third of that. Meals from a label or made at home are counted as logged. ' +
    (d.inProgress ? 'So far today' : 'This day') + ': ' + nf(s.estimate) +
    ' kcal of estimates' + (s.chain ? ' and ' + nf(s.chain) + ' of chain meals' : '') + ' add ' + nf(d.adjKcal) +
    ' kcal, and ' + nf(d.adjFat, d.adjFat % 1 ? 1 : 0) + ' g of fat (the extra is counted as cooking oil). ' +
    'Your weight set the figure: over 31 Aug to 28 Nov it showed about 190 kcal a day more eaten than logged. ' +
    'It is estimate_adjust_pct in the Targets tab, and the Health Report says when your weight wants it changed.';
}

/** The breakdown as day-sheet rows, under its own heading. */
function burnBreakdown(d) {
  var lines = burnLines(d);
  if (!lines) return '';
  return '<h3>How the burn is built' + (d.inProgress ? ' · so far' : '') + '</h3>' +
    lines.map(function (l) {
      return '<div class="row burn-' + l.kind + '"><span>' + esc(l.label) +
        (l.kind === 'adj' ? infoButton() : '') + '</span><b>' + l.value + '</b></div>' +
        (l.kind === 'adj' ? infoNote('row-note') : '');
    }).join('');
}

/** An (i) and the note it opens: by default the Adjustment's. */
function infoButton(label) {
  return '<button type="button" class="info" data-act="adjInfo" aria-expanded="false" ' +
    'aria-label="' + esc(label || 'What the adjustment is') + '"><i aria-hidden="true"></i></button>';
}
function infoNote(cls, text) {
  return '<div class="' + cls + ' adj-note" hidden>' + esc(text || adjustmentNote()) + '</div>';
}
function toggleAdjInfo(btn) {
  var row = btn.closest('.row, .hp-row');
  var note = row && row.nextElementSibling;
  if (!note || !note.classList.contains('adj-note')) return;
  var open = note.hidden;
  note.hidden = !open;
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  // the "?" panel is measured when it opens; it must grow with the note
  var panel = btn.closest('.hero-panel');
  if (panel && heroOpen) panel.style.maxHeight = (panel.firstChild.offsetHeight + 4) + 'px';
}

/** Whether he trained: 'yes', 'no', or null when not known.
 *  GymDay is written Yes / No, or occasionally as a split like "Day 2". The
 *  old check only excluded "None", so a "No" day was counted as a gym day. */
function gymState(d) {
  var g = d.gym == null ? '' : String(d.gym).trim().toLowerCase();
  if (g) return /^(?:no|n|none|false|0|rest|-|—)$/.test(g) ? 'no' : 'yes';
  return d.dayType === 'Gym' ? 'yes' : null;
}
/** The day's type, worked out when nobody wrote one. Gym only if training was
 *  logged — that is the one thing the numbers cannot tell. Otherwise it
 *  follows the activity level, and `Treat` is left alone: a deliberate
 *  higher-calorie day is a decision, not something to infer from a big
 *  dinner. Returns {type, auto}. */
function dayType(d) {
  if (d.dayType) return { type: d.dayType, auto: false };
  if (gymState(d) === 'yes') return { type: 'Gym', auto: true };
  var a = activityLevel(d);
  if (!a) return null;
  return { type: a.level === 'Low' ? 'Rest' : 'Busy', auto: true };
}
/** Just the label, for filters and tooltips. */
function dayTypeName(d) { var x = dayType(d); return x && x.type; }

/** What to display: the split name when there is one, otherwise Yes / No. */
function gymLabel(d) {
  var st = gymState(d);
  if (st === 'no') return 'No';
  if (st !== 'yes') return null;
  var g = d.gym == null ? '' : String(d.gym).trim();
  return g && !/^(?:yes|y|true|1)$/i.test(g) ? g : 'Yes';
}

/* --- the calorie target ------------------------------------------------ */
/** The planned deficit as a share of the day's burn, from the Targets tab
 *  (deficit_goal_pct). A percentage rather than a flat number: a flat 500
 *  put the target below BMR on an ordinary 2,100 kcal day, and a gym day's
 *  bigger burn deserves more food, not the same cut. */
function deficitPct(t) { return t.deficit_goal_pct == null ? 15 : t.deficit_goal_pct; }

/** Calories a day burns. A finished day's is known.
 *
 *  Today's is a forecast, and it has to hold two things at once: activity
 *  already earned never disappears, and the hours left can still add more.
 *  So it is today's own activity plus a shrinking share of what a usual day
 *  adds, which means the forecast converges on today's real burn as the day
 *  ends. Taking the bigger of "today so far" and "a usual day" instead left
 *  the target sitting on last week's average at 11pm, ignoring a long walk. */
function expectedBurn(d) {
  if (!d.inProgress) return d.tdee;
  if (d.bmr == null) return d.tdee;
  var vals = [];
  for (var i = 1; i <= 14; i++) {
    var p = M.days[addDays(d.date, -i)];
    if (p && p.countable && p.tdee != null && p.bmr != null && (p.steps != null || p.exercise != null)) {
      // that day's activity above resting, counted the way TODAY counts it:
      // in the first weeks after the switch the usual days are still on 62%,
      // and their scaled activity would forecast today's full one too low
      vals.push((p.activityRaw || 0) * (d.actK == null ? 1 : d.actK));
    }
  }
  var soFar = d.tdee != null ? d.tdee - d.bmr : 0;
  // Without a few days of history there is no honest forecast: resting burn
  // alone would set a target hundreds of calories too low.
  if (vals.length < 3) return (d.steps != null || d.exercise != null) ? d.tdee : null;
  var c = sgtClock(), left = 1 - (c.h * 60 + c.m) / 1440;
  var more = Math.max(0, mean(vals) - soFar) * left;
  // Rounding to the nearest 10 can land BELOW the BMR on a day with no
  // activity at all — 1,672 becomes 1,670 — and then the plan (which is
  // floored at the BMR) sits above the burn, drawing its mark past the end of
  // the bar and implying you may eat more than the day burns. A day can never
  // burn less than lying still.
  return Math.max(Math.round((d.bmr + soFar + more) / 10) * 10, Math.round(d.bmr));
}
/** What to eat to hit the deficit goal: the burn less deficit_goal_pct, and
 *  never below the day's BMR. */
function calorieTarget(d, t) {
  var burn = expectedBurn(d);
  if (burn == null) return null;
  var target = Math.round(burn * (1 - deficitPct(t) / 100));
  return d.bmr != null ? Math.max(target, Math.round(d.bmr)) : target;
}
/** The deficit that target stands for, in kcal: normally 15% of the burn,
 *  smaller on a low-burn day where the BMR floor holds the target up. */
function deficitGoal(d, t) {
  var burn = expectedBurn(d), target = calorieTarget(d, t);
  return burn == null || target == null ? null : Math.max(0, Math.round(burn - target));
}
/** One line saying how the target is set, for notes and legends. */
function targetRule(t) {
  return (100 - deficitPct(t)) + '% of burn, never below BMR';
}

/* --- how active the day was ------------------------------------------- */
/** High / Medium / Low from what the day actually holds, so nobody has to
 *  answer a question about it. A real workout (or a logged gym day) is High;
 *  an out-and-about day is Medium; a desk day at home is Low. Thresholds sit
 *  in config.activityLevels. Returns null when nothing is known — a day with
 *  no activity logged is not a "Low" day, it is an unknown one. */
function activityLevel(d) {
  var L = CFG.activityLevels || {};
  var hEx = L.highExerciseCal == null ? 300 : L.highExerciseCal;
  var mEx = L.medExerciseCal == null ? 100 : L.medExerciseCal;
  var mSt = L.medSteps == null ? 7000 : L.medSteps;
  var gym = gymState(d) === 'yes';
  // Activity calories no longer arrive (Samsung never shares them). High still
  // needs a workout: his own definition is gym, hiking, running, tennis, and a
  // big walking day without one is a full day on his feet - Medium.
  if (d.exercise == null && d.steps == null && !gym) return null;

  var why = [];
  if (gym) why.push(gymLabel(d) === 'Yes' ? 'gym' : String(gymLabel(d)).toLowerCase());
  if (d.exercise) why.push(nf(d.exercise) + ' kcal exercise');
  if (d.steps != null) why.push(nf(d.steps) + ' steps');

  var high = gym || (d.exercise != null && d.exercise >= hEx);
  var med  = (d.exercise != null && d.exercise >= mEx) || (d.steps != null && d.steps >= mSt);
  return { level: high ? 'High' : med ? 'Medium' : 'Low', why: why.join(' · ') };
}

/** Rolling average deficit over the last N calendar days, logged days only. */
function rollingDeficit(endDate, n) {
  var vals = [], goals = [], span = calendarRange(addDays(endDate, -(n - 1)), endDate);
  span.forEach(function (d) {
    var day = M.days[d];
    if (day && day.deficit != null && day.countable) {
      vals.push(day.deficit);
      goals.push(deficitGoal(day, M.targets));
    }
  });
  var end = M.days[endDate];
  return { avg: mean(vals), goal: mean(goals), n: vals.length, of: n,
           pendingToday: !!(end && end.inProgress && end.hasIntake) };
}

/* --- the "why": projection to the body-fat goal ------------------------ */
function projection(targets) {
  var s = M.scans.filter(function (x) { return x.weight != null && x.fatMass != null; });
  var goalPct = targets.bodyfat_goal_pct == null ? 15 : targets.bodyfat_goal_pct;

  // One machine at a time. The gym's InBody and his own H30 read body fat
  // differently, and a line through both measures the change of machine. The
  // H30 is daily and noisy (16.7% to 22.8% in two weeks), so it sets the pace
  // only once it has six weeks behind it.
  var home = CFG.homeInBodySince, newest = s[s.length - 1];
  if (home && newest && newest.date >= home) {
    s = s.filter(function (x) { return x.date >= home; });
    var had = daysBetween(s[0].date, newest.date) + 1;
    if (s.length < 10 || had < SCALE_MIN_DAYS) {
      return { state: 'early', current: newest, goalPct: goalPct, scans: s.length, span: had,
               toLose: newest.fatMass - (newest.weight - newest.fatMass) / (1 - goalPct / 100) * goalPct / 100 };
    }
  }
  if (s.length < 2) return { state: s.length ? 'need-more' : 'none', scans: s.length, latest: s[s.length - 1] || null };

  // Fit the rate over a recent TIME window, not a fixed number of scans.
  // Scans are irregular: with an 8-month gap in the record, 'the last four'
  // can span 41 weeks and average a period of gaining into what is supposed
  // to read as the current pace. Fall back to the last two if the window is
  // too sparse, and report the basis so a thin estimate is visibly thin.
  var win = CFG.projectionWindowDays || 120;
  var last = s[s.length - 1];
  var cutoff = addDays(last.date, -win);
  var recent = s.filter(function (x) { return x.date >= cutoff; });
  if (recent.length < 2) recent = s.slice(-2);
  var t0 = parseYMD(recent[0].date).getTime();
  var xs = recent.map(function (r) { return (parseYMD(r.date).getTime() - t0) / 604800000; }); // weeks
  var ys = recent.map(function (r) { return r.fatMass; });
  var mx = mean(xs), my = mean(ys), nume = 0, deno = 0;
  xs.forEach(function (x, i) { nume += (x - mx) * (ys[i] - my); deno += (x - mx) * (x - mx); });
  var slope = deno ? nume / deno : 0;              // kg of fat per week (negative = losing)
  var ratePerWeek = -slope;

  var cur = s[s.length - 1];
  var lean = cur.weight - cur.fatMass;             // held constant: protein protects it
  var goalWeight = lean / (1 - goalPct / 100);
  var goalFat = goalWeight * goalPct / 100;
  var toLose = cur.fatMass - goalFat;

  if (cur.bf != null && cur.bf <= goalPct) return { state: 'reached', current: cur, goalPct: goalPct };
  var spanDays = daysBetween(recent[0].date, cur.date);
  if (ratePerWeek <= 0.005) {
    return { state: 'stalled', current: cur, goalPct: goalPct, toLose: toLose,
             ratePerWeek: ratePerWeek, used: recent.length, span: spanDays };
  }
  return {
    state: 'ok', current: cur, goalPct: goalPct, toLose: toLose,
    ratePerWeek: ratePerWeek, weeks: toLose / ratePerWeek,
    goalWeight: goalWeight, used: recent.length, span: spanDays,
    thin: recent.length < 3 || spanDays < 21
  };
}

/* ======================================================================
   4. Charts — hand-rolled SVG, measured and re-rendered on resize
   ====================================================================== */

var charts = [];
function mountChart(host, build) {
  if (!host) return;
  charts.push({ host: host, build: build });
  drawChart({ host: host, build: build });
}
function drawChart(c) {
  if (!c.host || !c.host.isConnected) return;
  var w = c.host.clientWidth;
  if (!w) return;
  try { c.host.innerHTML = c.build(w); }
  catch (e) { c.host.innerHTML = '<div class="void-note">Chart unavailable.</div>'; }
}
var rTimer;
window.addEventListener('resize', function () {
  clearTimeout(rTimer);
  rTimer = setTimeout(function () { charts.forEach(drawChart); }, 140);
});

var TIP = null;
function tipOn(e, html) {
  TIP = TIP || $('#tip');
  TIP.innerHTML = html;
  TIP.classList.add('on');
  var r = TIP.getBoundingClientRect();
  var x = clamp(e.clientX + 14, 8, window.innerWidth - r.width - 8);
  var y = e.clientY - r.height - 12;
  if (y < 8) y = e.clientY + 18;
  TIP.style.left = x + 'px'; TIP.style.top = y + 'px';
}
function tipOff() { if (TIP) TIP.classList.remove('on'); }
document.addEventListener('mouseleave', tipOff);

/** Round an axis to human steps so ticks read cleanly.
 *  Takes the RAW data min/max, never a pre-padded range: flooring a padded
 *  low to a multiple of a coarse step collapses the axis to zero and
 *  flattens everything worth seeing. The floor/ceil supply the headroom. */
function niceScale(lo, hi, ticks) {
  if (!(hi > lo)) { lo -= 1; hi += 1; }
  var raw = (hi - lo) / Math.max(1, ticks);
  var mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
  var n = raw / mag;
  // a denser candidate set, so a range does not get forced onto a step
  // several times larger than it needs
  var cands = [1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10];
  var pick = cands[cands.length - 1];
  for (var i = 0; i < cands.length; i++) { if (n <= cands[i]) { pick = cands[i]; break; } }
  var step = pick * mag;
  return { lo: Math.floor(lo / step) * step, hi: Math.ceil(hi / step) * step, step: step };
}

function svgOpen(w, h) { return '<svg viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" role="img">'; }

/**
 * Line chart with real gaps.
 * pts: [{x01, y|null, label, tip}]  x01 is 0..1 along the axis.
 * Solid runs join consecutive logged points; a dotted segment bridges a gap;
 * unlogged dates get a dashed tick on the baseline and a "no data" tooltip.
 */
function lineChart(w, opts) {
  var h = opts.height || 210, padL = 44, padR = 12, padT = 14, padB = 26;
  var iw = Math.max(10, w - padL - padR), ih = h - padT - padB;
  var pts = opts.points;
  if (!pts.some(function (p) { return p.y != null; })) return emptyChart(w, h, opts.emptyText || 'No data logged yet');

  // The scale follows finished days and targets. A half-logged today would
  // otherwise drag the axis down and flatten every finished day; it is clamped
  // onto the chart instead, with a caret when its real value is off-scale.
  var vals = [];
  pts.forEach(function (p) {
    if (p.y != null && !p.pending) vals.push(p.y);
    if (p.tgt != null) vals.push(p.tgt);
  });
  if (opts.target != null) vals.push(opts.target);
  if (!vals.length) pts.forEach(function (p) { if (p.y != null) vals.push(p.y); });

  var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
  var ns = niceScale(lo, hi, 4);
  lo = ns.lo; hi = ns.hi;
  var X = function (p) { return padL + p.x01 * iw; };
  var Y = function (v) { return padT + ih - (v - lo) / (hi - lo) * ih; };
  var yv = function (p) { return p.pending ? clamp(p.y, lo, hi) : p.y; };
  var half = pts.length > 1 ? iw / (pts.length - 1) / 2 : 8;

  var s = svgOpen(w, h);

  // horizontal grid + y labels
  for (var v = lo; v <= hi + ns.step * 0.001; v += ns.step) {
    var y = Y(v);
    s += '<line class="gridline" x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (w - padR) + '" y2="' + y.toFixed(1) + '"/>';
    s += '<text class="ax" x="' + (padL - 8) + '" y="' + (y + 3.2).toFixed(1) + '" text-anchor="end">' + (opts.fmtY ? opts.fmtY(v) : nf(v)) + '</text>';
  }
  if (opts.target != null) {
    s += '<line class="tgt" x1="' + padL + '" y1="' + Y(opts.target).toFixed(1) + '" x2="' + (w - padR) + '" y2="' + Y(opts.target).toFixed(1) + '"/>';
  }
  // Each day's OWN target as a step line. A single averaged line hid that a
  // gym day's target is 400+ kcal higher than a rest day's, so a dot above
  // the old line did not actually mean a surplus that day.
  var steps = [], run0 = [];
  pts.forEach(function (p) {
    if (p.tgt == null) { if (run0.length) { steps.push(run0); run0 = []; } }
    else run0.push(p);
  });
  if (run0.length) steps.push(run0);
  steps.forEach(function (r) {
    var d = '';
    r.forEach(function (p, i) {
      var x1 = Math.max(padL, X(p) - half), x2 = Math.min(w - padR, X(p) + half), y = Y(p.tgt).toFixed(1);
      d += (i ? ' L' : 'M') + x1.toFixed(1) + ' ' + y + ' L' + x2.toFixed(1) + ' ' + y;
    });
    s += '<path class="tgt" d="' + d + '"/>';
  });

  // split into runs of consecutive logged points. A pending point (today,
  // still being logged) never joins a solid run.
  var runs = [], run = [];
  pts.forEach(function (p) {
    if (p.y == null || p.pending) { if (run.length) { runs.push(run); run = []; } }
    else run.push(p);
  });
  if (run.length) runs.push(run);

  // dotted bridges across gaps
  for (var i = 1; i < runs.length; i++) {
    var a = runs[i - 1][runs[i - 1].length - 1], b = runs[i][0];
    s += '<path class="ser-gap" d="M' + X(a).toFixed(1) + ' ' + Y(a.y).toFixed(1) +
         ' L' + X(b).toFixed(1) + ' ' + Y(b.y).toFixed(1) + '"/>';
  }
  // solid runs
  runs.forEach(function (r) {
    if (r.length < 2) return;
    s += '<path class="ser" d="M' + r.map(function (p, i) {
      return (i ? 'L' : '') + X(p).toFixed(1) + ' ' + Y(p.y).toFixed(1);
    }).join(' ') + '"/>';
  });
  // A pending point gets a dashed lead-in from the last finished day, so a
  // half-logged today reads as provisional, not as a real drop in intake.
  pts.forEach(function (p, i) {
    if (!p.pending || p.y == null) return;
    for (var j = i - 1; j >= 0; j--) {
      if (pts[j].y != null && !pts[j].pending) {
        s += '<path class="ser-pend" d="M' + X(pts[j]).toFixed(1) + ' ' + Y(pts[j].y).toFixed(1) +
             ' L' + X(p).toFixed(1) + ' ' + Y(yv(p)).toFixed(1) + '"/>';
        break;
      }
    }
  });

  // missing-day ticks — a visible gap, never a zero
  pts.forEach(function (p) {
    if (p.y != null) return;
    s += '<line class="miss" x1="' + X(p).toFixed(1) + '" y1="' + (padT + ih - 9) + '" x2="' + X(p).toFixed(1) + '" y2="' + (padT + ih) + '"/>';
  });

  // points
  pts.forEach(function (p) {
    if (p.y == null) return;
    var cls = p.pending ? 'pt p' : p.flag ? 'pt f' : p.mark ? 'pt a' : 'pt';
    var r = pts.length > 20 ? 2.4 : 3.4, cy = Y(yv(p)), cx = X(p);
    s += '<circle class="' + cls + '" cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + r + '"/>';
    // off-scale: a caret pointing the way the real value lies
    if (p.pending && p.y < lo) {
      s += '<path class="caret" d="M' + (cx - 4).toFixed(1) + ' ' + (cy + 7).toFixed(1) + ' L' + (cx + 4).toFixed(1) + ' ' +
           (cy + 7).toFixed(1) + ' L' + cx.toFixed(1) + ' ' + (cy + 11).toFixed(1) + ' Z"/>';
    } else if (p.pending && p.y > hi) {
      s += '<path class="caret" d="M' + (cx - 4).toFixed(1) + ' ' + (cy - 7).toFixed(1) + ' L' + (cx + 4).toFixed(1) + ' ' +
           (cy - 7).toFixed(1) + ' L' + cx.toFixed(1) + ' ' + (cy - 11).toFixed(1) + ' Z"/>';
    }
  });

  // x labels, thinned by PIXEL POSITION rather than by index. Index
  // thinning assumes even spacing; InBody scans are irregular, so evenly
  // numbered labels still overlapped wherever scans clustered.
  var minGap = 56, lastX = -1e9, keep = [];
  pts.forEach(function (p, i) {
    var x = X(p), isLast = (i === pts.length - 1);
    if (x - lastX >= minGap) { keep.push(p); lastX = x; return; }
    // the final date is the one worth keeping, so evict the label it crowds
    if (isLast) { keep.pop(); keep.push(p); lastX = x; }
  });
  keep.forEach(function (p, k) {
    var txt = p.labelFull && (k === 0 || p.mkey !== keep[k - 1].mkey) ? p.labelFull : p.label;
    s += '<text class="ax' + (p.y == null ? ' dim' : '') + '" x="' + X(p).toFixed(1) + '" y="' + (h - 8) + '" text-anchor="middle">' + esc(txt) + '</text>';
  });

  // hit targets
  s += hitLayer(pts, X, padT, ih, iw / Math.max(1, pts.length - 1));
  return s + '</svg>';
}

function barChart(w, opts) {
  var h = opts.height || 190, padL = 44, padR = 12, padT = 14, padB = 26;
  var iw = Math.max(10, w - padL - padR), ih = h - padT - padB;
  var pts = opts.points;
  var vals = pts.map(function (p) { return p.y; }).filter(function (v) { return v != null; });
  if (!vals.length) return emptyChart(w, h, opts.emptyText || 'No data logged yet');

  var hi = Math.max.apply(null, vals.concat([0])), lo = Math.min.apply(null, vals.concat([0]));
  var ns = niceScale(lo, hi, 3);
  lo = ns.lo; hi = ns.hi;
  var Y = function (v) { return padT + ih - (v - lo) / (hi - lo) * ih; };
  var step = iw / pts.length, bw = Math.max(3, Math.min(30, step * 0.52));
  var zero = Y(0);

  var s = svgOpen(w, h);
  for (var v = lo; v <= hi + ns.step * 0.001; v += ns.step) {
    var y = Y(v);
    s += '<line class="gridline" x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (w - padR) + '" y2="' + y.toFixed(1) + '"/>';
    s += '<text class="ax" x="' + (padL - 8) + '" y="' + (y + 3.2).toFixed(1) + '" text-anchor="end">' + (opts.fmtY ? opts.fmtY(v) : nf(v)) + '</text>';
  }

  pts.forEach(function (p, i) {
    var cx = padL + step * (i + 0.5);
    if (p.pending) {
      // today's deficit is not known yet: a hollow marker, neither a bar nor a gap
      s += '<circle class="pt p" cx="' + cx.toFixed(1) + '" cy="' + zero.toFixed(1) + '" r="4"/>';
      return;
    }
    if (p.y == null) {
      s += '<line class="miss" x1="' + cx.toFixed(1) + '" y1="' + (zero - 8).toFixed(1) + '" x2="' + cx.toFixed(1) + '" y2="' + (zero + 8).toFixed(1) + '"/>';
      return;
    }
    var y = Y(p.y), top = Math.min(y, zero), hgt = Math.max(1.5, Math.abs(y - zero));
    s += '<rect class="bar ' + (p.y >= 0 ? 'pos' : 'neg') + '" x="' + (cx - bw / 2).toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + hgt.toFixed(1) + '"/>';
  });
  s += '<line class="axline" x1="' + padL + '" y1="' + zero.toFixed(1) + '" x2="' + (w - padR) + '" y2="' + zero.toFixed(1) + '"/>';

  var every = Math.ceil(pts.length / Math.max(2, Math.floor(iw / 58)));
  pts.forEach(function (p, i) {
    if (i % every !== 0 && i !== pts.length - 1) return;
    s += '<text class="ax' + (p.y == null ? ' dim' : '') + '" x="' + (padL + step * (i + 0.5)).toFixed(1) + '" y="' + (h - 8) + '" text-anchor="middle">' + esc(p.label) + '</text>';
  });

  pts.forEach(function (p, i) {
    var x = padL + step * i;
    s += '<rect class="hit" x="' + x.toFixed(1) + '" y="' + padT + '" width="' + step.toFixed(1) + '" height="' + ih + '" data-tip="' + esc(p.tip) + '"' +
         (p.date ? ' data-day="' + p.date + '"' : '') + '/>' +
         '<rect class="hl-col" x="' + x.toFixed(1) + '" y="' + padT + '" width="' + step.toFixed(1) + '" height="' + ih + '"/>';
  });
  return s + '</svg>';
}

function hitLayer(pts, X, padT, ih, step) {
  var s = '';
  pts.forEach(function (p) {
    var x = X(p) - step / 2;
    s += '<rect class="hit" x="' + x.toFixed(1) + '" y="' + padT + '" width="' + Math.max(6, step).toFixed(1) + '" height="' + ih + '" data-tip="' + esc(p.tip) + '"' +
         (p.date ? ' data-day="' + p.date + '"' : '') + '/>' +
         '<rect class="hl-col" x="' + x.toFixed(1) + '" y="' + padT + '" width="' + Math.max(6, step).toFixed(1) + '" height="' + ih + '"/>';
  });
  return s;
}

function emptyChart(w, h, text) {
  return svgOpen(w, h) +
    '<line class="miss" x1="44" y1="' + (h / 2) + '" x2="' + (w - 12) + '" y2="' + (h / 2) + '"/>' +
    '<text class="ax dim" x="' + (w / 2) + '" y="' + (h / 2 - 12) + '" text-anchor="middle">' + esc(text) + '</text>' +
    '</svg>';
}

document.addEventListener('mouseover', function (e) {
  var t = e.target.closest && e.target.closest('.hit');
  if (t && t.dataset.tip) tipOn(e, t.dataset.tip); else tipOff();
});
document.addEventListener('mousemove', function (e) {
  var t = e.target.closest && e.target.closest('.hit');
  if (t && t.dataset.tip) tipOn(e, t.dataset.tip);
});

/** Tooltip body for one calendar date. */
function dayTip(d) {
  if (!d.logged) return '<b>' + esc(fmtDay(d.date)) + '</b><br><em>No data logged</em>';
  var s = '<b>' + esc(fmtDay(d.date)) + '</b>';
  if (dayTypeName(d)) s += ' <em>' + esc(dayTypeName(d)) + '</em>';
  var target = calorieTarget(d, M.targets);
  if (d.inProgress) {
    s += '<br>' + (d.cal == null ? '<em>no food logged yet</em>' : nf(d.cal) + ' kcal <em>so far</em>');
    if (target != null) s += ' <em>· target ~' + nf(target) + '</em>';
    s += '<br><em>day still open, deficit not final</em>';
  } else {
    s += '<br>' + (d.cal == null ? '<em>no food logged</em>' : nf(d.cal) + ' kcal');
    if (target != null) s += ' <em>· target ' + nf(target) + '</em>';
    // a surplus is a surplus of 613, never "-613 kcal surplus"
    if (d.deficit != null) s += '<br>' + (d.deficit >= 0 ? signed(d.deficit) + ' kcal deficit' : nf(-d.deficit) + ' kcal surplus') +
      (d.tdee != null ? ' <em>· burned ' + nf(d.tdee) + '</em>' : '');
  }
  if (d.adjKcal) s += '<br><em>incl. +' + nf(d.adjKcal) + ' kcal for estimated meals</em>';
  if (d.protein != null) s += '<br>P ' + nf(d.protein) + 'g' +
    (d.proteinWarn ? ' <span class="w">short</span>' : d.proteinLow ? ' <em>so far</em>' : '');
  if (d.fat != null) s += ' &nbsp;F ' + nf(d.fat) + 'g' +
    (d.fatState === 'over' ? ' <span class="w">over</span>' : d.fatState === 'caution' ? ' <span class="c">high</span>' : '');
  return s;
}

/* ======================================================================
   5. Views
   ====================================================================== */

/* Each tab carries a line icon over (phone) or beside (desktop) its name, so
   it reads at a glance: a sun for the day, a calendar for the week, a rising
   line for trends, a clock turning back for history. Stroked in currentColor,
   so they take the tab's own colour and the theme's. */
var VIEWS = [
  { id: 'today',   n: 'Today',
    svg: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>' },
  { id: 'week',    n: 'Week',
    svg: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4M7.5 14h2M11 14h2M14.5 14h2M7.5 17h2M11 17h2"/>' },
  // Shown as "Health Report": the scans, the pace to the goal, the burn's
  // check against the scale and the intake history. The id stays 'trends'
  // so a saved #trends link still lands here.
  { id: 'trends',  n: 'Health Report',
    svg: '<path d="M3 17.5l5.5-5.5 4 4L21 7.5"/><path d="M15 7.5h6v6"/>' },
  { id: 'history', n: 'History',
    svg: '<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3.5 4v4.5H8"/><path d="M12 7.5V12l3 2"/>' }
];
var current = 'today';

function navIcon(v) {
  return '<svg class="nav-ic" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"' +
         ' stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + v.svg + '</svg>';
}
function buildNav() {
  var item = function (v) {
    return '<button type="button" data-view="' + v.id + '">' + navIcon(v) + '<span>' + v.n + '</span></button>';
  };
  $('#navRail').innerHTML = VIEWS.map(item).join('');
  $('#navTabs').innerHTML = VIEWS.map(item).join('');
  markNav();
}
function markNav() {
  document.querySelectorAll('[data-view]').forEach(function (b) {
    b.setAttribute('aria-current', b.dataset.view === current ? 'true' : 'false');
  });
}
/** keepScroll: a background refresh re-renders the current view in place, so
 *  it must not throw the page back to the top. Only a real change of view
 *  scrolls. */
function go(id, keepScroll) {
  if (!VIEWS.some(function (v) { return v.id === id; })) id = 'today';
  var changed = id !== current;
  current = id; markNav();
  VIEWS.forEach(function (v) { $('#view-' + v.id).classList.toggle('on', v.id === id); });
  var v = VIEWS.filter(function (x) { return x.id === id; })[0];
  $('#pageTitle').textContent = v.n;
  $('#pageWhen').textContent = pageWhen(id);
  if (location.hash.slice(1) !== id) history.replaceState(null, '', '#' + id);
  charts.forEach(drawChart);
  if (changed && !keepScroll) window.scrollTo(0, 0);
}
function pageWhen(id) {
  if (id === 'today') return fmtDay(M.today, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) + ' · SGT';
  if (id === 'week') return 'Last ' + (CFG.weekDays || 7) + ' days to ' + fmtDay(M.today);
  if (id === 'trends') return M.scans.length + ' InBody scan' + (M.scans.length === 1 ? '' : 's') + ' · last ' + (CFG.trendDays || 30) + ' days of intake';
  var n = M.first ? daysBetween(M.first, M.today) + 1 : 0;
  return n ? n + ' days since ' + fmtDay(M.first, { weekday: undefined, day: 'numeric', month: 'short', year: 'numeric' }) : 'No days logged yet';
}

/* --- TODAY -------------------------------------------------------------- */
function renderToday() {
  var t = M.targets, d = getDay(M.today);
  var host = $('#view-today'), h = '';

  // Today is always the running card: it closes itself at midnight, so the
  // "complete" version could never appear here. A row holding only synced
  // activity still gets it; only a missing row falls back to the void card.
  // Protein, fat and carbs live inside it.
  h += d.logged ? heroProgress(d, t) : heroVoid(d);

  // Below it, three columns on a wide screen and one stack on a phone:
  // yesterday and the trend, then activity, then the day's meals.
  var roll = rollingDeficit(M.today, CFG.rollingWindowDays || 7);
  var proj = projection(t);
  h += '<div class="today-cols"><div class="today-col">' +
    lastDayStrip(t) + staleNotes('weigh') +
    '<div class="grid g2">' + rollingCell(roll) + projectionCell(proj, t) + '</div></div>';

  h += '<div class="today-col"><div class="sec"><div class="sec-head"><h2>Activity</h2><span class="lbl">Samsung Health</span></div>' +
       '<div class="grid g4">' +
         cell('Steps', d.steps == null ? null : nf(d.steps), null, null, d.inProgress && d.steps != null ? 'so far today' : null) +
         cell('Workout', d.exMin == null ? null : nf(d.exMin), 'min', null,
              d.exMin == null ? null : d.workoutSteps != null ? nf(d.workoutSteps) + ' steps inside' : null) +
         cell('Exercise', d.exercise == null ? null : nf(d.exercise), 'kcal', null,
              d.exercise != null && d.inProgress ? 'so far today' : null) +
         (function () {
           var a = activityLevel(d);
           return cell('Activity', a && a.level, null, a && a.level === 'High' ? 'good' : '',
                       a ? (d.inProgress ? 'So far today · ' : '') + a.why : null);
         })() +
       '</div></div></div>';

  h += '<div class="today-col">' + (d.notes
    ? '<div class="sec"><div class="sec-head"><h2>Meals</h2><span class="lbl">kcal</span></div>' +
      mealsHtml(d.notes, d) + diaryCheckLine(d) + '</div>'
    : '') + '</div></div>';
  host.innerHTML = h;
  paintHero(host);
}

/** The day's meals as rows: the food and its calories, then P, F and C. Lines
 *  written before 31 Oct 2026 carry calories only and show no macros. Anything
 *  that is not a meal bullet (the "fat over from ..." line) stays as a line. */
function mealsHtml(notes, d) {
  var lines = String(notes == null ? '' : notes).split(/\r?\n/).filter(function (x) { return x.trim(); });
  var rows = '', extra = '';
  var pct = d && d.adjPct != null ? d.adjPct : null;
  var pc = function (x) { return nf(x, x % 1 ? 1 : 0) + '%'; };
  lines.forEach(function (l) {
    var m = parseMealLine(l);
    if (!m) { extra += '<div class="meal-line">' + esc(l) + '</div>'; return; }
    var kcal = m.kcal, mac = m.mac, time = m.time;
    // where the numbers came from, and on the new method what that adds: a
    // line that does not say is counted as an estimate, so it says so
    var src = m.source || (pct != null && kcal != null ? 'estimate' : null);
    if (src && pct != null && src !== 'label') {
      src += ' +' + pc(src === 'chain' ? Math.round(pct * CHAIN_SHARE * 10) / 10 : pct);
    }
    var sub = [time, src].filter(Boolean).join(' · ');
    var has = mac.P != null || mac.F != null || mac.C != null;
    rows += '<div class="meal"><div class="meal-n">' + esc(m.text) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div>' +
      '<div class="meal-k">' + (kcal == null ? '—' : nf(kcal)) + '</div>' +
      (has ? '<div class="meal-m"><span>P <b>' + (mac.P == null ? '—' : nf(mac.P)) + '</b></span><span>F <b>' +
        (mac.F == null ? '—' : nf(mac.F)) + '</b></span><span>C <b>' + (mac.C == null ? '—' : nf(mac.C)) + '</b></span></div>' : '') +
      '</div>';
  });
  return (rows ? '<div class="meals-box">' + rows + '</div>' : '') + extra;
}

/** The day-type chip, dotted when it was worked out rather than logged. */
function chip(d) {
  var x = dayType(d);
  if (!x) return '';
  return '<span class="chip ' + x.type + (x.auto ? ' auto' : '') + '"' +
    (x.auto ? ' title="Worked out from the day&#39;s activity"' : '') + '>' + x.type + '</span>';
}

/** The last finished day, as one tappable line: its deficit against that
 *  day's goal, and what it took. The Today card can no longer show a finished
 *  day, because midnight rolls it over into the next one. */
function lastDayStrip(t) {
  var date = null;
  for (var i = M.dates.length - 1; i >= 0; i--) {
    if (M.dates[i] < M.today && M.days[M.dates[i]].hasIntake) { date = M.dates[i]; break; }
  }
  if (!date) return '';
  var p = M.days[date], goal = deficitGoal(p, t), target = calorieTarget(p, t);
  var cls = p.deficit == null ? '' : p.deficit < 0 ? 'bad' : goal == null || p.deficit >= goal ? 'good' : 'caution';
  var bits = [];
  if (p.cal != null) bits.push(nf(p.cal) + ' eaten' + (p.adjKcal ? ' (incl. +' + nf(p.adjKcal) + ' for estimates)' : ''));
  if (p.tdee != null) bits.push(nf(p.tdee) + ' burned');
  if (target != null) bits.push('target ' + nf(target));
  if (goal != null) bits.push('goal ' + signed(goal));
  // a surplus is said as one, never as a negative deficit
  var big = p.deficit == null ? signed(p.deficit) + '<span class="u">kcal</span>'
    : p.deficit < 0 ? nf(-p.deficit) + '<span class="u">kcal surplus</span>'
    : signed(p.deficit) + '<span class="u">kcal deficit</span>';
  return '<div class="lastday" data-day="' + date + '" tabindex="0" role="button">' +
    '<span class="lbl">' + esc(relDay(date)) + (dayTypeName(p) ? ' \u00b7 ' + esc(dayTypeName(p)) : '') + ' \u00b7 done</span>' +
    '<b class="' + cls + '">' + big + '</b>' +
    '<span class="sub">' + esc(bits.join(' \u00b7 ')) + '</span></div>';
}

/** Today while it is still open. Shows what is actually known: what has been
 *  eaten against today's calorie target, an estimate of what has been burned
 *  up to now, and protein and fat with their balance. The day's deficit is
 *  held back until it is closed. */
/** Remembered across the 10-minute auto-refresh, so an open panel does not
 *  snap shut while it is being read. */
var heroOpen = !!(window.matchMedia && window.matchMedia('(min-width:900px)').matches);

/** The clock on the card: he checks this after eating, and "22:05" tells him
 *  which numbers are nearly final and which have hours left to move. */
function heroClock() {
  var c = sgtClock();
  return (c.h < 10 ? '0' : '') + c.h + ':' + (c.m < 10 ? '0' : '') + c.m;
}

/** The headline: always how much ROOM IS LEFT, never a sum to work out. What
 *  it counts down to changes as the day crosses each line, and the caption is
 *  how you know which line you are near.
 *
 *      before eating      the whole plan        "planned today"
 *      under the plan     plan - eaten          "left in plan"       green
 *      past the plan      burn - eaten          "deficit"            amber
 *      past the burn      eaten - burn          "surplus"            red
 *
 *  Past the plan the number is the day's balance, said as a deficit or a
 *  surplus. It used to be "5 left before even", and he could not tell whether
 *  that was a deficit or a surplus, or what "even" was (1 Dec 2026). While
 *  the day is open the burn is a forecast, so the line under it says so:
 *  "if the burn forecast holds (~1,890 by midnight)".
 *
 *  In deficit but over the plan, it also says how far over, because a small
 *  deficit on its own reads like permission to eat more, when the plan said
 *  stop at 1,672. Past the burn there is one number, the surplus: two red
 *  numbers side by side made him work out which one mattered. How far over
 *  the plan is still in the "?" panel.
 */
function heroHead(d, t) {
  var plan = calorieTarget(d, t), burn = expectedBurn(d);
  var eaten = d.cal == null ? 0 : d.cal;
  if (burn == null || plan == null) {
    return { value: eaten, caption: 'eaten so far', cls: '', past: null };
  }
  if (eaten === 0) return { value: plan, caption: 'planned today', cls: '', past: null };
  if (eaten <= plan) return { value: plan - eaten, caption: 'left in plan', cls: 'good', past: null };
  var past = Math.round(eaten - plan);
  var forecast = d.inProgress ? burn : null;
  if (eaten <= burn) return { value: burn - eaten, caption: 'deficit', cls: 'caution', past: past, forecast: forecast };
  return { value: eaten - burn, caption: 'surplus', cls: 'bad', past: null, forecast: forecast };
}

/** The arithmetic, for the panel behind the "?". Everything the headline and
 *  the bar are made of, in the order it is worked out. */
function heroDetails(d, t) {
  var plan = calorieTarget(d, t), burn = expectedBurn(d), burned = burnedSoFar(d);
  var eaten = d.cal == null ? 0 : d.cal, pct = 100 - deficitPct(t);
  var rows = [];
  // the burn so far, line by line, ending at "burned so far"
  var soFar = function () {
    var lines = d.inProgress ? burnLines(d) : null;
    // resting alone is the burn so far: one line says it
    if (!lines || lines.length <= 2) { if (burned != null) rows.push(['burned so far', nf(burned)]); return; }
    lines.forEach(function (l) {
      var label = /^BMR/.test(l.label) ? l.label : l.label.charAt(0).toLowerCase() + l.label.slice(1);
      rows.push([label, l.value, l.kind]);
    });
  };
  // what was eaten: on the adjustment for estimated meals, what was logged
  // first, then what the estimates add, then what counts
  var eatenRows = function () {
    if (d.adjKcal) {
      rows.push(['logged', nf(d.calLogged)]);
      rows.push(['adjustment for estimated meals', '+' + nf(d.adjKcal), 'eadj']);
    }
    rows.push(['eaten', nf(eaten)]);
  };
  if (burn == null || plan == null) {
    eatenRows();
    soFar();
    if (d.bmr != null) rows.push(['BMR floor', nf(Math.round(d.bmr))]);
    rows.push(['forecast burn', 'needs 3 days']);
    rows.push(['plan', '\u2014']);
    return rows;
  }
  var share = Math.round(burn * (1 - deficitPct(t) / 100));
  rows.push(['forecast burn', (d.inProgress ? '~' : '') + nf(burn)]);
  rows.push([pct + '% of burn', nf(share)]);
  if (d.bmr != null) rows.push(['BMR floor', nf(Math.round(d.bmr))]);
  rows.push(['plan', nf(plan) + (share < plan ? ' \u00b7 floored' : '')]);
  eatenRows();
  soFar();
  if (eaten > plan) rows.push(['over plan', '+' + nf(Math.round(eaten - plan))]);
  var def = Math.round(burn - eaten);
  rows.push(def >= 0 ? ['deficit \u00b7 burn less eaten', '+' + nf(def)]
                     : ['surplus \u00b7 eaten less burn', '+' + nf(-def)]);
  rows.push(['goal \u00b7 burn less plan', '+' + nf(Math.round(burn - plan))]);
  return rows;
}

/** One macro row inside the card: the number, a bar with its marks, and one
 *  plain sentence. `marks` are [value, dashed] pairs on the same scale as max. */
function heroMacroRow(label, have, of, max, tone, marks, words, quiet) {
  var w = have == null ? 0 : clamp(have / max * 100, 0, 100);
  var ticks = marks.map(function (m) {
    return '<s class="' + (m[1] ? 'dash' : '') + '" style="left:' + clamp(m[0] / max * 100, 0, 100).toFixed(1) + '%"></s>';
  }).join('');
  return '<div class="hm"><div class="hm-top"><span>' + esc(label) + '</span>' +
    '<b class="' + tone + '">' + (have == null ? '—' : nf(Math.round(have))) + '<em>' + esc(of) + '</em></b></div>' +
    '<div class="hm-track"><i class="' + (quiet ? 'quiet' : tone) + '" data-w="' + w.toFixed(1) + '"></i>' + ticks + '</div>' +
    '<div class="hm-words">' + esc(words) + '</div></div>';
}

/** Protein, fat and carbs, each with its sentence. Same rules as the old
 *  Macros block: protein short is a warning, fat over names what drove it. */
function heroMacros(d, t) {
  if (!d.hasIntake) return '';
  var floor = t.protein_floor_g, ceil = t.fat_ceiling_g;
  var goal = t.protein_goal_g == null ? floor : t.protein_goal_g;
  var red = t.fat_red_g == null ? ceil : t.fat_red_g;
  var out = '';

  var pMax = Math.max(goal * 1.25, d.protein || 0) || 1;
  var pTone = d.proteinWarn ? 'bad' : d.proteinLow ? 'caution' : d.protein != null ? 'good' : '';
  var pWords = d.protein == null ? 'Not logged.'
    : d.proteinWarn ? nf(floor - d.protein) + ' g short of the ' + nf(floor) + ' g target — on a cut this is where muscle goes.'
    : d.proteinLow ? nf(floor - d.protein) + ' g to go to the ' + nf(floor) + ' g target. The day is still open.'
    : d.protein > goal ? nf(d.protein - floor) + ' g above the target.'
    : 'Within the ' + nf(floor) + '–' + nf(goal) + ' g target range.';
  out += heroMacroRow('Protein', d.protein, ' / ' + nf(floor) + ' g', pMax, pTone,
    goal > floor ? [[floor, false], [goal, true]] : [[floor, false]], pWords, !pTone);

  var fMax = Math.max(red * 1.4, d.fat || 0) || 1;
  var fTone = d.fatState === 'over' ? 'bad' : d.fatState === 'caution' ? 'caution' : '';
  var drivers = d.drivers && d.drivers.length ? d.drivers.join(', ') : '';
  var fWords = d.fat == null ? 'Not logged.'
    : d.fatState === 'over' ? nf(d.fatOverBy) + ' g over the ' + nf(ceil) + ' g limit' + (drivers ? ' — driven by: ' + drivers : ' — no contributing foods named in the note') + '.'
    : d.fatState === 'caution' ? nf(d.fatOverBy) + ' g over the ' + nf(ceil) + ' g limit, still under ' + nf(red) + ' g' + (drivers ? ' — from: ' + drivers : '') + '.'
    : nf(ceil - d.fat) + ' g left before the limit.';
  if (d.adjFat) fWords += ' Includes ' + nf(d.adjFat, d.adjFat % 1 ? 1 : 0) + ' g for estimated meals.';
  out += heroMacroRow('Fat', d.fat, ' / ' + nf(ceil) + ' g', fMax, fTone,
    red > ceil ? [[ceil, false], [red, true]] : [[ceil, false]], fWords, !fTone);

  out += heroMacroRow('Carbs', d.carbs, ' g', 260, '', [],
    'No limit — carbs fill whatever calories protein and fat leave.', true);
  return out;
}

function heroTank(cls, pct, label, value, sub, subCls) {
  return '<div class="tank ' + cls + '"><div class="tank-box"><i style="width:0%" data-w="' + pct.toFixed(1) + '"></i></div>' +
    '<div class="tank-lab"><span>' + esc(label) + '</span>' + (value == null ? '' : '<b>' + esc(value) + '</b>') + '</div>' +
    '<div class="tank-sub' + (subCls ? ' ' + subCls : '') + '">' + esc(sub) + '</div></div>';
}

function heroProgress(d, t) {
  var plan = calorieTarget(d, t), burn = expectedBurn(d), burned = burnedSoFar(d);
  var eaten = d.cal == null ? 0 : d.cal;
  var head = heroHead(d, t);
  var noForecast = (burn == null || plan == null);

  // Three tanks, in the order the day crosses them: the plan, the gap from
  // plan to burn, and anything past the burn. Each says "x of y", so the
  // evening's last 160 kcal get a third of the width, not a sliver.
  var bmr = d.bmr == null ? 0 : Math.round(d.bmr);
  var planAt = noForecast ? bmr : plan;
  var tanks = '';
  var t1Pct = planAt > 0 ? clamp(Math.min(eaten, planAt) / planAt * 100, 0, 100) : 0;
  tanks += heroTank('t1' + (noForecast ? ' floor' : ''), t1Pct, noForecast ? 'BMR' : 'Plan', nf(planAt),
    eaten >= planAt && planAt > 0 ? 'full' : nf(eaten) + ' of ' + nf(planAt));
  if (!noForecast) {
    var cap = Math.max(burn - plan, 0), over = eaten > burn;
    tanks += heroTank('t2', cap > 0 ? clamp((eaten - plan) / cap * 100, 0, 100) : 0, 'Burn',
      (d.inProgress ? '~' : '') + nf(burn), nf(clamp(eaten - plan, 0, cap)) + ' of ' + nf(cap));
    tanks += heroTank('t3', over ? 100 : 0, 'Surplus', null, over ? '+' + nf(Math.round(eaten - burn)) : '0', over ? 'bad' : '');
  }

  var note = '';
  // An unstarted day says so first: why the plan is what it is matters
  // less than the fact that nothing has been eaten yet.
  if (d.cal == null) note = 'nothing logged yet today';
  else if (noForecast) note = 'no forecast yet · nothing claimed';
  else if (Math.round(burn * (1 - deficitPct(t) / 100)) < plan) note = 'plan held at your BMR, the floor';
  else if (burned != null) note = '≈' + nf(burned) + ' kcal burned so far';

  var details = heroDetails(d, t);
  var macros = heroMacros(d, t);

  return '<div class="hero">' +
    '<div class="hero-top">' + chip(d) +
      (d.steps == null ? '' : '<span class="ht-k">' + nf(d.steps) + ' steps</span>') +
      '<span class="ht-sp"></span><span class="ht-k">' + (d.inProgress ? heroClock() : 'done') + '</span>' +
    '</div>' +
    '<div class="hero-main"><div class="hero-left">' +
      '<div class="hero-head"><div>' +
        '<div class="hero-num ' + head.cls + '"><b><span data-count="' + Math.round(head.value) + '">' +
          nf(Math.round(head.value)) + '</span></b></div>' +
        '<div class="hero-cap ' + head.cls + '">' + esc(head.caption) + '</div>' +
        (head.forecast == null ? '' :
          '<div class="hero-fc">if the burn forecast holds (~' + nf(head.forecast) + ' by midnight)</div>') + '</div>' +
        (head.past == null ? '' :
          '<div class="hero-aside ' + head.cls + '"><b>' + nf(head.past) + '</b><span>over plan</span></div>') +
      '</div>' +
      '<div class="hero-eaten"><span>Eaten<b>' + nf(eaten) + '</b></span><span>' +
        (d.adjKcal ? 'incl. +' + nf(d.adjKcal) + ' for estimates' : 'kcal') + '</span></div>' +
      '<div class="tanks">' + tanks + '</div>' +
    '</div>' +
    (macros ? '<div class="hero-right">' + macros + '</div>' : '') +
    '</div>' +
    '<div class="hero-foot">' +
      '<span class="ht-k">' + esc(note) + '</span>' +
      '<button type="button" class="hero-why" data-act="why" aria-expanded="' + (heroOpen ? 'true' : 'false') +
        '" aria-controls="heroWhy" aria-label="' + (heroOpen ? 'Hide' : 'Show') + ' how these numbers are worked out">' +
        '<i>?</i></button>' +
    '</div>' +
    '<div class="hero-panel' + (heroOpen ? ' open' : '') + '" id="heroWhy">' +
      '<div class="hp-in">' + details.map(function (r) {
        var info = r[2] === 'adj' ? [infoButton(), infoNote('hp-note')]
                 : r[2] === 'eadj' ? [infoButton('What the adjustment for estimated meals is'), infoNote('hp-note', estimateNote(d))]
                 : ['', ''];
        return '<div class="hp-row' + (r[2] ? ' burn-' + r[2] : '') + '"><span>' + esc(r[0]) +
          info[0] + '</span><b>' + esc(r[1]) + '</b></div>' + info[1];
      }).join('') + '</div>' +
    '</div>' +
  '</div>';
}

/** Estimated calories burned from midnight until now: resting burn for the
 *  share of the day that has passed, plus the activity synced so far, using
 *  the same weights as the daily target. */
/** How much of the Singapore day has passed, 0 to 1. */
function dayFraction() {
  var c = sgtClock();
  return (c.h * 60 + c.m) / 1440;
}

function burnedSoFar(d) {
  if (d.bmr == null) return null;
  // Resting burn for the share of the day that has passed, plus every
  // activity calorie earned so far — the same activity figure the day's
  // total uses, steps floor and all.
  return Math.round(d.bmr * dayFraction() + (d.activity || 0));
}

/* --- the one bit of motion in the whole page ---------------------------
   The deficit is the number this exists to move, so on paint it counts up
   and the energy bar fills. Only when the value has actually changed, so a
   background refresh every ten minutes does not keep replaying it, and never
   when the reader has asked for reduced motion. */
var lastCounted = null;
/** Open or close the arithmetic, in place. Measured rather than guessed at a
 *  fixed height: eight rows wrap differently on a phone than on a desktop. */
function toggleHeroWhy(btn) {
  var panel = document.getElementById('heroWhy');
  if (!panel) return;
  heroOpen = !heroOpen;
  panel.classList.toggle('open', heroOpen);
  panel.style.maxHeight = heroOpen ? (panel.firstChild.offsetHeight + 4) + 'px' : '0px';
  btn.setAttribute('aria-expanded', heroOpen ? 'true' : 'false');
  btn.setAttribute('aria-label', (heroOpen ? 'Hide' : 'Show') + ' how these numbers are worked out');
}

function paintHero(root) {
  if (!root || !root.querySelectorAll) return;
  var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var raf = window.requestAnimationFrame;

  var bars = root.querySelectorAll('[data-w]');
  for (var i = 0; i < bars.length; i++) {
    (function (bar) {
      var w = bar.getAttribute('data-w') + '%';
      if (reduce || !raf) bar.style.width = w;
      else raf(function () { bar.style.width = w; });
    })(bars[i]);
  }

  var panel = root.querySelector('.hero-panel.open');
  if (panel && panel.firstChild) panel.style.maxHeight = (panel.firstChild.offsetHeight + 4) + 'px';

  var el = root.querySelector('[data-count]');
  if (!el) { lastCounted = null; return; }
  var to = Number(el.getAttribute('data-count'));
  var end = el.textContent;
  if (!isFinite(to) || reduce || !raf || lastCounted === to) return;
  lastCounted = to;
  var t0 = null, dur = 850;
  raf(function step(ts) {
    if (t0 == null) t0 = ts;
    var k = Math.min(1, (ts - t0) / dur);
    if (k >= 1) { el.textContent = end; return; }
    el.textContent = nf(Math.round(to * (1 - Math.pow(1 - k, 3))));
    raf(step);
  });
}

/** Notes are a food diary now: one timestamped line per meal, written by the
 *  API with the sheet's own clock. Keep the lines apart on screen. */
/** Does the diary add up to the day's total?
 *
 *  Every meal bullet carries its own calories, so the bullets should sum to
 *  Calories. They can drift apart — a line removed by hand leaves its
 *  calories in the total, a meal logged with the wrong figure leaves the
 *  bracket right and the total wrong — and 22 Sept sat at 1,915 in the diary
 *  and 1,895 in the total with nothing anywhere saying which to believe.
 *
 *  Returns null unless it can be sure: every bullet must carry a bracket
 *  (one that does not is a meal whose calories were never counted, which is
 *  a different thing), and small rounding is ignored.
 */
function diaryCheck(d) {
  // what was LOGGED: the adjustment for estimated meals is never in the diary
  var cal = d && d.calLogged !== undefined ? d.calLogged : d && d.cal;
  if (!d || cal == null || !d.notes) return null;
  var lines = String(d.notes).split(/\r?\n/), sum = 0, bullets = 0, unpriced = 0;
  for (var i = 0; i < lines.length; i++) {
    // "(520 kcal)", since 31 Oct 2026 "(520 kcal, P32 F18 C60)", and with a
    // source since the adjustment for estimated meals: MEAL_TAIL, as in api.gs
    var m = parseMealLine(lines[i]);
    if (!m) continue;
    bullets++;
    if (m.kcal != null) sum += m.kcal; else unpriced++;
  }
  if (!bullets || unpriced) return null;
  var diff = Math.round(cal - sum);
  if (Math.abs(diff) <= 5) return null;      // rounding, not a real gap
  return { diff: diff, sum: Math.round(sum), total: Math.round(cal), meals: bullets };
}

/** Said plainly, with what to do about it. */
function diaryCheckLine(d) {
  var c = diaryCheck(d);
  if (!c) return '';
  return '<div class="note-warn">These ' + c.meals + ' meals add up to ' + nf(c.sum) +
    ' kcal, but the day\'s total says ' + nf(c.total) + ' \u2014 ' + nf(Math.abs(c.diff)) +
    ' kcal ' + (c.diff > 0 ? 'more than the diary' : 'less than the diary') +
    '. One of them is wrong.</div>';
}

function noteHtml(t) {
  var lines = String(t == null ? '' : t).split(/\r?\n/).filter(function (x) { return x.trim(); });
  if (lines.length < 2 && !/^\s*[-•*]\s/.test(lines[0] || '')) return esc(t);
  // The API writes one bullet per meal, with that meal's calories in
  // brackets. Render them as a real list, and keep any line that is not a
  // meal — "fat over from ..." — as a line of its own underneath.
  var out = '', meals = [];
  lines.forEach(function (l) {
    var m = l.match(/^\s*[-•*]\s*(.*)$/);
    if (m) meals.push('<li>' + esc(m[1]) + '</li>');
    else out += '<span class="note-line">' + esc(l) + '</span>';
  });
  return (meals.length ? '<ul class="meals">' + meals.join('') + '</ul>' : '') + out;
}

function heroVoid(d) {
  // The same card as the hero, with nothing in it yet - not a different one.
  // No "last logged" line here: lastDayStrip() sits directly underneath and
  // says the same thing with more in it.
  return '<div class="hero">' +
    '<div class="hero-top"><span class="ht-k">' + esc(fmtDay(M.today)) + ' · SGT</span>' +
      '<span class="ht-sp"></span><span class="ht-k">' + heroClock() + '</span></div>' +
    '<div class="hero-num"><b class="words">No data logged</b></div>' +
    '<div class="hero-cap">' + (d.logged ? 'a row exists, no calories yet' : 'nothing written for today yet') + '</div>' +
    '<div class="hero-foot"><span class="ht-k">' + (d.logged
      ? 'log a meal and it appears here'
      : 'talk to Claude and the row appears here straight away') + '</span></div>' +
  '</div>';
}

function rollingCell(r) {
  var goal = r.goal == null ? null : Math.round(r.goal);
  if (r.avg == null) {
    return '<div class="cell hl"><span class="lbl">' + r.of + '-day average deficit</span>' +
      '<span class="big none">—</span><span class="sub">' +
      (r.pendingToday ? 'Today is still running. It counts from midnight.'
                      : 'No finished days in the last ' + r.of + '.') + '</span></div>';
  }
  var good = r.avg >= 0;
  return '<div class="cell hl"><span class="lbl">' + r.of + '-day average deficit</span>' +
    '<span class="big ' + (!good ? 'bad' : goal == null || r.avg >= goal ? 'good' : 'caution') + '">' + signed(Math.round(r.avg)) + '<span class="u">kcal/day</span></span>' +
    '<span class="sub">' + (goal != null ? 'Goal ' + signed(goal) + ' (' + deficitPct(M.targets) + '% of burn). ' : '') +
      'Across ' + r.n + ' finished day' + (r.n === 1 ? '' : 's') + ' of the last ' + r.of + '. ' +
      (good ? '≈ ' + nf(r.avg * 7 / 7700, 2) + ' kg of fat per week.' : 'Currently in surplus.') +
      (r.pendingToday ? ' Today counts from midnight.' : '') +
    '</span></div>';
}

/* NutriBoii's numbers are estimates of the INPUTS; weight is a measured
 * OUTCOME. Over enough days, energy balance says:
 *
 *     the real daily deficit = - (weight trend kg/day x 7,700)
 *
 * and that is set against the deficit NutriBoii counted over the same days.
 * If NutriBoii counted more deficit than his weight shows, it has been too
 * generous, and following it gains fat: that is the failure this cell exists
 * to catch. The comparison is of deficits, not burns, so it holds across the
 * switch from the activity adjustment to the adjustment for estimated meals:
 * each day's deficit is on its own method, and both were set from his weight.
 *
 * The trend is a least-squares fit through every clean morning weigh-in, not
 * first-minus-last, and the range comes from how much his weigh-ins scatter
 * around it (about 0.3 kg day to day). Below six weeks that range is too wide
 * to judge by; the cell says so rather than pretending. */
var SCALE_KCAL_PER_KG = 7700;
var SCALE_MIN_DAYS = 42;          // below this the 95% range is roughly +/-100 or worse

/** Weight against time: the slope in kg a day and its standard error. */
function weightTrend(pts, start) {
  var x0 = parseYMD(start), xs = pts.map(function (w) { return (parseYMD(w.date) - x0) / 86400000; });
  var ys = pts.map(function (w) { return w.kg; });
  var n = xs.length, mx = mean(xs), my = mean(ys), sxx = 0, sxy = 0;
  for (var i = 0; i < n; i++) { sxx += (xs[i] - mx) * (xs[i] - mx); sxy += (xs[i] - mx) * (ys[i] - my); }
  if (!sxx) return null;
  var slope = sxy / sxx, ss = 0;
  for (var j = 0; j < n; j++) { var e = ys[j] - (my + slope * (xs[j] - mx)); ss += e * e; }
  return { slope: slope, se: Math.sqrt(ss / Math.max(1, n - 2)) / Math.sqrt(sxx) };
}

/** What to call a scale: "InBody H30" when the reading names its device,
 *  else the app it came through ("InBody app", "Mi scale via Google Fit"). */
function scaleName(source, device) { return device || (source ? appName(source) : 'scale'); }
/** Which scale a reading is from: the InBody, or the scale before it. Grouped
 *  this way rather than by the exact Source text, so a stray "unknown" or a
 *  blank hand-typed row cannot split one scale's history in two. */
function scaleKey(source) { return source === 'com.inbody2014.inbody' ? 'inbody' : 'other'; }

/** Which scale's weigh-ins the check runs on. Two scales are never mixed in
 *  one trend: they read a few hundred grams apart, and the switch would look
 *  like a real gain or loss. The newest scale takes over once it has six
 *  weeks of its own; until then the check stays on the scale before it, and
 *  says so. */
function scaleSeries(all) {
  if (!all.length) return { list: all };
  var last = all[all.length - 1], key = scaleKey(last.source);
  var cur = all.filter(function (w) { return scaleKey(w.source) === key; });
  var older = all.filter(function (w) { return scaleKey(w.source) !== key; });
  var span = Math.round((parseYMD(last.date) - parseYMD(cur[0].date)) / 86400000) + 1;
  if (!older.length || (cur.length >= 10 && span >= SCALE_MIN_DAYS) || older.length < 10) return { list: cur };
  // the old scale is named by the Source most of its readings carry, so a few
  // odd rows at the end cannot call it "unknown"
  var count = {}, prev = older[older.length - 1];
  older.forEach(function (w) { count[w.source] = (count[w.source] || 0) + 1; });
  Object.keys(count).forEach(function (k) { if (count[k] > (count[prev.source] || 0)) prev = { source: k, device: null }; });
  return {
    list: older,
    handover: { from: scaleName(prev.source, prev.device), to: scaleName(last.source, last.device),
                since: cur[0].date, days: span }
  };
}

function scaleCheck() {
  var series = scaleSeries(cleanMorningWeights(M.scale || []));
  var weighIns = series.list;
  if (weighIns.length < 10) return { state: 'none', n: weighIns.length };
  // the window: from the first clean weigh-in (at most 90 days back) to the
  // last finished day - today is still eating - or to the last weigh-in if
  // that is earlier. When the scale stopped arriving (18 Oct 2026, for four
  // weeks) the window still ran to yesterday: the trend was fitted to weight
  // that ended in October, set against food eaten into November, and printed
  // as one period. Days with no weight behind them judge nothing.
  var end = addDays(M.today, -1);
  var lastW = weighIns[weighIns.length - 1].date;
  if (lastW < end) end = lastW;
  var start = weighIns[0].date, floor = addDays(end, -89);
  if (start < floor) start = floor;
  var fed = calendarRange(start, end).map(getDay).filter(function (d) { return d.countable; });
  var pts = weighIns.filter(function (w) { return w.date >= start && w.date <= end; });
  if (fed.length < 14 || pts.length < 10) return { state: 'none', n: pts.length, fed: fed.length };
  var tr = weightTrend(pts, start);
  if (!tr) return { state: 'none', n: pts.length };

  var span = Math.round((parseYMD(end) - parseYMD(start)) / 86400000) + 1;
  var withBurn = fed.filter(function (d) { return d.tdee != null && d.bmr != null && d.deficit != null; });
  var counted = mean(withBurn.map(function (d) { return d.deficit; }));
  var logged = mean(fed.map(function (d) { return d.calLogged != null ? d.calLogged : d.cal; }));

  // The old method's question: what share of the activity his weight
  // supports, on what was logged. Only asked while that method is in force.
  var rawAct = withBurn.length ? mean(withBurn.map(function (d) { return d.activityRaw || 0; })) : 0;
  var impliedAct = withBurn.length ? (logged - tr.slope * SCALE_KCAL_PER_KG) - mean(withBurn.map(function (d) { return d.bmr; })) : 0;
  var fits = rawAct > 0 ? Math.round(Math.max(10, Math.min(150, impliedAct / rawAct * 100))) : null;

  // The new method's question, from its own days only (they carry the meal
  // split): with the activity counted in full, how much was eaten that the
  // log does not show, as a share of the estimated meals.
  var newDays = withBurn.filter(function (d) { return d.adjPct != null && d.split; });
  var est = { days: newDays.length, span: 0, pct: null, range: null };
  if (newDays.length) {
    est.span = Math.round((parseYMD(end) - parseYMD(newDays[0].date)) / 86400000) + 1;
    var nPts = pts.filter(function (w) { return w.date >= newDays[0].date; });
    var nTr = est.span >= SCALE_MIN_DAYS && nPts.length >= 10 ? weightTrend(nPts, newDays[0].date) : null;
    var weighted = mean(newDays.map(function (d) { return d.split.estimate + d.split.chain * CHAIN_SHARE; }));
    if (nTr && weighted > 0) {
      var full = mean(newDays.map(function (d) { return d.bmr + (d.activityRaw || 0); }));
      var ate = mean(newDays.map(function (d) { return d.calLogged; }));
      var unlogged = full + nTr.slope * SCALE_KCAL_PER_KG - ate;
      est.pct = Math.round(clamp(unlogged / weighted * 100, 0, 50));
      est.range = 1.96 * nTr.se * SCALE_KCAL_PER_KG / weighted * 100;
    }
  }
  return {
    state: span >= SCALE_MIN_DAYS ? 'ok' : 'early',
    weightDeficit: -tr.slope * SCALE_KCAL_PER_KG,
    counted: counted,
    band: 1.96 * tr.se * SCALE_KCAL_PER_KG,
    slope: tr.slope, logged: logged,
    // what the old cell showed, kept for the calibration tools
    implied: logged - tr.slope * SCALE_KCAL_PER_KG,
    fits: fits, inUse: Math.round(activityFactor(M.targets) * 100),
    estPct: estimateAdjustPct(M.targets), est: est,
    oldDays: withBurn.length - newDays.length,
    days: fed.length, weighIns: pts.length, span: span, start: start, end: end,
    stopped: end < addDays(M.today, -STALE_WEIGH_DAYS), handover: series.handover || null
  };
}

/** "a deficit of 154" / "a surplus of 80" */
function balanceWords(v) {
  v = Math.round(v);
  return v >= 0 ? 'a deficit of ' + nf(v) : 'a surplus of ' + nf(-v);
}

function scaleCheckCell(c) {
  var lbl = '<span class="lbl">Your weight says</span>';
  if (c.state === 'none') {
    return '<div class="cell">' + lbl + '<span class="big none">—</span>' +
      '<span class="sub">Needs at least 10 morning weigh-ins and 14 logged days. ' +
      nf(c.n || 0) + ' clean weigh-in' + (c.n === 1 ? '' : 's') + ' so far.</span></div>';
  }
  // positive: NutriBoii counted more deficit than the weight shows, which is
  // the direction that gains fat
  var gap = Math.round(c.counted - c.weightDeficit), within = Math.abs(gap) <= c.band;
  var verdict;
  if (c.state === 'early') {
    verdict = 'Too early to judge: ' + c.span + ' of ' + SCALE_MIN_DAYS + ' days, so the range is still wide. ';
  } else if (within) {
    verdict = 'Inside the range: NutriBoii’s numbers stand. ';
  } else {
    verdict = 'Outside the range: NutriBoii is ' + (gap > 0 ? 'too generous' : 'too strict') + ' by ' +
      nf(Math.abs(gap)) + ' kcal a day' + (gap > 0 ? ', so following it gains fat' : '') + '. ';
  }
  var wd = Math.round(c.weightDeficit);
  return '<div class="cell">' + lbl +
    '<span class="big' + (c.state === 'ok' && !within ? (gap > 0 ? ' bad' : ' caution') : '') + '">' + nf(Math.abs(wd)) +
      '<span class="u">kcal/day ' + (wd >= 0 ? 'deficit' : 'surplus') + ' ± ' + nf(Math.round(c.band)) + '</span></span>' +
    '<span class="sub">' + verdict + 'NutriBoii counted ' + balanceWords(c.counted) + ' a day over the same ' +
      c.days + ' days. From ' + c.weighIns + ' morning weigh-ins, ' +
      fmtDay(c.start, { weekday: undefined, day: 'numeric', month: 'short' }) + ' to ' +
      fmtDay(c.end, { weekday: undefined, day: 'numeric', month: 'short' }) + '.' +
      (c.handover
        ? ' Those weigh-ins are from the ' + c.handover.from + ', which you no longer use. The ' + c.handover.to +
          ' takes over once it has six weeks of morning weigh-ins: ' + c.handover.days + ' day' +
          (c.handover.days === 1 ? '' : 's') + ' so far, from ' +
          fmtDay(c.handover.since, { weekday: undefined, day: 'numeric', month: 'short' }) + '.'
        : c.stopped ? ' No weigh-in has arrived since, so it stops there.' : '') +
      calibrationNote(c, within) + '</span></div>';
}

/** What the correction is, and what his weight says it should be. Only once
 *  there are six weeks behind it: before that the range is too wide to set
 *  anything by. */
function calibrationNote(c, within) {
  if (c.estPct != null) {
    var out = ' Estimated meals are counted ' + adjustPctWords(c.estPct) + ' higher (estimate_adjust_pct in the Targets tab).';
    if (c.oldDays) out += ' ' + c.oldDays + ' of these days are from before that, with activity counted at ' + c.inUse + '%.';
    var e = c.est;
    if (e.pct == null) {
      return out + ' What your weight supports for it needs ' + SCALE_MIN_DAYS + ' days on this method' +
        (e.days ? ': ' + e.span + ' so far.' : '; it starts with the first.');
    }
    if (Math.abs(e.pct - c.estPct) <= Math.max(2, e.range)) return out + ' Your weight agrees with that.';
    return out + ' To match your weight, set estimate_adjust_pct to <b>' + e.pct + '</b> (now ' + c.estPct + ').';
  }
  var using = c.inUse !== 100 ? ' Activity is counted at ' + c.inUse + '% (activity_factor_pct in the Targets tab).' : '';
  if (c.state !== 'ok' || c.fits == null) return using;
  if (within) return using + (c.inUse !== 100 ? ' Your weight agrees with that.' : '');
  return using + ' To match your weight, set activity_factor_pct to <b>' + c.fits + '</b> in the Targets tab' +
    (c.inUse !== 100 ? ' (now ' + c.inUse + ')' : '') + '.';
}

/* Data that has quietly stopped arriving. The scale and the InBody reach the
 * sheet through a chain of phone apps, and when a link breaks nothing fails:
 * the last number just sits there looking current. From 18 Oct 2026 no
 * weigh-in and no scan arrived for four weeks, and the page said nothing.
 *
 * A weigh-in is daily, so a few missing days is already a broken link. Scans
 * are every two or three weeks, so that one only asks. */
var STALE_WEIGH_DAYS = 3;
var STALE_SCAN_DAYS = 21;
/** The newest weigh-in to arrive, from whichever scale: the Body Log's last
 *  reading, or an InBody scan in Baselines if that is newer (a scan is a
 *  weigh-in too since the InBody H30, 5 Dec 2026). */
function lastWeighIn() {
  var w = M.scale.length ? M.scale[M.scale.length - 1] : null;
  var best = w ? { date: w.date, name: scaleName(w.source, w.device), inbody: w.source === 'com.inbody2014.inbody' } : null;
  for (var i = M.scans.length - 1; i >= 0; i--) {
    var s = M.scans[i], n = String(s.notes || '');
    if (!/from the InBody app/i.test(n)) continue;
    if (!best || s.date > best.date) {
      var dev = n.match(/·\s*(.+)$/);
      best = { date: s.date, name: dev ? dev[1].trim() : 'InBody app', inbody: true };
    }
    break;
  }
  return best;
}
function staleNotes(which) {
  var out = [], day = { weekday: undefined, day: 'numeric', month: 'short' };
  var lw = lastWeighIn();
  if (lw && daysBetween(lw.date, M.today) >= STALE_WEIGH_DAYS) {
    out.push('<b>No weigh-in from the ' + esc(lw.name) + ' has arrived since ' + esc(fmtDay(lw.date, day)) + '</b> (' +
      daysBetween(lw.date, M.today) + ' days). If you have weighed in since, ' +
      (lw.inbody
        ? 'the InBody app’s link to Health Connect has stopped. Last time, clearing the InBody app’s data and linking it again fixed it.'
        : 'the scale’s link to the phone has stopped.') +
      ' Steps are being priced at that last weight.');
  }
  var lastS = M.scans.length ? M.scans[M.scans.length - 1].date : null;
  if (which !== 'weigh' && lastS && daysBetween(lastS, M.today) >= STALE_SCAN_DAYS) {
    out.push('<b>The last InBody scan to arrive is ' + esc(fmtDay(lastS, day)) + '</b> (' + daysBetween(lastS, M.today) +
      ' days ago). If you have scanned since, it has not reached NutriBoii, and your BMR and pace are still that scan’s.');
  }
  return out.map(function (t) { return '<div class="stale">' + t + '</div>'; }).join('');
}

function projectionCell(p, t) {
  var goal = t.bodyfat_goal_pct == null ? 15 : t.bodyfat_goal_pct;
  var lbl = '<span class="lbl">Pace to ' + goal + '% body fat</span>';
  if (p.state === 'none')
    return '<div class="cell">' + lbl + '<span class="big none">—</span>' +
      '<span class="sub">No InBody scans in the Baselines tab yet.</span></div>';
  if (p.state === 'need-more')
    return '<div class="cell">' + lbl + '<span class="big none">1 scan</span>' +
      '<span class="sub">Currently ' + nf(p.latest.bf, 1) + '% body fat. A second scan sets the pace.</span></div>';
  if (p.state === 'early')
    return '<div class="cell">' + lbl + '<span class="big none">Too early</span>' +
      '<span class="sub">Your InBody H30 has ' + p.scans + ' scan' + (p.scans === 1 ? '' : 's') + ' over ' + p.span +
      ' day' + (p.span === 1 ? '' : 's') + '. It sets the pace after six weeks; the gym’s InBody reads differently, so the two are not mixed.' +
      (p.toLose > 0 ? ' ' + nf(p.toLose, 1) + ' kg of fat to lose from ' + nf(p.current.bf, 1) + '%.' : '') + '</span></div>';
  if (p.state === 'reached')
    return '<div class="cell">' + lbl + '<span class="big good">Reached</span>' +
      '<span class="sub">' + nf(p.current.bf, 1) + '% at the last scan.</span></div>';
  if (p.state === 'stalled')
    return '<div class="cell">' + lbl + '<span class="big bad">Not yet</span>' +
      '<span class="sub">Fat mass is flat or rising across the last ' + p.used + ' scans (' +
      (p.span >= 14 ? Math.round(p.span / 7) + ' weeks' : p.span + ' day' + (p.span === 1 ? '' : 's')) + '). ' +
      nf(p.toLose, 1) + ' kg of fat to lose from ' + nf(p.current.bf, 1) + '%.</span></div>';

  var wk = Math.round(p.weeks);
  var basis = p.used + ' scan' + (p.used === 1 ? '' : 's') + ' over ' +
    (p.span >= 14 ? Math.round(p.span / 7) + ' weeks' : p.span + ' days');
  return '<div class="cell hl">' + lbl +
    '<span class="big">~' + wk + '<span class="u">week' + (wk === 1 ? '' : 's') + '</span></span>' +
    '<span class="sub">At ' + nf(p.ratePerWeek, 2) + ' kg fat/week, from ' + nf(p.current.bf, 1) + '% ' +
      (p.current.date === M.today ? 'today' : 'at the ' + fmtDay(p.current.date, { weekday: undefined, day: 'numeric', month: 'short' }) + ' scan') + '. ' +
    nf(p.toLose, 1) + ' kg to go, landing near ' + nf(p.goalWeight, 1) + ' kg.' +
    ' <em style="font-style:normal;color:var(--ink-dim)">Based on ' + basis +
    (p.thin ? ' — thin, another scan will sharpen it' : '') + '.</em></span></div>';
}

function cell(label, value, unit, cls, sub) {
  return '<div class="cell"><span class="lbl">' + esc(label) + '</span>' +
    '<span class="big ' + (value == null ? 'none' : (cls || '')) + '">' + (value == null ? '—' : value) +
    (value != null && unit ? '<span class="u">' + unit + '</span>' : '') + '</span>' +
    (sub ? '<span class="sub">' + esc(sub) + '</span>'
         : value == null ? '<span class="sub">Not logged</span>' : '') + '</div>';
}

function macroBlock(d, t) {
  if (!d.hasIntake) {
    return '<div class="sec"><div class="sec-head"><h2>Macros</h2></div>' +
      (d.inProgress
        ? '<div class="void-note"><b>No food logged yet today</b>Protein and fat appear here as soon as Claude logs the first meal.</div></div>'
        : '<div class="void-note"><b>Nothing logged for this day</b>' +
          'Macro targets are not applied to days without an entry — this day is a gap in the record, not a zero.</div></div>');
  }
  var floor = t.protein_floor_g, ceil = t.fat_ceiling_g;
  var goal = t.protein_goal_g == null ? floor : t.protein_goal_g;
  var h = '<div class="sec"><div class="sec-head"><h2>Macros</h2>' +
    '<span class="lbl">' + (d.inProgress ? 'So far today · ' : '') + 'Protein target <span class="nc">' + nf(floor) + ' g</span> · Fat limit <span class="nc">' + nf(ceil) + ' g</span></span></div><div class="macros">';

  // Protein — under target is a warning state, same weight as fat over.
  var pMax = Math.max(goal * 1.25, d.protein || 0);
  h += '<div class="macro ' + (d.proteinWarn ? 'warn' : d.proteinLow ? 'caution' : d.protein == null ? '' : 'ok') + '">' +
    '<div class="macro-top"><span class="macro-name">Protein</span>' +
    '<span class="macro-val"><b>' + nf(d.protein) + '</b> g · target ' + nf(floor) + ' g</span></div>' +
    '<div class="track">' +
      '<div class="band" style="left:' + (floor / pMax * 100) + '%;width:' + ((goal - floor) / pMax * 100) + '%"></div>' +
      '<div class="fill" style="width:' + clamp((d.protein || 0) / pMax * 100, 0, 100) + '%"></div>' +
      '<div class="notch" style="left:' + (floor / pMax * 100) + '%"></div>' +
    '</div>';
  h += d.proteinWarn
    ? '<div class="macro-note">' + nf(floor - d.protein) + ' g short of the ' + nf(floor) + ' g target — on a cut this is where muscle goes.</div>'
    : d.proteinLow
      ? '<div class="macro-foot">' + nf(floor - d.protein) + ' g to go to the ' + nf(floor) + ' g target. The day is still open.</div>'
      : d.protein == null
        ? '<div class="macro-foot">Not logged.</div>'
        : '<div class="macro-foot">' + (d.protein > goal ? nf(d.protein - floor) + ' g above the target.'
                                       : 'Within the ' + nf(floor) + '–' + nf(goal) + ' g target range.') + '</div>';
  h += '</div>';

  // Fat — three states. The amber band between the ceiling and the red
  // threshold is drawn on the track so the number has somewhere to sit.
  var red = t.fat_red_g == null ? ceil : t.fat_red_g;
  var fMax = Math.max(red * 1.4, d.fat || 0);
  h += '<div class="macro ' + (d.fatState === 'over' ? 'warn' : d.fatState === 'caution' ? 'caution' : d.fat == null ? '' : 'ok') + '">' +
    '<div class="macro-top"><span class="macro-name">Fat</span>' +
    '<span class="macro-val"><b>' + nf(d.fat) + '</b> g · limit ' + nf(ceil) + ' g</span></div>' +
    '<div class="track">' +
      '<div class="band amber" style="left:' + (ceil / fMax * 100) + '%;width:' + ((red - ceil) / fMax * 100) + '%"></div>' +
      '<div class="fill" style="width:' + clamp((d.fat || 0) / fMax * 100, 0, 100) + '%"></div>' +
      '<div class="notch" style="left:' + (ceil / fMax * 100) + '%"></div>' +
      '<div class="notch red" style="left:' + (red / fMax * 100) + '%"></div>' +
    '</div>';
  if (d.fatState === 'over') {
    h += '<div class="macro-note">' + nf(d.fatOverBy) + ' g over the ' + nf(ceil) + ' g limit' +
      (d.drivers.length ? ' — driven by: ' + esc(d.drivers.join(', ')) : ' — no contributing foods named in the note') + '.</div>';
  } else if (d.fatState === 'caution') {
    h += '<div class="macro-note caution">' + nf(d.fatOverBy) + ' g over the ' + nf(ceil) + ' g limit, still under ' + nf(red) + ' g' +
      (d.drivers.length ? ' — from: ' + esc(d.drivers.join(', ')) : '') + '.</div>';
  } else if (d.fat != null) {
    h += '<div class="macro-foot">' + nf(ceil - d.fat) + ' g left before the limit.</div>';
  } else {
    h += '<div class="macro-foot">Not logged.</div>';
  }
  h += '</div>';

  // Carbs — the remainder, shown without a target of its own.
  h += '<div class="macro"><div class="macro-top"><span class="macro-name">Carbs</span>' +
    '<span class="macro-val"><b>' + nf(d.carbs) + '</b> g</span></div>' +
    '<div class="track"><div class="fill" style="width:' + clamp((d.carbs || 0) / 260 * 100, 0, 100) + '%"></div></div>' +
    '<div class="macro-foot">No limit — carbs fill whatever calories protein and fat leave.</div></div>';

  return h + '</div></div>';
}

/* --- WEEK --------------------------------------------------------------- */
function renderWeek() {
  var n = CFG.weekDays || 7;
  var dates = calendarRange(addDays(M.today, -(n - 1)), M.today);
  var days = dates.map(getDay);
  var host = $('#view-week');

  // Averages use FINISHED days only. A half-logged today would drag average
  // intake down and push the average deficit up.
  var logged = days.filter(function (d) { return d.countable; });
  var pending = days.some(function (d) { return d.inProgress && d.hasIntake; });
  var avgCal = mean(logged.map(function (d) { return d.cal; }));
  var avgDef = mean(logged.map(function (d) { return d.deficit; }));
  var avgGoal = mean(logged.map(function (d) { return d.deficit == null ? null : deficitGoal(d, M.targets); }));
  avgGoal = avgGoal == null ? null : Math.round(avgGoal);
  var totSteps = days.reduce(function (a, d) { return a + (d.steps || 0); }, 0);
  var gyms = days.filter(function (d) { return gymState(d) === 'yes'; }).length;
  var notYet = pending ? 'Today not counted yet' : null;

  // "Days logged" is about the record, not the averages, so today counts as
  // soon as it has food in it. Counting only FINISHED days made this read
  // 6 / 7 for ever: today could never count, and by the time it did the
  // window had already moved on.
  var fed = days.filter(function (d) { return d.hasIntake; }).length;
  var todayFed = days.some(function (d) { return d.date === M.today && d.hasIntake; });
  var missing = n - fed;

  var h = '<div class="grid g4">' +
    cell('Days logged', fed + ' / ' + n, null, fed === n ? 'good' : '',
         todayFed ? 'Today included, still running'
                  : missing === 1 ? 'Today not logged yet'
                  : 'Today and ' + (missing - 1) + ' other day' + (missing === 2 ? '' : 's') + ' not logged') +
    cell('Avg intake', avgCal == null ? null : nf(Math.round(avgCal)), 'kcal', null, avgCal == null ? null : notYet) +
    cell('Avg deficit', avgDef == null ? null : signed(Math.round(avgDef)), 'kcal',
         avgDef < 0 ? 'bad' : avgGoal == null || avgDef >= avgGoal ? 'good' : 'caution',
         avgDef == null ? null : notYet || (avgGoal == null ? null : 'goal ' + signed(avgGoal))) +
    cell('Gym days', gyms, null) +
  '</div>';

  h += '<div class="sec">' +
    '<div class="chart" id="cWeekCal"></div>' +
    '<div class="chart" id="cWeekDef"></div>' +
  '</div>';

  h += '<div class="sec"><div class="sec-head"><h2>Day by day</h2>' +
    '<span class="lbl">' + nf(totSteps) + ' steps this week</span></div>' + dayTable(days) + '</div>';

  host.innerHTML = h;

  mountChart($('#cWeekCal'), function (w) {
    return chartHead('Intake vs target',
        '<span><i class="key"></i>intake</span><span><i class="key t"></i>target: ' + targetRule(M.targets) + '</span><span><i class="key g"></i>gap in log</span>' +
        (days.some(function (d) { return d.flagged; }) ? '<span><i class="key fd"></i>protein short or fat over</span>' : '') +
        (pending ? '<span><i class="key p"></i>today, so far</span>' : '')) +
      lineChart(w, {
        fmtY: function (v) { return nf(Math.round(v / 10) * 10); },
        points: days.map(function (d, i) {
          return { x01: i / Math.max(1, days.length - 1), y: d.cal, tgt: d.countable ? calorieTarget(d, M.targets) : null, pending: d.inProgress,
                   date: d.date, label: fmtDay(d.date, { weekday: 'short', day: 'numeric', month: undefined }), tip: dayTip(d), flag: d.flagged };
        })
      });
  });
  mountChart($('#cWeekDef'), function (w) {
    return chartHead('Daily deficit',
        '<span><i class="key a"></i>deficit</span><span><i class="key f"></i>surplus</span><span><i class="key g"></i>no data</span>' +
        (pending ? '<span><i class="key p"></i>today, pending</span>' : '')) +
      barChart(w, {
        height: 170,
        fmtY: function (v) { return signed(Math.round(v / 50) * 50); },
        points: days.map(function (d) {
          return { y: d.countable ? d.deficit : null, pending: d.inProgress && d.hasIntake, date: d.date, label: fmtDay(d.date, { weekday: 'short', day: undefined, month: undefined }), tip: dayTip(d) };
        })
      });
  });
}

function chartHead(title, legend) {
  return '<div class="chart-head"><h3>' + esc(title) + '</h3><div class="legend">' + legend + '</div></div>';
}

function dayTable(days) {
  var rows = days.slice().reverse().map(function (d) {
    var when = '<span class="d-long">' + esc(fmtDay(d.date)) + '</span>' +
               '<span class="d-short">' + esc(fmtDay(d.date, { month: undefined })) + '</span>';
    if (!d.logged) {
      return '<tr class="void"><td>' + when + '</td><td class="opt"></td>' +
        '<td colspan="4" style="text-align:left">No data logged</td><td class="opt"></td></tr>';
    }
    return '<tr class="day' + (d.date === M.today ? ' today' : '') + '" data-day="' + d.date + '" tabindex="0">' +
      '<td>' + when + '</td>' +
      '<td class="opt">' + (function () { var x = dayType(d); return x ? '<span class="dt ' + x.type + (x.auto ? ' auto' : '') + '">' + x.type + '</span>' : '<span class="dash">—</span>'; })() + '</td>' +
      '<td><b>' + nf(d.cal) + '</b></td>' +
      (d.inProgress
        ? '<td><span class="dash">so far</span></td>'
        : '<td' + (d.deficit != null && d.deficit < 0 ? ' class="warn"' : '') + '>' + signed(d.deficit) + '</td>') +
      '<td' + (d.proteinWarn ? ' class="warn"' : '') + '>' + nf(d.protein) + '</td>' +
      '<td' + (d.fatState === 'over' ? ' class="warn"' : d.fatState === 'caution' ? ' class="caution"' : '') + '>' + nf(d.fat) + '</td>' +
      '<td class="opt">' + nf(d.steps) + '</td></tr>';
  }).join('');
  return '<div class="tw"><table><thead><tr>' +
    '<th>Date</th><th class="opt">Type</th><th>kcal</th><th>Deficit</th><th>Protein g</th><th>Fat g</th><th class="opt">Steps</th>' +
    '</tr></thead><tbody>' + rows + '</tbody></table></div>';
}

/* --- TRENDS ------------------------------------------------------------- */
function renderTrends() {
  var t = M.targets, host = $('#view-trends');
  var p = projection(t);
  var goal = t.bodyfat_goal_pct == null ? 15 : t.bodyfat_goal_pct;
  // Which body-composition source the charts show. The InBody is the north
  // star; the daily scale is the trend line. Only offered once the scale has
  // actually sent something.
  var hasScale = M.scale.length > 0;
  if (!hasScale) bodySource = 'inbody';
  var series = bodySource === 'scale' ? M.scale : M.scans;
  var cur = series.length ? series[series.length - 1] : null;

  var h = staleNotes() + (hasScale ? '<div class="sec-head"><div class="filters">' +
      '<button type="button" data-body="inbody" aria-pressed="' + (bodySource === 'inbody') + '">InBody</button>' +
      '<button type="button" data-body="scale" aria-pressed="' + (bodySource === 'scale') + '">Daily scale</button>' +
    '</div><span class="lbl">' + (bodySource === 'scale'
      ? M.scale.length + ' weigh-in' + (M.scale.length === 1 ? '' : 's') + ' · a trend line, not a measurement'
      : M.scans.length + ' InBody scan' + (M.scans.length === 1 ? '' : 's') + ' · the one to plan against') +
    '</span></div>' : '');

  // The InBody measures BMR, the number every day's burn is built on, so it
  // gets a cell of its own and the goal moves under body fat. The scale
  // measures no BMR: that view keeps the goal in its own cell.
  var inbody = bodySource === 'inbody';
  var bmrScan = null;
  for (var bi = M.scans.length - 1; bi >= 0; bi--) { if (M.scans[bi].bmr != null) { bmrScan = M.scans[bi]; break; } }
  h += '<div class="grid g4">' +
    // Every figure here is measured, not estimated, and it is worth saying
    // where and when: an InBody from a fortnight ago is not today's weight.
    cell('Weight', cur && cur.weight != null ? nf(cur.weight, 1) : null, 'kg', null, bodySourceLabel(cur)) +
    cell('Body fat', cur && cur.bf != null ? nf(cur.bf, 1) : null, '%', null,
         inbody ? 'goal ' + goal + '% · ' + (bodySourceLabel(cur) || 'no scan yet') : bodySourceLabel(cur)) +
    cell('Fat mass', cur && cur.fatMass != null ? nf(cur.fatMass, 1) : null, 'kg', null, bodySourceLabel(cur)) +
    (inbody
      ? cell('BMR', bmrScan ? nf(bmrScan.bmr) : null, 'kcal', null, bmrScan ? scanSource(bmrScan) : 'No scan with a BMR yet')
      : cell('Goal', goal + '%', null, null, 'body fat')) +
  '</div>';

  h += '<div class="grid g2">' + projectionCell(p, t) + rollingCell(rollingDeficit(M.today, CFG.rollingWindowDays || 7)) + '</div>';
  h += '<div class="grid g2">' + scaleCheckCell(scaleCheck()) + '</div>';

  h += '<div class="sec"><div class="sec-head"><h2>Body composition</h2>' +
    '<span class="lbl">' + (bodySource === 'scale'
      ? scaleSources() + ' · every weigh-in'
      : 'Measured on an InBody · ' + M.scans.length + ' scan' + (M.scans.length === 1 ? '' : 's')) + '</span></div>' +
    '<div class="chart" id="cBf"></div><div class="chart" id="cWt"></div>' +
    '<div class="chart" id="cFm"></div></div>';

  h += '<div class="sec"><div class="sec-head"><h2>Intake, last ' + (CFG.trendDays || 30) + ' days</h2>' +
    '<span class="lbl">Calendar days · gaps are unlogged</span></div>' +
    '<div class="chart" id="cTrendCal"></div><div class="chart" id="cTrendRoll"></div></div>';

  if (M.scans.length) h += scanTable();
  host.innerHTML = h;

  // Wording follows the source. The scale sends weigh-ins; the InBody scans.
  // An empty chart on the Daily scale tab used to read "Add InBody scans to
  // the Baselines tab", which answers a question nobody asked — and is what
  // body fat and fat mass would both have said the day the scale started
  // sending weight without a fat percentage.
  var isScale = bodySource === 'scale';
  var eachOne = isScale ? 'kg, each weigh-in' : 'kg, each scan';
  var addScans = 'Add InBody scans to the Baselines tab';
  var noBf = isScale ? 'The scale has not sent a body fat reading' : addScans;
  var noWt = isScale ? 'No weigh-ins yet' : addScans;
  var noFm = isScale ? 'Needs weight and body fat from the same weigh-in' : addScans;

  var scans = series.filter(function (s) { return s.bf != null; });
  // One shared time axis for every body-composition chart, so the points line up.
  var all = series;
  var t0 = all.length ? parseYMD(all[0].date) : 0;
  var span = all.length > 1 ? parseYMD(all[all.length - 1].date) - t0 : 1;
  var x01 = function (s) {
    return all.length < 2 ? 0.5 : (parseYMD(s.date) - t0) / span;
  };

  mountChart($('#cBf'), function (w) {
    return chartHead('Body fat %',
        '<span><i class="key"></i>measured</span><span><i class="key t"></i>' + goal + '% goal</span>') +
      lineChart(w, {
        target: goal,
        fmtY: function (v) { return nf(v, 1) + '%'; },
        emptyText: noBf,
        points: scans.map(function (s) {
          return { x01: x01(s), y: s.bf, mark: true,
            label: fmtDay(s.date, { weekday: undefined, day: 'numeric', month: 'short' }),
            tip: '<b>' + esc(fmtDay(s.date)) + '</b><br>' + nf(s.bf, 1) + '% body fat<br>' +
                 (s.weight != null ? nf(s.weight, 1) + ' kg · ' : '') + (s.fatMass != null ? nf(s.fatMass, 1) + ' kg fat' : '') };
        })
      });
  });

  var ws = series.filter(function (s) { return s.weight != null; });
  mountChart($('#cWt'), function (w) {
    return chartHead('Weight',
        '<span><i class="key"></i>' + eachOne + '</span>') +
      lineChart(w, {
        height: 180, zeroFloor: false,
        fmtY: function (v) { return nf(v, 1); },
        emptyText: noWt,
        points: ws.map(function (s) {
          return { x01: x01(s), y: s.weight,
            label: fmtDay(s.date, { weekday: undefined, day: 'numeric', month: 'short' }),
            tip: '<b>' + esc(fmtDay(s.date)) + '</b><br>' + nf(s.weight, 1) + ' kg<br>' +
                 (s.fatMass != null ? nf(s.fatMass, 1) + ' kg fat mass' : '') };
        })
      });
  });

  // Fat mass gets its own chart rather than sharing the weight axis: the two
  // series differ by ~60kg, so one scale would flatten whichever lost.
  var fm = series.filter(function (s) { return s.fatMass != null; });
  mountChart($('#cFm'), function (w) {
    return chartHead('Fat mass',
        '<span><i class="key"></i>' + eachOne + '</span><span><i class="key t"></i>at ' + goal + '%</span>') +
      lineChart(w, {
        height: 180,
        target: bodySource === 'inbody' && p.state === 'ok' ? p.current.fatMass - p.toLose : null,
        fmtY: function (v) { return nf(v, 1); },
        emptyText: noFm,
        points: fm.map(function (s) {
          return { x01: x01(s), y: s.fatMass, mark: true,
            label: fmtDay(s.date, { weekday: undefined, day: 'numeric', month: 'short' }),
            tip: '<b>' + esc(fmtDay(s.date)) + '</b><br>' + nf(s.fatMass, 1) + ' kg fat mass<br>' +
                 '<em>' + nf(s.bf, 1) + '% of ' + nf(s.weight, 1) + ' kg</em>' };
        })
      });
  });

  var n = CFG.trendDays || 30;
  var dates = calendarRange(addDays(M.today, -(n - 1)), M.today), days = dates.map(getDay);
  var pendingT = days.some(function (d) { return d.inProgress && d.hasIntake; });
  mountChart($('#cTrendCal'), function (w) {
    return chartHead('Intake vs target',
        '<span><i class="key"></i>intake</span><span><i class="key t"></i>target: ' + targetRule(M.targets) + '</span><span><i class="key g"></i>gap in log</span>' +
        (days.some(function (d) { return d.flagged; }) ? '<span><i class="key fd"></i>protein short or fat over</span>' : '') +
        (pendingT ? '<span><i class="key p"></i>today, so far</span>' : '')) +
      lineChart(w, {
        fmtY: function (v) { return nf(Math.round(v / 100) * 100); },
        points: days.map(function (d, i) {
          return { x01: i / Math.max(1, days.length - 1), y: d.cal, tgt: d.countable ? calorieTarget(d, M.targets) : null,
            flag: d.flagged, pending: d.inProgress, date: d.date,
            label: fmtDay(d.date, { weekday: undefined, day: 'numeric', month: undefined }),
            labelFull: fmtDay(d.date, { weekday: undefined, day: 'numeric', month: 'short' }),
            mkey: d.date.slice(0, 7), tip: dayTip(d) };
        })
      });
  });
  mountChart($('#cTrendRoll'), function (w) {
    return chartHead('Rolling ' + (CFG.rollingWindowDays || 7) + '-day average deficit',
        '<span><i class="key"></i>rolling average</span><span><i class="key t"></i>break-even</span>') +
      lineChart(w, {
        height: 180, target: 0,
        fmtY: function (v) { return signed(Math.round(v / 50) * 50); },
        points: days.map(function (d, i) {
          var r = rollingDeficit(d.date, CFG.rollingWindowDays || 7);
          return { x01: i / Math.max(1, days.length - 1), y: r.n >= 2 ? Math.round(r.avg) : null, date: d.date,
            label: fmtDay(d.date, { weekday: undefined, day: 'numeric', month: undefined }),
            labelFull: fmtDay(d.date, { weekday: undefined, day: 'numeric', month: 'short' }), mkey: d.date.slice(0, 7),
            tip: '<b>' + esc(fmtDay(d.date)) + '</b><br>' + (r.n >= 2
              ? signed(Math.round(r.avg)) + ' kcal/day<br><em>over ' + r.n + ' logged days</em>'
              : '<em>fewer than 2 logged days in window</em>') };
        })
      });
  });
}

/** Which body-composition source the Health Report view is showing. */
var bodySource = 'inbody';

/** Where a body figure came from, and when it was taken. */
function scanSource(s) {
  if (!s) return null;
  return 'InBody · ' + fmtDay(s.date, { weekday: undefined, day: 'numeric', month: 'short' }) +
    (s.date === M.today ? '' : ' (' + relDay(s.date).toLowerCase() + ')');
}
/** App package names, as the phone reports them, in words. Anything not
 *  listed shows its package: better an ugly truth than a confident guess. */
var APP_NAMES = {
  'com.xiaomi.hm.health': 'Zepp Life',
  'com.sec.android.app.shealth': 'Samsung Health',
  'nl.appyhapps.healthsync': 'Health Sync',
  'com.inbody2014.inbody': 'InBody app',
  // Fit holds no scale of its own: every weigh-in here walked in from the
  // Mi scale through Zepp Life, and Fit is only the doorway it came through.
  'com.google.android.apps.fitness': 'Mi scale via Google Fit',
  'com.android.healthconnect.phone': 'phone step counter'
};
function appName(pkg) { return pkg ? (APP_NAMES[pkg] || pkg) : 'the scale'; }

function bodySourceLabel(s) {
  if (!s) return null;
  if (bodySource === 'inbody') return scanSource(s);
  // Name the app that actually measured it. Hardcoding "Mi scale" here meant
  // two InBody scans, arriving through the InBody app, were presented as
  // daily weigh-ins from a scale that had never sent anything.
  return appName(s.source) + ' · ' + fmtDay(s.date, { weekday: undefined, day: 'numeric', month: 'short' }) +
    (s.date === M.today ? ' (today)' : ' (' + relDay(s.date).toLowerCase() + ')');
}
/** The apps behind the daily readings, for the section label. */
function scaleSources() {
  var seen = {};
  M.scale.forEach(function (r) { if (r.source) seen[r.source] = 1; });
  var names = Object.keys(seen).map(appName);
  return names.length ? names.join(' + ') : 'the scale';
}

function scanTable() {
  var rows = M.scans.slice().reverse().map(function (s, i, arr) {
    var prev = arr[i + 1];
    var dw = prev && s.weight != null && prev.weight != null ? s.weight - prev.weight : null;
    return '<tr><td><span class="d-long">' + esc(fmtDay(s.date, { weekday: undefined, day: 'numeric', month: 'short', year: 'numeric' })) + '</span>' +
        '<span class="d-short">' + esc(fmtDay(s.date, { weekday: undefined, day: 'numeric', month: 'short' })) + '</span></td>' +
      '<td>' + nf(s.weight, 1) + '</td>' +
      '<td>' + nf(s.bf, 1) + '</td>' +
      '<td>' + nf(s.fatMass, 1) + '</td>' +
      '<td>' + nf(s.muscle, 1) + '</td>' +
      '<td>' + nf(s.bmr) + '</td>' +
      '<td class="opt">' + (dw == null ? '<span class="dash">—</span>' : signed(dw, 1)) + '</td>' +
      '<td class="del"><button type="button" class="scan-del" data-act="delScan" data-date="' + s.date + '" ' +
        'aria-label="Delete the ' + esc(fmtDay(s.date, { weekday: undefined, day: 'numeric', month: 'short' })) + ' scan">×</button></td></tr>';
  }).join('');
  return '<div class="sec"><div class="sec-head"><h2>Scan history</h2><span class="lbl">InBody · Baselines tab</span></div>' +
    // A phone drops the units from the two widest headers so the BMR column
    // fits beside the rest without the table scrolling sideways.
    '<div class="tw"><table><thead><tr><th>Date</th><th>Weight<span class="h-unit"> kg</span></th><th>Fat %</th><th>Fat kg</th>' +
    '<th>Muscle<span class="h-unit"> kg</span></th><th>BMR</th><th class="opt">Δ weight</th><th class="del"><span class="sr">Delete</span></th>' +
    '</tr></thead><tbody>' + rows + '</tbody></table></div>' +
    '<div id="scanDel">' + scanDelPanel() + '</div></div>';
}

/* --- deleting a scan ---------------------------------------------------
 * A scan he does not trust - taken after a meal - comes out of the scan
 * history and the weigh-ins, and the sheet remembers it so no sync brings it
 * back (deleteScan in sheet/api.gs). The page only reads the sheet; writing
 * needs the API's address and token, which must never be in this public code.
 * So the first delete on a phone asks for the HC Webhook app's own address,
 * which carries both, and keeps it in that phone's browser only. */
var API_KEY = 'nutriboii.api';
var scanDel = null;            // { date, busy, msg, done }
function savedApi() {
  try {
    var v = JSON.parse(localStorage.getItem(API_KEY) || 'null');
    return v && v.url && v.token ? v : null;
  } catch (e) { return null; }
}
/** "https://script.google.com/macros/s/<id>/exec?token=<t>&action=sync" ->
 *  { url, token }; null for anything else. */
function parseApi(raw) {
  var m = String(raw || '').trim()
    .match(/^(https:\/\/script\.google\.com\/(?:a\/[^/]+\/)?macros\/s\/[A-Za-z0-9_-]+\/exec)\?(?:[^#]*&)?token=([^&#\s]+)/);
  if (!m) return null;
  var token;
  try { token = decodeURIComponent(m[2]); } catch (e) { token = m[2]; }
  return { url: m[1], token: token };
}
function scanDelPanel() {
  if (!scanDel) return '';
  if (scanDel.done) return '<div class="scan-del-panel done" role="status">' + esc(scanDel.msg) + '</div>';
  var s = null;
  for (var i = 0; i < M.scans.length && !s; i++) if (M.scans[i].date === scanDel.date) s = M.scans[i];
  if (!s) return '';
  var api = savedApi(), when = fmtDay(s.date, { weekday: undefined, day: 'numeric', month: 'short', year: 'numeric' });
  var what = [s.weight != null ? nf(s.weight, 1) + ' kg' : null, s.bf != null ? nf(s.bf, 1) + '% body fat' : null]
    .filter(Boolean).join(', ');
  return '<div class="scan-del-panel" role="region" aria-label="Delete a scan">' +
    '<p><b>Delete the scan of ' + esc(when) + '</b>' + (what ? ' (' + esc(what) + ')' : '') + '? It comes out of the ' +
      'scan history and the weigh-ins, and no sync will bring it back. Your BMR on days already finished stays as it was.</p>' +
    (api ? '' :
      '<label for="apiAddr">This phone is not connected for deleting yet. Open the <b>HC Webhook</b> app, copy its webhook ' +
      'address (it starts <code>https://script.google.com/macros/s/</code> and contains <code>token=</code>), and paste it ' +
      'here. It is kept on this phone only.</label>' +
      '<input id="apiAddr" type="url" autocomplete="off" spellcheck="false" placeholder="https://script.google.com/macros/s/…/exec?token=…">') +
    (scanDel.msg ? '<p class="err" role="alert">' + esc(scanDel.msg) + '</p>' : '') +
    '<div class="btns"><button type="button" class="go" data-act="delScanGo"' + (scanDel.busy ? ' disabled' : '') + '>' +
      (scanDel.busy ? 'Deleting…' : 'Delete') + '</button>' +
      '<button type="button" class="link" data-act="delScanCancel">Cancel</button>' +
      (api ? '<button type="button" class="link" data-act="apiForget">Disconnect this phone</button>' : '') + '</div>' +
  '</div>';
}
function paintScanDel() {
  var host = document.getElementById('scanDel');
  if (host) host.innerHTML = scanDelPanel();
  var input = document.getElementById('apiAddr');
  if (input && scanDel && !scanDel.busy) input.focus();
}
/** Read the sheet again after a write. A load already running read it before
 *  the write, so wait for it and load again rather than skip. lastLoad is left
 *  alone: a failed reload then keeps the page as it was, instead of replacing
 *  it with "Cannot read the Sheet". */
function reloadAfterWrite() {
  if (loading) return new Promise(function (res) { setTimeout(res, 250); }).then(reloadAfterWrite);
  return load();
}
function deleteScanNow() {
  if (!scanDel || scanDel.busy) return;
  var api = savedApi();
  if (!api) {
    var input = document.getElementById('apiAddr');
    api = parseApi(input && input.value);
    if (!api) {
      scanDel.msg = 'That is not the HC Webhook address. It should start https://script.google.com/macros/s/ and contain token=.';
      return paintScanDel();
    }
    try { localStorage.setItem(API_KEY, JSON.stringify(api)); } catch (e) {}
  }
  var date = scanDel.date;
  scanDel.busy = true; scanDel.msg = '';
  paintScanDel();
  return fetch(api.url + '?token=' + encodeURIComponent(api.token) + '&action=deletescan&date=' + date +
               '&confirm=yes&format=json')
    .then(function (r) { return r.text(); })
    .then(function (t) {
      var o;
      try { o = JSON.parse(t); } catch (e) { throw new Error('the reply was not what NutriBoii expected'); }
      if (!o.ok) { var no = new Error(o.error || 'not deleted'); no.refused = true; throw no; }
      scanDel = { date: date, done: true, msg: o.summary || 'Deleted.' };
      paintScanDel();
      // the "deleted" note clears itself, rather than staying on every repaint
      setTimeout(function () { if (scanDel && scanDel.done && scanDel.date === date) { scanDel = null; paintScanDel(); } }, 12000);
      return reloadAfterWrite();
    })
    .catch(function (e) {
      var m = String(e && e.message || e);
      if (e && e.refused && /token/i.test(m)) {
        try { localStorage.removeItem(API_KEY); } catch (err) {}
        m = 'The address was not accepted (' + m + '). Copy it again from the HC Webhook app and paste it here.';
      } else if (e && e.refused) {
        m = 'Nothing was deleted: ' + m.replace(/\.+$/, '') + '. Try again in a minute.';
      } else {
        // no answer is not a no: the sheet may have done it before the line dropped
        m = 'No answer came back (' + m.replace(/\.+$/, '') + '), so the scan may or may not be deleted. ' +
          'Check the connection and try again: deleting twice is harmless.';
      }
      scanDel = { date: date, msg: m };
      paintScanDel();
    });
}

/* --- HISTORY ------------------------------------------------------------ */
var filter = { type: 'All', flagged: false };
function renderHistory() {
  var host = $('#view-history');
  if (!M.first) {
    host.innerHTML = '<div class="void-note"><b>No days logged yet</b>' +
      'Once Claude writes the first row to the Daily Log tab, every calendar day from that date onward appears here — including the days you skip.</div>';
    return;
  }
  var types = ['All'].concat(CFG.dayTypes || ['Rest', 'Busy', 'Gym', 'Treat']);
  var h = '<div class="sec-head"><div class="filters">' +
    types.map(function (t) {
      return '<button type="button" data-filter="' + t + '" aria-pressed="' + (filter.type === t) + '">' + t + '</button>';
    }).join('') +
    '<button type="button" data-flagged="1" aria-pressed="' + filter.flagged + '">Flagged only</button>' +
  '</div><span class="lbl" id="histCount"></span></div><div id="histBody"></div>';
  host.innerHTML = h;
  paintHistory();
}

function paintHistory() {
  var all = calendarRange(M.first, M.today).map(getDay);
  var rows = all.filter(function (d) {
    if (filter.flagged && !d.flagged) return false;
    if (filter.type !== 'All' && dayTypeName(d) !== filter.type) return false;
    return true;
  });
  var loggedN = rows.filter(function (d) { return d.hasIntake; }).length;
  var gapN = rows.filter(function (d) { return !d.logged; }).length;
  $('#histCount').textContent = loggedN + ' logged · ' + gapN + ' gap' + (gapN === 1 ? '' : 's');
  $('#histBody').innerHTML = rows.length
    ? dayTable(rows)
    : '<div class="void-note"><b>Nothing matches</b>No days match this filter yet.</div>';
}

/* --- day detail --------------------------------------------------------- */
var lastFocus = null, closeTimer = null;
function openDay(date) {
  var d = getDay(date), s = $('#daySheet');
  // A close started just before this open would otherwise hide the new sheet.
  clearTimeout(closeTimer);
  tipOff();
  lastFocus = document.activeElement;
  var h = '<div class="sheet-top"><div><h2 id="dayTitle">' + esc(fmtDay(date, { weekday: 'long', day: 'numeric', month: 'long' })) + '</h2>' +
    '<span class="lbl">' + esc(relDay(date)) + (dayTypeName(d) ? ' · ' + dayTypeName(d) + (dayType(d).auto ? ' (worked out)' : '') : '') + '</span></div>' +
    '<button type="button" data-act="closeDay" aria-label="Close">✕</button></div>';

  if (!d.logged) {
    h += '<div class="void-note"><b>No data logged</b>Nothing was written for this date. It is a gap in the record, not a zero-calorie day.</div>';
  } else {
    var target = calorieTarget(d, M.targets);
    h += '<div class="rows"><h3>Energy' + (d.inProgress ? ' · so far' : '') + '</h3>' +
      // on the adjustment for estimated meals: what was logged, what the
      // estimates add, and what counts
      (d.adjKcal
        ? row('Logged', d.calLogged, 'kcal') +
          '<div class="row"><span>Adjustment for estimated meals' +
            infoButton('What the adjustment for estimated meals is') + '</span><b>+' + nf(d.adjKcal) + ' kcal</b></div>' +
          infoNote('row-note', estimateNote(d)) +
          row('Eaten', d.cal, 'kcal')
        : row('Calories', d.cal, 'kcal')) +
      (d.inProgress
        ? row('Calorie target', target == null ? null : '~' + nf(target) + ' kcal, estimated', '') +
          row('Burned (TDEE)', 'day still open', '') + row('Deficit', 'day still open', '')
        : row('Calorie target', target, 'kcal') +
          row('Burned (TDEE)', d.tdee, 'kcal') +
          // signed, like everywhere else: a bare "232" reads as a quantity,
          // not as a day that came out ahead. A surplus is said as one.
          (d.deficit != null && d.deficit < 0
            ? row('Surplus', '+' + nf(-d.deficit) + ' kcal', '', true)
            : row('Deficit', d.deficit == null ? null : signed(d.deficit) + ' kcal', ''))) +
      row('BMR', d.bmr, 'kcal') +
      '<h3>Macros</h3>' +
      row('Protein', d.protein, 'g', d.proteinWarn) +
      row('Fat', d.adjFat ? nf(d.fat, d.fat % 1 ? 1 : 0) + ' g (' + nf(d.fatLogged) + ' logged + ' + nf(d.adjFat, d.adjFat % 1 ? 1 : 0) +
          ' for estimated meals)' : d.fat, 'g', d.fatState === 'over', d.fatState === 'caution') +
      row('Carbs', d.carbs, 'g') +
      '<h3>Activity</h3>' +
      row('Steps', d.steps, '') +
      row('Exercise calories', d.exercise, 'kcal') +
      row('Workout minutes', d.exMin, 'min') +
      row('Steps inside workouts', d.workoutSteps, '') +
      row('Activity level', (function () { var a = activityLevel(d); return a && a.level; })(), '') +
      // how the burn was built, so every number can be traced back
      burnBreakdown(d) +
      row('Gym', gymLabel(d), '') +
      '</div>';
    if (d.fatState === 'over') {
      h += '<div class="note warn"><span class="lbl">Fat over the limit</span>' + nf(d.fatOverBy) + ' g over the ' + nf(M.targets.fat_ceiling_g) + ' g limit' +
        (d.drivers.length ? ' — driven by: ' + esc(d.drivers.join(', ')) : '') + '.</div>';
    } else if (d.fatState === 'caution') {
      h += '<div class="note caution"><span class="lbl">Fat above the limit</span>' + nf(d.fatOverBy) + ' g over, ' +
        'still under ' + nf(M.targets.fat_red_g) + ' g' +
        (d.drivers.length ? ' — from: ' + esc(d.drivers.join(', ')) : '') + '.</div>';
    }
    if (d.proteinWarn) {
      h += '<div class="note warn"><span class="lbl">Protein short of target</span>' +
        nf(M.targets.protein_floor_g - d.protein) + ' g short of the ' + nf(M.targets.protein_floor_g) + ' g target.</div>';
    } else if (d.proteinLow) {
      h += '<div class="note"><span class="lbl">Protein so far</span>' +
        nf(M.targets.protein_floor_g - d.protein) + ' g to go to the ' + nf(M.targets.protein_floor_g) + ' g target.</div>';
    }
    if (d.notes) h += '<div class="note"><span class="lbl">Note</span>' + noteHtml(d.notes) +
      diaryCheckLine(d) + '</div>';
  }
  s.innerHTML = h;
  s.hidden = false;
  requestAnimationFrame(function () { s.classList.add('on'); $('#scrim').classList.add('on'); });
  var btn = s.querySelector('[data-act="closeDay"]'); if (btn) btn.focus();
}
function row(label, v, unit, warn, caution) {
  var txt = v == null ? '—' : (typeof v === 'number' ? nf(v, v % 1 ? 1 : 0) + (unit ? ' ' + unit : '') : esc(v));
  var cls = warn ? 'warn' : caution ? 'caution' : v == null ? 'dash' : '';
  return '<div class="row"><span>' + esc(label) + '</span><b class="' + cls + '">' + txt + '</b></div>';
}
function closeDay() {
  var s = $('#daySheet');
  s.classList.remove('on'); $('#scrim').classList.remove('on');
  clearTimeout(closeTimer);
  closeTimer = setTimeout(function () { s.hidden = true; }, 300);
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}

/* ======================================================================
   6. States + boot
   ====================================================================== */

function setSync(cls, text, showRefresh) {
  var s = $('#sync');
  s.className = 'sync' + (cls ? ' ' + cls : '');
  $('#syncText').textContent = text;
  $('#refreshBtn').hidden = !showRefresh;
}

function showLoading() {
  $('#view-' + current).innerHTML = '<div class="skl h1"></div><div class="grid g2">' +
    '<div class="cell"><div class="skl h2"></div></div><div class="cell"><div class="skl h2"></div></div></div>';
}

function showSetup(reason) {
  setSync('stale', 'Not connected', false);
  $('#pageTitle').textContent = 'Connect your Sheet';
  $('#pageWhen').textContent = 'One-time setup';
  $('#view-today').innerHTML =
    '<div class="state"><h2>Point this at your Google Sheet</h2>' +
    (reason ? '<p>' + esc(reason) + '</p>' : '') +
    '<p>Paste the spreadsheet ID — the long string in the Sheet URL between <code>/d/</code> and <code>/edit</code>. ' +
    'The Sheet must be shared as <b>Anyone with the link → Viewer</b>.</p>' +
    '<label class="lbl" for="sid">Spreadsheet ID or full URL</label>' +
    '<input id="sid" type="text" spellcheck="false" placeholder="1AbC…xYz" value="' + esc(sheetId()) + '">' +
    '<button type="button" class="go" data-act="saveSheet">Connect</button>' +
    '<p class="why">Saved in this browser only, and it takes priority over the default in <code>assets/config.js</code>.</p>' +
    (savedSheet() && DEFAULT_SHEET
      ? '<p class="why">This browser is using a saved sheet. <button type="button" data-act="resetSheet" style="text-decoration:underline">Go back to the default sheet</button></p>'
      : '') + '</div>';
  current = 'today'; markNav();
  VIEWS.forEach(function (v) { $('#view-' + v.id).classList.toggle('on', v.id === 'today'); });
  var i = $('#sid'); if (i) i.focus();
}

function showError(e) {
  // A background refresh that fails (the phone briefly offline) keeps what is
  // on screen. Replacing it with a setup error, and jumping to Today, would
  // punish a glance at the Health Report for a dropped connection.
  if (lastLoad) {
    setSync('err', 'Couldn\'t refresh · data from ' + lastLoadTime + ' SGT', true);
    return;
  }
  setSync('err', 'Could not load', true);
  var msg = String(e && e.message || e);
  var why = msg === 'not-public'
      ? 'The Sheet responded, but not with data. It is almost certainly not shared publicly yet.'
    : msg === 'bad-tab'
      ? 'The spreadsheet loaded but a tab name did not match. Check the tab is named exactly "' + esc(CFG.tabs.daily) + '".'
      : 'The request failed (' + esc(msg) + '). That is usually a wrong spreadsheet ID, or sharing not set to "Anyone with the link".';
  $('#view-today').innerHTML =
    '<div class="state err"><h2>Cannot read the Sheet</h2><p>' + why + '</p>' +
    '<ol><li>Open the Sheet → <b>Share</b> → General access → <b>Anyone with the link</b>, role <b>Viewer</b>.</li>' +
    '<li>Check the tabs are named <code>' + esc(CFG.tabs.daily) + '</code> and <code>' + esc(CFG.tabs.baselines) + '</code>.</li>' +
    '<li>Confirm the spreadsheet ID is right.</li></ol>' +
    '<button type="button" class="go" data-act="refresh">Try again</button> ' +
    '<button type="button" data-act="reconfigure" style="margin-left:14px;text-decoration:underline">Change Sheet</button></div>';
  go('today');
}

var loading = false, lastLoad = 0, lastLoadTime = '';

function load() {
  var id = sheetId();
  if (!id) { showSetup(); return Promise.resolve(); }
  if (loading) return Promise.resolve();
  loading = true;
  setSync('', 'Loading…', false);
  if (!M.dates.length) showLoading();

  var T = CFG.tabs || {};
  return Promise.all([
    fetchTab(T.daily     || 'Daily Log', 'daily', true,  ['cal_eaten', 'calories', 'protein_g', 'daytype']),
    fetchTab(T.baselines || 'Baselines', 'baselines', false, ['skeletalmuscle_kg', 'bodyfatmass_kg']),
    fetchTab(T.targets   || 'Targets',   'targets', false, ['key', 'metric', 'setting']),
    fetchTab(T.body      || 'Body Log',  'body',    false, ['leanmass_kg', 'bonemass_kg', 'bmi', 'source'])
  ]).then(function (res) {
    M.today   = todayYMD();
    M.targets = resolveTargets(res[2]);
    M.scale   = buildScale(res[3]);
    M.scans   = buildScans(res[1]);
    M.days    = buildDays(res[0], M.scans, M.targets, M.today, M.scale);
    M.dates   = Object.keys(M.days).sort();
    M.first   = M.dates[0] || null;
    M.last    = M.dates[M.dates.length - 1] || null;

    charts.length = 0;
    renderToday(); renderWeek(); renderTrends(); renderHistory();
    go(current, true);

    lastLoad = Date.now();
    lastLoadTime = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
    setSync('', 'Updated ' + lastLoadTime + ' SGT', true);
    // days with food logged; a row the phone sync made holds only activity
    var fed = M.dates.filter(function (x) { return M.days[x].hasIntake; }).length;
    $('#railStamp').textContent = fed + ' day' + (fed === 1 ? '' : 's') + ' logged';
    loading = false;
  }).catch(function (e) {
    loading = false;
    showError(e);
  });
}

/* --- events ------------------------------------------------------------- */
document.addEventListener('click', function (e) {
  var t = e.target.closest('[data-view],[data-act],[data-day],[data-filter],[data-flagged],[data-body]');
  if (!t) return;
  if (t.dataset.view) return go(t.dataset.view);
  if (t.dataset.day) return openDay(t.dataset.day);
  if (t.dataset.body) { bodySource = t.dataset.body; renderTrends(); return go('trends', true); }
  if (t.dataset.filter) { filter.type = t.dataset.filter; return renderHistory(); }
  if (t.dataset.flagged) { filter.flagged = !filter.flagged; return renderHistory(); }
  switch (t.dataset.act) {
    case 'refresh': return load();
    case 'why': return toggleHeroWhy(t);
    case 'adjInfo': return toggleAdjInfo(t);
    case 'closeDay': return closeDay();
    // while a delete is on its way, other taps wait: no second request, and a
    // Cancel that would be overwritten by the reply anyway
    case 'delScan': if (scanDel && scanDel.busy) return; scanDel = { date: t.dataset.date }; return paintScanDel();
    case 'delScanGo': return deleteScanNow();
    case 'delScanCancel': if (scanDel && scanDel.busy) return; scanDel = null; return paintScanDel();
    case 'apiForget':
      try { localStorage.removeItem(API_KEY); } catch (err) {}
      return paintScanDel();
    case 'theme': return cycleTheme();
    case 'reconfigure': return showSetup('Currently reading: ' + (sheetId() || 'nothing') + '.');
    case 'resetSheet':
      try { localStorage.removeItem(LS_KEY); } catch (err) {}
      lastLoad = 0;      // a different sheet: its failure must show, not hide behind old data
      return load();
    case 'saveSheet': {
      var raw = ($('#sid').value || '').trim();
      var m = raw.match(/\/d\/([a-zA-Z0-9-_]+)/);
      var id = m ? m[1] : raw;
      if (!id) return;
      try { localStorage.setItem(LS_KEY, id); } catch (err) {}
      lastLoad = 0;
      return load();
    }
  }
});
document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape' && !$('#daySheet').hidden) closeDay();
  if (e.key === 'Enter' && e.target.dataset && e.target.dataset.day) openDay(e.target.dataset.day);
  if (e.key === 'Enter' && e.target.id === 'apiAddr') return deleteScanNow();
  if (e.key === 'Enter' && e.target.id === 'sid') {
    var b = document.querySelector('[data-act="saveSheet"]'); if (b) b.click();
  }
});
window.addEventListener('hashchange', function () { go(location.hash.slice(1) || 'today'); });

// Re-read the Sheet when returning to the tab — a row written minutes ago shows up.
document.addEventListener('visibilitychange', function () {
  if (!document.hidden && Date.now() - lastLoad > 60000 && sheetId()) load();
});

// Once a minute while the tab is visible: re-read the Sheet if the date has
// rolled over at midnight or the refresh interval has passed (the phone pushes
// activity hourly), and re-apply the theme in case the phone switched to dark
// mode while the page was asleep and missed the change event.
setInterval(function () {
  applyTheme();
  if (document.hidden || loading || !sheetId() || !lastLoad) return;
  var every = (CFG.autoRefreshMinutes || 0) * 60000;
  if (todayYMD() !== M.today || (every && Date.now() - lastLoad > every)) load();
}, 60000);

/* --- boot --------------------------------------------------------------- */
applyTheme();
buildNav();
var startView = location.hash.slice(1) || 'today';
if (!VIEWS.some(function (v) { return v.id === startView; })) startView = 'today';
// Show the requested view straight away, so a link to #trends does not show
// Today's loading placeholder under a nav that says Health Report.
current = null;
go(startView, true);
load();

})();
