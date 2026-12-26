/**
 * NutriBoii — write API (Apps Script Web App).
 *
 * Exists because the Google Drive connector that Claude (chat and code) has is
 * file-level: it can create and rename a spreadsheet but cannot write a cell.
 * This endpoint closes that gap.
 *
 * Fields are addressed BY NAME, never by position. That is the whole point.
 * Pasting a tab-separated row breaks the moment a run of blank fields loses a
 * tab — which is exactly how BMR ended up in ExerciseCal and a note ended up
 * in GymDay. Named fields make that class of bug impossible.
 *
 * DEPLOY (once)
 *   1. Paste this into the Sheet's Apps Script project as a new file, "api".
 *   2. Run setUpApi. It prints a secret token in the Execution log. Copy it.
 *   3. Deploy -> New deployment -> type: Web app
 *        Description:   NutriBoii API
 *        Execute as:    Me
 *        Who has access: ANYONE  <- must be this, not "Anyone with
 *                        Google account". The latter bounces every
 *                        non-browser request to a Google login page, so
 *                        nothing programmatic can reach it. The token is
 *                        the access control here, not Google sign-in.
 *      Deploy, then copy the /exec URL.
 *   4. Test in a browser:  <URL>?token=<TOKEN>&action=ping
 *
 * RE-DEPLOY after editing this file: Deploy -> Manage deployments -> edit the
 * existing one -> Version: New version -> Deploy. Editing alone changes
 * nothing; the old version keeps serving until you publish a new one.
 *
 * USAGE
 *   Log or update today (absent fields are left alone, so partial logging
 *   through the day works):
 *     <URL>?token=T&action=log&date=2026-09-12&dayType=Gym&calories=1795
 *          &protein=171&fat=58&carbs=128&steps=9950&activeCal=700
 *          &exerciseCal=410&gymDay=Day%202&notes=clean%20day
 *
 *   An InBody scan:
 *     <URL>?token=T&action=scan&date=2026-09-12&weight=78.3&bodyFat=21.6
 *
 *   Read a day back:   <URL>?token=T&action=get&date=2026-09-12
 *
 *   Activity from the phone (Health Connect Webhook app, POST, JSON body):
 *     <URL>?token=T&action=sync
 *     Steps, active calories and exercise calories are rebuilt per day from
 *     the records received. See SYNC.md for the phone-side setup.
 *
 *   Delete a row (confirm=yes is required):
 *     <URL>?token=T&action=delete&date=2026-09-12&confirm=yes
 *     add &tab=baselines to delete a scan instead of a daily row
 *
 *   GET returns a small confirmation page, so a link is tappable on a phone.
 *
 *   PROGRAMMATIC CALLERS MUST ADD &format=json. Apps Script does not serve
 *   HtmlService output directly: it serves a JavaScript shell that loads the
 *   real content into a sandboxed iframe. Anything fetching server-side runs
 *   no JavaScript and therefore receives an empty shell, which looks exactly
 *   like a missing row. &format=json (or POST, which always replies JSON)
 *   returns the data as plain JSON and sidesteps the wrapper entirely.
 *
 * BLANK IS NOT ZERO
 *   Omit a field and the cell is left as it is. Send it empty (notes=) and the
 *   cell is cleared. Send 0 and you get a real zero. The dashboard excludes
 *   blanks from every average and treats 0 as a measured value, so this
 *   distinction matters.
 */

var API_SECRET_PROP = 'nutriboii.apiSecret';
var DASHBOARD_URL = 'https://boykewijono-droid.github.io/NutriBoii/';

/** Run once. Generates and stores the token, then prints it. */
function setUpApi() {
  var props = PropertiesService.getDocumentProperties();
  var secret = props.getProperty(API_SECRET_PROP);
  if (!secret) {
    secret = Utilities.getUuid().replace(/-/g, '').slice(0, 24);
    props.setProperty(API_SECRET_PROP, secret);
    Logger.log('Generated a new API token.');
  } else {
    Logger.log('An API token already exists; reusing it.');
  }
  Logger.log('TOKEN: ' + secret);
  Logger.log('Next: Deploy -> New deployment -> Web app -> Execute as Me.');
  Logger.log('Then test: <YOUR_EXEC_URL>?token=' + secret + '&action=ping');
}

/** Forget the token and issue a new one. Old links stop working. */
function resetApiToken() {
  PropertiesService.getDocumentProperties().deleteProperty(API_SECRET_PROP);
  setUpApi();
}

/* ===================================================================== */

function doGet(e)  { return handle(e, 'GET'); }
function doPost(e) { return handle(e, 'POST'); }

function handle(e, verb) {
  var p = readParams(e);
  var asHtml = (verb === 'GET' && String(p.format || '').toLowerCase() !== 'json');
  try {
    var secret = PropertiesService.getDocumentProperties().getProperty(API_SECRET_PROP);
    if (!secret) throw new Error('API not set up. Run setUpApi in the script editor.');
    if (String(p.token || '') !== secret) throw new Error('Bad or missing token.');

    var action = String(p.action || 'ping').toLowerCase();
    var out;
    // Every reply carries the Singapore time, because callers rarely know it.
    if (action === 'ping')      out = { ok: true, action: 'ping', summary: 'NutriBoii API is up. Token accepted.' };
    else if (action === 'log')  out = logDay(p);
    else if (action === 'scan') out = addScan(p);
    else if (action === 'get')  out = getDay(p);
    else if (action === 'delete') out = deleteDay(p);
    else if (action === 'deletescan') out = deleteScan(p);
    else if (action === 'unlog') out = unlogMeal(p);
    else if (action === 'edit')  out = editMeal(p);
    else if (action === 'sync') out = hsSync(e);
    else throw new Error('Unknown action "' + action + '". Use log, unlog, scan, get, edit, delete, deletescan, sync or ping.');

    if (out && typeof out === 'object') out.serverTime = nowSGT();
    return asHtml ? htmlReply(out) : jsonReply(out);
  } catch (err) {
    var bad = { ok: false, error: String(err && err.message || err) };
    return asHtml ? htmlReply(bad) : jsonReply(bad);
  }
}

/** Query string plus JSON body, with keys normalised so Protein_g,
 *  protein_g and protein all land on the same field. */
function readParams(e) {
  var raw = {};
  if (e && e.parameter) for (var k in e.parameter) raw[k] = e.parameter[k];
  if (e && e.postData && e.postData.contents) {
    try {
      var body = JSON.parse(e.postData.contents);
      for (var k2 in body) raw[k2] = body[k2];
    } catch (ignore) {}
  }
  var out = {};
  for (var k3 in raw) out[normKey(k3)] = raw[k3];
  // keep these readable for internal use
  out.token = raw.token != null ? raw.token : out.token;
  out.action = raw.action != null ? raw.action : out.action;
  out.format = raw.format != null ? raw.format : out.format;
  return out;
}
function normKey(k) { return String(k).toLowerCase().replace(/[^a-z0-9]/g, ''); }

/* ===================================================================== */

var DAILY = 'Daily Log';
var BASE  = 'Baselines';
var DAY_TYPES = ['Rest', 'Busy', 'Gym', 'Treat'];

/* normalised field name -> [column, isNumeric] */
var DAILY_MAP = {
  date:        [1,  false],
  daytype:     [2,  false], type: [2, false],
  calories:    [3,  true],  cal: [3, true], kcal: [3, true], caleaten: [3, true],
  protein:     [4,  true],  proteing: [4, true],
  fat:         [5,  true],  fatg: [5, true],
  carbs:       [6,  true],  carbsg: [6, true], carbohydrates: [6, true],
  steps:       [7,  true],
  activecal:   [8,  true],  active: [8, true], activecalories: [8, true],
  exercisecal: [9,  true],  exercise: [9, true], exercisecalories: [9, true],
  bmr:         [10, true],
  /* TDEE and Deficit are derived on every write, so they are deliberately
     NOT settable through the API. ActiveCal (8) is still accepted so an old
     caller does not error, but nothing reads it any more. */
  gymday:      [13, false], gym: [13, false], split: [13, false],
  notes:       [14, false], note: [14, false],
  exercisemin: [15, true],  exerciseminutes: [15, true], workoutmin: [15, true],
  workoutsteps: [16, true]
};

/* The Daily Log is 18 columns: Date ... Notes, then ExerciseMin and
 * WorkoutSteps, added when the burn stopped guessing at workout length, then
 * EstAdjPct and EstAdjKcal, added when the correction moved from the activity
 * to the estimated meals (see "the adjustment for estimated meals" below).
 * Neither of the last two can be set through the API: both are written by
 * writeDerived(). */
var DAILY_COLS_N = 18;
var DAILY_RENAMES = { 3: ['Calories', 'Cal_Eaten'], 11: ['TDEE_Target', 'TDEE'] };
var DAILY_ADDED   = { 15: 'ExerciseMin', 16: 'WorkoutSteps', 17: 'EstAdjPct', 18: 'EstAdjKcal' };
var EST_PCT_COL = 17, EST_KCAL_COL = 18;

/** Bring an older Daily Log up to date in place: rename two headers, and add
 *  the two new columns if the sheet is not wide enough for them (setup trims
 *  it to exactly the columns it knows about). Data is never moved or touched;
 *  a sheet already up to date costs one read. */
function ensureDailyHeaders(sh) {
  if (typeof sh.getMaxColumns === 'function' && sh.getMaxColumns() < DAILY_COLS_N) {
    sh.insertColumnsAfter(sh.getMaxColumns(), DAILY_COLS_N - sh.getMaxColumns());
  }
  var h = sh.getRange(1, 1, 1, DAILY_COLS_N).getValues()[0];
  Object.keys(DAILY_RENAMES).forEach(function (c) {
    if (String(h[c - 1] || '').trim() === DAILY_RENAMES[c][0]) sh.getRange(1, +c).setValue(DAILY_RENAMES[c][1]);
  });
  Object.keys(DAILY_ADDED).forEach(function (c) {
    if (String(h[c - 1] || '').trim() !== '') return;
    var cell = sh.getRange(1, +c);
    cell.setValue(DAILY_ADDED[c]);
    // match the other headers where the real sheet allows it
    if (typeof cell.setBackground === 'function') {
      cell.setFontFamily('Roboto Mono').setFontSize(10).setFontWeight('bold')
          .setBackground('#16150F').setFontColor('#F4F1E8');
    }
  });
}

var BASE_MAP = {
  date:              [1, false],
  weightkg:          [2, true], weight: [2, true],
  bodyfatpct:        [3, true], bodyfat: [3, true], bf: [3, true], bfpct: [3, true],
  bodyfatmasskg:     [4, true], bodyfatmass: [4, true], fatmass: [4, true],
  skeletalmusclekg:  [5, true], skeletalmuscle: [5, true], muscle: [5, true],
  bmr:               [6, true],
  notes:             [7, false], note: [7, false]
};

function logDay(p) {
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(20000)) throw new Error('Sheet busy, try again.');
  try {
    var sh = mustGet(DAILY);
    ensureDailyHeaders(sh);
    var date = resolveDate(p.date);

    if (p.daytype != null && String(p.daytype) !== '') {
      var dt = canonDayType(p.daytype);
      if (!dt) throw new Error('DayType must be one of ' + DAY_TYPES.join(', ') +
                               ' (got "' + p.daytype + '").');
      p.daytype = dt;
    }
    // A bad source or number refuses before anything is written, not halfway
    // through: calories used to go in before a blank fat was refused, and the
    // corrected request then counted them twice.
    mealSourceParam(p);
    checkAdds(p);

    var res = upsert(sh, DAILY_MAP, DAILY_COLS_N, date, p);

    // A brand-new row with no BMR given inherits the BMR of the latest scan on
    // or before ITS date, so a backfilled August day never gets a September
    // scan. Today's row keeps following the scans until midnight: see
    // writeDerived().
    if (res.created && (p.bmr == null || p.bmr === '')) {
      var bmr = scanBmrOn(date);
      if (bmr != null) sh.getRange(res.row, 10).setValue(bmr);
    }
    if (res.created) stampNewRow(sh, res.row);

    var added = addTotals(sh, res.row, p);
    var noted = appendMeal(sh, res.row, p);

    // Fill TDEE_Target and Deficit so the sheet reads sensibly on its own.
    // Recomputed on EVERY log call, so a morning row that only had breakfast
    // gets corrected when the evening totals arrive. The dashboard ignores
    // these and recomputes from source, so a later hand-edit cannot mislead it.
    writeDerived(sh, findRow(sh, date));

    sortByDate(sh);
    var row = readRow(sh, DAILY_MAP, DAILY_COLS_N, date);
    return {
      ok: true, action: 'log', date: date,
      created: res.created, updated: !res.created,
      wrote: res.wrote, added: added, meal: noted, row: row,
      adjustment: dayAdjustment(row) || undefined,
      summary: summarise(row)
    };
  } finally { lock.releaseLock(); }
}

/* --- logging a meal without reading the day first ---------------------- */
/* addCalories / addProtein / addFat / addCarbs ADD to whatever is already in
 * the cell, so a caller that cannot read the sheet can still log the second
 * meal of the day without wiping the first. Sending `calories=` still sets
 * the absolute value, for corrections. */
var ADD_MAP = {
  addcalories: 3, addcal: 3, addkcal: 3,
  addprotein: 4, addproteing: 4,
  addfat: 5, addfatg: 5,
  addcarbs: 6, addcarbsg: 6
};

/** Every add… value must be a number, checked before the first is written. */
function checkAdds(p) {
  for (var key in p) {
    if (ADD_MAP[key] && toNum(p[key]) == null) {
      throw new Error('"' + key + '" must be a number (got "' + p[key] + '"). Nothing was logged.');
    }
  }
}

function addTotals(sh, row, p) {
  var out = {}, seen = {};
  for (var key in p) {
    var col = ADD_MAP[key];
    if (!col || seen[col]) continue;
    var v = toNum(p[key]);
    if (v == null) throw new Error('"' + key + '" must be a number (got "' + p[key] + '").');
    seen[col] = 1;
    var cur = sh.getRange(row, col).getValue();
    var base = (cur === '' || cur == null || isNaN(cur)) ? 0 : Number(cur);
    var sum = Math.round((base + v) * 10) / 10;
    sh.getRange(row, col).setValue(sum);
    out[headerName(sh, col)] = sum;
  }
  return out;
}

/** Notes is the day's food diary. Each meal goes in as its own bullet, with
 *  that meal's own calories in brackets, so the damage is obvious at a glance:
 *
 *      - home coffee + full cream milk (250)
 *      - char kway teow, iced kopi (740)
 *
 *  The calories come from the addCalories sent in the same call, which is the
 *  meal's own figure; nothing to work out and nothing to read back.
 *
 *  mealNoteTimed puts the Singapore time after the bullet, for a caller that
 *  wants one. noteLine appends a plain line with no bullet and no calories —
 *  that is for the "fat over from ..." line, which must NOT wipe the diary
 *  the way sending `notes` does. */
function appendMeal(sh, row, p) {
  var lines = [];
  var timed = p.mealnotetimed == null ? '' : String(p.mealnotetimed).trim();
  var meal = timed || (p.mealnote == null ? '' : String(p.mealnote).trim());
  if (meal) {
    lines.push('- ' + (timed ? Utilities.formatDate(new Date(), 'Asia/Singapore', 'h:mm a') + ' ' : '') +
      meal + mealBracket({ kcal: mealKcal(p), p: mealAdd(p, 'protein'), f: mealAdd(p, 'fat'), c: mealAdd(p, 'carbs'),
                           source: mealSourceParam(p) }));
  }
  var plain = p.noteline == null ? '' : String(p.noteline).trim();
  if (plain) lines.push(plain);
  if (!lines.length) return null;

  var cur = String(sh.getRange(row, 14).getValue() || '').trim();
  var all = lines.join('\n');
  sh.getRange(row, 14).setValue(cur ? cur + '\n' + all : all);
  return all;
}

/** Take a meal back out: remove its line from the diary AND its calories
 *  from the day's total, in one call.
 *
 *  Logging was one-way until now. A meal logged by mistake could only be
 *  fixed by hand-editing the sheet, and deleting the note line by hand leaves
 *  the calories behind in the total — which is exactly how 22 Sept ended up
 *  with a diary reading 1,915 and a Calories cell reading 1,895.
 *
 *  The calories and macros come out of the line's own bracket,
 *  "(780 kcal, P48 F30 C70)", so there is nothing to remember and nothing to
 *  work out. A line from before macros were stored, "(780 kcal)", takes only
 *  its calories off unless subProtein / subFat / subCarbs are passed. If the
 *  day's fat is back within the limit, the "fat over from ..." line goes too.
 *
 *      action=unlog&date=today&match=panuozzo
 *
 *  It refuses rather than guesses: no match, or more than one, and it returns
 *  the day's bullets so the caller can be specific. */
var SUB_MAP = {
  subcalories: 3, subcal: 3, subkcal: 3,
  subprotein: 4, subproteing: 4,
  subfat: 5, subfatg: 5,
  subcarbs: 6, subcarbsg: 6
};

function unlogMeal(p) {
  var needle = String(p.match == null ? '' : p.match).trim();
  if (!needle) throw new Error('unlog needs match=<a word from the meal>, e.g. match=panuozzo.');

  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(20000)) throw new Error('Sheet busy, try again.');
  try {
    var sh = mustGet(DAILY);
    ensureDailyHeaders(sh);
    var date = resolveDate(p.date);
    var row = findRow(sh, date);
    if (!row) throw new Error('Nothing logged for ' + date + ', so there is nothing to remove.');

    var lines = String(sh.getRange(row, 14).getValue() || '').split('\n');
    var hit = findMeal(lines, needle, date), dupes = hit.dupes;
    var line = lines[hit.index], meal = parseMeal(line);

    // The calories and macros come out of the line's own bracket. A number
    // sent with the call wins: that is how a line written before macros were
    // stored, or one with no bracket at all, gets its numbers.
    var kcal = toNum(p.subcalories != null ? p.subcalories : (p.subcal != null ? p.subcal : p.subkcal));
    if (kcal == null) kcal = meal.kcal;
    if (kcal == null) {
      throw new Error('"' + line.trim() + '" carries no calories in brackets. ' +
        'Send subCalories=<number> to say how many to take off.');
    }
    var subs = { 3: kcal, 4: meal.p, 5: meal.f, 6: meal.c };
    for (var key in p) {
      var c = SUB_MAP[key];
      if (!c || c === 3) continue;
      var v = toNum(p[key]);
      if (v == null) throw new Error('"' + key + '" must be a number (got "' + p[key] + '").');
      subs[c] = v;
    }

    // Take them back off the totals. Never below zero: a negative day is a
    // symptom, not a number worth keeping.
    var totals = {}, clamped = [], col;
    for (col = 3; col <= 6; col++) {
      // unlog only ever takes away. A negative would quietly ADD, through an
      // action whose whole name promises the opposite.
      if (subs[col] != null && subs[col] < 0) throw new Error(headerName(sh, col) + ' to take off cannot be negative (got ' +
        subs[col] + '). unlog only ever takes off; to add, use action=log.');
    }
    for (col = 3; col <= 6; col++) {
      if (subs[col] == null) continue;
      totals[headerName(sh, col)] = shiftTotal(sh, row, col, -subs[col], clamped);
    }

    lines.splice(hit.index, 1);
    sh.getRange(row, 14).setValue(lines.join('\n').replace(/^\n+|\n+$/g, ''));
    writeDerived(sh, row);
    var fatNote = clearFatNote(sh, row);
    // The day's only meal gone: nothing is logged, which is blank, not 0. A 0
    // reads as a day of eating nothing, a deficit of the whole burn.
    var emptied = totals[headerName(sh, 3)] === 0 && !lines.some(function (l) { return /^\s*[-•*]\s+/.test(l); });
    if (emptied) {
      sh.getRange(row, 3, 1, 4).setValue('');
      for (col = 3; col <= 6; col++) totals[headerName(sh, col)] = null;
      writeDerived(sh, row);
    }
    var day = readRow(sh, DAILY_MAP, DAILY_COLS_N, date);

    return {
      ok: true, action: 'unlog', date: date,
      removed: line.trim(), kcal: kcal, totals: totals,
      duplicates: dupes || undefined,
      clamped: clamped.length ? clamped : undefined,
      fatNoteRemoved: fatNote || undefined,
      adjustment: dayAdjustment(day) || undefined,
      summary: 'Removed ' + (dupes ? 'one of ' + dupes + ' identical lines, ' : '') +
        '"' + line.trim() + '" and took ' + kcal + ' kcal back off ' + date +
        (dupes ? ' (' + (dupes - 1) + ' still there)' : '') +
        (clamped.length ? ' (' + clamped.join(', ') + ' would have gone below zero, so ' + (emptied ? 'cleared' : 'held at 0') + ')' : '') +
        (emptied ? '. No meals are left that day, so its totals are blank' : '') +
        (fatNote ? '. Fat is back within the limit, so "' + fatNote + '" went too' : '') +
        '. The day now: ' + summarise(day) + '.'
    };
  } finally {
    lock.releaseLock();
  }
}

/** Change a meal already in the diary: a smaller portion, or the wrong food.
 *
 *      action=edit&date=today&match=chicken%20rice
 *        &newCalories=260&newProtein=16&newFat=9&newCarbs=30
 *      action=edit&date=today&match=pork&newNote=chicken%20rice
 *        &newCalories=480&newProtein=35&newFat=14&newCarbs=60
 *
 *  The new* values are the MEAL's corrected numbers, not the day's. The API
 *  reads the old ones from the line's bracket, moves each day total by the
 *  difference, rewrites the line in place and recomputes the day: one call,
 *  so a change can never land half done the way unlog-then-log could.
 *
 *  A number left out stays as it was. A line from before macros were stored
 *  has no old protein, fat or carbs to subtract, so changing one of those
 *  needs old<Macro>=<g> with it; without, it refuses rather than guesses. */
var EDIT_FIELDS = [
  { col: 3, key: 'kcal', name: 'calories', alias: ['calories', 'cal', 'kcal'] },
  { col: 4, key: 'p', name: 'protein', alias: ['protein', 'proteing'] },
  { col: 5, key: 'f', name: 'fat', alias: ['fat', 'fatg'] },
  { col: 6, key: 'c', name: 'carbs', alias: ['carbs', 'carbsg'] }
];
function editParam(p, prefix, f) {
  for (var i = 0; i < f.alias.length; i++) {
    var v = p[prefix + f.alias[i]];
    if (v != null && String(v).trim() !== '') {
      var n = toNum(v);
      if (n == null) throw new Error('"' + prefix + f.name + '" must be a number (got "' + v + '").');
      if (n < 0) throw new Error('"' + prefix + f.name + '" cannot be negative (got ' + n + ').');
      return Math.round(n * 10) / 10;
    }
  }
  return null;
}

function editMeal(p) {
  var needle = String(p.match == null ? '' : p.match).trim();
  if (!needle) throw new Error('edit needs match=<a word from the meal>, e.g. match=chicken%20rice.');
  var text = String(p.newnote != null ? p.newnote : (p.mealnote != null ? p.mealnote : '')).trim();
  var source = mealSource(p.newsource);
  var want = {}, any = !!text || !!source;
  EDIT_FIELDS.forEach(function (f) {
    want[f.key] = editParam(p, 'new', f);
    if (want[f.key] != null) any = true;
  });
  if (!any) throw new Error('edit needs something to change: newNote, newCalories, newProtein, newFat, newCarbs or newSource.');

  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(20000)) throw new Error('Sheet busy, try again.');
  try {
    var sh = mustGet(DAILY);
    ensureDailyHeaders(sh);
    var date = resolveDate(p.date);
    var row = findRow(sh, date);
    if (!row) throw new Error('Nothing logged for ' + date + ', so there is nothing to change.');

    var lines = String(sh.getRange(row, 14).getValue() || '').split('\n');
    var hit = findMeal(lines, needle, date);
    var was = lines[hit.index].trim(), old = parseMeal(was), now = parseMeal(was);

    // Work out every move before writing anything, so a refusal leaves the
    // day exactly as it was.
    var moves = [];
    EDIT_FIELDS.forEach(function (f) {
      if (want[f.key] == null) return;
      var from = old[f.key] != null ? old[f.key] : editParam(p, 'old', f);
      if (from == null) {
        throw new Error('"' + was + '" does not say its ' + f.name + ', so the change cannot be worked out. ' +
          'Send old' + f.name.charAt(0).toUpperCase() + f.name.slice(1) + '=<what was logged> with it.');
      }
      now[f.key] = want[f.key];
      moves.push({ col: f.col, name: f.name, from: from, to: want[f.key] });
    });
    if (text) now.text = text;
    if (source) now.source = source;
    // A line with no bracket has nowhere to keep its source.
    if (source && now.kcal == null) {
      throw new Error('"' + was + '" carries no calories in brackets, so it cannot carry a source. ' +
        'Send newCalories=<number> with it.');
    }

    var totals = {}, changes = {}, clamped = [];
    moves.forEach(function (m) {
      changes[m.name] = { from: m.from, to: m.to };
      if (m.to !== m.from) totals[headerName(sh, m.col)] = shiftTotal(sh, row, m.col, m.to - m.from, clamped);
    });
    if (source && source !== old.source) changes.source = { from: old.source, to: source };
    var line = mealLine(now);
    lines[hit.index] = line;
    sh.getRange(row, 14).setValue(lines.join('\n'));
    writeDerived(sh, row);
    var fatNote = clearFatNote(sh, row);
    var day = readRow(sh, DAILY_MAP, DAILY_COLS_N, date);

    var said = moves.filter(function (m) { return m.to !== m.from; })
      .map(function (m) { return m.name + ' ' + m.from + ' -> ' + m.to; });
    if (changes.source) said.push('source ' + (old.source || 'none') + ' -> ' + source);
    return {
      ok: true, action: 'edit', date: date,
      was: was, now: line, changes: changes, totals: totals,
      duplicates: hit.dupes || undefined,
      clamped: clamped.length ? clamped : undefined,
      fatNoteRemoved: fatNote || undefined,
      adjustment: dayAdjustment(day) || undefined,
      summary: 'Changed "' + was + '" to "' + line + '" on ' + date +
        (said.length ? ' (' + said.join(', ') + ')' : '') +
        (clamped.length ? ' (' + clamped.join(', ') + ' would have gone below zero, so held at 0)' : '') +
        (fatNote ? '. Fat is back within the limit, so "' + fatNote + '" went too' : '') +
        '. The day now: ' + summarise(day) + '.'
    };
  } finally {
    lock.releaseLock();
  }
}

/** Run from the editor after changing activity_factor_pct: rewrites TDEE,
 *  Deficit and EstAdjKcal on every Daily Log row. Days on the activity
 *  adjustment (EstAdjPct blank) move to the new activity figure; days on the
 *  adjustment for estimated meals keep the percentage they were given, so
 *  changing estimate_adjust_pct never rewrites a finished day. Nothing else
 *  in a row is touched. */
function recomputeAllDays() {
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(20000)) throw new Error('Sheet busy, try again.');
  try {
    var sh = mustGet(DAILY);
    ensureDailyHeaders(sh);
    var last = sh.getLastRow();
    for (var row = 2; row <= last; row++) writeDerived(sh, row);
    Logger.log('Recomputed ' + Math.max(0, last - 1) + ' days. Days without EstAdjPct: activity at ' +
      Math.round(activityFactor() * 100) + '%. Today: estimate_adjust_pct ' +
      (estimateAdjustPct() == null ? 'not set' : estimateAdjustPct() + '%') + '.');
  } finally { lock.releaseLock(); }
}

/* --- the Inbox: Chat writes a request row, a trigger runs it ----------- */
/* Claude Chat cannot call this API itself: its fetch tool refuses any
 * address it built rather than one it was shown (31 Oct 2026), so every log
 * came back as a link for him to tap. It CAN write a cell through its Google
 * Sheets connector. So it appends one row to this tab, column A only, holding
 * the same query string it would have put in the link:
 *
 *     action=log&date=today&addCalories=250&mealNote=home%20coffee&n=qkzvta
 *
 * and processInbox(), on a one-minute trigger, runs it through the very same
 * functions a link would: logDay, unlogMeal, editMeal, addScan. Nothing about
 * how a meal is written changes; only how the request arrives.
 *
 * One column, so there is no column for a value to land in by mistake. No
 * token: writing to this sheet at all already needs his Google account.
 * Status, Result and Done are written back, so Chat can read how it went.
 *
 * n= is a marker Chat makes up once per yes. A row whose exact request has
 * already run is skipped, so a nervous re-append can never log a meal twice;
 * two of the same coffee carry different n= and both count. A request with
 * no n= is never treated as a repeat. */
var INBOX_TAB = 'Inbox';
var INBOX_HEAD = ['Request', 'Status', 'Result', 'Done'];
/* Deleting old rows moves every row below them up, and Chat reads its result
 * back by row number. Trimming at each request past 200 made every read land
 * on the empty row below. So it trims rarely, 200 rows at a time. */
var INBOX_KEEP = 200;              // rows left after a trim; older finished ones go
var INBOX_TRIM_AT = 400;           // and it trims only once there are more than this

/** Run ONCE from the editor: makes the tab and the one-minute trigger.
 *  Running it again replaces the trigger rather than adding a second. */
function setUpInbox() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(INBOX_TAB) || ss.insertSheet(INBOX_TAB);
  if (String(sh.getRange(1, 1).getValue() || '') === '') {
    sh.getRange(1, 1, 1, INBOX_HEAD.length).setValues([INBOX_HEAD]);
    sh.setFrozenRows(1);
  }
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'processInbox') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('processInbox').timeBased().everyMinutes(1).create();
  Logger.log('Inbox ready: the "' + INBOX_TAB + '" tab exists and processInbox runs every minute.');
}

var INBOX_ACTIONS = { log: logDay, unlog: unlogMeal, edit: editMeal, scan: addScan, deletescan: deleteScan };

/** "action=log&mealNote=kopi%20c%20%2B%20toast&n=x" -> its parameters, read
 *  exactly as a link's would be: '+' is a space, %2B a plus. A whole link
 *  pasted in works too; its token is ignored. */
function inboxParams(req) {
  var q = String(req).trim(), at = q.indexOf('?');
  if (at >= 0) q = q.slice(at + 1);
  var raw = {};
  q.split('&').forEach(function (pair) {
    if (!pair) return;
    var eq = pair.indexOf('=');
    var k = eq < 0 ? pair : pair.slice(0, eq), v = eq < 0 ? '' : pair.slice(eq + 1);
    var dec = function (s) {
      s = s.replace(/\+/g, ' ');
      try { return decodeURIComponent(s); } catch (e) { return s; }
    };
    raw[dec(k)] = dec(v);
  });
  delete raw.token;
  return readParams({ parameter: raw });
}

function processInbox() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;           // the last run is still going
  try {
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(INBOX_TAB);
    if (!sh || sh.getLastRow() < 2) return;
    var n = sh.getLastRow() - 1;
    var vals = sh.getRange(2, 1, n, 2).getValues();
    var ran = {};                            // request text -> the row it ran in
    for (var i = 0; i < n; i++) {
      var req = String(vals[i][0] || '').trim();
      if (!req) continue;
      var once = /(^|[?&])n=[^&]+/.test(req);
      if (vals[i][1] !== '' && vals[i][1] != null) {
        if (once && vals[i][1] === 'ok') ran[req] = i + 2;
        continue;
      }
      var status, result;
      if (once && ran[req]) {
        status = 'skipped';
        result = 'The same request (same n=) already ran in row ' + ran[req] + '; not run twice.';
      } else {
        try {
          var p = inboxParams(req);
          var action = String(p.action || '').toLowerCase();
          var fn = INBOX_ACTIONS[action];
          if (!fn) throw new Error('The inbox runs log, unlog, edit, scan and deletescan only (got "' + (action || 'no action') + '").');
          var out = fn(p);
          status = 'ok';
          result = (out && out.summary) || 'Done.';
          if (once) ran[req] = i + 2;
        } catch (err) {
          status = 'error';
          result = String(err && err.message || err);
        }
      }
      sh.getRange(i + 2, 2, 1, 3).setValues([[status, result, nowSGT()]]);
    }
    // Keep the tab short: the oldest finished rows go once it passes the cap.
    var rows = sh.getLastRow() - 1, extra = rows > INBOX_TRIM_AT ? rows - INBOX_KEEP : 0;
    if (extra > 0 && typeof sh.deleteRows === 'function') sh.deleteRows(2, extra);
  } finally {
    lock.releaseLock();
  }
}

/** This meal's calories: whatever addCalories carried in the same call. */
function mealKcal(p) {
  var keys = ['addcalories', 'addcal', 'addkcal'];
  for (var i = 0; i < keys.length; i++) {
    if (p[keys[i]] != null && String(p[keys[i]]).trim() !== '') {
      var v = toNum(p[keys[i]]);
      if (v != null) return Math.round(v);
    }
  }
  return null;
}

/* --- a meal line, and the numbers it carries --------------------------- */
/* Each meal's bracket holds its calories AND its macros:
 *
 *      - chicken rice (520 kcal, P32 F18 C60)
 *
 * so taking a meal out, or changing it, can read back exactly what it put
 * in. Before 31 Oct 2026 the bracket held calories only, and the macros of a
 * meal logged in another chat were simply lost to unlog. Lines written then,
 * "(520 kcal)", still read: their macros are just unknown.
 *
 * Since the adjustment for estimated meals, the bracket ends with where the
 * numbers came from:
 *
 *      - chicken rice (520 kcal, P32 F18 C60, estimate)
 *      - Sukiya gyudon (650 kcal, P25 F22 C85, chain)
 *      - protein shake (255 kcal, P33 F5 C20, label)
 *
 * A line with no source is read as an estimate. */
var MEAL_TAIL = /\s*\((\d+(?:\.\d+)?)\s*kcal((?:[,\s]*[PFC]\d+(?:\.\d+)?)*)(?:[,\s]+(label|chain|estimate))?\s*\)\s*$/i;
var MEAL_TIME = /^(\d{1,2}:\d{2}\s*[AP]M)\s+/i;

/** The macro a meal call adds, for its line: addProtein=32 -> 32. */
function mealAdd(p, what) {
  var v = toNum(p['add' + what] != null ? p['add' + what] : p['add' + what + 'g']);
  return v == null ? null : Math.round(v * 10) / 10;
}

/** " (520 kcal, P32 F18 C60, estimate)": only what is known; nothing without
 *  calories. */
function mealBracket(m) {
  if (m.kcal == null) return '';
  var mac = [];
  if (m.p != null) mac.push('P' + m.p);
  if (m.f != null) mac.push('F' + m.f);
  if (m.c != null) mac.push('C' + m.c);
  return ' (' + Math.round(m.kcal) + ' kcal' + (mac.length ? ', ' + mac.join(' ') : '') +
    (m.source ? ', ' + m.source : '') + ')';
}

/** A diary bullet, taken apart: its time, its food words, its numbers and
 *  its source (null where the bracket does not say). */
function parseMeal(line) {
  var body = String(line).replace(/^\s*[-•*]\s*/, '');
  var out = { time: '', text: body, kcal: null, p: null, f: null, c: null, source: null };
  var m = body.match(MEAL_TAIL);
  if (m) {
    out.kcal = Number(m[1]);
    out.text = body.slice(0, m.index);
    (m[2].match(/[PFC]\d+(?:\.\d+)?/gi) || []).forEach(function (t) {
      out[t.charAt(0).toLowerCase()] = Number(t.slice(1));
    });
    if (m[3]) out.source = m[3].toLowerCase();
  }
  var t = out.text.match(MEAL_TIME);
  if (t) { out.time = t[1]; out.text = out.text.slice(t[0].length); }
  out.text = out.text.trim();
  return out;
}

function mealLine(m) {
  return '- ' + (m.time ? m.time + ' ' : '') + m.text + mealBracket(m);
}

/** Which bullet of the day `needle` names. Refuses rather than guesses: none,
 *  or two that differ, is an error listing the day's meals. Two IDENTICAL
 *  lines are the "logged it twice" case, which no wording can tell apart, so
 *  the last one is taken and the count reported. */
function findMeal(lines, needle, date) {
  var bullets = [], hits = [], low = needle.toLowerCase();
  for (var i = 0; i < lines.length; i++) {
    if (!/^\s*-\s+/.test(lines[i])) continue;      // meals only, never the fat line
    bullets.push(lines[i].trim());
    if (lines[i].toLowerCase().indexOf(low) >= 0) hits.push(i);
  }
  if (!hits.length) {
    throw new Error('No meal on ' + date + ' matches "' + needle + '". The day holds: ' +
      (bullets.length ? bullets.join(' | ') : 'no meals yet') + '.');
  }
  if (hits.length > 1) {
    var which = [], same = true;
    for (var j = 0; j < hits.length; j++) {
      which.push(lines[hits[j]].trim());
      if (lines[hits[j]].trim() !== lines[hits[0]].trim()) same = false;
    }
    if (!same) {
      throw new Error(hits.length + ' meals on ' + date + ' match "' + needle +
        '". Be more specific: ' + which.join(' | ') + '.');
    }
    return { index: hits[hits.length - 1], dupes: hits.length };
  }
  return { index: hits[0], dupes: 0 };
}

/** The fat limit from the Targets tab, as the dashboard reads it; 70 g if
 *  the tab or the key is missing. */
function fatLimit() { return targetNum('fat_ceiling_g', 70); }

/** A number from the Targets tab, as the dashboard reads it; the default if
 *  the tab or the key is missing or not a number. */
function targetNum(key, dflt) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Targets');
  var found = dflt;
  if (sh && sh.getLastRow() >= 2) {
    var vals = sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues();
    // Keys are read the way the dashboard reads them ("Estimate adjust pct"
    // is estimate_adjust_pct), and the LAST row with a key wins, as it does
    // on the page: the two must never read different settings.
    for (var i = 0; i < vals.length; i++) {
      if (targetKey(vals[i][0]) === key && toNum(vals[i][1]) != null) found = toNum(vals[i][1]);
    }
  }
  return found;
}
function targetKey(k) { return String(k).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_'); }

/** How much of the activity burn to count: Targets' activity_factor_pct, 100
 *  when unset. The formula prices workouts and steps from the watch, and over
 *  12 weeks (22 Aug - 15 Nov 2026) his weight said it priced them too high:
 *  the logged deficits predicted 1.3 kg lost and the scale did not move. So
 *  the activity part is scaled to what the scale supports. The BMR is
 *  measured and is left alone, so a day's burn can never fall below it.
 *  Anything outside 10-150 is a typing slip and is ignored. Same rule as
 *  activityFactor() in assets/app.js. */
function activityFactor() {
  var pct = targetNum('activity_factor_pct', 100);
  return pct >= 10 && pct <= 150 ? pct / 100 : 1;
}

/* --- the adjustment for estimated meals --------------------------------
 * Over 31 Aug - 28 Nov 2026 the watch's burn, counted in full, averaged 2,173
 * kcal a day; his weight said 1,984 +/- 29. Either the burn is overstated or
 * the food is under-logged, and the scale cannot say which. Until 30 Nov the
 * gap was taken off the activity (activity_factor_pct, 62%). From then on it
 * is put where it most likely is: on the meals whose numbers are a guess.
 *
 * Every meal line says where its numbers came from:
 *    label     a nutrition label, or made at home from known ingredients
 *    chain     a restaurant chain that publishes its nutrition: a smaller
 *              error (sauces, chilli, portions), so a third of the adjustment
 *    estimate  hawker, restaurant, cafe, bakery, takeaway, cooked by others
 * A line that does not say is an estimate, and so are calories in the day's
 * total that no line accounts for.
 *
 *    EstAdjKcal = estimate_adjust_pct% x (estimate kcal + chain kcal / 3)
 *    the fat it adds = EstAdjKcal / 9   (the hidden calories are cooking oil)
 *    protein and carbs are left as logged
 *    TDEE    = BMR + workouts + steps, counted in full
 *    Deficit = TDEE - (Cal_Eaten + EstAdjKcal)
 *
 * Which method a day is on is written in the day's own row: EstAdjPct holds
 * the percentage it was given. Today's follows estimate_adjust_pct in the
 * Targets tab until midnight, as the BMR follows the scans; a finished day
 * keeps it, so recalibrating never rewrites the past. A day with EstAdjPct
 * blank is on the activity adjustment as before, which is how every day
 * before the switch stays exactly as it was. Leaving estimate_adjust_pct out
 * of the Targets tab keeps the old method for today too.
 *
 * Same rule as mealAdjustment() in assets/app.js. */
var CHAIN_SHARE = 1 / 3;
var MEAL_SOURCES = { label: 'label', chain: 'chain', estimate: 'estimate', est: 'estimate' };

/** The percentage for estimated meals from the Targets tab, or null when it
 *  is not set (or outside 0-50, a typing slip). */
function estimateAdjustPct() {
  return adjPctValue(targetNum('estimate_adjust_pct', null));
}

/** A percentage as typed, made safe; null when it cannot be one.
 *    "15", 15, "15%"  -> 15
 *    0.15             -> 15: a cell formatted as a percentage holds 0.15 for
 *                        "15%", and taking that as 0.15% would add nothing
 *    0                -> 0 (a real setting: nothing added)
 *    anything outside 0-50, or text -> null
 *  The same rule as adjPctValue() in assets/app.js. */
function adjPctValue(v) {
  if (v === '' || v == null) return null;
  var n = typeof v === 'number' ? v : toNum(v);
  if (n == null || isNaN(n)) return null;
  if (n > 0 && n < 1) n = Math.round(n * 1000) / 10;
  return n >= 0 && n <= 50 ? n : null;
}

/** A row made now, for any date, is stamped with the setting in force: a
 *  day with no row before the switch has nothing to keep "as it was", and
 *  left blank it would sit on the old method for good. */
function stampNewRow(sh, row) {
  var pct = estimateAdjustPct();
  if (pct != null) sh.getRange(row, EST_PCT_COL).setValue(pct);
}

/** "Estimate" -> 'estimate'; blank -> null; anything else refuses. */
function mealSource(v) {
  if (v == null || String(v).trim() === '') return null;
  var s = MEAL_SOURCES[String(v).trim().toLowerCase()];
  if (!s) throw new Error('source must be label, chain or estimate (got "' + v + '").');
  return s;
}
function mealSourceParam(p) { return mealSource(p.source != null ? p.source : p.mealsource); }

/** The calories in a day's diary by where they came from. Lines with no
 *  source, and calories in the total that no line accounts for, count as
 *  estimate. */
function mealSplit(notes, cal) {
  var out = { estimate: 0, chain: 0, label: 0 }, lined = 0;
  String(notes == null ? '' : notes).split('\n').forEach(function (l) {
    if (!/^\s*[-•*]\s+/.test(l)) return;
    var m = parseMeal(l);
    if (m.kcal == null) return;
    lined += m.kcal;
    out[m.source || 'estimate'] += m.kcal;
  });
  if (cal != null && cal - lined > 0) out.estimate += cal - lined;
  return out;
}

/** The kcal a day's estimated meals add, at `pct`. */
function mealAdjustKcal(pct, split) {
  return Math.round(pct / 100 * (split.estimate + split.chain * CHAIN_SHARE));
}

/** The adjustment as a read-back row shows it, or null for a day on the old
 *  method: { pct, kcal, fat, eaten, fatTotal }. */
function dayAdjustment(row) {
  var pct = row ? adjPctValue(row.EstAdjPct) : null;
  if (pct == null) return null;
  var kcal = numOrNull(row.EstAdjKcal) || 0, fat = Math.round(kcal / 9 * 10) / 10;
  var cal = numOrNull(row.Cal_Eaten), f = numOrNull(row.Fat_g);
  return { pct: pct, chainPct: Math.round(pct * CHAIN_SHARE * 10) / 10,
           kcal: kcal, fat: fat,
           eaten: cal == null ? null : Math.round(cal + kcal),
           fatTotal: f == null ? null : Math.round((f + fat) * 10) / 10 };
}

/** The day's "what pushed fat over" lines, in every wording Chat has used. */
var FAT_LINE = /^\s*(?:fat\s+(?:over|also)|more\s+fat)\b/i;

/** After a meal comes out or shrinks, a "fat over from ..." line can be left
 *  saying something no longer true. Once the day's fat is known and back
 *  within the limit, it goes. Blank fat is unknown, not under: it stays. On a
 *  day with the adjustment for estimated meals, the fat that counts includes
 *  its share (EstAdjKcal / 9), so run writeDerived() first. */
function clearFatNote(sh, row) {
  var fat = sh.getRange(row, 5).getValue();
  if (fat === '' || fat == null || isNaN(fat)) return null;
  var adj = adjPctValue(sh.getRange(row, EST_PCT_COL).getValue()) != null
    ? (numOrNull(sh.getRange(row, EST_KCAL_COL).getValue()) || 0) / 9 : 0;
  if (Number(fat) + adj > fatLimit()) return null;
  var lines = String(sh.getRange(row, 14).getValue() || '').split('\n');
  var gone = lines.filter(function (l) { return FAT_LINE.test(l); });
  if (!gone.length) return null;
  sh.getRange(row, 14).setValue(lines.filter(function (l) { return !FAT_LINE.test(l); })
    .join('\n').replace(/^\n+|\n+$/g, ''));
  return gone.join(' | ').trim();
}

/** Move one total by `by`, never below zero. Returns the new value. */
function shiftTotal(sh, row, col, by, clamped) {
  var had = sh.getRange(row, col).getValue();
  var base = (had === '' || had == null || isNaN(had)) ? 0 : Number(had);
  var left = Math.round((base + by) * 10) / 10;
  if (left < 0) { clamped.push(headerName(sh, col)); left = 0; }
  sh.getRange(row, col).setValue(left);
  return left;
}

function addScan(p) {
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(20000)) throw new Error('Sheet busy, try again.');
  try {
    var sh = mustGet(BASE);
    var date = resolveDate(p.date);
    var res = upsert(sh, BASE_MAP, 7, date, p);
    sortByDate(sh);
    // A scan logged by hand moves today's BMR straight away, as a synced one does.
    var dsh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(DAILY);
    if (dsh) { ensureDailyHeaders(dsh); writeDerived(dsh, findRow(dsh, todaySGT())); }
    var row = readRow(sh, BASE_MAP, 7, date);
    return {
      ok: true, action: 'scan', date: date,
      created: res.created, updated: !res.created,
      wrote: res.wrote, row: row,
      summary: 'Scan ' + date + ': ' + (row.Weight_kg || '?') + ' kg, ' +
               (row.BodyFat_pct || '?') + '% body fat'
    };
  } finally { lock.releaseLock(); }
}

function getDay(p) {
  var date = resolveDate(p.date);
  var dsh = mustGet(DAILY);
  ensureDailyHeaders(dsh);
  var row = readRow(dsh, DAILY_MAP, DAILY_COLS_N, date);
  if (!row) return { ok: true, action: 'get', date: date, found: false,
                     summary: 'No row logged for ' + date + '.' };
  return { ok: true, action: 'get', date: date, found: true, row: row,
           summary: summarise(row) };
}

/** Remove one row outright. Needed because a mislogged date otherwise can
 *  only be fixed by hand in the sheet. Requires confirm=yes so a
 *  mis-generated link cannot quietly destroy a day. */
function deleteDay(p) {
  if (String(p.confirm || '').toLowerCase() !== 'yes') {
    throw new Error('Refusing to delete without confirm=yes.');
  }
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(20000)) throw new Error('Sheet busy, try again.');
  try {
    var which = String(p.tab || 'daily').toLowerCase();
    var onScans = (which === 'scan' || which === 'scans' || which === 'baselines');
    var onBody = (which === 'body' || which === 'bodylog' || which === 'scale');
    var sh = mustGet(onBody ? BODY_TAB : onScans ? BASE : DAILY);
    var date = resolveDate(p.date);
    var row = findRow(sh, date);
    if (!row) {
      return { ok: true, action: 'delete', date: date, deleted: false,
               summary: 'No row for ' + date + ' in ' + sh.getName() + '. Nothing deleted.' };
    }
    sh.deleteRow(row);
    return { ok: true, action: 'delete', date: date, deleted: true,
             summary: 'Deleted ' + date + ' from ' + sh.getName() + '.' };
  } finally { lock.releaseLock(); }
}

/* ===================================================================== */
/* ACTIVITY SYNC, pushed from the phone
 *
 * Samsung Health (or Health Sync) -> Health Connect -> the "Health Connect
 * Webhook" Android app -> POST <URL>?token=T&action=sync, JSON body.
 *
 * What the app actually sends (checked against its source, Sept 2026):
 *   - Steps and active calories default to a DAILY resolution: one running
 *     total per calendar day, from Health Connect's own aggregate (which
 *     already de-duplicates between apps). Each sync re-sends today as
 *     [midnight, now], so the 10:00 total must REPLACE the 09:00 one, never
 *     be added to it. These records carry no metadata at all.
 *   - Total calories and exercise sessions default to raw records, with
 *     metadata.data_origin but NO record id.
 *   - The very first sync, and a manual "Past 7 days" sync, starts its window
 *     part-way through the oldest day. That day's daily total covers only the
 *     tail of the day, so it is dropped rather than written as if complete.
 *
 * So records are stored in a hidden tab keyed by type, origin and time span,
 * and each day is rebuilt from them. Within one type and origin, overlapping
 * records are resolved newest first: a later running total supersedes an
 * earlier one and the superseded record is deleted. Records that do not
 * overlap (raw intervals, time buckets) are added up.
 *
 * Two apps can both write raw steps into Health Connect, Samsung Health and
 * Health Sync for example. Summing them would double the count, so for each
 * date and type only the ONE origin with the largest total is used.
 *
 * ExerciseCal is calories from records that sit mostly inside an exercise
 * session, pro rata by overlap, so an all-day calorie record is never counted
 * as exercise. ExerciseMin is how long the workouts ran (one app's sessions,
 * overlaps merged), and WorkoutSteps how many of the day's steps fell inside
 * them - measured from a minute-by-minute step stream when one accounts for
 * the day, estimated from workout type and length when not. Together they let
 * the burn add workouts and walking without counting a walk's steps twice.
 *
 * ActiveCal is no longer written. Samsung Health does not share its activity
 * calories with Health Connect at all; what arrives in their place comes from
 * Health Sync and was never them. A value that never arrived stays blank.
 *
 * Names are hs-prefixed: every .gs file in the project shares one scope.
 */
var HS_TAB = 'Activity Sync';
var HS_HEAD = ['Key', 'Type', 'Origin', 'Start', 'End', 'Value', 'Date', 'Received'];
var HS_KEEP_DAYS = 7;          // raw records kept this long, to rebuild recent days
/* A day can be REBUILT from a resend this far back, so a manual "Past 30
 * days" sync fills ExerciseMin and WorkoutSteps into history. The raw records
 * are still pruned to HS_KEEP_DAYS afterwards; a normal hourly sync only ever
 * sends two days, so it never rewrites older ones. */
var HS_REBUILD_DAYS = 35;
/* Steps a minute inside a workout, used only when there is no minute-by-minute
 * step stream to measure them from. Taken from his own watch: long walks ran
 * 92-98 a minute, short ones 61-70, and 84 minutes of gym held 1,074 steps
 * (13 a minute). Health Connect exercise types: 79 walk, 56 run, 37 hike,
 * 0 "other workout" (how Samsung files his gym), 70 strength, 81 weightlifting.
 * Anything unlisted, tennis included, takes the middle value. */
var HS_CADENCE = { 79: 90, 56: 160, 37: 90, 0: 13, 70: 13, 81: 13 };
var HS_CADENCE_DEFAULT = 60;
/* Apps whose activity counts are authoritative, in order. Samsung Health is
 * the count on the phone, so steps and workout calories come from it whenever
 * it has any for that day, whatever Zepp Life, Health Sync or Android's own
 * step counter say. */
var HS_PREFER = ['com.sec.android.app.shealth'];
/* Health Connect exercise types that mean "he went to the gym". A walk (79),
 * a run (56) or a hike (37) is exercise but not a gym day, and the difference
 * is the whole reason the column exists. */
var HS_GYM_TYPES = {
  70: 'strength training', 81: 'weightlifting', 13: 'calisthenics',
  10: 'boot camp', 36: 'high intensity interval training'
};
/* Samsung Health files his gym sessions as type 0, "other workout", and only
 * labels walks properly — 13 Sept was 97 minutes of type 0 on a day the sheet
 * calls Gym. Health Sync sometimes translates the same session to 70, but not
 * always. So an unlabelled workout counts as a gym day when it is long enough
 * to be one; anything shorter stays unclaimed rather than guessed at.
 *
 * Labelling the session in Samsung Health (Weight machine, Strength training)
 * makes this exact, and then none of this guesswork applies. */
var HS_GYM_OTHER_TYPE = 0;
var HS_GYM_OTHER_MINS = 20;

function hsSync(e) {
  var body;
  try { body = JSON.parse((e && e.postData && e.postData.contents) || ''); }
  catch (err) { throw new Error('sync expects the JSON body sent by the Health Connect Webhook app.'); }
  if (!body || typeof body !== 'object') throw new Error('sync expects a JSON object body.');

  // The app's "Test Webhook" button sends made-up data flagged test:true.
  // Confirm the connection works, and write none of it.
  if (body.test === true) {
    return { ok: true, action: 'sync', test: true, received: 0,
             summary: 'Test received. The connection works; test data is not written to the sheet.' };
  }

  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(20000)) throw new Error('Sheet busy, try again.');
  try {
    var incoming = hsRecords(body);
    var raw = hsRawSheet();
    var store = hsLoad(raw);
    var now = new Date().toISOString();
    var touched = {};
    incoming.forEach(function (r) {
      r.received = now;
      store[r.key] = r;
      touched[r.date] = 1;
    });

    // Weigh-ins first, so a morning weigh-in in this same payload already
    // prices today's steps; and an InBody scan first too, so a day row created
    // below already inherits the scan's BMR.
    var scale = hsBody(body);
    var scan = hsInBody(body);

    var rebuildFrom = hsShift(todaySGT(), -HS_REBUILD_DAYS);
    var keepFrom = hsShift(todaySGT(), -HS_KEEP_DAYS);
    var sh = mustGet(DAILY);
    ensureDailyHeaders(sh);
    var days = {};
    Object.keys(touched).sort().forEach(function (date) {
      if (date < rebuildFrom) return;  // older than any resend is meant to reach
      var t = hsRollup(store, date);
      t.superseded.forEach(function (k) { delete store[k]; });
      delete t.superseded;
      var p = {};
      if (t.steps != null) p.steps = t.steps;
      // A stand-in count never lowers what the day already has: a new phone's
      // own counter must not replace the old phone's Samsung total.
      if (t.stepsStandIn) {
        var had = findRow(sh, date), hadSteps = had ? numOrNull(sh.getRange(had, 7).getValue()) : null;
        if (hadSteps != null && hadSteps > t.steps) delete p.steps;
      }
      // ActiveCal is no longer written: Samsung never sends its activity
      // calories, and what Health Sync sends in their place was never them.
      if (t.exerciseCal != null) {
        p.exercisecal = t.exerciseCal;
        p.exercisemin = t.exerciseMin;
        p.workoutsteps = t.workoutSteps;
      }
      // A strength session fills GymDay, but only when nobody has said
      // otherwise: a "No" he or Claude wrote is an answer, not an empty cell.
      var at = findRow(sh, date);
      if (t.gym && (!at || String(sh.getRange(at, 13).getValue() || '').trim() === '')) p.gymday = 'Yes';
      if (!Object.keys(p).length) return;
      var res = upsert(sh, DAILY_MAP, DAILY_COLS_N, date, p);
      if (res.created) {
        var bmr = scanBmrOn(date);
        if (bmr != null) sh.getRange(res.row, 10).setValue(bmr);
        stampNewRow(sh, res.row);
      }
      writeDerived(sh, findRow(sh, date));
      days[date] = t;
    });
    // A scan in this payload moves today's BMR even when nothing else about
    // today arrived with it.
    if (scan) writeDerived(sh, findRow(sh, todaySGT()));
    sortByDate(sh);

    // Keep the raw tab small. Anything older than a few days has already been
    // rolled up into the Daily Log.
    Object.keys(store).forEach(function (k) { if (store[k].date < keepFrom) delete store[k]; });
    hsSave(raw, store);

    var updated = Object.keys(days);
    var weighed = scale ? Object.keys(scale) : [];
    return {
      ok: true, action: 'sync', received: incoming.length,
      stored: Object.keys(store).length, days: days, body: scale, scan: scan,
      // what ELSE the phone sent, so it is obvious which data types are on
      sent: Object.keys(body).filter(function (k) { return Array.isArray(body[k]) && body[k].length; }),
      summary: incoming.length + ' record' + (incoming.length === 1 ? '' : 's') + ' received; ' +
               (updated.length ? 'updated ' + updated.join(', ') : 'no daily totals changed') +
               (weighed.length ? '; weigh-in ' + weighed.join(', ') : '')
    };
  } finally { lock.releaseLock(); }
}

/* --- body measurements: the daily weigh-in ----------------------------- */
/* Weigh-ins are point measurements, not totals, so the rule is ONE reading per
 * day: the first before noon, or with none before noon the last. A second
 * weigh-in never adds to the first, and never displaces a morning one: an
 * evening reading carries the day's food and water.
 *
 * Until 28 Nov 2026 they came from a Mi scale through Zepp Life and Google
 * Fit, and InBody scans were kept OUT of here: a scan was an occasional visit
 * to a gym's machine, not a daily weight. From 5 Dec he weighs on his own
 * InBody H30 and the Mi scale is retired, so the InBody app's readings are
 * the daily weigh-ins. Each lands here as a weigh-in AND in Baselines as a
 * scan, and both keep the day's morning reading.
 *
 * A reading he deleted (deleteScan) is never brought back by a later sync:
 * see the Deleted tab. */
var BODY_TAB = 'Body Log';
var BODY_HEAD = ['Date', 'Weight_kg', 'BodyFat_pct', 'LeanMass_kg', 'BoneMass_kg',
                 'BodyWater_kg', 'BMI', 'Source', 'Measured', 'Device'];
var BODY_MAP = {
  date: [1, false], weightkg: [2, true], bodyfatpct: [3, true], leanmasskg: [4, true],
  bonemasskg: [5, true], bodywaterkg: [6, true], bmi: [7, true],
  source: [8, false], measured: [9, false], device: [10, false]
};
var BODY_FIELD = { weight: 'weightkg', bodyfat: 'bodyfatpct', lean: 'leanmasskg',
                   bone: 'bonemasskg', water: 'bodywaterkg', bmi: 'bmi' };

/** "2026-12-06 7:42 AM", Singapore time: how a reading's moment is written,
 *  in the Body Log's Measured column and in the Deleted tab alike. */
function hsMeasured(ms) {
  return Utilities.formatDate(new Date(ms), 'Asia/Singapore', 'yyyy-MM-dd h:mm a');
}
/** Minutes past midnight in Singapore (no daylight saving, so +8h is exact). */
function hsSgtMinutes(ms) {
  return Math.floor(((ms + 8 * 3600000) % 86400000 + 86400000) % 86400000 / 60000);
}

/* "Morning" is 4 AM to noon. A reading just after midnight is still last
 * night's body: on 21 Nov 2026 one at 1:07 AM was kept over the morning's. */
var MORNING_FROM = 4;
function isMorningHour(h) { return h >= MORNING_FROM && h < 12; }

/** Should a reading taken at `ms` replace the one already kept for its day,
 *  measured at `had` ("2026-12-06 7:42 AM", "7:42 AM", a Date, or blank)?
 *  A morning reading beats an evening one; between two mornings the earlier
 *  wins, between two evenings the later. A kept reading with no time on
 *  record is always replaced. The same reading again (same minute) is
 *  rewritten, which is harmless. */
function readingBeats(ms, had) {
  if (had instanceof Date) had = Utilities.formatDate(had, 'Asia/Singapore', 'h:mm a');
  var m = String(had == null ? '' : had).match(/(\d{1,2}):(\d{2})\s*([AP]M)/i);
  if (!m) return true;
  var hadMin = (+m[1] % 12 + (m[3].toUpperCase() === 'PM' ? 12 : 0)) * 60 + +m[2];
  var mine = hsSgtMinutes(ms), am = isMorningHour(Math.floor(mine / 60)), hadAm = isMorningHour(Math.floor(hadMin / 60));
  if (am !== hadAm) return am;
  return am ? mine <= hadMin : mine >= hadMin;
}

/** The device a reading was taken on, when the app that wrote it says:
 *  "InBody H30". Health Connect carries manufacturer and model, and HC
 *  Webhook passes them on as metadata.device. Blank when it does not say. */
function hsDeviceName(md) {
  var d = md && md.device;
  if (!d) return '';
  var maker = String(d.manufacturer || '').trim(), model = String(d.model || '').trim();
  if (model && maker && model.toLowerCase().indexOf(maker.toLowerCase()) >= 0) return model;
  return (maker + ' ' + model).trim();
}

/** Pick ONE reading per day from records of one kind: the first before noon,
 *  or with none before noon the last. */
function hsMorningFirst(list) {
  var best = {};
  list.forEach(function (r) {
    var k = r.date + '|' + r.type, cur = best[k];
    if (!cur) { best[k] = r; return; }
    var am = isMorningHour(hsSgtHour(r.at)), curAm = isMorningHour(hsSgtHour(cur.at));
    if (am && (!curAm || r.at < cur.at)) best[k] = r;
    else if (!am && !curAm && r.at > cur.at) best[k] = r;
  });
  return best;
}

function hsBody(body) {
  var recs = [];
  function add(type, list, valueOf) {
    (Array.isArray(list) ? list : []).forEach(function (rec) {
      if (!rec || !rec.time) return;
      var at = Date.parse(String(rec.time));
      var value = Number(valueOf(rec));
      if (isNaN(at) || isNaN(value) || !value) return;
      var md = rec.metadata || {};
      recs.push({ type: type, at: at, value: value, date: hsSgtDate(String(rec.time)),
                  origin: String(md.data_origin || md.dataOrigin || 'unknown'), device: hsDeviceName(md) });
    });
  }
  add('weight',  body.weight,          function (r) { return r.kilograms; });
  add('bodyfat', body.body_fat,        function (r) { return r.percentage; });
  add('lean',    body.lean_body_mass,  function (r) { return r.kilograms; });
  add('bone',    body.bone_mass,       function (r) { return r.kilograms; });
  add('water',   body.body_water_mass, function (r) { return r.kilograms; });
  add('bmi',     body.bmi,             function (r) { return r.value; });
  recs = hsDropDeleted(recs);
  if (!recs.length) return null;

  var best = hsMorningFirst(recs);
  var sh = hsBodySheet();
  var byDate = {};
  Object.keys(best).forEach(function (k) {
    var r = best[k];
    (byDate[r.date] = byDate[r.date] || []).push(r);
  });

  var out = {};
  Object.keys(byDate).sort().forEach(function (date) {
    var p = {}, anchor = null, latest = null;
    byDate[date].forEach(function (r) {
      p[BODY_FIELD[r.type]] = Math.round(r.value * 100) / 100;
      if (r.type === 'weight') anchor = r;
      if (!latest || r.at > latest.at) latest = r;
    });
    anchor = anchor || latest;
    // A payload holding only the evening reading must not overwrite the
    // morning one kept from an earlier sync.
    var row = findRow(sh, date);
    // A weigh-in starts its row only with a weight, as a scan does in Baselines.
    if (p.weightkg == null && !row) return;
    if (row && !readingBeats(anchor.at, sh.getRange(row, 9).getValue())) return;
    p.source = anchor.origin;
    p.measured = hsMeasured(anchor.at);
    p.device = anchor.device;
    upsert(sh, BODY_MAP, BODY_HEAD.length, date, p);
    out[date] = p;
  });
  sortByDate(sh);
  return Object.keys(out).length ? out : null;
}

/* --- InBody scans, from the InBody app itself ------------------------- */
/* With "Health Connect linking" on, the InBody app writes each scan into
 * Health Connect: weight, body fat %, and BMR - the last as a POWER, in
 * watts, which is how Health Connect stores a metabolic rate. Those become the
 * scan's row in Baselines, so a scan reaches the plan without anyone typing it,
 * and its BMR applies from its own date: today's row takes it at once, and
 * days already over keep the BMR they had.
 *
 * One scan a day, the same rule as the weigh-ins: the first before noon, or
 * with none before noon the last. With a scale at home he may scan after a
 * meal too, and that one must not replace the morning scan. The time it was
 * taken goes into Notes ("7:42 AM, from the InBody app · InBody H30"), which
 * is how a later sync knows which one it already has.
 *
 * What it cannot carry: skeletal muscle has no Health Connect type at all, so
 * no app can send it. It is never written here and never blanked - a value
 * Chat added stays. Fat mass is not written either: the dashboard derives it
 * from weight x body fat when blank, so a copy could only ever disagree.
 *
 * Only a record whose origin is the InBody app counts. The same scan relayed
 * through Google Fit arrives labelled as Fit, indistinguishable from the Mi
 * scale - so the InBody app's Google Fit link should stay off. */
var INBODY_ORIGIN = 'com.inbody2014.inbody';
var KCAL_PER_DAY_PER_WATT = 86400 / 4184;     // a watt for a day, in kcal: 20.65

function hsInBody(body) {
  var recs = [];
  function take(list, type, valueOf) {
    (Array.isArray(list) ? list : []).forEach(function (rec) {
      if (!rec || !rec.time) return;
      var md = rec.metadata || {};
      if (String(md.data_origin || md.dataOrigin || '') !== INBODY_ORIGIN) return;
      var at = Date.parse(String(rec.time)), v = Number(valueOf(rec));
      if (isNaN(at) || !(v > 0)) return;
      recs.push({ type: type, at: at, value: v, date: hsSgtDate(String(rec.time)), device: hsDeviceName(md) });
    });
  }
  take(body.weight, 'weight', function (r) { return r.kilograms; });
  take(body.body_fat, 'bf', function (r) { return r.percentage; });
  take(body.basal_metabolic_rate, 'bmr', function (r) { return r.watts; });
  recs = hsDropDeleted(recs);
  if (!recs.length) return null;

  var by = {}, best = hsMorningFirst(recs);
  Object.keys(best).forEach(function (k) { var r = best[k]; (by[r.date] = by[r.date] || {})[r.type] = r; });

  var sh = mustGet(BASE), out = {};
  Object.keys(by).sort().forEach(function (date) {
    var d = by[date], p = {};
    if (d.weight) p.weightkg = Math.round(d.weight.value * 10) / 10;
    if (d.bf) p.bodyfatpct = Math.round(d.bf.value * 10) / 10;
    if (d.bmr) p.bmr = Math.round(d.bmr.value * KCAL_PER_DAY_PER_WATT);
    var anchor = d.weight || d.bf || d.bmr;
    var row = findRow(sh, date);
    // A scan starts its row only with a weight. Body fat or BMR arriving on
    // their own - switched on later, or synced separately - fill in a row that
    // already exists rather than creating a half-scan.
    if (!p.weightkg && !row) return;
    // Never let a later reading displace the morning scan already kept.
    var had = row ? String(sh.getRange(row, 7).getValue() || '') : '';
    if (row && !readingBeats(anchor.at, had)) return;
    // The time always goes into Notes, or the next sync cannot tell the morning
    // scan from an evening one. A row the app wrote gets the whole note; a scan
    // Chat typed in keeps its own words, with the time put in front.
    var time = Utilities.formatDate(new Date(anchor.at), 'Asia/Singapore', 'h:mm a');
    if (!row || /from the InBody app/i.test(had)) {
      p.notes = time + ', from the InBody app' + (anchor.device ? ' · ' + anchor.device : '');
    } else {
      var lead = /^\s*\d{1,2}:\d{2}\s*[AP]M/i;
      p.notes = lead.test(had) ? had.replace(lead, time) : time + (had ? ' · ' + had : '');
    }
    upsert(sh, BASE_MAP, 7, date, p);
    out[date] = p;
  });
  sortByDate(sh);
  return Object.keys(out).length ? out : null;
}

function hsBodySheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(BODY_TAB);
  if (!sh) {
    sh = ss.insertSheet(BODY_TAB);
    sh.getRange(1, 1, 1, BODY_HEAD.length).setValues([BODY_HEAD]);
    sh.setFrozenRows(1);
    return sh;
  }
  // The Device column arrived with the InBody H30: add its header in place.
  if (typeof sh.getMaxColumns === 'function' && sh.getMaxColumns() < BODY_HEAD.length) {
    sh.insertColumnsAfter(sh.getMaxColumns(), BODY_HEAD.length - sh.getMaxColumns());
  }
  if (String(sh.getRange(1, BODY_HEAD.length).getValue() || '').trim() === '') {
    sh.getRange(1, BODY_HEAD.length).setValue(BODY_HEAD[BODY_HEAD.length - 1]);
  }
  return sh;
}

/* --- deleting a scan, and keeping it deleted --------------------------- */
/* He deletes a reading he does not trust - a scan taken after a meal - from
 * the Health Report or through Chat. The InBody app only writes at the moment
 * of measuring, but Health Connect keeps the record, and the hourly sync
 * re-sends the last two days: a row deleted from the sheet alone would be
 * back within the hour. So every deletion is also written to the Deleted tab,
 * and the sync skips any reading listed there: by its exact time when known,
 * or every reading of that date when the time is not.
 *
 * To undo one, remove its row from the Deleted tab and run HC Webhook's
 * Manual Sync (Past 7 Days). */
var DELETED_TAB = 'Deleted';
var DELETED_HEAD = ['Date', 'Measured', 'Weight_kg', 'Removed', 'Deleted'];

function deletedSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(DELETED_TAB);
  if (!sh) {
    sh = ss.insertSheet(DELETED_TAB);
    sh.getRange(1, 1, 1, DELETED_HEAD.length).setValues([DELETED_HEAD]);
    if (typeof sh.setFrozenRows === 'function') sh.setFrozenRows(1);
  }
  return sh;
}

/** date -> what was deleted that day: [{ m: Measured stamp, w: weight }].
 *  A stamp keeps out that reading exactly. With no stamp, a weight keeps out
 *  that day's reading of that weight (a scan written before times were
 *  recorded). With neither, the whole day is kept out: only on request. */
function deletedReadings() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(DELETED_TAB), out = {};
  if (!sh || sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues().forEach(function (v) {
    var d = cellDate(v[0]);
    if (!d) return;
    var m = v[1] instanceof Date ? hsMeasured(v[1].getTime()) : String(v[1] || '').trim();
    (out[d] = out[d] || []).push({ m: m, w: numOrNull(v[2]) });
  });
  return out;
}
/** Is this weight reading one he deleted? */
function isDeleted(gone, date, measured, kg) {
  var list = gone[date];
  return !!list && list.some(function (x) {
    if (x.m) return x.m === measured;
    if (x.w != null) return kg != null && Math.abs(kg - x.w) < 0.05;
    return true;
  });
}
/** Drop deleted readings, and with each one every record taken in the same
 *  minute: the body fat and BMR of a deleted scan go with its weight. */
function hsDropDeleted(recs) {
  var gone = deletedReadings(), blocked = {};
  if (!Object.keys(gone).length) return recs;
  recs.forEach(function (r) {
    var m = hsMeasured(r.at);
    if (isDeleted(gone, r.date, m, r.type === 'weight' ? r.value : null) &&
        (r.type === 'weight' || gone[r.date].some(function (x) { return x.m === m || (!x.m && x.w == null); }))) {
      blocked[r.date + '|' + m] = true;
    }
  });
  return recs.filter(function (r) { return !blocked[r.date + '|' + hsMeasured(r.at)]; });
}

/** action=deletescan&date=YYYY-MM-DD&confirm=yes
 *  Removes that day's scan from Baselines and its weigh-in from the Body Log
 *  (an InBody one only: a Mi scale weigh-in is history and stays), and
 *  records the deletion so no sync brings it back: by the reading's time, or,
 *  for a scan written before times were recorded, by its weight.
 *
 *  Nothing left to delete is a no-op: a second tap, a second phone or a Chat
 *  retry must not start keeping readings out. To keep out a whole day whose
 *  reading was deleted by hand from the sheet, add allday=yes. */
function deleteScan(p) {
  if (String(p.confirm || '').toLowerCase() !== 'yes') {
    throw new Error('Refusing to delete a scan without confirm=yes.');
  }
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(20000)) throw new Error('Sheet busy, try again.');
  try {
    var date = resolveDate(p.date);
    var base = mustGet(BASE), body = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(BODY_TAB);
    var stamps = [], weight = null, removed = [];
    var r = findRow(base, date);
    if (r) {
      var v = base.getRange(r, 1, 1, 7).getValues()[0];
      weight = numOrNull(v[1]);
      var t = String(v[6] || '').match(/(\d{1,2}:\d{2})\s*([AP]M)/i);
      if (t) stamps.push(date + ' ' + t[1] + ' ' + t[2].toUpperCase());
      base.deleteRow(r);
      removed.push('scan');
    }
    if (body) {
      var b = findRow(body, date);
      if (b) {
        var bv = body.getRange(b, 1, 1, 9).getValues()[0];
        if (String(bv[7] || '') === INBODY_ORIGIN) {
          var bm = bv[8] instanceof Date ? hsMeasured(bv[8].getTime()) : String(bv[8] || '').trim();
          if (bm && stamps.indexOf(bm) < 0) stamps.push(bm);
          if (weight == null) weight = numOrNull(bv[1]);
          body.deleteRow(b);
          removed.push('weigh-in');
        }
      }
    }
    var allDay = String(p.allday || '').toLowerCase() === 'yes';
    // What to keep out: the reading's time; with no time on record, its
    // weight; the whole day only when asked; with nothing deleted, nothing.
    var marks = allDay ? [{ m: '', w: '' }]
      : stamps.length ? stamps.map(function (m) { return { m: m, w: weight == null ? '' : weight }; })
      : removed.length && weight != null ? [{ m: '', w: weight }]
      : [];
    if (marks.length) {
      var del = deletedSheet(), when = nowSGT();
      marks.forEach(function (x) {
        del.getRange(Math.max(del.getLastRow() + 1, 2), 1, 1, DELETED_HEAD.length)
          .setValues([[date, x.m, x.w, removed.length ? removed.join(' + ') : 'nothing in the sheet', when]]);
      });
    }
    // Today's BMR follows the latest scan on or before it, whichever day's
    // scan went, so today's row is worked out again.
    var dsh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(DAILY);
    if (dsh && date <= todaySGT()) { ensureDailyHeaders(dsh); writeDerived(dsh, findRow(dsh, todaySGT())); }
    _cleanWeights = null;
    var said = removed.length
      ? 'Deleted the ' + date + ' ' + removed.join(' and ') + (weight == null ? '' : ' (' + weight + ' kg)')
      : 'Nothing on ' + date + ' to delete';
    var kept = !marks.length ? '' : allDay ? ' No reading from that day will be imported again.'
      : marks[0].m ? ' That reading will not be imported again.'
      : ' A reading of ' + weight + ' kg that day will not be imported again.';
    return {
      ok: true, action: 'deletescan', date: date, removed: removed, kept_out: marks,
      summary: said + '.' + kept
    };
  } finally { lock.releaseLock(); }
}


/** Flatten the webhook payload into one list of records. */
function hsRecords(body) {
  var out = [];
  function add(type, list, valueOf) {
    (Array.isArray(list) ? list : []).forEach(function (rec) {
      if (!rec || !rec.start_time) return;
      var md = rec.metadata || {};
      // Daily totals and time buckets come with no metadata: they are
      // Health Connect aggregates, not one app's records.
      var origin = String(md.data_origin || md.dataOrigin || 'aggregate');
      var start = String(rec.start_time);
      var end = String(rec.end_time || rec.start_time);
      var a = Date.parse(start), b = Date.parse(end);
      if (isNaN(a) || isNaN(b)) return;
      var value = Number(valueOf(rec));
      if (isNaN(value)) return;
      if (!rec.metadata && type !== 'exercise' && hsClippedDay(a, b)) return;
      out.push({
        key: type + '|' + origin + '|' + (md.id ? String(md.id) : start + '|' + end),
        type: type, origin: origin, start: start, end: end, value: value,
        date: hsSgtDate(start)
      });
    });
  }
  add('steps', body.steps, function (r) { return r.count; });
  add('active', body.active_calories, function (r) { return r.calories; });
  add('total', body.total_calories, function (r) { return r.calories; });
  // Value is unused for a session, so it carries the Health Connect
  // exercise type instead: 70 is strength training, 79 a walk.
  add('exercise', body.exercise || body.exercise_sessions || body.exercises,
      function (r) { var t = Number(r.type); return isNaN(t) ? 0 : t; });
  return out;
}

/** A daily total cut short by the start of the app's lookback window: it ends
 *  at a Singapore midnight but starts part-way through that day, at the exact
 *  instant the window opened (never on a whole minute). Writing it would put
 *  the last few hours of steps into the sheet as if they were the whole day. */
function hsClippedDay(a, b) {
  var DAY = 86400000, SGT = 8 * 3600000;
  var endsAtMidnight = (b + SGT) % DAY === 0;
  var startsAtMidnight = (a + SGT) % DAY === 0;
  return endsAtMidnight && !startsAtMidnight && a % 60000 !== 0;
}

/** One day's totals from every stored record for that date. Also returns the
 *  keys of records a newer overlapping record has superseded, for deletion. */
function hsRollup(store, date) {
  var all = Object.keys(store).map(function (k) { return store[k]; })
    .filter(function (r) { return r.date === date; });

  // Within one type and origin, some overlapping records are versions of the
  // same thing, such as today's running total at 09:00 and again at 10:00.
  // Keep the newest; on a tie, the one covering more time, then the later end.
  // For aggregates (no origin) any overlap means a newer version. One app's
  // own records can overlap legitimately, a day's calorie total and a
  // workout's inside it, so there only a record re-sent from the SAME start
  // with a later end counts as a newer version.
  var groups = {}, recs = [], superseded = [];
  all.forEach(function (r) {
    var g = r.type + '|' + r.origin;
    (groups[g] = groups[g] || []).push({ r: r, a: Date.parse(r.start), b: Date.parse(r.end) });
  });
  Object.keys(groups).forEach(function (g) {
    var accepted = [];
    groups[g].sort(function (x, y) {
      if (x.r.received !== y.r.received) return x.r.received < y.r.received ? 1 : -1;
      if (x.b - x.a !== y.b - y.a) return (y.b - y.a) - (x.b - x.a);
      if (x.b !== y.b) return y.b - x.b;
      return y.r.value - x.r.value;
    }).forEach(function (x) {
      var clash = accepted.some(function (y) {
        var overlap = x.a < y.b && y.a < x.b;
        return x.r.origin === 'aggregate' ? overlap : overlap && x.a === y.a;
      });
      if (clash) { superseded.push(x.r.key); return; }
      accepted.push(x);
      recs.push(x.r);
    });
  });

  var sessionRecs = recs.filter(function (r) { return r.type === 'exercise'; });
  // Timing comes from ONE app's sessions: Samsung and Health Sync both write
  // the same workout, and taking both would double its minutes. Gym detection,
  // below, still reads every copy, because Health Sync sometimes labels as
  // strength training a session Samsung left as "other workout".
  var workouts = hsWorkouts(sessionRecs);
  var sessions = workouts.map(function (w) { return [w.a, w.b]; });
  // A strength session says it was a gym day without anyone being asked; so
  // does a long unlabelled one, which is how Samsung files them.
  var gym = null;
  sessionRecs.forEach(function (r) {
    if (gym) return;
    if (HS_GYM_TYPES[r.value]) { gym = HS_GYM_TYPES[r.value]; return; }
    var mins = (Date.parse(r.end) - Date.parse(r.start)) / 60000;
    if (r.value === HS_GYM_OTHER_TYPE && mins >= HS_GYM_OTHER_MINS) gym = 'workout';
  });

  // Share of a record's time span inside an exercise session. A record that is
  // mostly outside every session (an all-day total, a walk) counts for nothing.
  function sessionShare(r) {
    var a = Date.parse(r.start), b = Date.parse(r.end);
    if (!(b > a)) return 0;
    var covered = 0;
    sessions.forEach(function (w) { covered += Math.max(0, Math.min(b, w[1]) - Math.max(a, w[0])); });
    var share = Math.min(1, covered / (b - a));
    return share >= 0.5 ? share : 0;
  }

  // Total per origin, then ONE origin: never the sum, or two apps' copies of
  // the same walk would be added together.
  //
  // Samsung Health wins outright when it has anything for the day, because it
  // is the count on his phone and the one he checks against. Only when it is
  // silent does the largest of the others stand in — that is a de-duplication
  // rule, not a "pick the flattering number" rule.
  function best(type, weight) {
    var sums = {};
    recs.forEach(function (r) {
      if (r.type !== type) return;
      var w = weight ? weight(r) : 1;
      if (!w) return;
      sums[r.origin] = (sums[r.origin] || 0) + r.value * w;
    });
    for (var i = 0; i < HS_PREFER.length; i++) {
      var p = HS_PREFER[i];
      if (sums[p] > 0) return { value: Math.round(sums[p]), origin: p, preferred: true };
    }
    var top = null;
    Object.keys(sums).forEach(function (o) {
      if (!top || sums[o] > top.value) top = { value: sums[o], origin: o };
    });
    return top ? { value: Math.round(top.value), origin: top.origin } : null;
  }

  // With Samsung silent, another app's own step records stand in only if they
  // began before noon. On 24 Dec 2026 a new phone's counter started at 9:17 PM
  // and its 191 steps were written as the whole day. Unknown is left alone.
  var firstStep = {};
  recs.forEach(function (r) {
    var a = Date.parse(r.start);
    if (r.type === 'steps' && !(firstStep[r.origin] <= a)) firstStep[r.origin] = a;
  });
  var steps = best('steps', function (r) {
    return r.origin === 'aggregate' || HS_PREFER.indexOf(r.origin) >= 0 || hsSgtHour(firstStep[r.origin]) < 12 ? 1 : 0;
  });
  // Samsung Health maps a workout's calories to total-calorie records spanning
  // the session. Active-calorie records inside sessions are the fallback.
  // With no sessions at all, a workout-shaped calorie record stands in.
  var exercise = sessions.length
    ? (best('total', sessionShare) || best('active', sessionShare))
    : hsWorkoutFallback(recs);
  // With no session at all, the fallback's own calorie records are the
  // workout's time windows.
  if (!sessions.length && exercise && exercise.windows) workouts = exercise.windows;

  // How long the workouts ran, and how many of the day's steps fell inside
  // them: those steps are already in the workout's calories, so the burn
  // must not count them again. Measured from a minute-by-minute step stream
  // when there is one that accounts for the day; otherwise estimated from
  // each workout's type and length.
  var exMin = null, wSteps = null, measured = false;
  if (exercise) {
    exMin = workouts.reduce(function (sum, w) { return sum + (w.b - w.a); }, 0) / 60000;
    var dayTotal = steps ? steps.value : 0;
    var fine = hsMinuteSteps(recs, dayTotal), inside = 0;
    if (fine) {
      measured = true;
      fine.forEach(function (r) {
        var a = Date.parse(r.start), b = Date.parse(r.end);
        workouts.forEach(function (w) {
          if (b > a) inside += r.value * Math.max(0, Math.min(b, w.b) - Math.max(a, w.a)) / (b - a);
          else if (a >= w.a && a < w.b) inside += r.value;
        });
      });
    } else {
      workouts.forEach(function (w) { inside += hsCadence(w.type) * (w.b - w.a) / 60000; });
    }
    // with the day's steps unknown there is nothing to cap it by; the burn
    // caps it at the day's steps itself
    wSteps = Math.round(steps ? Math.min(dayTotal, inside) : inside);
  }

  return {
    superseded: superseded,
    gym: gym,
    steps: steps ? steps.value : null,
    stepsStandIn: !!steps && steps.origin !== 'aggregate' && HS_PREFER.indexOf(steps.origin) < 0,
    exerciseCal: exercise ? exercise.value : null,
    exerciseMin: exMin == null ? null : Math.round(exMin),
    workoutSteps: wSteps,
    workoutStepsMeasured: measured,
    sessions: workouts.length,
    exerciseInferred: !!(exercise && exercise.inferred),
    origins: {
      steps: steps ? steps.origin : null,
      exerciseCal: exercise ? exercise.origin : null
    }
  };
}

/** The day's workouts as time windows, from ONE app: Samsung Health when it
 *  has any, otherwise whichever app recorded the most workout time. Windows
 *  that overlap inside that app are merged, each keeping its first type. */
function hsWorkouts(sessionRecs) {
  var by = {};
  sessionRecs.forEach(function (r) {
    var a = Date.parse(r.start), b = Date.parse(r.end);
    if (!(b > a)) return;
    (by[r.origin] = by[r.origin] || []).push({ a: a, b: b, type: r.value });
  });
  var pick = null;
  for (var i = 0; i < HS_PREFER.length; i++) if (by[HS_PREFER[i]]) { pick = HS_PREFER[i]; break; }
  if (!pick) {
    var most = -1;
    Object.keys(by).forEach(function (o) {
      var t = by[o].reduce(function (sum, w) { return sum + (w.b - w.a); }, 0);
      if (t > most) { most = t; pick = o; }
    });
  }
  if (!pick) return [];
  var out = [];
  by[pick].sort(function (x, y) { return x.a - y.a; }).forEach(function (w) {
    var last = out[out.length - 1];
    if (last && w.a < last.b) { last.b = Math.max(last.b, w.b); return; }
    out.push({ a: w.a, b: w.b, type: w.type });
  });
  return out;
}

/** A step stream fine enough to see where the steps fell: one app's records
 *  of 15 minutes or less that together account for the day's total (95% to
 *  105%). Health Sync's per-minute copy of the watch count qualifies; the
 *  phone's own counter falls short and is never used. Samsung's own record
 *  spans the whole day, so it can never qualify. */
function hsMinuteSteps(recs, dayTotal) {
  if (!(dayTotal > 0)) return null;
  var by = {};
  recs.forEach(function (r) {
    if (r.type !== 'steps' || r.origin === 'aggregate') return;
    if ((Date.parse(r.end) - Date.parse(r.start)) / 60000 > 15) return;
    (by[r.origin] = by[r.origin] || []).push(r);
  });
  var best = null, gap = Infinity;
  Object.keys(by).forEach(function (o) {
    var ratio = by[o].reduce(function (sum, r) { return sum + r.value; }, 0) / dayTotal;
    if (ratio < 0.95 || ratio > 1.05) return;
    if (Math.abs(1 - ratio) < gap) { gap = Math.abs(1 - ratio); best = by[o]; }
  });
  return best;
}

function hsCadence(type) {
  return HS_CADENCE[type] != null ? HS_CADENCE[type] : HS_CADENCE_DEFAULT;
}

/** No exercise session arrived, but Samsung Health writes one total-calorie
 *  record per workout: a bounded span of 10 minutes to 4 hours, one or two a
 *  day. Those are the workout, so they fill ExerciseCal.
 *
 *  The guard is the record COUNT per origin. An app that streams calories in
 *  hourly chunks would otherwise have its whole day counted as exercise, so
 *  more than three qualifying records means it is a stream, not workouts, and
 *  nothing is inferred. Records this rule cannot read stay blank rather than
 *  becoming a guess. */
function hsWorkoutFallback(recs) {
  var byOrigin = {};
  recs.forEach(function (r) {
    if (r.type !== 'total') return;
    var mins = (Date.parse(r.end) - Date.parse(r.start)) / 60000;
    if (!(mins >= 10 && mins <= 240)) return;
    (byOrigin[r.origin] = byOrigin[r.origin] || []).push(r);
  });
  var top = null;
  Object.keys(byOrigin).forEach(function (o) {
    if (byOrigin[o].length > 3) return;
    var sum = byOrigin[o].reduce(function (s, r) { return s + r.value; }, 0);
    if (!top || sum > top.value) {
      top = { value: Math.round(sum), origin: o, inferred: true,
              windows: byOrigin[o].map(function (r) {
                return { a: Date.parse(r.start), b: Date.parse(r.end), type: null };
              }) };
    }
  });
  return top;
}

/** Hour of the day in Singapore for an instant in ms. Arithmetic, not a
 *  formatter: Singapore has no daylight saving, so +8h is exact. */
function hsSgtHour(ms) {
  return Math.floor(((ms + 8 * 3600000) % 86400000 + 86400000) % 86400000 / 3600000);
}

function hsSgtDate(iso) {
  return Utilities.formatDate(new Date(iso), 'Asia/Singapore', 'yyyy-MM-dd');
}

function hsShift(ymd, n) {
  var p = String(ymd).split('-');
  return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n)).toISOString().slice(0, 10);
}

function hsRawSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(HS_TAB);
  if (!sh) {
    sh = ss.insertSheet(HS_TAB);
    sh.getRange(1, 1, 1, HS_HEAD.length).setValues([HS_HEAD]);
    try { sh.hideSheet(); } catch (ignore) {}
  }
  return sh;
}

function hsLoad(sh) {
  var store = {};
  var n = sh.getLastRow() - 1;
  if (n < 1) return store;
  sh.getRange(2, 1, n, HS_HEAD.length).getValues().forEach(function (v) {
    if (!v[0]) return;
    store[String(v[0])] = {
      key: String(v[0]), type: String(v[1]), origin: String(v[2]),
      start: String(v[3]), end: String(v[4]), value: Number(v[5]),
      date: cellDate(v[6]), received: String(v[7])
    };
  });
  return store;
}

function hsSave(sh, store) {
  var old = sh.getLastRow() - 1;
  if (old > 0) sh.getRange(2, 1, old, HS_HEAD.length).clearContent();
  var rows = Object.keys(store).sort().map(function (k) {
    var r = store[k];
    return [r.key, r.type, r.origin, r.start, r.end, r.value, r.date, r.received];
  });
  if (!rows.length) return;
  if (sh.getMaxRows() < rows.length + 1) sh.insertRowsAfter(sh.getMaxRows(), rows.length + 1 - sh.getMaxRows());
  // Plain text, so Sheets never turns ISO timestamps or dates into something else.
  sh.getRange(2, 1, rows.length, HS_HEAD.length).setNumberFormat('@').setValues(rows);
}

/* ===================================================================== */

/** Write only the fields actually supplied. Absent leaves the cell alone;
 *  an empty string clears it; 0 writes a real zero. */
function upsert(sh, map, nCols, date, p) {
  // Check every number first, so a refusal leaves the sheet as it was.
  for (var k in p) {
    if (map[k] && map[k][1] && p[k] != null && String(p[k]).trim() !== '' && toNum(p[k]) == null) {
      throw new Error('"' + k + '" must be a number (got "' + p[k] + '"). Nothing was written.');
    }
  }
  var row = findRow(sh, date);
  var created = false;
  if (!row) {
    row = Math.max(sh.getLastRow() + 1, 2);
    if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 1);
    sh.getRange(row, 1).setValue(date);
    created = true;
  }

  var wrote = {};
  var seen = {};
  for (var key in p) {
    if (key === 'token' || key === 'action' || key === 'format' || key === 'date') continue;
    var spec = map[key];
    if (!spec) continue;
    var col = spec[0];
    if (seen[col]) continue;          // first alias wins
    seen[col] = 1;

    var v = p[key];
    var val;
    if (v == null || String(v).trim() === '') {
      val = '';                       // explicit clear
    } else if (spec[1]) {
      val = toNum(v);
      if (val == null) throw new Error('"' + key + '" must be a number (got "' + v + '").');
    } else {
      val = String(v).trim();
    }
    if (col <= nCols) {
      sh.getRange(row, col).setValue(val);
      wrote[headerName(sh, col)] = val === '' ? null : val;
    }
  }
  return { row: row, created: created, wrote: wrote };
}

/** Compute TDEE and Deficit into columns 11 and 12 for this row.
 *  Cleared rather than left stale when the inputs are not there.
 *
 *  Today's BMR follows the scans until midnight. A row is usually created
 *  just after midnight by the first sync, so a scan that morning would
 *  otherwise miss its own day (17 Oct 2026 kept 1,709 after a 1,685 scan),
 *  and a stale BMR sent with a meal would stand. Once the day is over its BMR
 *  is frozen: a later scan never rewrites a finished day. Same rule as
 *  buildDays() in assets/app.js.
 *
 *  EstAdjPct behaves the same way: today's follows estimate_adjust_pct in
 *  the Targets tab, a finished day keeps what it had, and a day that never
 *  had one stays on the activity adjustment. EstAdjKcal is derived, like
 *  TDEE. See "the adjustment for estimated meals". */
function writeDerived(sh, row) {
  if (!row) return;
  var v = sh.getRange(row, 1, 1, DAILY_COLS_N).getValues()[0];
  var cal = v[2], bmr = v[9], pct = adjPctValue(v[EST_PCT_COL - 1]);
  var haveNum = function (x) { return x !== '' && x != null && !isNaN(x); };
  var date = cellDate(v[0]);
  if (date && date === todaySGT()) {
    var scanned = scanBmrOn(date);
    if (haveNum(scanned) && Number(scanned) !== Number(bmr)) {
      sh.getRange(row, 10).setValue(scanned);
      bmr = scanned;
    }
    var want = estimateAdjustPct();
    if (want !== pct) {
      sh.getRange(row, EST_PCT_COL).setValue(want == null ? '' : want);
      pct = want;
    }
  }
  var adj = pct != null && haveNum(cal) ? mealAdjustKcal(pct, mealSplit(v[13], Number(cal))) : null;
  sh.getRange(row, EST_KCAL_COL).setValue(adj == null ? '' : adj);
  if (!haveNum(bmr)) { sh.getRange(row, 11, 1, 2).setValue(''); return; }
  var a = dayActivity(Number(bmr), numOrNull(v[6]), numOrNull(v[8]), numOrNull(v[14]),
                      numOrNull(v[15]), stepWeight(cellDate(v[0])));
  // on the adjustment for estimated meals the activity counts in full
  var tdee = Math.round(Number(bmr) + a.total * (pct != null ? 1 : activityFactor()));
  sh.getRange(row, 11).setValue(tdee);
  sh.getRange(row, 12).setValue(haveNum(cal) ? tdee - Number(cal) - (adj || 0) : '');
}

var STEP_KCAL_PER_KG = 0.0004;
/* Only for days recorded before workout minutes were: a gross workout figure
 * less roughly the resting burn inside it. With the minutes known, the exact
 * resting burn is taken off instead. */
var LEGACY_EXERCISE_FACTOR = 0.7;

/** The day's activity above resting, in kcal:
 *
 *    workouts  Samsung's workout calories, less the resting burn for the
 *              workouts' actual duration (BMR / 1440 per minute) - those
 *              minutes are already paid for by the BMR
 *    steps     the steps taken OUTSIDE workouts x 0.0004 x body weight; the
 *              steps inside a workout are already inside its calories
 *
 *  They are ADDED: 10,000 steps and a gym session are two activities. On a
 *  day with no workout every step counts. A day logged before minutes were
 *  recorded keeps the old rule, the larger of workout x 0.7 and all steps,
 *  rather than being reinterpreted with guesses.
 *
 *  Keep this in step with dayActivity() in assets/app.js: the dashboard
 *  recomputes from source and the two must agree to the calorie. */
function dayActivity(bmr, steps, exCal, exMin, workoutSteps, weight) {
  var perStep = STEP_KCAL_PER_KG * (weight || 75);
  steps = steps || 0;
  exCal = exCal || 0;
  if (exCal > 0 && !(exMin > 0)) {
    var w = exCal * LEGACY_EXERCISE_FACTOR, st = steps * perStep;
    return { total: Math.max(w, st), workouts: w >= st ? w : 0, steps: w >= st ? 0 : st,
             outsideSteps: w >= st ? 0 : steps, legacy: true };
  }
  var net = exCal > 0 ? Math.max(0, exCal - (bmr / 1440) * exMin) : 0;
  var inside = exCal > 0 ? (workoutSteps != null ? workoutSteps : HS_CADENCE_DEFAULT * exMin) : 0;
  var outside = Math.max(0, steps - Math.min(steps, inside));
  return { total: net + outside * perStep, workouts: net, steps: outside * perStep,
           outsideSteps: outside, legacy: false };
}

/** Weight to price a step with, as of a date: the latest MORNING weigh-in on
 *  or before it that sits within 1 kg of its neighbours. An evening reading
 *  carries the day's food and water; one far from its neighbours is usually
 *  someone else on the scale (19 Sept read 1.8 kg low, 20 Sept 1.9 kg high).
 *  No usable weigh-in: the newest InBody weight, then 75. */
function stepWeight(date) {
  var ws = cleanMorningWeights(), best = null;
  for (var i = 0; i < ws.length; i++) if (!date || ws[i].date <= date) best = ws[i].kg;
  return best || latestScanWeight() || 75;
}

var _cleanWeights = null;          // read once per request
function cleanMorningWeights() {
  if (_cleanWeights) return _cleanWeights;
  var out = [];
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(BODY_TAB);
  if (sh && sh.getLastRow() >= 2) {
    var list = [];
    // Nine columns, not BODY_HEAD.length: an older sheet has no Device column
    // until the next weigh-in arrives, and reading past its edge would throw
    // in every meal log that prices steps.
    sh.getRange(2, 1, sh.getLastRow() - 1, 9).getValues().forEach(function (v) {
      var d = cellDate(v[0]), kg = Number(v[1]);
      if (d && kg > 0) list.push({ date: d, kg: kg, am: isMorning(v[8]), src: String(v[7] || '') });
    });
    // Judged against other MORNING readings only: an evening reading is the
    // wrong yardstick, and one could otherwise reject a good morning one. And
    // against the SAME scale's readings: the Mi scale and the InBody H30 read
    // a few hundred grams apart, and the switch from one to the other must
    // not look like an outlier.
    var am = list.filter(function (x) { return x.am; })
      .sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : 0; });
    var bySrc = {};
    // grouped as InBody or the scale before it, as scaleKey() in assets/app.js
    am.forEach(function (x) { var k = x.src === INBODY_ORIGIN ? 'inbody' : 'other'; (bySrc[k] = bySrc[k] || []).push(x); });
    Object.keys(bySrc).forEach(function (s) {
      var same = bySrc[s];
      same.forEach(function (x, i) {
        var near = same.slice(Math.max(0, i - 3), i).concat(same.slice(i + 1, i + 4))
          .map(function (y) { return y.kg; }).sort(function (a, b) { return a - b; });
        var med = near.length ? near[Math.floor(near.length / 2)] : x.kg;
        if (Math.abs(x.kg - med) <= 1.0) out.push({ date: x.date, kg: x.kg });
      });
    });
    out.sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : 0; });
  }
  _cleanWeights = out;
  return out;
}

/** The Body Log's Measured cell, as text ("2026-09-24 8:19 AM") or as a date
 *  if Sheets has converted it: was it morning (4 AM to noon) in Singapore? */
function isMorning(v) {
  if (v instanceof Date) return isMorningHour(hsSgtHour(v.getTime()));
  var m = String(v || '').match(/(\d{1,2}):\d{2}\s*(AM|PM)/i);
  return !!m && m[2].toUpperCase() === 'AM' && isMorningHour(+m[1] % 12);
}

function numOrNull(x) {
  return (x === '' || x == null || isNaN(x)) ? null : Number(x);
}

/** Weight from the newest scan that has one: the step fallback. */
function latestScanWeight() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(BASE);
  if (!sh || sh.getLastRow() < 2) return null;
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues();
  var best = null, bestDate = '';
  for (var i = 0; i < vals.length; i++) {
    var d = cellDate(vals[i][0]), kg = vals[i][1];
    if (d && kg !== '' && kg != null && !isNaN(kg) && d >= bestDate) { bestDate = d; best = Number(kg); }
  }
  return best;
}

function findRow(sh, date) {
  if (sh.getLastRow() < 2) return null;
  var col = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < col.length; i++) {
    if (cellDate(col[i][0]) === date) return i + 2;
  }
  return null;
}

function readRow(sh, map, nCols, date) {
  var r = findRow(sh, date);
  if (!r) return null;
  var vals = sh.getRange(r, 1, 1, nCols).getValues()[0];
  var out = {};
  for (var c = 1; c <= nCols; c++) {
    var v = vals[c - 1];
    out[headerName(sh, c)] = (v === '' || v == null) ? null
                           : (c === 1 ? cellDate(v) : v);
  }
  return out;
}

function headerName(sh, col) {
  return String(sh.getRange(1, col).getValue()).trim() || ('col' + col);
}

/** Keep the sheet readable: rows in date order, blanks pushed to the bottom. */
function sortByDate(sh) {
  var n = sh.getLastRow() - 1;
  if (n > 1) sh.getRange(2, 1, n, sh.getLastColumn()).sort({ column: 1, ascending: true });
}

function mustGet(name) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) throw new Error('Tab "' + name + '" not found. Run setUpNutriBoii first.');
  return sh;
}

function resolveDate(v) {
  if (v == null || String(v).trim() === '') return todaySGT();
  var s = String(v).trim();
  if (/^today$/i.test(s)) return todaySGT();
  if (/^yesterday$/i.test(s)) {
    var d = new Date(); d.setDate(d.getDate() - 1);
    return Utilities.formatDate(d, 'Asia/Singapore', 'yyyy-MM-dd');
  }
  var m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) throw new Error('date must be YYYY-MM-DD (got "' + s + '").');
  return m[1] + '-' + pad2(m[2]) + '-' + pad2(m[3]);
}
function todaySGT() { return Utilities.formatDate(new Date(), 'Asia/Singapore', 'yyyy-MM-dd'); }
function nowSGT() { return Utilities.formatDate(new Date(), 'Asia/Singapore', "yyyy-MM-dd h:mm a 'SGT'"); }
function pad2(n) { n = String(n); return n.length < 2 ? '0' + n : n; }

function cellDate(v) {
  if (v === '' || v == null) return '';
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Singapore', 'yyyy-MM-dd');
  return String(v).trim().slice(0, 10);
}

function toNum(v) {
  var s = String(v).trim().replace(/,/g, '').replace(/[^0-9.\-+]/g, '');
  if (s === '' || s === '-' || s === '+' || s === '.') return null;
  var n = parseFloat(s);
  return isNaN(n) ? null : n;
}

function canonDayType(v) {
  var s = String(v).trim().toLowerCase();
  for (var i = 0; i < DAY_TYPES.length; i++) {
    if (DAY_TYPES[i].toLowerCase() === s) return DAY_TYPES[i];
  }
  return null;
}

/** The BMR a date had: from the latest scan on or before it, never a later
 *  one (the newest scan overall gave late-August days September's BMR). A
 *  date older than every scan takes the oldest. No scan with a BMR: null. */
function scanBmrOn(date) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(BASE);
  if (!sh || sh.getLastRow() < 2) return null;
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues();
  var best = null, bestDate = '', first = null, firstDate = '';
  for (var i = 0; i < vals.length; i++) {
    var d = cellDate(vals[i][0]);
    var b = vals[i][5];
    if (!d || b === '' || b == null || isNaN(b)) continue;
    if (d <= date && d >= bestDate) { bestDate = d; best = b; }
    if (!firstDate || d < firstDate) { firstDate = d; first = b; }
  }
  return best != null ? best : first;
}

/** Recompute TDEE and deficit for the reply, with the same arithmetic that
 *  wrote the row, so the two can never disagree. */
function summarise(row) {
  if (!row) return '';
  var cal = row.Cal_Eaten != null ? row.Cal_Eaten : row.Calories;
  var bmr = row.BMR, adj = dayAdjustment(row);
  var bits = [];
  if (cal == null) bits.push('no intake logged');
  else if (adj && adj.kcal) {
    bits.push(cal + ' kcal logged + ' + adj.kcal + ' for estimated meals (' + adj.pct + '%, chains ' +
              adj.chainPct + '%) = ' + adj.eaten + ' kcal eaten');
  } else bits.push(cal + ' kcal');
  if (bmr != null) {
    var a = dayActivity(Number(bmr), numOrNull(row.Steps), numOrNull(row.ExerciseCal),
                        numOrNull(row.ExerciseMin), numOrNull(row.WorkoutSteps), stepWeight(row.Date));
    var tdee = Math.round(Number(bmr) + a.total * (adj ? 1 : activityFactor()));
    bits.push('burn ' + tdee);
    if (cal != null) {
      var def = tdee - cal - (adj ? adj.kcal : 0);
      // a surplus is a positive number of its own, never "surplus -120"
      bits.push(def >= 0 ? 'deficit +' + def : 'surplus ' + (-def));
    }
  }
  if (row.Protein_g != null) bits.push('P ' + row.Protein_g + 'g');
  if (row.Fat_g != null) {
    bits.push(adj && adj.fat ? 'F ' + adj.fatTotal + 'g (' + row.Fat_g + ' logged + ' + adj.fat + ' for estimated meals)'
                             : 'F ' + row.Fat_g + 'g');
  }
  return bits.join(' \u00b7 ');
}

/* ===================================================================== */

function jsonReply(o) {
  // Escape every non-ASCII character to \uXXXX. Valid JSON, and it makes the
  // body charset-independent: without this an em dash in a note comes back
  // double-encoded even though the cell itself holds it correctly.
  var s = JSON.stringify(o, null, 2).replace(/[\u007f-\uffff]/g, function (c) {
    return '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4);
  });
  return ContentService.createTextOutput(s)
    .setMimeType(ContentService.MimeType.JSON);
}

/** A tapped link deserves a page, not raw JSON. */
function htmlReply(o) {
  var ok = !!o.ok;
  var rows = '';
  if (o.row) {
    for (var k in o.row) {
      if (o.row[k] == null) continue;
      rows += '<tr><td>' + esc(k) + '</td><td>' + esc(o.row[k]) + '</td></tr>';
    }
  }
  var h =
  '<!doctype html><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>NutriBoii</title><style>' +
  'body{margin:0;background:#E9E4D8;color:#16150F;font:14px/1.55 ui-monospace,Menlo,monospace;padding:28px 20px}' +
  '.card{max-width:520px;margin:0 auto;background:#F4F1E8;border:1px solid #D6CFBE;padding:24px}' +
  'h1{font:600 22px/1.1 Georgia,serif;margin:0 0 4px;letter-spacing:-.01em}' +
  '.lbl{font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;color:#68645B;margin-bottom:14px}' +
  '.sum{background:#16150F;color:#B4D336;padding:14px 16px;margin:16px 0;font-size:13px;word-break:break-word}' +
  '.err{background:#16150F;color:#E8836B;padding:14px 16px;margin:16px 0;font-size:13px}' +
  'table{border-collapse:collapse;width:100%;font-size:12px;margin-top:8px}' +
  'td{padding:7px 0;border-bottom:1px solid #E0DACB}' +
  'td:first-child{color:#68645B;width:45%}td:last-child{text-align:right;font-weight:500}' +
  'a{display:inline-block;margin-top:20px;background:#16150F;color:#F4F1E8;padding:11px 20px;text-decoration:none;font-size:12px;letter-spacing:.04em}' +
  '</style><div class="card">' +
  '<h1>' + (ok ? headingFor(o) : 'Not written') + '</h1>' +
  '<div class="lbl">' + esc(o.date || o.action || '') + (ok ? '' : ' · error') + '</div>' +
  (ok ? (o.summary ? '<div class="sum">' + esc(o.summary) + '</div>' : '')
      : '<div class="err">' + esc(o.error) + '</div>') +
  (rows ? '<table>' + rows + '</table>' : '') +
  '<a href="' + DASHBOARD_URL + '">Open the dashboard</a>' +
  '</div>';
  return HtmlService.createHtmlOutput(h)
    .addMetaTag('viewport', 'width=device-width,initial-scale=1');
}

function headingFor(o) {
  if (o.action === 'ping') return 'API is up';
  if (o.action === 'get')  return o.found ? 'NutriBoii' : 'Nothing logged';
  if (o.action === 'scan') return o.created ? 'Scan saved' : 'Scan updated';
  if (o.action === 'delete') return o.deleted ? 'Deleted' : 'Nothing to delete';
  if (o.action === 'deletescan') return o.removed && o.removed.length ? 'Scan deleted' : 'Kept out';
  if (o.action === 'unlog')  return 'Meal removed';
  if (o.action === 'edit')   return 'Meal changed';
  return o.created ? 'Logged' : 'Updated';
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
