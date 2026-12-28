// The database's night rest (his OK, 2026-10-24): Neon bills compute by the hours it is awake, and it
// sleeps after 5 quiet minutes — which the crons, every 10–15 minutes, never gave it. So from 01:00
// to 07:00 Palestine time a cron does its work only on its first run of the hour (minutes 0–9) and
// returns at once otherwise, before touching the database; by day they all run on the half hours
// (vercel.json), together. A visitor still wakes it any time.

const HOUR = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Hebron" });

export const NIGHT_FROM = 1;
export const NIGHT_TO = 7;

// The stamped copies (src/app/api/cron/branded): each one is looked up in the file store, ~560 of them
// every run — some 20K lookups a day and the most server time of any cron, for copies that were
// nearly all there (2026-12-28, his ask to cut costs). Now a run looks only at the shots touched in
// the last hours (a new shot, a new look or sound; a failed copy is tried again meanwhile), and once
// a night, at 03:00, at all of them: whatever changed without touching the shot itself (a renamed
// moment or member). A share never depends on it: a missing copy is made when asked for.
export const RECENT_HOURS = 6;
const FULL_LOOK_HOUR = 3;
export const copiesSince = (now = new Date()) => (Number(HOUR.format(now)) === FULL_LOOK_HOUR ? undefined : new Date(now.getTime() - RECENT_HOURS * 3600_000));

export function restNow(now = new Date()) {
  const hour = Number(HOUR.format(now));
  return hour >= NIGHT_FROM && hour < NIGHT_TO && now.getUTCMinutes() >= 10;
}
