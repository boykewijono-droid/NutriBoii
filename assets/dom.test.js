/* The dashboard itself, booted in a fake browser on fixed data at a fixed
 * clock, and read back the way he reads it: the Today card, the day sheet,
 * Health Report. Every expected number below is worked out by hand in the comments,
 * not copied from the output.
 *
 *   npm install          (once: fetches jsdom)
 *   node assets/dom.test.js
 *
 * The clock is pinned to 14:00 Singapore on 5 Oct 2026, so the forecast and
 * "burned so far" are exact and the suite gives the same answer at any hour.
 *
 * NUTRIBOII_APP=path/to/app.js runs it against another copy of app.js, which
 * is how the suite is checked: a deliberately broken copy must fail it.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const APP = fs.readFileSync(process.env.NUTRIBOII_APP || path.join(__dirname, 'app.js'), 'utf8');
const CONFIG = fs.readFileSync(path.join(__dirname, 'config.js'), 'utf8');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const NOW = Date.UTC(2026, 9, 5, 6, 0);            // 14:00 SGT, 5 Oct 2026
const TODAY = '2026-10-05';

let pass = 0, fail = 0;
function eq(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (ok ? '' : '\n        want ' + JSON.stringify(want) + '\n        got  ' + JSON.stringify(got)));
}
const T = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null);

/* ---- the sheet, as CSV ------------------------------------------------- */
const DAILY_HEAD = 'Date,DayType,Cal_Eaten,Protein_g,Fat_g,Carbs_g,Steps,ActiveCal,ExerciseCal,BMR,TDEE,Deficit,GymDay,Notes,ExerciseMin,WorkoutSteps,EstAdjPct,EstAdjKcal';
const q = v => (v == null ? '' : /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
const dailyRow = o => [o.date, o.type, o.cal, o.p, o.f, o.c, o.steps, o.active, o.ex, o.bmr, '', '', o.gym, o.notes, o.min, o.ws, o.adj, ''].map(q).join(',');
const daily = rows => [DAILY_HEAD].concat(rows.map(dailyRow)).join('\n');
const BASE_HEAD = 'Date,Weight_kg,BodyFat_pct,BodyFatMass_kg,SkeletalMuscle_kg,BMR,Notes';
const BODY_HEAD = 'Date,Weight_kg,BodyFat_pct,LeanMass_kg,BoneMass_kg,BodyWater_kg,BMI,Source,Measured';
const FIT = 'com.google.android.apps.fitness';
const bodyRow = (date, kg, stamp) => [date, kg, '', '', '', '', '', FIT, date + ' ' + stamp].join(',');

// The InBody scan of 11 Sept, typed in by Chat with muscle and fat mass, and
// the one the InBody app sent on 4 Oct: no fat mass, no muscle.
const BASE = [BASE_HEAD, '2026-09-11,75.9,20.6,15.6,34.3,1672,', '2026-10-04,76.3,18.7,,,1709,from the InBody app'].join('\n');

// Morning weigh-ins price the steps. 2 Oct is an EVENING reading (76.4, the
// day's food on board: close enough to its neighbours that only the
// morning-only rule keeps it out) and 4 Oct is someone else on the scale
// (72.0, 3.5 kg off its neighbours' median of 75.5). Neither may price anything.
//   clean: 1 Oct 76.0, 3 Oct 75.5, 5 Oct 75.2
const BODY = [BODY_HEAD,
  bodyRow('2026-10-01', 76.0, '7:40 AM'),
  bodyRow('2026-10-02', 76.4, '8:10 PM'),
  bodyRow('2026-10-03', 75.5, '07:55'),          // a 24-hour stamp still reads as morning
  bodyRow('2026-10-04', 72.0, '7:05 AM'),
  bodyRow('2026-10-05', 75.2, '7:20 AM')].join('\n');

/* Six finished days. Each one's burn, by hand (perStep = 0.0004 x weight):
 *
 *  29 Sep  3,000 steps at 76.3 kg (no weigh-in yet: newest InBody weight)
 *          1672 + 3000 x 0.03052 = 1672 + 91.56            = 1,764
 *  30 Sep  8,000 steps at 76.3:  1672 + 244.16             = 1,916
 *   1 Oct  10,000 steps at 76.0: 1672 + 304                = 1,976
 *   2 Oct  gym, 450 kcal over 60 min, 800 of 9,000 steps inside, at 76.0
 *          (not 76.4, the evening reading, which would make it 2,303)
 *          workouts 450 - 1672/1440 x 60 = 380.33
 *          steps    8,200 x 0.0304       = 249.28          = 2,302
 *   3 Oct  250 kcal with NO minutes: recorded before minutes were, so the
 *          old rule, the larger of 250 x 0.7 = 175 and 5000 x 0.0302 = 151
 *          1672 + 175                                     = 1,847
 *   4 Oct  a 40-min walk, 200 kcal, no measured inside steps: cadence
 *          60/min = 2,400 inside. At 75.5 (3 Oct), not 72.0 (the outlier)
 *          workouts 200 - 1672/1440 x 40 = 153.56
 *          steps    9,600 x 0.0302       = 289.92          = 2,115
 */
const HISTORY = [
  { date: '2026-09-29', cal: 1750, steps: 3000, bmr: 1672 },
  { date: '2026-09-30', cal: 1900, steps: 8000, bmr: 1672 },
  { date: '2026-10-01', cal: 2100, steps: 10000, bmr: 1672 },
  { date: '2026-10-02', cal: 2200, steps: 9000, ex: 450, min: 60, ws: 800, gym: 'Yes', bmr: 1672 },
  { date: '2026-10-03', cal: 1700, steps: 5000, ex: 250, bmr: 1672 },
  { date: '2026-10-04', cal: 1800, steps: 12000, ex: 200, min: 40, bmr: 1672 }
];
/* Today at 14:00, 4,300 steps at 75.2 kg: 4300 x 0.03008 = 129.34, so the
 * burn so far is 1709 + 129 = 1,838.
 *
 * Forecast: the six days' activity above resting is 92, 244, 304, 630, 175,
 * 443, a mean of 314.67. Ten of the day's 24 hours are left (600/1440):
 *     1709 + 129 + (314.67 - 129) x 600/1440 = 1,915.4  ->  1,920
 * Plan: 85% of 1,920 = 1,632, below the BMR, so held at 1,709.
 * Burned so far: 1709 x 840/1440 + 129.34 = 996.92 + 129.34 = 1,126.
 */
const todayRow = (cal, notes) => ({ date: TODAY, cal, p: 80, f: 30, c: 90, steps: 4300, bmr: 1709, notes });

/* ---- the browser -------------------------------------------------------- */
async function boot(tabs, opt = {}) {
  const vc = new VirtualConsole(), errors = [];
  vc.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://example.com/', virtualConsole: vc, pretendToBeVisual: true });
  const w = dom.window;
  const now = opt.now || NOW;
  const RealDate = w.Date;
  w.Date = class extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  };
  // reduced motion: bars land at their width and the number does not count up
  w.matchMedia = query => ({ matches: /reduce/.test(query) || (/dark/.test(query) && !!opt.dark) || (/min-width:\s*900px/.test(query) && !!opt.wide),
                             addEventListener() {}, removeEventListener() {} });
  w.scrollTo = () => {};
  Object.defineProperty(w.Element.prototype, 'clientWidth', { get() { return 390; } });
  Object.entries(opt.storage || {}).forEach(([k, v]) => w.localStorage.setItem(k, v));
  w.fetch = url => Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(
    /Daily/.test(url) ? tabs.daily : /Baselines/.test(url) ? (tabs.base || BASE_HEAD)
      : /Body/.test(url) ? (tabs.body || BODY_HEAD) : (tabs.targets || 'Key,Value,Unit,Notes')) });
  w.eval(CONFIG);
  w.eval(APP);
  const app = { w, d: w.document, errors, tabs };
  await loaded(app);
  return app;
}
async function loaded(app) {
  for (let i = 0; i < 400; i++) {
    const s = T(app.d.querySelector('#syncText')) || '';
    if (/^Updated|Could not/.test(s)) return;
    await new Promise(r => setTimeout(r, 5));
  }
  throw new Error('the dashboard never finished loading');
}
async function refresh(app) {
  app.d.querySelector('[data-act="refresh"]').click();
  await loaded(app);
}
const click = (app, sel) => app.d.querySelector(sel).click();
function openDay(app, date) {
  app.d.body.insertAdjacentHTML('beforeend', '<button data-day="' + date + '" id="opener"></button>');
  click(app, '#opener');
  app.d.querySelector('#opener').remove();
  const rows = {};
  app.d.querySelectorAll('#daySheet .row:not([class*="burn-"])').forEach(r => { rows[T(r.querySelector('span'))] = T(r.querySelector('b')); });
  return rows;
}
/** The open day sheet's burn breakdown, line by line, "label = value". */
const burnRows = app => [...app.d.querySelectorAll('#daySheet .row[class*="burn-"]')]
  .map(r => T(r.querySelector('span')) + ' = ' + T(r.querySelector('b')));
/** Lines of "a = 1,234" add up: every line before the total (or the burn)
 *  sums to it, and total + adjustment is the burn. */
function addsUp(lines) {
  const n = s => Number(s.split(' = ')[1].replace(/,/g, '').replace('−', '-').replace('+', ''));
  const iTotal = lines.findIndex(l => /^(Total burn before adjustment|total burn before adjustment) = /.test(l));
  const iBurn = lines.length - 1;
  const partsEnd = iTotal >= 0 ? iTotal : iBurn;
  const sum = lines.slice(0, partsEnd).reduce((s, l) => s + n(l), 0);
  if (iTotal < 0) return sum === n(lines[iBurn]);
  return sum === n(lines[iTotal]) && n(lines[iTotal]) + n(lines[iTotal + 1]) === n(lines[iBurn]);
}
function hero(app) {
  const h = app.d.querySelector('#view-today .hero');
  const aside = h.querySelector('.hero-aside');
  return {
    num: T(h.querySelector('.hero-num b')),
    tone: h.querySelector('.hero-num').className.replace('hero-num', '').trim(),
    cap: T(h.querySelector('.hero-cap')),
    past: aside ? T(aside.querySelector('b')).replace(/^\+/, '') + ' ' + T(aside.querySelector('span')) : null,
    note: T(h.querySelector('.hero-foot .ht-k')),
    top: [...h.querySelectorAll('.hero-top .ht-k')].map(T),
    eaten: T(h.querySelector('.hero-eaten b')),
    // each tank: its caption and figure, then what it says underneath
    tanks: [...h.querySelectorAll('.tank')].map(k =>
      [...k.querySelectorAll('.tank-lab span, .tank-lab b')].map(T).join(' ') + ' | ' + T(k.querySelector('.tank-sub'))),
    fills: [...h.querySelectorAll('.tank-box i')].map(i => i.getAttribute('data-w') + '%'),
    macros: [...h.querySelectorAll('.hm-top')].map(m => [...m.children].map(T).join(' ')),
    macroWords: [...h.querySelectorAll('.hm-words')].map(T),
    panel: [...h.querySelectorAll('.hp-row')].map(r => T(r.querySelector('span')) + ' = ' + T(r.querySelector('b'))),
    el: h
  };
}
const badTokens = app => ['today', 'week', 'trends', 'history'].filter(v =>
  /NaN|undefined|\[object|Infinity/.test(app.d.querySelector('#view-' + v).innerHTML));

(async () => {

console.log('\n=== Today, under the plan: what is left in it ===');
{
  const app = await boot({ daily: daily(HISTORY.concat([todayRow(900,
    '- 08:10 Oats and whey (400 kcal)\n- 12:30 Chicken rice (520 kcal)')])), base: BASE, body: BODY });
  const h = hero(app);
  eq('1,709 plan - 900 eaten = 809 left', h.num, '809');
  eq('captioned, and green', [h.cap, h.tone], ['left in plan', 'good']);
  eq('nothing past the plan to report', h.past, null);
  eq('the clock and the steps sit on top', h.top, ['4,300 steps', '14:00']);
  // 1,709 plan, 1,920 burn: the middle tank holds the 211 between them
  eq('what was eaten, over the tanks', h.eaten, '900');
  eq('three tanks: the plan, the gap to the burn, anything over',
     h.tanks, ['Plan 1,709 | 900 of 1,709', 'Burn ~1,920 | 0 of 211', 'Surplus | 0']);
  eq('900 / 1,709 = 52.7% of the plan tank, the others empty', h.fills, ['52.7%', '0.0%', '0.0%']);
  eq('the plan is the BMR floor, and the note says so', h.note, 'plan held at your BMR, the floor');
  eq('protein, fat and carbs against their own limits', h.macros, ['Protein 80 / 150 g', 'Fat 30 / 70 g', 'Carbs 90 g']);
  eq('each with its sentence', h.macroWords, ['70 g to go to the 150 g target. The day is still open.',
     '40 g left before the limit.', 'No limit \u2014 carbs fill whatever calories protein and fat leave.']);
  eq('the "?" panel: every number the card is made of', h.panel, [
    'forecast burn = ~1,920', '85% of burn = 1,632', 'BMR floor = 1,709', 'plan = 1,709 · floored',
    // 14:00 is 58% of the day: 1,709 x 840/1440 = 997 resting, + 129 = 1,126
    'eaten = 900', 'resting so far (BMR 1,709 × 58% of the day) = 997', 'steps (4,300) = +129',
    'burned so far = 1,126',
    'deficit · burn less eaten = +1,020', 'goal · burn less plan = +211']);
  eq('the panel starts closed', h.el.querySelector('.hero-panel').classList.contains('open'), false);

  // the diary's two meals say 920, the total says 900
  const warn = T(app.d.querySelector('#view-today .note-warn'));
  eq('the diary that does not add up is called out',
     warn, 'These 2 meals add up to 920 kcal, but the day\'s total says 900 — 20 kcal less than the diary. One of them is wrong.');

  // activity, today: no workout, so the Workout cell is empty and the day is Low
  const cells = {};
  app.d.querySelectorAll('#view-today .grid.g4 .cell').forEach(c => {
    cells[T(c.querySelector('.lbl'))] = [T(c.querySelector('.big')), T(c.querySelector('.sub'))];
  });
  eq('Workout: nothing logged', cells.Workout, ['—', 'Not logged']);
  eq('Activity: Low, from 4,300 steps', cells.Activity, ['Low', 'So far today · 4,300 steps']);
  eq('no "Active" cell any more', 'Active' in cells, false);

  // yesterday, as one line: deficit 2,115 - 1,800 = +315; its target is
  // 85% of 2,115 = 1,798, so the goal was +317, and +315 just misses it
  const last = app.d.querySelector('.lastday');
  eq('yesterday\'s strip', [T(last.querySelector('.lbl')), T(last.querySelector('b')), T(last.querySelector('.sub'))],
     ['Yesterday · Busy · done', '+315kcal deficit', '1,800 eaten · 2,115 burned · target 1,798 · goal +317']);
  eq('two short of goal is amber, not green', last.querySelector('b').className, 'caution');

  // the 7-day average: deficits 14, 16, -124, 102, 147, 315 = 470 / 6 = +78;
  // goals 92, 244, 296, 345, 175, 317 = 1,469 / 6 = +245
  const roll = app.d.querySelector('#view-today .cell.hl');
  eq('7-day average deficit', T(roll.querySelector('.big')), '+78kcal/day');
  eq('under its goal, so amber', roll.querySelector('.big').className, 'big caution');
  eq('and the goal it is measured against', /^Goal \+245 \(15% of burn\)\. Across 6 finished days/.test(T(roll.querySelector('.sub'))), true);

  eq('no NaN / undefined anywhere', badTokens(app), []);
  eq('no script errors', app.errors, []);

  console.log('\n=== the "?" opens, survives a refresh, and closes ===');
  click(app, '.hero-why');
  let b = app.d.querySelector('.hero-why');
  eq('open: the panel, the button, its glyph',
     [app.d.querySelector('#heroWhy').classList.contains('open'), b.getAttribute('aria-expanded'), T(b)], [true, 'true', '?']);
  await refresh(app);
  b = app.d.querySelector('.hero-why');
  eq('still open after the 10-minute refresh repaints the card',
     [app.d.querySelector('#heroWhy').classList.contains('open'), b.getAttribute('aria-expanded')], [true, 'true']);
  click(app, '.hero-why');
  b = app.d.querySelector('.hero-why');
  eq('closed again', [app.d.querySelector('#heroWhy').classList.contains('open'), T(b), b.getAttribute('aria-label')],
     [false, '?', 'Show how these numbers are worked out']);

  console.log('\n=== Today, past the plan and past the burn ===');
  app.tabs.daily = daily(HISTORY.concat([todayRow(1800)]));
  await refresh(app);
  let x = hero(app);
  // 1,800 eaten: 91 past the 1,709 plan, 120 short of the 1,920 burn
  eq('over the plan but under the burn: said as a deficit, amber', [x.num, x.cap, x.tone], ['120', 'deficit', 'caution']);
  eq('...a forecast while the day is open, and it says so',
     T(x.el.querySelector('.hero-fc')), 'if the burn forecast holds (~1,920 by midnight)');
  eq('and how far over the plan', x.past, '91 over plan');
  eq('the panel adds the overshoot', x.panel.includes('over plan = +91'), true);
  // the plan tank is full, 91 of the 211 between plan and burn is 43.1%, and
  // nothing is past the burn
  eq('the tanks: plan full, the gap filling, nothing over',
     [x.tanks, x.fills], [['Plan 1,709 | full', 'Burn ~1,920 | 91 of 211', 'Surplus | 0'], ['100.0%', '43.1%', '0.0%']]);

  app.tabs.daily = daily(HISTORY.concat([todayRow(2000)]));
  await refresh(app);
  x = hero(app);
  eq('past the burn: one number, the surplus, 2,000 - 1,920 = 80, red', [x.num, x.cap, x.tone], ['80', 'surplus', 'bad']);
  eq('no second red number beside it', x.past, null);
  eq('how far over the plan moves into the panel', x.panel.includes('over plan = +291'), true);
  eq('the surplus is a forecast too, and says so', T(x.el.querySelector('.hero-fc')), 'if the burn forecast holds (~1,920 by midnight)');
  eq('every tank full, and the last one says by how much',
     [x.tanks, x.fills], [['Plan 1,709 | full', 'Burn ~1,920 | 211 of 211', 'Surplus | +80'], ['100.0%', '100.0%', '100.0%']]);
  eq('the panel says surplus, not a negative deficit', [x.panel.includes('surplus · eaten less burn = +80'),
     x.panel.some(r => /^deficit/.test(r))], [true, false]);

  app.tabs.daily = daily(HISTORY.concat([todayRow(null)]));
  await refresh(app);
  x = hero(app);
  eq('nothing eaten: the whole plan, uncoloured', [x.num, x.cap, x.tone], ['1,709', 'planned today', '']);
  eq('nothing eaten: every tank empty', [x.eaten, x.tanks, x.fills],
     ['0', ['Plan 1,709 | 0 of 1,709', 'Burn ~1,920 | 0 of 211', 'Surplus | 0'], ['0.0%', '0.0%', '0.0%']]);
  eq('and the note says why', x.note, 'nothing logged yet today');

  console.log('\n=== the tanks fill in turn, whatever has been eaten ===');
  // Sweep the day from 0 to 2,600 kcal. Plan 1,709, burn 1,920: the first
  // tank fills to the plan, the second only past it, the third only past the
  // burn, and the headline follows the lines it crosses.
  let wrong = [];
  const pc = v => (Math.max(0, Math.min(100, v)).toFixed(1)) + '%';
  for (let cal = 0; cal <= 2600; cal += 25) {
    app.tabs.daily = daily(HISTORY.concat([todayRow(cal)]));
    await refresh(app);
    const k = hero(app);
    const want = cal === 0 ? ['1,709', 'planned today'] : cal <= 1709 ? [(1709 - cal).toLocaleString('en-GB'), 'left in plan']
      : cal <= 1920 ? [(1920 - cal).toLocaleString('en-GB'), 'deficit'] : [(cal - 1920).toLocaleString('en-GB'), 'surplus'];
    const fills = [pc(Math.min(cal, 1709) / 1709 * 100), pc((cal - 1709) / 211 * 100), cal > 1920 ? '100.0%' : '0.0%'];
    if (k.num !== want[0] || k.cap !== want[1] || k.eaten !== cal.toLocaleString('en-GB') ||
        JSON.stringify(k.fills) !== JSON.stringify(fills)) wrong.push(cal);
  }
  eq('105 days of eating: headline, eaten and all three tanks right at every step', wrong, []);
  eq('no script errors through the sweep', app.errors, []);
  app.w.close();
}

console.log('\n=== Today on a wide screen: the arithmetic is open, and the meals are rows ===');
{
  const notes = '- 8:10 AM Oats and whey (400 kcal, P30 F8 C50)\n- 12:30 PM Chicken rice (520 kcal)\nfat over from fried skin';
  const app = await boot({ daily: daily(HISTORY.concat([todayRow(920, notes)])), base: BASE, body: BODY }, { wide: true });
  const h = hero(app);
  eq('open from the start', [h.el.querySelector('#heroWhy').classList.contains('open'),
     h.el.querySelector('.hero-why').getAttribute('aria-expanded')], [true, 'true']);
  const meals = [...app.d.querySelectorAll('#view-today .meal')].map(m =>
    [m.querySelector('.meal-n').firstChild.textContent, T(m.querySelector('.meal-n small')), T(m.querySelector('.meal-k')),
     [...m.querySelectorAll('.meal-m span')].map(x => T(x).replace(/\s/g, '')).join(' ') || null]);
  eq('each meal: food and time, calories, then P F C when the bracket has them',
     meals, [['Oats and whey', '8:10 AM', '400', 'P30 F8 C50'], ['Chicken rice', '12:30 PM', '520', null]]);
  eq('a line that is not a meal stays a line', T(app.d.querySelector('#view-today .meal-line')), 'fat over from fried skin');
  eq('three columns below the card: yesterday, activity, meals',
     [...app.d.querySelectorAll('#view-today .today-col')].length, 3);
  eq('no script errors', app.errors, []);
  app.w.close();
}

console.log('\n=== Today with a workout: the plan comes off the floor ===');
{
  /* 6,000 steps, 700 of them inside a 50-minute, 510 kcal session, at 75.2 kg:
   *   workouts  510 - 1709/1440 x 50 = 450.66
   *   steps     5,300 x 0.03008      = 159.42     so far 1709 + 610 = 2,319
   * Already above a usual day's 314.67, so the forecast adds nothing: 2,320.
   * Plan 85% of 2,320 = 1,972, above the BMR. Burned so far
   *   1709 x 840/1440 + 610.08 = 1,607.
   */
  const app = await boot({ daily: daily(HISTORY.concat([{ date: TODAY, cal: 1500, p: 120, f: 50, c: 150,
    steps: 6000, ex: 510, min: 50, ws: 700, bmr: 1709 }])), base: BASE, body: BODY });
  const h = hero(app);
  eq('1,972 - 1,500 = 472 left in plan', [h.num, h.cap, h.tone], ['472', 'left in plan', 'good']);
  eq('tanks: plan 1,972, burn 2,320, so 348 between them', h.tanks,
     ['Plan 1,972 | 1,500 of 1,972', 'Burn ~2,320 | 0 of 348', 'Surplus | 0']);
  eq('not floored, so the note is the burn so far', h.note, '≈1,607 kcal burned so far');
  // 1,709 x 50/1440 = 59 resting inside the workout; 997 + 451 + 159 = 1,607
  eq('the burn, part by part, adding up to the burn so far', h.panel.filter(r => /^(plan|resting|workouts|steps|burned)/.test(r)),
     ['plan = 1,972', 'resting so far (BMR 1,709 × 58% of the day) = 997', 'workouts (510, less 59 resting) = +451',
      'steps outside workouts (5,300) = +159', 'burned so far = 1,607']);
  const cells = {};
  app.d.querySelectorAll('#view-today .grid.g4 .cell').forEach(c => {
    cells[T(c.querySelector('.lbl'))] = [T(c.querySelector('.big')), T(c.querySelector('.sub'))];
  });
  eq('Workout: its minutes, and the steps inside it', cells.Workout, ['50min', '700 steps inside']);
  eq('Exercise', cells.Exercise, ['510kcal', 'so far today']);
  eq('Activity: High, on the workout', cells.Activity, ['High', 'So far today · 510 kcal exercise · 6,000 steps']);
  eq('no script errors', app.errors, []);
  app.w.close();
}

console.log('\n=== Today at activity_factor_pct 62: the "?" panel adds up, then adjusts ===');
{
  /* The same day as above. Before adjustment 997 + 451 + 159 = 1,607.
   * Activity 450.66 + 159.42 = 610.08, at 62% = 378.25, so burned so far is
   *   1,709 x 840/1440 + 378.25 = 996.92 + 378.25 = 1,375
   * and the Adjustment is 1,375 - 1,607 = -232. */
  const app = await boot({ daily: daily(HISTORY.concat([{ date: TODAY, cal: 1500, p: 120, f: 50, c: 150,
    steps: 6000, ex: 510, min: 50, ws: 700, bmr: 1709 }])), base: BASE, body: BODY,
    targets: 'Key,Value,Unit,Notes\nactivity_factor_pct,62,%,' });
  const h = hero(app);
  const at = h.panel.findIndex(r => /^resting so far/.test(r));
  const lines = h.panel.slice(at, h.panel.findIndex(r => /^burned so far/.test(r)) + 1);
  eq('the panel: resting, parts, the total before adjustment, the Adjustment, the burn so far', lines, [
    'resting so far (BMR 1,709 × 58% of the day) = 997', 'workouts (510, less 59 resting) = +451',
    'steps outside workouts (5,300) = +159', 'total burn before adjustment = 1,607', 'adjustment = −232',
    'burned so far = 1,375']);
  eq('and it adds up', addsUp(lines), true);
  eq('the card\'s own figure is the same', h.note, '≈1,375 kcal burned so far');
  const btn = h.el.querySelector('.hp-row.burn-adj [data-act="adjInfo"]');
  const note = h.el.querySelector('.hp-note.adj-note');
  eq('Adjustment has an (i), its note closed', [!!btn, note && note.hidden], [true, true]);
  click(app, '.hp-row.burn-adj [data-act="adjInfo"]');
  eq('tapping it opens the note, naming the 62% and the setting',
     [note.hidden, btn.getAttribute('aria-expanded'), /counted at 62%/.test(T(note)), /activity_factor_pct/.test(T(note))],
     [false, 'true', true, true]);
  eq('it never mentions Samsung', /samsung/i.test(T(h.el)), false);
  click(app, '.hp-row.burn-adj [data-act="adjInfo"]');
  eq('and closes again', note.hidden, true);
  eq('no script errors', app.errors, []);
  app.w.close();
}

console.log('\n=== the day sheet: every burn traced to its parts ===');
{
  const app = await boot({ daily: daily(HISTORY.concat([todayRow(900)])), base: BASE, body: BODY });
  let r = openDay(app, '2026-10-02');
  eq('2 Oct, the gym day', [r.Calories, r['Burned (TDEE)'], r.Deficit, r.BMR],
     ['2,200 kcal', '2,302 kcal', '+102 kcal', '1,672 kcal']);
  eq('its target: 85% of 2,302', r['Calorie target'], '1,957 kcal');
  eq('workout minutes and the steps inside them', [r['Exercise calories'], r['Workout minutes'], r['Steps inside workouts']],
     ['450 kcal', '60 min', '800']);
  /* 450 - 1,672 x 60/1440 (69.67) = 380.33; 8,200 steps x 0.0004 x 76.0 (the
   * 1 Oct morning; the 2 Oct evening reading prices nothing) = 249.28.
   * 1,672 + 380.33 + 249.28 = 2,301.61, so the burn is 2,302. Rounded alone
   * the parts say 2,301; with no Adjustment line to carry it, steps takes the
   * calorie and reads 250. */
  eq('built from: every line, adding up to the burn', burnRows(app), [
    'BMR = 1,672', 'Workouts (450, less 70 resting) = +380', 'Steps outside workouts (8,200) = +250', 'Burn = 2,302']);
  eq('at 100%: no total before adjustment, no Adjustment', burnRows(app).some(l => /adjust/i.test(l)), false);
  eq('and it adds up', addsUp(burnRows(app)), true);
  eq('a logged gym day is High', [r['Activity level'], r.Gym], ['High', 'Yes']);

  r = openDay(app, '2026-10-04');
  /* 200 - 1,672 x 40/1440 (46.44) = 153.56; 12,000 less 60 x 40 estimated
   * inside = 9,600 steps x 0.0004 x 75.5 (3 Oct; the 72 kg outlier prices
   * nothing) = 289.92. Total 2,115.48 -> 2,115; steps takes up the rounding. */
  eq('4 Oct, the walk: the 72 kg outlier priced nothing either', [r['Burned (TDEE)'], burnRows(app)],
     ['2,115 kcal', ['BMR = 1,672', 'Workouts (200, less 46 resting) = +154', 'Steps outside workouts (9,600) = +289', 'Burn = 2,115']]);
  eq('and it adds up', addsUp(burnRows(app)), true);
  eq('no measured inside steps: shown blank, not invented', r['Steps inside workouts'], '—');
  eq('200 kcal of walking is Medium, not High', r['Activity level'], 'Medium');

  r = openDay(app, '2026-10-03');
  eq('3 Oct, before minutes were recorded: the old rule, labelled',
     [r['Burned (TDEE)'], burnRows(app)], ['1,847 kcal', ['BMR = 1,672', 'Workout × 0.7 = +175', 'Burn = 1,847']]);

  r = openDay(app, '2026-10-01');
  eq('10,000 steps and no workout: Medium (a big walking day is not High)', r['Activity level'], 'Medium');
  r = openDay(app, '2026-09-29');
  eq('3,000 steps: Low', [r['Activity level'], r['Burned (TDEE)']], ['Low', '1,764 kcal']);

  r = openDay(app, TODAY);
  eq('today\'s sheet holds the burn back', [r['Burned (TDEE)'], r.Deficit], ['day still open', 'day still open']);
  eq('and names the target as an estimate', r['Calorie target'], '~1,709 kcal, estimated');

  r = openDay(app, '2026-09-20');
  eq('a date with no row is a gap, not a zero', T(app.d.querySelector('#daySheet .void-note b')), 'No data logged');
  eq('no NaN / undefined anywhere', badTokens(app), []);
  eq('no script errors', app.errors, []);
  app.w.close();
}

console.log('\n=== Health Report: the InBody app\'s scan, and the scale check with too few weigh-ins ===');
{
  const app = await boot({ daily: daily(HISTORY.concat([todayRow(900)])), base: BASE, body: BODY });
  click(app, '[data-view="trends"]');
  const tr = app.d.querySelector('#view-trends');
  const scans = [...tr.querySelectorAll('tbody tr')].map(r => [...r.querySelectorAll('td:not(.del)')].map(td => T(td.querySelector('.d-long') || td)));
  // fat mass for 4 Oct is derived: 76.3 x 18.7% = 14.27; weight change +0.4
  eq('newest first: the app\'s scan, fat mass worked out, muscle blank',
     scans[0], ['4 Oct 2026', '76.3', '18.7', '14.3', '—', '1,709', '+0.4']);
  eq('Chat\'s 11 Sept scan keeps its muscle and fat mass', scans[1], ['11 Sept 2026', '75.9', '20.6', '15.6', '34.3', '1,672', '—']);
  eq('the tab is titled Health Report', T(app.d.querySelector('#pageTitle')), 'Health Report');
  // BMR was only a table column, and one phones hide. It is a cell now,
  // from the newest scan that has one; the 15% goal moves under body fat.
  const top = () => [...app.d.querySelectorAll('#view-trends .g4 .cell')].map(c =>
    [T(c.querySelector('.lbl')), T(c.querySelector('.big')), T(c.querySelector('.sub'))]);
  eq('InBody cells: weight, body fat with the goal, fat mass, BMR', top(), [
    ['Weight', '76.3kg', 'InBody · 4 Oct (yesterday)'],
    ['Body fat', '18.7%', 'goal 15% · InBody · 4 Oct (yesterday)'],
    ['Fat mass', '14.3kg', 'InBody · 4 Oct (yesterday)'],
    ['BMR', '1,709kcal', 'InBody · 4 Oct (yesterday)']]);
  eq('the BMR column shows on phones too', tr.querySelector('th:nth-child(6)').className, '');
  click(app, '[data-body="scale"]');
  eq('the scale measures no BMR: its view keeps the goal cell',
     top().map(c => c[0]), ['Weight', 'Body fat', 'Fat mass', 'Goal']);
  click(app, '[data-body="inbody"]');
  /* Pace: fat 15.6 -> 14.268 over 23 days is 0.405 kg a week. Lean 62.03 kg
   * at 15% is 72.98 kg, holding 10.95 kg of fat: 3.32 kg to go, ~8 weeks. */
  const pace = [...tr.querySelectorAll('.cell')].find(c => /Pace to/.test(T(c)));
  eq('pace to 15% from the two scans', T(pace.querySelector('.big')), '~8weeks');
  eq('and it says the basis is thin', /Based on 2 scans over 3 weeks — thin/.test(T(pace)), true);
  // 1 Oct, 3 Oct, 5 Oct count; the evening reading and the outlier do not
  const check = [...tr.querySelectorAll('.cell')].find(c => /Your weight says/.test(T(c)));
  eq('scale check: not enough yet, and counts only clean mornings',
     T(check.querySelector('.sub')), 'Needs at least 10 morning weigh-ins and 14 logged days. 3 clean weigh-ins so far.');
  eq('no NaN / undefined anywhere', badTokens(app), []);
  eq('no script errors', app.errors, []);
  app.w.close();
}

console.log('\n=== the scale check, with enough weigh-ins ===');
{
  /* Fifty days to yesterday, 16 Aug to 4 Oct, every morning on a straight line
   * down 0.02 kg a day, eating 2,000 a day with no activity logged, so the
   * formula's burn is the BMR, 1,672.
   *   weight says: losing 0.02 x 7700 = a deficit of 154 a day, with no
   *     scatter so no range
   *   NutriBoii counted 1,672 - 2,000 = a surplus of 328 a day
   *   gap: -328 - 154 = -482, outside the range: NutriBoii is too strict */
  const run = async (days, cal) => {
    const rows = [], body = [BODY_HEAD];
    for (let i = 0; i < days; i++) {
      const date = new Date(Date.UTC(2026, 9, 4 - (days - 1) + i)).toISOString().slice(0, 10);
      rows.push({ date, cal, bmr: 1672 });
      body.push(bodyRow(date, (80 - 0.02 * i).toFixed(2), '7:30 AM'));
    }
    const app = await boot({ daily: daily(rows), base: BASE, body: body.join('\n') });
    click(app, '[data-view="trends"]');
    const c = [...app.d.querySelectorAll('#view-trends .cell')].find(x => /Your weight says/.test(T(x)));
    const out = { big: T(c.querySelector('.big')), cls: c.querySelector('.big').className, sub: T(c.querySelector('.sub')),
                  errors: app.errors, bad: badTokens(app) };
    app.w.close();
    return out;
  };
  let c = await run(50, 2000);
  eq('the deficit the weight shows, and the range', c.big, '154kcal/day deficit ± 0');
  eq('the verdict', c.sub, 'Outside the range: NutriBoii is too strict by 482 kcal a day. NutriBoii counted a surplus of 328 a day over the same 50 days. From 50 morning weigh-ins, 16 Aug to 4 Oct.');
  eq('too strict is amber: it costs food, not fat', c.cls, 'big caution');
  eq('clean', [c.errors, c.bad], [[], []]);

  // eating 1,518 instead: 1,672 - 1,518 = 154 counted, exactly what the weight shows
  c = await run(50, 1518);
  eq('agreement reads as agreement', /^Inside the range: NutriBoii’s numbers stand\. NutriBoii counted a deficit of 154 a day/.test(c.sub), true);
  eq('and is not coloured', c.cls, 'big');

  // twenty days is too short to judge, whatever the numbers say
  c = await run(20, 2000);
  eq('under six weeks: too early, and says how far along', /^Too early to judge: 20 of 42 days/.test(c.sub), true);
  eq('too early is never amber', c.cls, 'big');

  // eating 1,500 while the weight stays flat: NutriBoii counted a deficit of
  // 1,672 - 1,500 = 172 a day that his weight never showed. That is the
  // direction that gains fat, and it is red.
  {
    const rows = [], body = [BODY_HEAD];
    for (let i = 0; i < 50; i++) {
      const date = new Date(Date.UTC(2026, 9, 4 - 49 + i)).toISOString().slice(0, 10);
      rows.push({ date, cal: 1500, bmr: 1672 });
      body.push(bodyRow(date, '80.00', '7:30 AM'));
    }
    const app = await boot({ daily: daily(rows), base: BASE, body: body.join('\n') });
    click(app, '[data-view="trends"]');
    const x = [...app.d.querySelectorAll('#view-trends .cell')].find(y => /Your weight says/.test(T(y)));
    eq('too generous is red, and says what it costs',
       [T(x.querySelector('.big')), x.querySelector('.big').className,
        /^Outside the range: NutriBoii is too generous by 172 kcal a day, so following it gains fat\./.test(T(x.querySelector('.sub')))],
       ['0kcal/day deficit ± 0', 'big bad', true]);
    app.w.close();
  }
}

console.log('\n=== the scale stopped arriving: the check stops with it, and the page says so ===');
{
  /* 18 Oct 2026: the last weigh-in. Four weeks on, the check still ran its
   * window to yesterday: weight fitted to October, food averaged into
   * November, printed as one period.
   *
   * Here: sixty days of food, 6 Aug to 4 Oct, eating 2,000 for the first fifty
   * and 3,000 for the last ten; weigh-ins on the first fifty only (to 24 Sep),
   * falling 0.02 kg a day. The window must end on 24 Sep:
   *   weight shows a deficit of 0.02 x 7700 = 154 over those 50 days, and
   *   NutriBoii counted 1,672 - 2,000 = a surplus of 328
   * Run to yesterday instead, the counted surplus averages
   * (50 x 328 + 10 x 1,328) / 60 = 495: ten days of eating with no weight
   * behind them. */
  const rows = [], body = [BODY_HEAD];
  for (let i = 0; i < 60; i++) {
    const date = new Date(Date.UTC(2026, 9, 4 - 59 + i)).toISOString().slice(0, 10);
    rows.push({ date, cal: i < 50 ? 2000 : 3000, bmr: 1672 });
    if (i < 50) body.push(bodyRow(date, (80 - 0.02 * i).toFixed(2), '7:30 AM'));
  }
  const app = await boot({ daily: daily(rows), base: [BASE_HEAD, '2026-09-11,75.9,20.6,15.6,34.3,1672,'].join('\n'), body: body.join('\n') });
  eq('Today says the weigh-ins stopped, since when, and from which scale', [...app.d.querySelectorAll('#view-today .stale')].map(T),
     ['No weigh-in from the Mi scale via Google Fit has arrived since 24 Sept (11 days). If you have weighed in since, the scale’s link to the phone has stopped. Steps are being priced at that last weight.']);
  click(app, '[data-view="trends"]');
  const c = [...app.d.querySelectorAll('#view-trends .cell')].find(x => /Your weight says/.test(T(x)));
  eq('the check uses only the days it has weight for', T(c.querySelector('.big')), '154kcal/day deficit ± 0');
  eq('and says where it stops, and why', T(c.querySelector('.sub')),
     'Outside the range: NutriBoii is too strict by 482 kcal a day. NutriBoii counted a surplus of 328 a day over the same 50 days. ' +
     'From 50 morning weigh-ins, 6 Aug to 24 Sept. No weigh-in has arrived since, so it stops there.');
  eq('the Health Report carries the same warning', [...app.d.querySelectorAll('#view-trends .stale')]
     .filter(x => /^No weigh-in from the Mi scale/.test(T(x))).length, 1);
  eq('clean', [app.errors, badTokens(app)], [[], []]);
  app.w.close();
}

console.log('\n=== activity_factor_pct: the activity is scaled to what his weight supports ===');
{
  const T50 = 'Key,Value,Unit,Notes\nactivity_factor_pct,50,%,';
  // 1 Oct: 10,000 steps at that morning's 76.0 kg = 304 of activity, BMR 1,672.
  //   at 100%: 1,976.   at 50%: 152 -> 1,824, and the BMR is untouched.
  const full = await boot({ daily: daily(HISTORY.concat([todayRow(900)])), base: BASE, body: BODY });
  openDay(full, '2026-10-01');
  eq('unset, every activity calorie counts, and no Adjustment line', burnRows(full),
     ['BMR = 1,672', 'Steps (10,000) = +304', 'Burn = 1,976']);
  full.w.close();
  const half = await boot({ daily: daily(HISTORY.concat([todayRow(900)])), base: BASE, body: BODY, targets: T50 });
  const r = openDay(half, '2026-10-01');
  eq('at 50: the full total first, then the Adjustment, then the burn',
     [r['Burned (TDEE)'], burnRows(half)], ['1,824 kcal', ['BMR = 1,672', 'Steps (10,000) = +304',
       'Total burn before adjustment = 1,976', 'Adjustment = −152', 'Burn = 1,824']]);
  click(half, '#daySheet .row.burn-adj [data-act="adjInfo"]');
  const note = half.d.querySelector('#daySheet .row-note.adj-note');
  eq('the (i) opens what the Adjustment is', [note.hidden, /counted at 50%/.test(T(note))], [false, true]);

  /* 2 Oct at 50%: the parts as shown add to 1,672 + 380 + 249 = 2,301; the
   * activity 629.61 at half is 314.81, so the burn is 1,986.81 -> 1,987, and
   * the Adjustment takes the rest: 1,987 - 2,301 = -314. */
  openDay(half, '2026-10-02');
  eq('a gym day at 50%: every line adds up, and the burn is the true one', burnRows(half), [
    'BMR = 1,672', 'Workouts (450, less 70 resting) = +380', 'Steps outside workouts (8,200) = +249',
    'Total burn before adjustment = 2,301', 'Adjustment = −314', 'Burn = 1,987']);
  eq('and it adds up', addsUp(burnRows(half)), true);
  eq('it never mentions Samsung', /samsung/i.test(T(half.d.querySelector('#daySheet'))), false);
  eq('clean', [half.errors, badTokens(half)], [[], []]);
  half.w.close();

  /* What the weight supports. Fifty days to yesterday, weight flat at 80.00,
   * eating 1,822 a day on 5,000 steps: 5000 x 0.0004 x 80 = 160 of activity,
   * so the formula says 1,832. Flat weight says the burn is what he ate,
   * 1,822: activity of 150, which is 150 / 160 = 94% of the formula's. */
  const run = async (targets) => {
    const rows = [], body = [BODY_HEAD];
    for (let i = 0; i < 50; i++) {
      const date = new Date(Date.UTC(2026, 9, 4 - 49 + i)).toISOString().slice(0, 10);
      rows.push({ date, cal: 1822, steps: 5000, bmr: 1672 });
      body.push(bodyRow(date, '80.00', '7:30 AM'));
    }
    const app = await boot({ daily: daily(rows), base: BASE, body: body.join('\n'), targets });
    click(app, '[data-view="trends"]');
    const c = [...app.d.querySelectorAll('#view-trends .cell')].find(x => /Your weight says/.test(T(x)));
    const out = T(c.querySelector('.sub'));
    app.w.close();
    return out;
  };
  eq('the check names the setting that would match his weight', await run(),
     'Outside the range: NutriBoii is too generous by 10 kcal a day, so following it gains fat. NutriBoii counted a deficit of 10 a day over the same 50 days. ' +
     'From 50 morning weigh-ins, 16 Aug to 4 Oct. To match your weight, set activity_factor_pct to 94 in the Targets tab.');
  // 160 x 0.94 = 150.4 -> 1,822, exactly what the weight says
  eq('and once set, says the weight agrees', await run('Key,Value,Unit,Notes\nactivity_factor_pct,94,%,'),
     'Inside the range: NutriBoii’s numbers stand. NutriBoii counted a deficit of 0 a day over the same 50 days. ' +
     'From 50 morning weigh-ins, 16 Aug to 4 Oct. Activity is counted at 94% (activity_factor_pct in the Targets tab). Your weight agrees with that.');
}

console.log('\n=== the adjustment for estimated meals ===');
{
  /* Targets: activity_factor_pct 62 (the old method) and estimate_adjust_pct 15.
   *
   * 4 Oct is on the new method (EstAdjPct 15 in its row): 12,000 steps and a
   * 40-min walk of 200 kcal at 75.5 kg, activity 153.56 + 289.92 = 443.48,
   * counted in full: 1672 + 443.48 = 2,115. Its diary:
   *    chicken rice 520 estimate, Sukiya bowl 600 chain, protein shake 255
   *    label, kaya toast 300 with no source (an estimate) = 1,675 in lines,
   *    and 1,800 logged, so 125 no line accounts for (an estimate)
   *    estimate 520 + 300 + 125 = 945, chain 600
   *    adjustment 15% x (945 + 600/3) = 15% x 1,145 = 171.75 -> 172
   *    its fat 172/9 = 19.1, so 60 logged counts as 79.1: amber
   *    eaten 1,800 + 172 = 1,972; deficit 2,115 - 1,972 = 143
   *
   * 1 Oct is from before: 10,000 steps at 76.0 = 304, at 62%: 188.48, 1,860.
   *
   * Today (14:00) follows the Targets tab: 15%. 4,300 steps at 75.2, 129.34,
   * counted in full. Diary: chicken rice 520 estimate, protein shake 255
   * label = 775 logged, 23 g fat.
   *    adjustment 15% x 520 = 78; fat 78/9 = 8.7, so 31.7 counted
   *    eaten 775 + 78 = 853
   * The forecast prices the six days' activity the way TODAY counts it, in
   * full: 91.56, 244.16, 304, 629.61, 175, 443.48, a mean of 314.635, so
   *    1709 + 129.34 + (314.635 - 129.34) x 600/1440 = 1,915.55 -> 1,920
   * (at the old days' 62% it would be 1,870, a plan 50 too low). 85% of
   * 1,920 is 1,632, under the BMR: plan 1,709. Left: 1,709 - 853 = 856. */
  const T15 = 'Key,Value,Unit,Notes\nactivity_factor_pct,62,%,\nestimate_adjust_pct,15,%,';
  const OCT4 = '- chicken rice (520 kcal, P30 F18 C60, estimate)\n- Sukiya bowl (600 kcal, P25 F20 C80, chain)\n' +
               '- protein shake (255 kcal, P33 F5 C20, label)\n- kaya toast (300 kcal, P8 F12 C40)';
  const hist = HISTORY.map(r => r.date === '2026-10-04' ? Object.assign({}, r, { f: 60, notes: OCT4, adj: 15 }) : r);
  const today = { date: TODAY, cal: 775, p: 63, f: 23, c: 80, steps: 4300, bmr: 1709,
                  notes: '- chicken rice (520 kcal, P30 F18 C60, estimate)\n- protein shake (255 kcal, P33 F5 C20, label)' };
  const app = await boot({ daily: daily(hist.concat([today])), base: BASE, body: BODY, targets: T15 });
  const h = hero(app);
  eq('left in plan: 1,709 - (775 + 78) = 856', [h.num, h.cap], ['856', 'left in plan']);
  eq('eaten counts the adjustment, and says so', [h.eaten, T(h.el.querySelector('.hero-eaten span:last-child'))],
     ['853', 'incl. +78 for estimates']);
  eq('the forecast counts the usual days\' activity in full (1,920, not 1,870)', h.tanks[1], 'Burn ~1,920 | 0 of 211');
  eq('the panel: logged, the adjustment, then eaten', h.panel.slice(4, 7),
     ['logged = 775', 'adjustment for estimated meals = +78', 'eaten = 853']);
  eq('fat counts its share, and says how much', [h.macros[1], h.macroWords[1]],
     ['Fat 32 / 70 g', '38 g left before the limit. Includes 8.7 g for estimated meals.']);
  eq('each meal says where its numbers came from, and what that adds',
     [...app.d.querySelectorAll('#view-today .meal-n small')].map(T), ['estimate +15%', 'label']);
  click(app, '#view-today .hp-row.burn-eadj [data-act="adjInfo"]');
  const note = app.d.querySelector('#view-today .hp-row.burn-eadj + .adj-note');
  eq('its (i) says what it is, with today\'s numbers', [note.hidden,
     /counted 15% higher, and meals from chains that publish their nutrition a third of that/.test(T(note)),
     /So far today: 520 kcal of estimates add 78 kcal, and 8.7 g of fat/.test(T(note))], [false, true, true]);
  eq('yesterday\'s strip: eaten with its adjustment, the deficit said as one',
     [...app.d.querySelectorAll('.lastday > *')].map(T),
     ['Yesterday · Busy · done', '+143kcal deficit', '1,972 eaten (incl. +172 for estimates) · 2,115 burned · target 1,798 · goal +317']);

  let r = openDay(app, '2026-10-04');
  eq('a finished day on the new method: logged, adjustment, eaten, and the deficit after it',
     [r['Logged'], r['Adjustment for estimated meals'], r['Eaten'], r['Burned (TDEE)'], r['Deficit']],
     ['1,800 kcal', '+172 kcal', '1,972 kcal', '2,115 kcal', '+143 kcal']);
  eq('its fat: what counts, and what it is made of', r['Fat'], '79.1 g (60 logged + 19.1 for estimated meals)');
  const b4 = burnRows(app);
  eq('its burn has no activity Adjustment line: the activity counts in full',
     [b4[0], b4[b4.length - 1], b4.some(l => /Adjustment/.test(l)), addsUp(b4)], ['BMR = 1,672', 'Burn = 2,115', false, true]);
  click(app, '#daySheet [data-act="adjInfo"]');
  eq('the day sheet\'s (i) counts that day\'s meals',
     /This day: 945 kcal of estimates and 600 of chain meals add 172 kcal, and 19.1 g of fat/.test(T(app.d.querySelector('#daySheet .row-note.adj-note'))), true);
  r = openDay(app, '2026-10-01');
  eq('a day from before the switch stays as it was: 62% activity, nothing added',
     [r['Calories'], r['Burned (TDEE)'], r['Logged']], ['2,100 kcal', '1,860 kcal', undefined]);
  eq('...with its activity Adjustment line', burnRows(app).some(l => /^Adjustment = /.test(l)), true);
  eq('clean', [app.errors, badTokens(app)], [[], []]);
  app.w.close();

  // Without estimate_adjust_pct, today is on the old method; 4 Oct keeps its own 15%.
  const off = await boot({ daily: daily(hist.concat([today])), base: BASE, body: BODY,
                           targets: 'Key,Value,Unit,Notes\nactivity_factor_pct,62,%,' });
  const ho = hero(off);
  eq('the setting is the switch: today has no adjustment without it', [ho.eaten, ho.panel.some(p => /estimated/.test(p))], ['775', false]);
  eq('...and a finished day keeps the method its row says', openDay(off, '2026-10-04')['Adjustment for estimated meals'], '+172 kcal');
  off.w.close();
  // The Targets tab did not load (or has no value) but today's row is
  // stamped: today keeps its adjustment rather than showing the most
  // generous numbers there are.
  const lost = await boot({ daily: daily(hist.concat([Object.assign({}, today, { adj: 15 })])), base: BASE, body: BODY });
  eq('no Targets value: today falls back to its own row (853 eaten)', hero(lost).eaten, '853');
  lost.w.close();

  // Past the burn on the new method: the one number is the surplus, adjustment and all.
  const over = await boot({ daily: daily(hist.concat([Object.assign({}, today, { cal: 1945,
    notes: '- chicken rice (520 kcal, P30 F18 C60, estimate)\n- nasi lemak (1170 kcal, P30 F60 C120, estimate)\n- protein shake (255 kcal, P33 F5 C20, label)' })])),
    base: BASE, body: BODY, targets: T15 });
  // 15% x (520 + 1,170) = 253.5 -> 254 (rounded half up); eaten 2,199; 2,199 - 1,920 = 279
  eq('the surplus includes the adjustment', [hero(over).num, hero(over).cap], ['279', 'surplus']);
  over.w.close();
}

console.log('\n=== the scale check on the adjustment for estimated meals ===');
{
  /* Fifty days to yesterday, all on the new method at 15%, 5,000 steps at
   * 80 kg = 160 of activity, counted in full: 1672 + 160 = 1,832. Each day
   * logs 1,822: 1,000 of hawker food and 822 from labels, so 150 is added and
   * NutriBoii counts 1,832 - 1,972 = a surplus of 140.
   *   weight flat:      the real intake was the burn, 1,832; only 10 a day
   *                     went unlogged: 10 / 1,000 = 1%. Set it to 1.
   *   gaining 0.02/day: 154 a day more eaten than burned: 1,832 + 154 - 1,822
   *                     = 164 unlogged, 16.4% of the estimates: within 2 of
   *                     15, so the weight agrees. */
  const run = async (opts) => {
    const rows = [], body = [BODY_HEAD];
    for (let i = 0; i < 50; i++) {
      const date = new Date(Date.UTC(2026, 9, 4 - 49 + i)).toISOString().slice(0, 10);
      const isNew = i >= (opts.oldDays || 0);
      rows.push({ date, cal: 1822, steps: 5000, bmr: 1672, adj: isNew ? 15 : '',
                  notes: '- hawker lunch (1000 kcal, P40 F40 C100, estimate)\n- home dinner (822 kcal, P60 F20 C90, label)' });
      body.push(bodyRow(date, (80 + (opts.gain || 0) * i).toFixed(2), '7:30 AM'));
    }
    const app = await boot({ daily: daily(rows), base: BASE, body: body.join('\n'),
      targets: 'Key,Value,Unit,Notes\nactivity_factor_pct,62,%,\nestimate_adjust_pct,15,%,' });
    click(app, '[data-view="trends"]');
    const c = [...app.d.querySelectorAll('#view-trends .cell')].find(x => /Your weight says/.test(T(x)));
    const out = T(c.querySelector('.sub'));
    app.w.close();
    return out;
  };
  let s = await run({});
  eq('flat weight: NutriBoii is too strict, and says what to set',
     [/^Outside the range: NutriBoii is too strict by 140 kcal a day\. NutriBoii counted a surplus of 140 a day/.test(s),
      / Estimated meals are counted 15%, chain meals 5% higher \(estimate_adjust_pct in the Targets tab\)\. To match your weight, set estimate_adjust_pct to 1 \(now 15\)\.$/.test(s)],
     [true, true]);
  s = await run({ gain: 0.02 });
  eq('gaining as the log says: the weight agrees with 15%', / Your weight agrees with that\.$/.test(s), true);
  // the first 20 days before the switch: only 30 on the new method, too few to set it by
  s = await run({ oldDays: 20 });
  eq('days before the switch are named, and the recommendation waits for 42 days',
     / 20 of these days are from before that, with activity counted at 62%\. What your weight supports for it needs 42 days on this method: 30 so far\.$/.test(s), true);
}

console.log('\n=== the InBody H30 is the weigh-in scale: the warning watches it, and names it ===');
{
  const INB = 'com.inbody2014.inbody';
  const BODY10 = 'Date,Weight_kg,BodyFat_pct,LeanMass_kg,BoneMass_kg,BodyWater_kg,BMI,Source,Measured,Device';
  const h30Row = (date, kg) => [date, kg, '19.6', '', '', '', '', INB, date + ' 7:30 AM', 'InBody H30'].join(',');
  const miRow = (date, kg) => [date, kg, '', '', '', '', '', FIT, date + ' 7:40 AM', ''].join(',');

  // The Mi scale's last weigh-in is 28 Sept, a week ago; the H30 sent a scan
  // yesterday that has reached Baselines but not yet the Body Log. A scan is
  // a weigh-in now, so nothing has stopped: no warning.
  const base = [BASE_HEAD, '2026-09-11,75.9,20.6,15.6,34.3,1672,',
                '2026-10-04,75.4,19.6,,,1680,"7:30 AM, from the InBody app · InBody H30"'].join('\n');
  let app = await boot({ daily: daily(HISTORY.concat([todayRow(900)])), base,
                         body: [BODY10, miRow('2026-09-27', 76.0), miRow('2026-09-28', 76.1)].join('\n') });
  eq('a retired Mi scale raises no warning once the H30 is sending', app.d.querySelectorAll('.stale').length, 0);
  app.w.close();

  // The H30's weigh-ins stop on 1 Oct: four days before the pinned 5 Oct.
  app = await boot({ daily: daily(HISTORY.concat([todayRow(900)])),
                     base: [BASE_HEAD, '2026-09-11,75.9,20.6,15.6,34.3,1672,'].join('\n'),
                     body: [BODY10, h30Row('2026-09-30', 75.5), h30Row('2026-10-01', 75.4)].join('\n') });
  eq('when the H30 stops, the warning names it and says what fixed it last time',
     [...app.d.querySelectorAll('#view-today .stale')].map(T),
     ['No weigh-in from the InBody H30 has arrived since 1 Oct (4 days). If you have weighed in since, the InBody app’s link ' +
      'to Health Connect has stopped. Last time, clearing the InBody app’s data and linking it again fixed it. Steps are ' +
      'being priced at that last weight.']);
  app.w.close();
}

console.log('\n=== the scale check never mixes two scales ===');
{
  /* Fifty mornings on the Mi scale, 6 Aug to 24 Sept, flat at 80.00, then the
   * InBody H30 from 30 Sept, reading 0.5 kg lighter. Eating the BMR (1,672)
   * with no activity: NutriBoii counts 0, flat weight shows 0. Mixed into one
   * trend, the switch would read as half a kilo lost: a deficit that never
   * happened. Until the H30 has six weeks of its own, the check stays on the
   * Mi scale, and says why. */
  const INB = 'com.inbody2014.inbody';
  const BODY10 = 'Date,Weight_kg,BodyFat_pct,LeanMass_kg,BoneMass_kg,BodyWater_kg,BMI,Source,Measured,Device';
  const run = async (miDays, h30Days) => {
    const rows = [], body = [BODY10];
    const total = miDays + 5 + h30Days;
    for (let i = 0; i < total; i++) {
      const date = new Date(Date.UTC(2026, 9, 4 - (total - 1) + i)).toISOString().slice(0, 10);
      rows.push({ date, cal: 1672, bmr: 1672 });
      if (i < miDays) body.push([date, '80.00', '', '', '', '', '', FIT, date + ' 7:30 AM', ''].join(','));
      else if (i >= miDays + 5) body.push([date, '79.50', '', '', '', '', '', INB, date + ' 7:30 AM', 'InBody H30'].join(','));
    }
    const app = await boot({ daily: daily(rows), base: BASE, body: body.join('\n') });
    click(app, '[data-view="trends"]');
    const c = [...app.d.querySelectorAll('#view-trends .cell')].find(x => /Your weight says/.test(T(x)));
    const out = { big: T(c.querySelector('.big')), sub: T(c.querySelector('.sub')) };
    app.w.close();
    return out;
  };
  let c = await run(50, 5);
  eq('five H30 days: still judged on the Mi scale alone, flat, so no phantom deficit', c.big, '0kcal/day deficit ± 0');
  eq('...and it says whose weigh-ins those are, and when the H30 takes over',
     / From 50 morning weigh-ins, 6 Aug to 24 Sept\. Those weigh-ins are from the Mi scale via Google Fit, which you no longer use\. The InBody H30 takes over once it has six weeks of morning weigh-ins: 5 days so far, from 30 Sept\./.test(c.sub), true);
  c = await run(20, 45);
  eq('six weeks of H30: judged on the H30 alone (45 weigh-ins), not the Mi scale',
     [c.big, / From 45 morning weigh-ins, 21 Aug to 4 Oct\./.test(c.sub), /Mi scale/.test(c.sub)], ['0kcal/day deficit ± 0', true, false]);
}

console.log('\n=== deleting a scan from the Health Report ===');
{
  const ADDR = 'https://script.google.com/macros/s/AKfyTEST123/exec?token=sekret%2B1&action=sync';
  const app = await boot({ daily: daily(HISTORY.concat([todayRow(900)])), base: BASE, body: BODY });
  click(app, '[data-view="trends"]');
  const calls = [], realFetch = app.w.fetch;
  let reply = { ok: true, action: 'deletescan', summary: 'Deleted the 2026-10-04 scan (76.3 kg). That reading will not be imported again.' };
  app.w.fetch = url => {
    if (/script\.google\.com/.test(url)) {
      calls.push(url);
      // the sheet as it is after the delete: the 4 Oct scan gone
      if (reply.ok) app.tabs.base = [BASE_HEAD, '2026-09-11,75.9,20.6,15.6,34.3,1672,'].join('\n');
      return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify(reply)) });
    }
    return realFetch(url);
  };
  const panel = () => app.d.querySelector('#scanDel .scan-del-panel');
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 5)); await loaded(app); };

  eq('every scan has a delete control, named for its date',
     [...app.d.querySelectorAll('#view-trends .scan-del')].map(b => b.getAttribute('aria-label')),
     ['Delete the 4 Oct scan', 'Delete the 11 Sept scan']);
  click(app, '[data-act="delScan"][data-date="2026-10-04"]');
  eq('it asks first, naming the scan', /^Delete the scan of 4 Oct 2026 \(76\.3 kg, 18\.7% body fat\)\?/.test(T(panel())), true);
  eq('a phone not yet connected is asked for the HC Webhook address', !!app.d.querySelector('#apiAddr'), true);
  click(app, '[data-act="delScanCancel"]');
  eq('Cancel closes it, nothing sent', [panel(), calls.length], [null, 0]);

  click(app, '[data-act="delScan"][data-date="2026-10-04"]');
  app.d.querySelector('#apiAddr').value = 'https://example.com/not-it';
  click(app, '[data-act="delScanGo"]');
  eq('an address that is not the webhook is refused, nothing sent',
     [/That is not the HC Webhook address/.test(T(panel())), calls.length], [true, 0]);

  app.d.querySelector('#apiAddr').value = ADDR;
  click(app, '[data-act="delScanGo"]');
  await settle();
  eq('the delete goes to the API with the token, the date and confirm=yes', calls,
     ['https://script.google.com/macros/s/AKfyTEST123/exec?token=sekret%2B1&action=deletescan&date=2026-10-04&confirm=yes&format=json']);
  eq('the address is kept on this phone, and nowhere in the page',
     [JSON.parse(app.w.localStorage.getItem('nutriboii.api')), /sekret/.test(app.d.body.innerHTML)],
     [{ url: 'https://script.google.com/macros/s/AKfyTEST123/exec', token: 'sekret+1' }, false]);
  eq('it says what happened', T(panel()), 'Deleted the 2026-10-04 scan (76.3 kg). That reading will not be imported again.');
  eq('and the scan history reloads without it', [...app.d.querySelectorAll('#view-trends .scan-del')].length, 1);

  // refused, and cut off: each says what is known, and why
  reply = { ok: false, error: 'Sheet is busy.' };
  click(app, '[data-act="delScan"][data-date="2026-09-11"]');
  click(app, '[data-act="delScanGo"]');
  await settle();
  eq('a refusal gives the reason', T(app.d.querySelector('#scanDel .err')), 'Nothing was deleted: Sheet is busy. Try again in a minute.');
  click(app, '[data-act="delScanCancel"]');
  const answering = app.w.fetch;
  app.w.fetch = url => /script\.google\.com/.test(url) ? Promise.reject(new Error('Failed to fetch')) : answering(url);
  click(app, '[data-act="delScan"][data-date="2026-09-11"]');
  click(app, '[data-act="delScanGo"]');
  await settle();
  eq('no answer is not called "nothing deleted"', /^No answer came back \(Failed to fetch\), so the scan may or may not be deleted/.test(T(app.d.querySelector('#scanDel .err'))), true);
  click(app, '[data-act="delScanCancel"]');
  app.w.fetch = answering;

  // the next time, no address to paste; and a token the API rejects is forgotten
  reply = { ok: false, error: 'Bad or missing token.' };
  click(app, '[data-act="delScan"][data-date="2026-09-11"]');
  eq('a connected phone is not asked again, and can disconnect',
     [!!app.d.querySelector('#apiAddr'), !!app.d.querySelector('[data-act="apiForget"]')], [false, true]);
  click(app, '[data-act="delScanGo"]');
  await settle();
  eq('a rejected token: nothing deleted, the address forgotten, and asked for again',
     [/^The address was not accepted \(Bad or missing token\.\)/.test(T(app.d.querySelector('#scanDel .err'))),
      app.w.localStorage.getItem('nutriboii.api'), !!app.d.querySelector('#apiAddr'),
      [...app.d.querySelectorAll('#view-trends .scan-del')].length], [true, null, true, 1]);
  eq('clean', [app.errors, badTokens(app)], [[], []]);
  app.w.close();
}

console.log('\n=== deleting: one request at a time, and the page reloads after it ===');
{
  const ADDR = 'https://script.google.com/macros/s/AKfyTEST123/exec?token=t0k&action=sync';
  const app = await boot({ daily: daily(HISTORY.concat([todayRow(900)])), base: BASE, body: BODY });
  app.w.localStorage.setItem('nutriboii.api', JSON.stringify({ url: 'https://script.google.com/macros/s/AKfyTEST123/exec', token: 't0k' }));
  click(app, '[data-view="trends"]');
  const calls = [], realFetch = app.w.fetch;
  let release;
  app.w.fetch = url => {
    if (!/script\.google\.com/.test(url)) return realFetch(url);
    calls.push(url);
    return new Promise(res => { release = () => {
      app.tabs.base = [BASE_HEAD, '2026-09-11,75.9,20.6,15.6,34.3,1672,'].join('\n');
      res({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify({ ok: true, summary: 'Deleted the 2026-10-04 scan (76.3 kg).' })) });
    }; });
  };
  click(app, '[data-act="delScan"][data-date="2026-10-04"]');
  click(app, '[data-act="delScanGo"]');
  click(app, '[data-act="delScan"][data-date="2026-09-11"]');
  click(app, '[data-act="delScanCancel"]');
  click(app, '[data-act="delScanGo"]');
  eq('while a delete is on its way, other taps wait: one request, still busy',
     [calls.length, T(app.d.querySelector('#scanDel [data-act="delScanGo"]'))], [1, 'Deleting…']);
  release();
  for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 5));
  await loaded(app);
  eq('when it lands, the page reads the sheet again: one scan left',
     [T(app.d.querySelector('#scanDel .scan-del-panel')), [...app.d.querySelectorAll('#view-trends .scan-del')].length],
     ['Deleted the 2026-10-04 scan (76.3 kg).', 1]);
  eq('clean', [app.errors, badTokens(app)], [[], []]);
  app.w.close();
}

console.log('\n=== one scale\'s history is not split by how its Source was written ===');
{
  /* Fifty Mi mornings, the last eight recorded with Source "unknown", then one
   * H30 reading. Grouping by the exact Source text cut the Mi history to eight
   * and the check to nothing (found in review, 6 Dec 2026). */
  const BODY10 = 'Date,Weight_kg,BodyFat_pct,LeanMass_kg,BoneMass_kg,BodyWater_kg,BMI,Source,Measured,Device';
  const rows = [], body = [BODY10];
  for (let i = 0; i < 51; i++) {
    const date = new Date(Date.UTC(2026, 9, 4 - 50 + i)).toISOString().slice(0, 10);
    rows.push({ date, cal: 1672, bmr: 1672 });
    const src = i === 50 ? 'com.inbody2014.inbody' : i >= 42 ? 'unknown' : FIT;
    body.push([date, i === 50 ? '79.50' : '80.00', '', '', '', '', '', src, date + ' 7:30 AM', i === 50 ? 'InBody H30' : ''].join(','));
  }
  const app = await boot({ daily: daily(rows), base: BASE, body: body.join('\n') });
  click(app, '[data-view="trends"]');
  const c = [...app.d.querySelectorAll('#view-trends .cell')].find(x => /Your weight says/.test(T(x)));
  eq('all fifty Mi mornings are judged together, and the H30 is named as the one taking over',
     [/From 50 morning weigh-ins/.test(T(c)), /The InBody H30 takes over/.test(T(c)), /from the unknown/.test(T(c))], [true, true, false]);
  app.w.close();
}

console.log('\n=== scans: asked about after three weeks, quiet before; fresh data warns of nothing ===');
{
  // BASE: the newest scan is 4 Oct, yesterday. BODY: a weigh-in this morning.
  const fresh = await boot({ daily: daily(HISTORY.concat([todayRow(900)])), base: BASE, body: BODY });
  click(fresh, '[data-view="trends"]');
  eq('nothing stale, nothing said', fresh.d.querySelectorAll('.stale').length, 0);
  const pace = [...fresh.d.querySelectorAll('#view-trends .cell')].find(c => /Pace to/.test(T(c)));
  eq('the pace names the scan it starts from, not "today"', /from 18.7% at the 4 Oct scan./.test(T(pace)), true);
  fresh.w.close();

  // The newest scan 11 Sept: 24 days before the pinned 5 Oct.
  const old = await boot({ daily: daily(HISTORY.concat([todayRow(900)])), body: BODY,
    base: [BASE_HEAD, '2026-08-24,76.3,20.8,15.9,34.2,1674,', '2026-09-11,75.9,20.6,15.6,34.3,1672,'].join('\n') });
  eq('Today stays quiet about scans: they are not daily', old.d.querySelectorAll('#view-today .stale').length, 0);
  click(old, '[data-view="trends"]');
  eq('the Health Report asks', [...old.d.querySelectorAll('#view-trends .stale')].map(T),
     ['The last InBody scan to arrive is 11 Sept (24 days ago). If you have scanned since, it has not reached NutriBoii, and your BMR and pace are still that scan’s.']);
  eq('clean', [old.errors, badTokens(old)], [[], []]);
  old.w.close();
}

console.log('\n=== the pace never mixes the gym InBody with the H30 ===');
{
  // Gym scans flat at 15.6 kg of fat; the H30 from 5 Dec loses 0.05 kg a day
  // (0.35 a week) at 60 kg lean, from 14.0 kg.
  const cell = async (days, every) => {
    const base = [BASE_HEAD, '2026-10-20,75.6,20.6,15.6,34.3,1672,', '2026-11-20,75.6,20.6,15.6,34.3,1672,'];
    for (let i = 0; i < days; i += every) {
      const f = 14 - 0.05 * i;
      base.push([new Date(Date.UTC(2026, 11, 5 + i)).toISOString().slice(0, 10), (60 + f).toFixed(3), (f / (60 + f) * 100).toFixed(2), f.toFixed(3), '', 1660, ''].join(','));
    }
    const app = await boot({ daily: daily(HISTORY), base: base.join('\n') }, { now: Date.UTC(2026, 11, 5 + days - 1, 6) });
    click(app, '[data-view="trends"]');
    const c = [...app.d.querySelectorAll('#view-trends .cell')].find(x => /Pace to/.test(T(x)));
    const out = [T(c.querySelector('.big')), T(c), app.errors.concat(badTokens(app))];
    app.w.close();
    return out;
  };
  const early = await cell(14, 1);
  eq('two weeks of H30 scans: too early, and it says why',
     [early[0], /InBody H30 has 14 scans over 14 days/.test(early[1]), early[2]], ['Too early', true, []]);
  // Day 42 (i=41): 11.95 kg of fat. 15% at 60 lean is 10.588: 1.362 to go
  // at 0.35 a week = 3.9 weeks. With the gym scans in the fit it is slower.
  const ready = await cell(42, 1);
  eq('six weeks in, the H30 alone sets it: ~4 weeks', [ready[0], ready[2]], ['~4weeks', []]);
}

console.log('\n=== a sheet still on the old column names ===');
{
  // Before the migration: Calories and TDEE_Target, no ExerciseMin, and an
  // ActiveCal of 615 that must NOT count (Samsung never shares the real one).
  // No weigh-ins and no scans: steps are priced at 75 kg.
  //   1672 + 10,000 x 0.03 = 1,972
  const OLD = 'Date,DayType,Calories,Protein_g,Fat_g,Carbs_g,Steps,ActiveCal,ExerciseCal,BMR,TDEE_Target,Deficit,GymDay,Notes\n' +
              '2026-10-04,,1800,140,55,180,10000,615,,1672,2272,472,,';
  const app = await boot({ daily: OLD });
  const r = openDay(app, '2026-10-04');
  eq('Calories still reads as what was eaten', r.Calories, '1,800 kcal');
  eq('the burn is recomputed, and ActiveCal plays no part', [r['Burned (TDEE)'], r.Deficit], ['1,972 kcal', '+172 kcal']);
  const h = app.d.querySelector('#view-today .hero');
  eq('no row for today: the empty card, same shell', [T(h.querySelector('.hero-num')), T(h.querySelector('.hero-cap'))],
     ['No data logged', 'nothing written for today yet']);
  eq('no script errors', app.errors, []);
  app.w.close();
}

console.log('\n=== no forecast yet: claims nothing ===');
{
  // A first day, no history and no activity: eaten is all there is to say.
  // BMR so far: 1709 x 840/1440 = 997.
  const app = await boot({ daily: daily([{ date: TODAY, cal: 600, bmr: 1709 }]) });
  const h = hero(app);
  eq('the headline is just what was eaten', [h.num, h.cap, h.tone], ['600', 'eaten so far', '']);
  eq('one tank: what was eaten, against the BMR', h.tanks, ['BMR 1,709 | 600 of 1,709']);
  eq('the note', h.note, 'no forecast yet · nothing claimed');
  eq('the panel', h.panel, ['eaten = 600', 'burned so far = 997', 'BMR floor = 1,709',
     'forecast burn = needs 3 days', 'plan = —']);
  eq('no script errors', app.errors, []);
  app.w.close();
}

console.log('\n=== every tab has an icon and its name, on the phone and the desktop ===');
{
  const app = await boot({ daily: daily([{ date: TODAY, cal: 600, bmr: 1709 }]) });
  for (const bar of ['#navTabs', '#navRail']) {
    const tabs = [...app.d.querySelectorAll(bar + ' button')];
    eq(bar + ': four tabs, each named', tabs.map(b => T(b)), ['Today', 'Week', 'Health Report', 'History']);
    eq(bar + ': each with a drawn icon, hidden from screen readers',
       tabs.map(b => { const s = b.querySelector('svg.nav-ic');
                       return !!s && s.getAttribute('aria-hidden') === 'true' && s.children.length > 0; }),
       [true, true, true, true]);
  }
  click(app, '#navTabs [data-view="week"]');
  eq('tapping a tab still switches view, and marks it',
     [app.d.querySelector('#view-week').classList.contains('on'),
      app.d.querySelector('#navTabs [data-view="week"]').getAttribute('aria-current')], [true, 'true']);
  eq('no script errors', app.errors, []);
  app.w.close();
}

console.log('\n=== a scan this morning is today\'s BMR, though the row says otherwise ===');
{
  // 17 Oct 2026: the row was made before the scan, with the last scan's 1,709;
  // the scan that morning read 1,685 and Today kept showing 1,709.
  // BMR so far: 1685 x 840/1440 = 982.9 -> 983.
  const base = BASE + '\n' + TODAY + ',75.4,19.2,,,1685,from the InBody app';
  const app = await boot({ daily: daily([{ date: TODAY, cal: 600, bmr: 1709 }]), base });
  const h = hero(app);
  eq('the BMR tank is the new scan\'s', h.tanks, ['BMR 1,685 | 600 of 1,685']);
  eq('and so is everything built on it', h.panel, ['eaten = 600', 'burned so far = 983',
     'BMR floor = 1,685', 'forecast burn = needs 3 days', 'plan = —']);
  eq('no script errors', app.errors, []);
  app.w.close();
}

console.log('\n=== the diary check stays quiet when it cannot be sure ===');
{
  const quiet = async notes => {
    const app = await boot({ daily: daily(HISTORY.concat([todayRow(900, notes)])), base: BASE, body: BODY });
    const w = app.d.querySelector('#view-today .note-warn');
    app.w.close();
    return w === null;
  };
  eq('within 5 kcal is rounding', await quiet('- Oats (400 kcal)\n- Rice (497 kcal)'), true);
  eq('a meal with no bracket means it cannot add up', await quiet('- Oats (400 kcal)\n- Rice'), true);
  eq('a note that is not a diary', await quiet('felt good today'), true);
  // Since 31 Oct 2026 a bracket carries the meal's macros too. Those lines
  // must still count, or the check would go quiet for every new day.
  eq('meals with macros in the bracket still add up (400 + 500 = 900)',
     await quiet('- Oats (400 kcal, P20 F8 C60)\n- 8:10 AM rice (500 kcal, P12 F0.4)'), true);
  eq('and still get caught when they do not (400 + 520 = 920, total 900)',
     await quiet('- Oats (400 kcal, P20 F8 C60)\n- rice (520 kcal, P12 F1 C110)'), false);
  eq('old and new lines mix', await quiet('- Oats (400 kcal)\n- rice (500 kcal, P12)'), true);
}

console.log('\n=== theme: Auto, Light, Dark, and no Night ===');
{
  const app = await boot({ daily: daily([todayRow(900)]) });
  const st = () => [T(app.d.querySelector('#themeText')), app.d.documentElement.getAttribute('data-theme'),
                    app.w.localStorage.getItem('nutriboii.theme')];
  eq('starts on Auto, following a light phone', st(), ['Auto', 'light', null]);
  click(app, '#themeBtn'); eq('then Light', st(), ['Light', 'light', 'light']);
  click(app, '#themeBtn'); eq('then Dark', st(), ['Dark', 'dark', 'dark']);
  click(app, '#themeBtn'); eq('then back to Auto, not Night', st(), ['Auto', 'light', 'system']);
  app.w.close();

  const dark = await boot({ daily: daily([todayRow(900)]) }, { dark: true });
  eq('Auto on a dark phone is dark', dark.d.documentElement.getAttribute('data-theme'), 'dark');
  dark.w.close();

  const old = await boot({ daily: daily([todayRow(900)]) }, { storage: { 'nutriboii.theme': 'night' } });
  eq('someone still on Night is settled on Auto, and it is saved',
     [T(old.d.querySelector('#themeText')), old.w.localStorage.getItem('nutriboii.theme')], ['Auto', 'system']);
  old.w.close();
}

console.log('\n' + '='.repeat(46));
console.log('  ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);

})().catch(e => { console.log('  CRASH ' + (e && e.stack || e)); process.exit(1); });
