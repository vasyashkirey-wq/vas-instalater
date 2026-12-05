// Online booking: which time windows the website offers, and whether one is still free.
// Settings (table settings, edited in the app → Налаштування → «Онлайн-запис на сайті»):
//   booking_on        "1" / "0"                      — offer windows on the website (default on)
//   booking_days      "1,2,3,4,5,6"                  — ISO weekdays, 1 = Monday (default Mon–Sat)
//   booking_windows   "8-10, 10-12, 13-15, 15-17"    — hours, also "7:30-9" (default as shown)
//   booking_ahead     "7"                            — how many days ahead, today included
//   booking_capacity  "1"                            — jobs per window = how many people go out on jobs
//   booking_lead      "2"                            — hours of notice before a window starts
//   today_free        "YYYY-MM-DD"                   — «Dnes ještě přijedeme» is on for that day only
// A window is taken by any job whose start_at falls inside it (except cancelled and deleted ones),
// so jobs planned by hand in the app block the website too.
// Days off (app → Команда → Вихідні) take places away: each person "going out on jobs" (users.field)
// who is off that day means one job less per window; when everybody is off, the day is closed.
// The team size is the larger of booking_capacity and the people in the app, so a colleague who has
// no account in the app yet still counts.

const TZ = "Europe/Prague";
const pad = (n) => String(n).padStart(2, "0");
const hm = (min) => `${Math.floor(min / 60)}:${pad(min % 60)}`;
const hhmm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

// Current date and time in Prague: { date: "2026-12-02", minutes: 615 }
export function pragueNow(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

function addDays(date, n) {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const isoDow = (date) => ((new Date(date + "T12:00:00Z").getUTCDay() + 6) % 7) + 1; // 1 = Monday

// "8-10, 10:30-12" -> [{ s: 480, e: 600 }, { s: 630, e: 720 }]; nonsense is skipped
export function parseWindows(text) {
  const out = [];
  for (const part of String(text || "").split(/[,;\n]+/)) {
    const m = part.trim().match(/^(\d{1,2})(?:[:.](\d{2}))?\s*[–—-]\s*(\d{1,2})(?:[:.](\d{2}))?$/);
    if (!m) continue;
    const s = Number(m[1]) * 60 + Number(m[2] || 0), e = Number(m[3]) * 60 + Number(m[4] || 0);
    if (s >= 0 && e <= 24 * 60 && e > s) out.push({ s, e });
  }
  return out.sort((a, b) => a.s - b.s).slice(0, 12);
}

export function bookingConfig(settings = {}) {
  const num = (v, def, min, max) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; };
  const days = String(settings.booking_days ?? "1,2,3,4,5,6").split(/[^\d]+/).map(Number).filter((d) => d >= 1 && d <= 7);
  const windows = parseWindows(settings.booking_windows ?? "8-10, 10-12, 13-15, 15-17");
  return {
    on: settings.booking_on !== "0" && windows.length > 0 && days.length > 0,
    days: new Set(days),
    windows,
    ahead: num(settings.booking_ahead, 7, 1, 30),
    capacity: num(settings.booking_capacity, 1, 1, 10),
    lead: num(settings.booking_lead, 2, 0, 48)
  };
}

export const todayFree = (settings = {}, now = new Date()) => settings.today_free === pragueNow(now).date;

async function readSettings(db) {
  const { results } = await db.prepare("SELECT key, value FROM settings WHERE key LIKE 'booking_%' OR key = 'today_free'").all();
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}

// Number of jobs per "date|windowStart" between two dates (inclusive)
async function occupancy(db, cfg, from, to) {
  const { results } = await db.prepare(
    "SELECT start_at FROM jobs WHERE status != 'cancel' AND deleted_at IS NULL AND start_at IS NOT NULL AND start_at >= ? AND start_at < ?"
  ).bind(from, addDays(to, 1)).all();
  const busy = new Map();
  for (const { start_at } of results) {
    const m = String(start_at).match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
    if (!m) continue;
    const t = Number(m[2]) * 60 + Number(m[3]);
    const w = cfg.windows.find((x) => t >= x.s && t < x.e);
    if (w) busy.set(`${m[1]}|${w.s}`, (busy.get(`${m[1]}|${w.s}`) || 0) + 1);
  }
  return busy;
}

// How many people can go out on jobs each day: the team (at least `team`, the booking setting)
// minus the "field" people who are off. Returns a function date → number.
async function staffing(db, from, to, team) {
  const field = (await db.prepare("SELECT id FROM users WHERE field = 1").all()).results.map((r) => r.id);
  const size = Math.max(team, field.length);
  const off = (await db.prepare("SELECT user_id, date_from, date_to FROM absences WHERE date_to >= ? AND date_from <= ?").bind(from, to).all()).results
    .filter((a) => field.includes(a.user_id));
  return (date) => size - new Set(off.filter((a) => a.date_from <= date && a.date_to >= date).map((a) => a.user_id)).size;
}

// What the website shows: { booking, today_free, days: [{ date, windows: [{ start, end, label, free }] }] }
export async function publicSlots(db, now = new Date()) {
  const settings = await readSettings(db);
  const cfg = bookingConfig(settings);
  const p = pragueNow(now);
  const res = { booking: cfg.on, today_free: todayFree(settings, now), today: p.date, days: [] };
  const last = addDays(p.date, Math.max(cfg.ahead, 1) - 1);
  const people = await staffing(db, p.date, last, cfg.capacity);
  if (res.today_free && people(p.date) <= 0) res.today_free = false; // everybody is off today
  if (!cfg.on) return res;
  const busy = await occupancy(db, cfg, p.date, last);
  for (let i = 0; i < cfg.ahead; i++) {
    const date = addDays(p.date, i);
    if (!cfg.days.has(isoDow(date))) continue;
    const capacity = Math.min(cfg.capacity, people(date));
    const windows = cfg.windows.map((w) => ({
      start: hhmm(w.s), end: hhmm(w.e), label: `${hm(w.s)}–${hm(w.e)}`,
      free: (date > p.date || w.s >= p.minutes + cfg.lead * 60) && (busy.get(`${date}|${w.s}`) || 0) < capacity
    }));
    if (date === p.date && !windows.some((w) => w.free)) continue; // today already over: don't show it
    res.days.push({ date, windows });
  }
  return res;
}

// Is "2026-12-03T08:00" (a window start offered by publicSlots) still free right now?
export async function slotStillFree(db, termin, now = new Date()) {
  const m = String(termin || "").match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/);
  if (!m) return false;
  const slots = await publicSlots(db, now);
  const day = slots.days.find((d) => d.date === m[1]);
  const w = day && day.windows.find((x) => x.start === `${m[2]}:${m[3]}`);
  return !!(w && w.free);
}
