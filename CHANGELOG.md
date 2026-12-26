# NutriBoii version history

What changed, and when. Newest first. Each version lists what it means for
using NutriBoii, then the commits behind it.

**Keeping this up to date:** every change that reaches `main` gets a line
here in the same commit. A change that needs something done outside the repo
(redeploying `api.gs`, re-pasting Chat's instructions, a setting in the
Targets tab) says so under **To apply**.

## 1.13 · 26 Dec 2026

Nine bugs from a full check of the code against the live sheet:

- **A meal can no longer be half logged.** A blank or unreadable number is
  refused before anything is written. It used to be refused after the calories
  went in, and the corrected request counted them twice.
- **Chat finds its Inbox result again.** The tab trimmed one row at every
  request past 200, so the row Chat went back to was always empty. It now trims
  200 rows at a time past 400, and Chat looks for its `n=`.
- **A phone's own step counter that starts after noon is not taken as the day's
  steps**, and no stand-in count lowers a day's steps. On 24 Dec a new phone
  counted 191 steps from 9:17 PM and that was written as the whole day.
- **The pace to 15% never mixes the gym's InBody with the H30.** It says "Too
  early" until the H30 has ten scans across six weeks (`homeInBodySince` in
  `assets/config.js`).
- **"Driven by" names only foods.** It stops at the end of the line instead of
  running into the next meal, and reads every "fat over" line of the day.
- "Fat also from" and "more fat from" lines go too once fat is back within the
  limit.
- A failed scan delete says why, and no longer claims nothing was deleted when
  no answer came back.
- Removing a day's only meal leaves its totals blank, not 0 kcal.
- "Morning" starts at 4 AM, so a weigh-in just after midnight no longer beats
  the real one.

To apply, in this order:

1. Redeploy `api.gs`: paste, save, then Deploy → Manage deployments → ✏️ →
   Version: New version on the one active deployment.
2. Merge to `main` (the dashboard follows within ten minutes).
3. Re-paste Chat's instructions (`sheet/claude-project-instructions.md`).
4. Correct 24 Dec's steps from Samsung Health: tell Chat the number.

## 1.12.1 · 26 Dec 2026

- **Chat no longer asks "Log it?".** It logs what Boii says he ate, then shows
  a summary to check: each ingredient's weight, calories, protein, fat and
  carbs. Changes and removals he asks for run straight away too. Deleting a
  scan still needs his yes.
- Chat no longer asks for the day type; its rule contradicted itself.

To apply: re-paste Chat's instructions (`sheet/claude-project-instructions.md`).

## 1.12 · 6 Dec 2026

- **The InBody H30 is the daily scale; the Mi scale is retired.** Each H30
  reading is the day's weigh-in in `Body Log` as well as a scan in
  `Baselines`. The Mi scale's weigh-ins to 28 Nov stay as history.
  - One scan a day, **the morning one**: the first before noon, or with none
    before noon the last. An after-meal scan never replaces it, even when it
    arrives in a later sync. The time and the device go into the scan's
    Notes, e.g. "7:30 AM, from the InBody app · InBody H30". `Body Log` gains
    a Device column by itself.
  - **The weigh-in warning watches the H30 and names it.** An InBody scan
    counts as a weigh-in arriving, so the retired Mi scale raises no
    warning. If the H30 stops, the warning says what fixed it last time.
  - **The scale check never mixes two scales.** It stays on the Mi scale's
    weigh-ins until the H30 has six weeks of its own, and says so. Mixed,
    the switch would read as weight lost: a deficit that never happened.
  - Steps are priced at the H30's morning weight, and outliers are judged
    against the same scale's readings.
- **Delete a scan** from the Health Report: the × on its row in the scan
  history, or ask Chat (`action=deletescan`). It removes the scan and its
  weigh-in and lists it in a new **`Deleted`** tab, so no sync brings it
  back. The first delete on a phone asks for the HC Webhook address, which is
  kept in that phone's browser only. Days already finished keep their BMR.
- **Today card:** past the plan the number is said as a **deficit** (amber)
  or a **surplus** (red), never "left before even". While the day is open, a
  line says it is a forecast: "if the burn forecast holds (~1,890 by
  midnight)". "Past plan" is now "over plan". There is more room between the
  three boxes, so "~1,890" no longer runs into the Surplus label (it read as
  1,899).

- An independent review before shipping found four real problems, fixed and
  tested here:
  - deleting a scan twice used to keep the whole day out;
  - a scan Chat typed in never got a time, so an evening scan could replace
    the morning one;
  - deleting a past day's scan left today on that scan's BMR;
  - the page could skip its reload after a delete.
  Chat's instructions no longer tell it to write rows into Baselines directly.

Commits: pull request #5.
To apply, in this order:

1. Redeploy `api.gs`: paste, save, then Deploy → Manage deployments → ✏️ →
   Version: New version on the one active deployment.
2. Merge the pull request.
3. In HC Webhook: **Manual Sync → Past 7 Days**, once. It rewrites the 5–6 Dec
   scans with their times and gives them weigh-ins. If the after-dinner 5 Dec
   scan comes back with it, delete it with the × on the Health Report: from
   now on that keeps it out for good.
4. Re-paste Chat's instructions (`sheet/claude-project-instructions.md`).
5. Optional: delete `Code.gs` in Apps Script, an old copy of the API.

## 1.11 · 29 Nov 2026

- **Correct the food, not the activity.** The 62% activity adjustment (1.9)
  is replaced by an adjustment on the meals whose numbers are a guess:
  - Each meal says where its numbers came from: **label** (a nutrition label,
    or made at home from known ingredients), **chain** (a restaurant chain
    that publishes its nutrition) or **estimate** (hawker, restaurant, café,
    bakery, takeaway, cooked by someone else). A meal that does not say
    counts as an estimate.
  - Estimate meals count **15%** higher, chain meals **5%** (a third of it:
    sauces, chilli and portions), label meals as logged. The extra counts as
    fat (÷ 9, the hidden oil); protein and carbs stay as logged.
  - The activity counts in full again, so the burn matches the watch.
  - The diary keeps what was said. The adjustment is its own line,
    "Adjustment for estimated meals", with an (i), on the Today card's **?**
    panel and the day sheet; "Eaten", the deficit, fat and every average
    include it. Each meal in the Meals list says its source.
  - **15% is from his own data.** 402 meals of 19 Sep – 28 Nov sorted into
    the three kinds, against the 189-a-day gap between the full burn (2,173)
    and what his weight said (1,984 ± 29) over 31 Aug – 28 Nov. Run over those
    90 days, the method counts a surplus of 41 a day where his weight showed
    37; with no correction at all it would have counted a deficit of 152.
  - **Past days stay as they are.** A day's new `EstAdjPct` column says which
    method it is on; days before the switch have it blank and keep 62%
    activity. A finished day keeps its percentage, so recalibrating never
    rewrites the past. A day that had no row until after the switch (a late
    backfill) is made on the new method.
  - Safe against slips: "15%" in a cell formatted as a percentage (stored as
    0.15) reads as 15; the key may be typed "Estimate adjust pct"; if the
    Targets tab fails to load, today keeps the percentage in its own row
    instead of losing the adjustment. There is no default of 0: 0 means
    "nothing added", the most generous setting there is.
- **The Health Report's scale check compares deficits**: what NutriBoii
  counted against what his weight shows. "Too generous" (the direction that
  gains fat) is red, "too strict" amber. After six weeks on the new method it
  says what `estimate_adjust_pct` his weight supports.
- **Surplus and deficit, never "over burn".** Past the burn, the Today card
  shows one number, the surplus; how far past the plan is in the **?** panel.
  Yesterday's strip, the day sheet, the chart tooltips and Chat's summary say
  a surplus as a surplus, never as a negative deficit.
- Today's forecast counts the usual days' activity the way today counts it,
  so the first weeks after the switch do not forecast a burn 50 too low.
- Chat marks every meal and shows the mark in "Log it?". It must not change
  how it estimates: the 15% was measured on its estimates as they are.
- The cache-stamp check reads files with LF line endings, so it passes on a
  Windows checkout.

Commits: pull request #3.
To apply, in this order:

1. Redeploy `api.gs`: paste, save, then Deploy → Manage deployments → ✏️ →
   Version: New version, on **every** active deployment in the list (there
   were three on 16 Nov; the phone's sync posts to one of them, and any left
   on an old version would keep writing with the old code). Saving alone is
   enough for the Inbox: its one-minute trigger runs the saved code.
2. Merge the pull request (the dashboard goes live within ten minutes).
3. Add `estimate_adjust_pct` = `15` to the Targets tab. This is the switch:
   today goes onto the new method at the next write; days before stay on
   62%. Leave `activity_factor_pct` at 62: the old days still use it.
4. Re-paste Chat's instructions (`sheet/claude-project-instructions.md`).
5. Do not run `recomputeAllDays`; nothing needs it.

The Daily Log gains its two new columns by itself on the first write.

## 1.10.1 · 28 Nov 2026

- SYNC.md has a section on what to do when weigh-ins or scans stop arriving,
  with the fixes that worked: re-consenting Google Fit's link to Health
  Connect, and clearing the InBody app's data and relinking it.
- The Claude Design brief, which holds real figures, is kept out of the
  public repo.

Commits: `f809a2e`, `e16eca2`.

## 1.10 · 17 Nov 2026

- The Today page redesigned with Claude Design (option "1c Tanks"). The card
  follows the page's light or dark theme.

Commits: `e2a0b0e`, `7979a26` (pull requests #1 and #2).

## 1.9 · 15–16 Nov 2026

- **Warnings when data stops arriving:** Today and the Health Report say when
  no weigh-in has arrived for 3 days; the Health Report asks when no InBody
  scan has arrived for 21 days.
- The scale check stops at the last weigh-in, instead of mixing weeks with
  and without weight behind them.
- **The activity adjustment.** A new Targets setting, `activity_factor_pct`,
  counts only that share of workout and step calories; the BMR is never
  scaled. The Health Report recommends the value his weight supports. Set to
  62 on 16 Nov 2026.
- The burn is shown as lines that add up: BMR, workouts, steps, the total
  before adjustment, then "Adjustment".

Commits: `abbd9fb`, `f5220d1`, `2b2c85b`.
To apply: redeploy `api.gs`, add `activity_factor_pct` to Targets, run
`recomputeAllDays`, re-paste Chat's instructions. (Done 16 Nov.)

## 1.8 · 31 Oct 2026

- **Chat logs after a yes**, writing a request to the sheet's `Inbox` tab;
  the sheet runs it within a minute. No more links to tap.
- **Meals can be changed or removed in one step.** Each meal line keeps its
  own calories, protein, fat and carbs, so "I only ate half" or "it was
  chicken, not pork" adjusts the day exactly.
- A "fat over from …" note clears itself once fat is back within the limit.

Commits: `1f0540d`, `32e5d57`, `8c7558e`.
To apply: redeploy `api.gs`, run `setUpInbox` once, re-paste Chat's
instructions. (Done 31 Oct.)

## 1.7 · 17 Oct 2026

- A day's BMR comes from the InBody scan on or before that day, and today
  follows a scan taken today.
- Tabs have icons. "Trends" is renamed **Health Report**, with its own BMR
  figure.
- Docs corrected.

Commits: `a632a70`, `757841d`, `7b90b94`, `d3b0ca8`, `f4f4bba`.

## 1.6 · 5 Oct 2026

- InBody scans arrive by themselves from the InBody app, through Health
  Connect.
- The dashboard's tests live in the repo.

Commits: `e0de4c4`, `bb49566`.

## 1.5 · 25 Sep 2026

- **One burn formula:** BMR + workouts + the steps taken outside workouts,
  added together. Samsung's "active calories" are no longer used.

Commits: `d845052`, `11fadf3`.

## 1.4 · 21–24 Sep 2026

- The Today card answers one question, how much is left to eat, and was
  rebuilt from a Claude Design design.
- `unlog` takes a meal out of both the diary and the total. The diary warns
  when its meals don't add up to the day's total.
- Asset links carry a version stamp, so a phone never shows yesterday's code.
- First version of the scale check: what his weight says his burn is.

Commits: `8756766`, `88f6424`, `b870ca4`, `e5d5472`, `6846263`, `a527758`,
`c353f5c`, `d3b5c2e`, `aba5925`, `e39b630`, `a98b652`, `12cf0e1`.

## 1.3 · 20 Sep 2026

- **The daily scale:** Mi scale weigh-ins arrive through Google Fit, with a
  toggle between the daily scale and the InBody.
- Samsung Health is the step count. Gym days fill themselves in from the
  workout type.

Commits: `23841e6`, `f9658f6`, `f24d665`, `471a5b3`, `aa0c2fa`, `32fc5a2`,
`e21e592`, `7bf6443`, `62aea43`, `12cc8f5`, `611abe5`.

## 1.2 · 18–19 Sep 2026

- Activity level (High / Medium / Low) worked out from the day's numbers.
- The running deficit in the Today card. The day closes itself at midnight,
  and the day type is worked out, not asked for.
- Meals are logged one at a time, each adding to the day, each with its own
  calories in the diary.

Commits: `3d50c01`, `b3b1dbd`, `4d696ad`, `6ff84a9`, `a13fa79`, `c242503`,
`872fc5a`, `a737e48`, `b7213f5`, `4441158`, `b4e1143`, `2247c3b`.

## 1.1 · 16–17 Sep 2026

- **Hourly activity sync from the phone:** Samsung Health → Health Connect →
  HC Webhook → the sheet.
- Installable on a phone's home screen. Dark mode.
- The calorie target: 15% below the day's burn, never below BMR.

Commits: `11b5354`, `d7d4769`, `7568709`, `bd5af0c`, `7ddb8bd`, `704ff74`,
`59e560d`, `cfac67f`.

## 1.0 · 12 Sep 2026

- The dashboard, reading the Google Sheet live.
- The sheet's setup script, and Claude Chat's instructions.
- A write API, so Chat logs through a link instead of a pasted row.

Commits: `d7cf998` to `5a39384`.
