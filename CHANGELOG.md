# NutriBoii version history

What changed, and when. Newest first. Each version lists what it means for
using NutriBoii, then the commits behind it.

**Keeping this up to date:** every change that reaches `main` gets a line
here in the same commit. A change that needs something done outside the repo
(redeploying `api.gs`, re-pasting Chat's instructions, a setting in the
Targets tab) says so under **To apply**.

## Planned

Decided, not built yet:

- **Correct the food, not the activity.** The 62% activity adjustment (1.9)
  is replaced by an adjustment on estimated meals:
  - Each meal is marked when it is logged: **label** (a nutrition label, a
    brand whose label can be found online, or food weighed at home with known
    ingredients) or **estimate** (restaurant, hawker, takeaway, or cooked by
    someone else). Only estimated meals are adjusted.
  - The adjustment raises calories **and fat**. Protein is left as logged.
  - It is shown as its own line, "Adjustment for estimated meals", with an
    info control giving the percentage. The diary keeps what was actually
    said.
  - The percentage is set from his weight, as the 62% was, and the activity
    goes back to 100%, so the burn matches his watch.
  - **Past days stay as they are**, on the 62% activity method.
- **Surplus and deficit, never "over burn".** When he has eaten more than his
  burn, the Today card shows one number, the surplus. "Past plan" moves into
  the info panel.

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
