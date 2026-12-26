/* Tests for the parts of app.js that decide what gets REPORTED: which foods
 * are named as fat drivers, and whether a day counts as a gym day.
 *
 *   node assets/app.test.js
 *
 * No dependencies. The functions are lifted out of app.js by their section
 * markers and run in isolation, so this tests the shipped code, not a copy.
 */
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8').replace(/\r\n/g, '\n');

function slice(from, to) {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error('marker not found: ' + (a < 0 ? from : to));
  return src.slice(a, b);
}
const fatDrivers = new Function(slice('var FAT_FOODS', 'function buildDays(') + '\nreturn fatDrivers;')();
const gym = new Function(slice('function gymState', '/** Rolling average deficit') +
  '\nreturn { gymState: gymState, gymLabel: gymLabel };')();

let pass = 0, fail = 0;
function eq(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (ok ? '' : '\n        want ' + JSON.stringify(want) + '\n        got  ' + JSON.stringify(got)));
}

console.log('\n=== fat drivers: false positives that used to happen ===');
eq('"boiled" is not oil',                fatDrivers('3 boiled eggs, chicken breast, rice'), []);
eq('"doughnuts" is doughnuts, not nuts', fatDrivers('two doughnuts at the office'), ['doughnuts']);
eq('"foil" is not oil; coconuts not nuts', fatDrivers('foil-baked fish, coconuts'), ['coconuts']);
eq('peanut butter is one item',           fatDrivers('peanut butter toast'), ['peanut butter']);
eq('ice cream is not also cream',         fatDrivers('ice cream after dinner'), ['ice cream']);

console.log('\n=== fat drivers: negation ===');
eq('oil-free, skinless, no butter',       fatDrivers('oil-free dressing, skinless chicken, no butter'), []);
eq('fat-free is not a "fat ... from" list', fatDrivers('fat-free yogurt from the shop'), []);
eq('skin-off thigh is not chicken skin',  fatDrivers('grilled chicken skin-off thigh'), []);

console.log('\n=== fat drivers: local food that used to be missed ===');
eq('char kway teow + pork belly',         fatDrivers('char kway teow and pork belly'), ['char kway teow', 'pork belly']);
eq('nasi lemak, in the order written',    fatDrivers('nasi lemak with sambal and fried chicken, teh tarik'), ['nasi lemak', 'sambal', 'fried chicken']);
eq('roti prata + curry',                  fatDrivers('roti prata x2 with curry, kopi'), ['roti prata', 'curry']);
eq('"fried carrot cake" is one item',     fatDrivers('hawker night — fried carrot cake, satay'), ['fried carrot cake', 'satay']);
eq('laksa and cake',                      fatDrivers('birthday dinner, laksa and cake'), ['laksa', 'cake']);

console.log('\n=== fat drivers: the note names them itself ===');
eq('your real note from 12 Sept',
   fatDrivers('fat near ceiling from chicken skin-off thigh, fried egg, sambal oil, ikan bilis'),
   ['chicken skin-off thigh', 'fried egg', 'sambal oil', 'ikan bilis']);
eq('"fat over from a + b + c"',           fatDrivers('fat over from chocolate + cashews + olive oil'), ['chocolate', 'cashews', 'olive oil']);
eq('quantities stripped, not discarded',  fatDrivers('fat over from 2 tbsp olive oil + 30g cashews'), ['olive oil', 'cashews']);
eq('"driven by:"',                        fatDrivers('Over by 12g. driven by: cheese, bacon'), ['cheese', 'bacon']);
eq('nothing fatty, nothing reported',     fatDrivers('clean day, hit protein early'), []);
eq('empty note',                          fatDrivers(''), []);

console.log('\n=== fat drivers: line by line ===');
eq('the next meal is not a food',
   fatDrivers('- crab (400 kcal, F30)\nfat over from chilli crab\n- protein shake, low fat milk, strawberries (245 kcal, P33)'), ['chilli crab']);
eq('every fat line is read, in any wording',
   fatDrivers('fat over from pizza\n- cake (400 kcal)\nfat also from cheesecake, banh mi\nmore fat from granola'),
   ['pizza', 'cheesecake', 'banh mi', 'granola']);
eq('a meal is never read as the list', fatDrivers('- low fat latte from starbucks (120 kcal)\nfat over from satay'), ['satay']);
eq('a list in brackets is split', fatDrivers('fat over from omelette (eggs + tuna) + pizza'), ['omelette', 'eggs', 'tuna', 'pizza']);

console.log('\n=== morning is 4 AM to noon ===');
const isMorningStamp = new Function(slice('function isMorningStamp', '/** How much of the activity burn') + '\nreturn isMorningStamp;')();
eq('1:07 AM and 12:30 AM are not; 4:00 AM, 11:59 AM and 07:55 are; 12:10 PM and 20:19 are not',
   ['1:07 AM', '12:30 AM', '4:00 AM', '11:59 AM', '07:55', '12:10 PM', '20:19'].map(t => isMorningStamp('2026-11-21 ' + t)),
   [false, false, true, true, true, false, false]);

console.log('\n=== gym ===');
const day = (g, t) => ({ gym: g, dayType: t || null });
eq('Yes counts',                   gym.gymState(day('Yes')), 'yes');
eq('No does NOT count',            gym.gymState(day('No')), 'no');
eq('None does not count',          gym.gymState(day('None')), 'no');
eq('a split name counts',          gym.gymState(day('Day 2')), 'yes');
eq('blank is unknown, not "Rest"', gym.gymState(day(null)), null);
eq('blank but DayType Gym counts', gym.gymState(day(null, 'Gym')), 'yes');
eq('explicit No beats DayType',    gym.gymState(day('No', 'Gym')), 'no');
eq('label: Yes',                   gym.gymLabel(day('yes')), 'Yes');
eq('label: No',                    gym.gymLabel(day('No')), 'No');
eq('label: split name kept',       gym.gymLabel(day('Day 2')), 'Day 2');
eq('label: unknown is null',       gym.gymLabel(day(null)), null);


/* ---- the cache stamp ------------------------------------------------
 * GitHub Pages serves assets with Cache-Control: max-age=600, so a phone
 * can keep running yesterday's app.js long after a deploy — which is
 * exactly what happened the day EATEN was added to the hero. The fix is a
 * content hash in the URL, and this test is what stops anyone forgetting
 * to update it: change app.js, styles.css or config.js and it fails,
 * printing the stamp to use.
 */
console.log('\n=== the cache stamp matches the assets it names ===');
{
  const crypto = require('crypto');
  const root = path.join(__dirname, '..');
  const files = ['assets/styles.css', 'assets/config.js', 'assets/app.js'];
  const h = crypto.createHash('sha256');
  // LF only: a Windows checkout (core.autocrlf) has CRLF on disk, while the
  // committed files, which the stamp is for, are LF.
  files.forEach(f => h.update(fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n')));
  const want = h.digest('hex').slice(0, 8);
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  files.forEach(f => {
    const m = html.match(new RegExp(f.replace('.', '\\.').replace('/', '\\/') + '\\?v=([0-9a-f]+)'));
    eq(f + ' is stamped with the current contents', m && m[1], want);
  });
}


/* ---- no live credentials in the repo ----------------------------------
 * The repo is public. The Web App URL and the API token belong in the
 * private Claude Chat project only. In September a live token was committed
 * and had to be rotated; in October a live URL and token turned up again in
 * the working copy of the Chat instructions, one commit away from going out.
 * This fails the suite if any tracked or about-to-be-tracked file holds one.
 */
console.log('\n=== no live URL or token in any repo file ===');
{
  const { execSync } = require('child_process');
  const root = path.join(__dirname, '..');
  const files = execSync('git ls-files --cached --others --exclude-standard', { cwd: root })
    .toString().split('\n').filter(f => f && !/node_modules|\.(png|jpg|ico|webp|woff2?)$/i.test(f));
  const LIVE_URL = /script\.google\.com\/macros\/s\/AKfyc[A-Za-z0-9_-]{20,}/;
  const LIVE_TOKEN = /token=[0-9a-f]{20,}/i;
  const hits = [];
  files.forEach(f => {
    let txt;
    try { txt = fs.readFileSync(path.join(root, f), 'utf8'); } catch (e) { return; }
    if (LIVE_URL.test(txt)) hits.push(f + ' (Web App URL)');
    if (LIVE_TOKEN.test(txt)) hits.push(f + ' (token)');
  });
  eq('checked ' + files.length + ' files; none holds a live URL or token', hits, []);
}

/* ---- the adjustment for estimated meals: the sheet and the page agree ----
 * api.gs writes EstAdjKcal and the Deficit; app.js works the same figure out
 * again from the diary. If they parsed a line differently the page and the
 * sheet would disagree about what he ate. Both functions are lifted from the
 * shipped files and fed the same 20,000 random diaries: every source, no
 * source, the old "(120)" and "(520 kcal)" brackets, macros or none, a time,
 * the "fat over" line, and totals above and below what the lines add to. */
console.log('\n=== the adjustment for estimated meals: api.gs and app.js agree ===');
{
  const gs = fs.readFileSync(path.join(__dirname, '..', 'sheet', 'api.gs'), 'utf8').replace(/\r\n/g, '\n');
  const cut = (s, from, to) => { const a = s.indexOf(from), b = s.indexOf(to, a); if (a < 0 || b < 0) throw new Error('marker: ' + from); return s.slice(a, b); };
  const sheet = new Function(cut(gs, 'var MEAL_TAIL', 'function mealLine(') +
    cut(gs, 'var CHAIN_SHARE', '/** The adjustment as a read-back row') +
    '\nreturn { split: mealSplit, kcal: mealAdjustKcal };')();
  const page = new Function('function nf(n){return String(n);}\n' +
    cut(src, 'var CHAIN_SHARE', 'function buildDays(') + '\nreturn { split: mealSplit, kcal: mealAdjustKcal };')();

  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = a => a[Math.floor(rnd() * a.length)];
  const line = () => {
    const k = Math.round(rnd() * 1200), src = pick(['label', 'chain', 'estimate', null, null]);
    const mac = rnd() < 0.7 ? ', P' + Math.round(rnd() * 60) + ' F' + Math.round(rnd() * 70) + ' C' + Math.round(rnd() * 120) : '';
    const time = rnd() < 0.2 ? '8:15 AM ' : '';
    const old = rnd() < 0.1;
    return { k, text: '- ' + time + pick(['chicken rice', 'home coffee', 'Sukiya bowl', 'kaya toast']) +
      (old ? ' (' + k + ')' : ' (' + k + ' kcal' + mac + (src ? ', ' + src : '') + ')') };
  };
  let wrong = 0, first = null, adjusted = 0;
  for (let i = 0; i < 20000; i++) {
    const ls = Array.from({ length: Math.floor(rnd() * 6) }, line);
    if (rnd() < 0.2) ls.splice(Math.floor(rnd() * (ls.length + 1)), 0, { k: 0, text: 'fat over from chicken rice + kaya toast' });
    const notes = ls.map(l => l.text).join('\n');
    const sum = ls.reduce((s, l) => s + l.k, 0);
    const cal = rnd() < 0.1 ? null : sum + Math.round((rnd() - 0.4) * 400);
    const pct = pick([15, 0, 20, 12.5, 50, Math.round(rnd() * 500) / 10]);
    const a = sheet.kcal(pct, sheet.split(notes, cal)), b = page.kcal(pct, page.split(notes, cal));
    if (a > 0) adjusted++;
    if (a !== b) { wrong++; if (!first) first = { notes, cal, pct, sheet: a, page: b }; }
  }
  eq('20,000 random diaries, the same adjustment to the calorie', wrong ? first : 0, 0);
  console.log("  (" + adjusted + " of them with an adjustment above 0)");
  eq("...and most of them had one to agree on", adjusted > 10000, true);
  // and by hand, so agreeing on a wrong answer cannot pass:
  // 520 estimate + 300 no source + 125 unlined = 945; 600 chain; 15% x (945 + 200) = 171.75 -> 172
  const oct4 = '- chicken rice (520 kcal, P30 F18 C60, estimate)\n- Sukiya bowl (600 kcal, P25 F20 C80, chain)\n' +
    '- protein shake (255 kcal, P33 F5 C20, label)\n- kaya toast (300 kcal, P8 F12 C40)\nfat over from kaya toast';
  eq('worked by hand: 172', [sheet.kcal(15, sheet.split(oct4, 1800)), page.kcal(15, page.split(oct4, 1800))], [172, 172]);
}

console.log('\n' + '='.repeat(46));
console.log('  ' + pass + ' passed, ' + fail + ' failed');
console.log('='.repeat(46));
process.exit(fail ? 1 : 0);
