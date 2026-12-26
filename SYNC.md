# Activity sync: Samsung Health → NutriBoii, every hour

Steps and workout calories flow from your phone into the Sheet on their own,
so Claude only needs to ask you about food.

```
Samsung Health ──▶ Health Connect ──▶ HC Webhook app ──▶ NutriBoii API ──▶ Sheet ──▶ dashboard
   (built-in link)     (on the phone)      (posts every 60 min)       (action=sync)
```

## Where Health Sync fits: it supplies the minute-by-minute steps

**Keep Health Sync installed, writing Samsung Health's steps into Health
Connect.** Samsung's own link sends one step total for the whole day, which
can't say which steps fell inside a workout. Health Sync writes the same watch
count minute by minute, and that is what lets the burn take a walk's own steps
out instead of counting them twice. The API only uses it when it accounts for
95-105% of Samsung's total, and Samsung's number stays the day's step count.

What Health Sync must NOT be is a source of activity calories: it writes some,
they were never Samsung's, and the API ignores them.

**A heads-up on the scale path.** Zepp Life → Google Fit → Health Connect
depends on Google Fit, whose APIs Google is shutting down by the end of 2026
([Google Fit](https://developers.google.com/fit/rest)). When that path stops,
look for a Health Connect option in Zepp Life itself.

## What will and won't sync

| Sheet column | Syncs? | Notes |
|---|---|---|
| `Steps` | **Yes** | Samsung Health's daily total |
| `ExerciseCal` | **Yes** | Calories from workouts you record in Samsung Health |
| `ExerciseMin` | **Yes** | How long those workouts ran |
| `WorkoutSteps` | **Yes** | Steps taken during them — measured, or estimated from the workout type |
| `ActiveCal` | **No, and not needed** | See below |

**Samsung never shares its activity calories**
([Samsung Developer](https://developer.samsung.com/health/blog/en/accessing-samsung-health-data-through-health-connect)),
and that is fine: the burn doesn't use them. It is built from steps and
workouts, which do sync exactly — see *How the burn is worked out* in the
README. The `ActiveCal` column is no longer written.

**Keep Health Sync running.** Samsung sends one step total for the whole day,
which can't say which steps fell inside a workout. Health Sync writes the same
watch count into Health Connect minute by minute, and that is what lets the
burn take a walk's own steps out instead of counting them twice. Without it the
steps inside a workout are estimated from its type instead.

## Setup

### 1. Redeploy the API

Do this after every change to `sheet/api.gs`. Editing the file changes
nothing on its own: the old version keeps serving until a new one is
published.

1. Apps Script editor → the **`api`** file → select all → paste the new
   [sheet/api.gs](sheet/api.gs) → **Ctrl+S**.
2. **Deploy → Manage deployments → ✏️ (edit) → Version: New version → Deploy.**

The URL and token stay the same.

### 2. Samsung Health → Health Connect

Samsung Health → **⋮ → Settings → Health Connect**. Turn syncing on and
allow Samsung Health to share **Steps**, **Exercise** and **Total calories
burned**. Samsung writes each workout's calories as a total-calorie record
spanning the session, and that is where `ExerciseCal` comes from, so Total
calories burned can't be left off. Active calories burned isn't needed:
Samsung never writes any.

Menu names shift a little between One UI versions. If you can't find it: phone
**Settings** → search **Health Connect** → **App permissions** → **Samsung
Health**.

To check it works: Health Connect → **Data and access → Activity → Steps**
should show today's steps, with Samsung Health as the source.

### 3. Install the webhook app, free, with Obtainium

The Play Store version costs $6.49. The same developer publishes the same app
free on GitHub, and it's the build this setup was checked against. The only
difference is a check that the app came from Play. Obtainium installs it
from GitHub and keeps it updated.

1. On the phone, open **[Obtainium's releases](https://github.com/ImranR98/Obtainium/releases/latest)**
   and download the APK listed as **`app-arm64-v8a-release.apk`**. Open it. Android asks
   to allow installs from your browser: allow it, install, then switch that
   permission back off.
2. Open Obtainium → **Add App** → App source URL:
   `https://github.com/mcnaveen/health-connect-webhook` → **Add**.
3. It finds **HC Webhook** (file `app-foss-release.apk`). Tap **Install**,
   and allow Obtainium to install apps when Android asks.

Obtainium checks for updates in the background and notifies you. The app's
name on the phone is **HC Webhook**.

When HC Webhook first asks for Health Connect access, allow **Steps**, **Total
Calories** and **Exercise Sessions**. **Active Calories** is no longer used;
allowing it does no harm.

Prefer to pay, or to skip Obtainium? The [Play Store version](https://play.google.com/store/apps/details?id=com.hcwebhook.app)
works exactly the same with every step here.

### 3b. The daily scale, if you use one

**Since 5 Dec 2026 the daily scale is an InBody H30, and the Mi scale is
retired** (its weigh-ins up to 28 Nov stay in `Body Log` as history). The H30
needs nothing here: it goes through the InBody app, §3c, and each reading is
both the day's weigh-in in `Body Log` and a scan in `Baselines`. What follows
is how the Mi scale was connected, kept for the record.

A Mi Body Composition Scale reaches Health Connect through Google Fit: scale →
Zepp Life → Google Fit → Health Connect. (Not through Samsung Health: Samsung
shows other apps' data but never passes it on.) In Health Connect, Google Fit
needs permission to **write** Weight and Body fat, or nothing arrives.

- In HC Webhook, also switch on **Weight** and **Body Fat**, and allow the
  matching Health Connect permissions.
- Readings land in their own **`Body Log`** tab, one row per day: the **first
  reading between 4 AM and noon** (one just after midnight is still the night
  before). A second weigh-in never adds to the first, and an
  evening one never replaces a morning one — the morning reading is the one the
  burn prices steps with.
- The Health Report tab then offers a toggle: **InBody** or **Daily scale**.

**The InBody stays the north star.** A $25 scale's body fat is a trend line,
not a measurement. Nothing from the Mi scale touches the `Baselines` tab, and
the pace projection uses InBody scans only. The scale check on the Health
Report never mixes two scales in one trend (they read a few hundred grams
apart): it stays on the Mi scale's weigh-ins until the H30 has six weeks of its
own, and says so.

### 3c. InBody scans, straight from the InBody app

Each scan can write its own row in `Baselines`, BMR included, with nobody
typing it.

1. In the **InBody app**: turn on **Health Connect linking**. Turn **Google
   Fit integration OFF** — a scan relayed through Fit arrives labelled "Google
   Fit", exactly like your Mi scale, and would land in `Body Log` as a daily
   weigh-in.
2. In **HC Webhook → Data Types**: switch on **Weight**, **Body Fat** and
   **Basal Metabolic Rate**.
3. Run **Manual Sync → Past 30 Days** once to pick up recent scans.

What arrives: **weight, body fat %, and BMR** (Health Connect stores BMR in
watts; the API converts: × 20.65 = kcal a day). What can't: **skeletal
muscle** — Health Connect has no data type for it, so no app can send it. It
only appears in the scan history table, so nothing is lost but that column;
ask Claude Chat to add it from a screenshot if you want it. Fat mass is left
for the dashboard to work out from weight × body fat.

A scan arriving without a weight never starts a row (BMR switched on later just
completes the existing one), and a scan never blanks anything Claude Chat
already wrote. The new BMR applies from the scan's own date: today's row takes
it as soon as the scan syncs, and days already over keep the BMR they had.

**One scan a day: the morning one.** With a scale at home there are scans
after meals too. The first scan between 4 AM and noon is the day's scan and weigh-in;
with none then, the last. An evening scan never replaces a morning one,
even when it arrives in a later sync. The scan's time and, when the InBody app
names it, the device go into `Notes`: `7:30 AM, from the InBody app · InBody
H30`.

**Deleting a scan.** Health Report → scan history → **×** on the row, or ask
Chat. It removes that day's scan from `Baselines` and its InBody weigh-in from
`Body Log`, and lists it in the **`Deleted`** tab, which the sync checks
first: Health Connect keeps the record and the hourly sync re-sends two days,
so without that list a deleted scan would be back within the hour. The first
delete on a phone asks for the **HC Webhook address** (it holds the API's
address and token); it is kept in that phone's browser only. A deleted scan is
kept out by its time, or, for a scan written before times were recorded, by its
weight that day; deleting something already gone changes nothing. To keep out
a whole day (a reading deleted by hand from the sheet that keeps coming back),
ask Chat to add `allday=yes`. To undo a deletion: remove its row from the
`Deleted` tab, then **Manual Sync → Past 7 Days**.

To seed some history the first time: **Manual Sync → Past 30 Days → Sync Now**.

### 4. Choose the data types

In the app's **Data Types**, switch on **Steps**, **Total Calories** and
**Exercise Sessions**.

Then set **Resolution → Full** for **Steps**. Total Calories is already Full by
default. Full matters twice over: it keeps each app's count separate, and it is
what carries Health Sync's minute-by-minute steps — on Daily, NutriBoii can
only estimate which steps fell inside a workout.

This matters. On the **Daily** default the app sends one figure per day, which
Health Connect has already merged across every app that writes steps — and
there are usually several. On one real phone that was Samsung Health (2,881),
Android's own step counter (2,307) and Health Sync (283), and the merged
figure came out at 2,375: a number that matched nothing and read lower than
the phone. Full sends each app's own records, each tagged with the app that
wrote it, so NutriBoii can take Samsung Health's own count and ignore the rest.

Don't use the minute options. Those bundle every app's records together before
sending, which locks the double-count in.

### 5. Add NutriBoii as the webhook

**Webhook URLs → New Webhook URL**, paste the line below, then **Add Webhook**.
Delivery format: **JSON (HTTP POST)**. No headers needed.

```
<YOUR_EXEC_URL>?token=<YOUR_TOKEN>&action=sync
```

That's the same `/exec` URL and token Claude Chat uses, with `&action=sync` on
the end. They're kept out of this public repo on purpose.

Tap **Test Webhook**. It should say **Test successful**. The test sends made-up
numbers, which NutriBoii recognises and doesn't write.

Two quirks of that message:

- **"Test successful: Failed" means it worked.** The app hides `token=` in its
  logs, then looks the test up by the unhidden URL, finds nothing, and prints
  "Failed" where the status code should be. The **Logs** screen shows the real
  result: status 200.
- **"Test successful" only proves the phone reached Google.** Apps Script
  answers with a success code even when the token is wrong or the API wasn't
  redeployed, so step 8 is the real check.

### 6. Sync every hour

**Sync Schedule → Interval → 60 → Update Interval.** The minimum is 15.

### 7. Stop Samsung putting it to sleep

Samsung phones kill background apps aggressively, and a sleeping app doesn't sync.

- **Settings → Apps → HC Webhook → Battery → Unrestricted**
- **Settings → Battery → Background usage limits → Never sleeping apps → add HC Webhook**

### 8. Run the first sync

**Manual Sync → Time Range: Default (New data only) → Sync Now.**

The first sync looks back 48 hours. Within a few seconds:

- **Daily Log** has **Steps** for today and yesterday, and on workout days
  **ExerciseCal**, **ExerciseMin** and **WorkoutSteps** too. The day before
  that is skipped on purpose: the 48-hour window starts part-way through it,
  so its count would be short.
- a hidden tab called **Activity Sync** appears (Sheet → View → Hidden sheets).
  It's the raw record store and trims itself to the last week.
- the dashboard shows the steps with **"so far today"** under them.

**Fill in history.** Manual Sync → **Past 30 Days** → Sync Now. Days up to 35
back are rebuilt from a resend, so this fills `ExerciseMin` and `WorkoutSteps`
in for past workouts too; the raw records are still trimmed to a week
afterwards. It *replaces* Steps and ExerciseCal for those days with Samsung's
own numbers, and never touches food.

If nothing appears in the Sheet, check that the URL has the right token and
ends in `&action=sync`, and that step 1 was published as a **new version**.
The app's **Logs** screen shows each post it made.

## How the numbers behave

- **Samsung Health is the step count.** Several apps write steps into Health
  Connect — Android's own counter and Health Sync both do on this phone. For
  each day and each measure NutriBoii takes ONE source, never the sum, and
  Samsung Health wins outright whenever it has anything for that day, so the
  sheet matches what your phone shows. Another app only stands in when Samsung
  is silent, only if its count began before noon (a new phone's counter that
  starts at 9 PM has not seen the day), and it never lowers a day's steps.
- **The scale is a separate story.** Weight and body fat land in `Body Log`
  and never touch the activity numbers, the `Baselines` tab or the pace
  projection.
- **Re-sent totals replace, they don't add.** If the phone sends a running
  daily total, 3,000 steps at 9:00 and 4,200 at 10:00, the Sheet shows 4,200,
  not 7,200. Sending the same data twice changes nothing.
- **Days follow Singapore time.** A walk at 00:30 counts for the new day.
- **ExerciseCal counts only calories inside a workout**, so an all-day calorie
  total is never mistaken for exercise. The same workout arriving from two apps
  counts once.
- **Food is never touched.** The sync writes only Steps, ExerciseCal,
  ExerciseMin and WorkoutSteps. Cal_Eaten, macros, day type and notes stay as
  Claude wrote them.
- **Today closes itself at midnight.** Hourly activity doesn't close it, and
  neither does anything else.
- **Weigh-ins: one per day, the morning one.** A second weigh-in never adds to
  the first, and an evening one never replaces a morning one.

## When weigh-ins or scans stop arriving

It has happened twice, and both times nothing failed visibly: an app's link
into Health Connect lapsed while every switch still showed "on". The
dashboard warns after 3 days without a weigh-in, naming the scale it last
heard from (the InBody H30 since 5 Dec 2026; an InBody scan counts as a
weigh-in), and after 21 days without a scan.
Find the break by working along the chain, then fix that one link.

**Find it.** Open **Health Connect → Data and access → Body measurements →
Weight** (or Body fat, or Basal metabolic rate) → **Entries**.

- The newest entry is recent, but NutriBoii lacks it: the break is HC
  Webhook. Check its Data Types and its Health Connect read permissions, then
  **Manual Sync → Past 30 Days**.
- The newest entry is old: the app that should write it has stopped. Check
  that app's own data first (Google Fit or Zepp Life for the scale, the
  InBody app for scans). If it has the new reading, its write into Health
  Connect is what broke.

**Fix the scale (Mi scale → Zepp Life → Google Fit → Health Connect).**
Stopped 18 Oct 2026 and fixed 16 Nov.

1. **Google Fit → Profile → Settings → Health Connect → "Sync Fit with
   Health Connect"**: turn it off, then on, and allow what it asks.
2. **Health Connect → App permissions → Fit**: under **Allowed to write**,
   **Weight** and **Body fat** must be on. Fit needs nothing under "Allowed
   to read", and its BMR is an estimate NutriBoii never uses.
3. Fit then refills the missing days in Health Connect by itself. Run
   **HC Webhook → Manual Sync → Past 30 Days** to bring them into the sheet,
   while the oldest missing day is still within 30 days.

**Fix the InBody app (InBody app → Health Connect).** Scans stopped after
17 Oct 2026 and were fixed 28 Nov. Re-granting permissions in Health Connect
and relinking in the app did NOT help; resetting the app did.

1. Make sure you know your InBody login. Scans are stored in your InBody
   account online, so a reset loses nothing else.
2. **Settings → Apps → InBody → Storage → Clear data.**
3. Open InBody, sign in, go to **Health Connect Linking**, and turn on **Body
   Composition Data Sync** (that is the one for scans) and **Activity Data
   Sync**. Allow everything it asks.
4. **"Connected app"** on that page is a separate setting: **Samsung
   Health**. Never Google Fit: a scan relayed through Fit arrives looking like
   a Mi scale weigh-in.
5. Open the newest result, then check Health Connect → Body fat → Entries for
   it. It reaches NutriBoii at the next hourly sync.

The InBody app writes a scan when it is measured, not afterwards, so any scan
taken while the link was broken has to be added through Claude Chat from a
screenshot of the result.

**Samsung Health is not a way round this.** It shows the InBody scans, but it
never passes another app's data on into Health Connect.

## Changing how often

| What | Where | Default |
|---|---|---|
| How often the phone posts | Webhook app → Sync Schedule → Interval | 60 min |
| How often an open dashboard re-reads the Sheet | `autoRefreshMinutes` in [assets/config.js](assets/config.js) | 10 min |

## What's checked

- the payload format, against the webhook app's source code, not just its README
- the POST reaching the live API and getting a proper JSON reply after Google's
  redirect, the same way the app sends it
- everything above, in `node sheet/api-sync.test.js`
- on real syncs: Samsung Health writes each workout's calories as one
  total-calorie record spanning the session, which is how ExerciseCal fills,
  and it writes no active calories at all

If something looks off after a sync, open the **Activity Sync** tab and send me
a few rows.
