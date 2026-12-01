import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";

// Limits on actions that can be abused or that cost money (uploads, the Gemini check, comments,
// messages, reports, montages…): per person when signed in, else per network (hashed — the
// address itself is never stored). Counted in the database, so every server instance agrees.
// Generous for real people; a script hammering the site gets «429 rate_limited».
// If the count itself fails, the action goes ahead: a limit must never break Zawmo.

export const LIMITS = {
  upload: [60, 3600], // new shots (reserve + files), per hour
  uploadToken: [240, 3600],
  complete: [80, 3600], // each one runs the Gemini check
  lens: [80, 3600], // «صوّر معك», asked by the phone right after each check
  comment: [40, 600],
  message: [60, 600],
  react: [300, 600], // hearts, saves, comment likes, montage likes
  follow: [100, 3600],
  report: [20, 3600],
  moment: [30, 3600], // new moments
  invite: [60, 3600],
  montage: [20, 3600], // a montage render is heavy (ffmpeg)
  reel: [8, 3600], // «✨ حالة بكبسة»: a status video made while the member waits (ffmpeg + Gemini)
  branded: [60, 3600], // your stamped video, got ready whenever it is on screen (made once, then kept)
  avatar: [20, 3600], // checked by Gemini
  caption: [60, 3600], // checked by Gemini when public
  details: [30, 3600], // a public description is checked by Gemini
  voice: [30, 3600], // «🎤 احكيها بصوتك»: each recording is written down by Gemini
  storyChat: [60, 3600], // «💬 زاومو AI»: each message is answered by Gemini (and capped per chat and day)
  places: [120, 60], // place search while typing, per minute
  guest: [20, 3600], // new guest accounts from one network
  sound: [12, 3600], // «🎤 صوتك» added (each checked by Gemini, and AudD while it has credit)
  cardIdeas: [40, 3600], // «💌 بطاقة»: Gemini's lines for a picture (each picture asked once a week)
  card: [30, 3600], // a card made public (its words checked by Gemini)
  makersAnnounce: [1, 365 * 24 * 3600], // «📢 بلّغ كل الأعضاء» about projects: once, ever (his button on /admin/makers)
  makerContact: [30, 3600], // «🏪»: a tap on WhatsApp / page / message (the number is only sent then: slow any scraping)
  // Weather alerts (src/server/weather-alerts.ts): the count marks one as sent, so each is once per window.
  snowAlert: [1, 48 * 3600], // per governorate
  rainAlert: [1, 7 * 24 * 3600], // per governorate: not every rainy day of the winter
  weatherAlert: [1, 48 * 3600], // per person, whatever the weather
  healthAlert: [1, 6 * 3600], // /api/cron/health: one push per problem every 6 hours
} as const satisfies Record<string, readonly [number, number]>;
export type Action = keyof typeof LIMITS;

const ipOf = (headers: Headers) => (headers.get("x-forwarded-for")?.split(",")[0] ?? headers.get("x-real-ip") ?? "unknown").trim();
const hashed = (ip: string) => createHash("sha256").update(`zawmo-rl:${ip}`).digest("base64url").slice(0, 22);

// A network's salted name for one purpose (never the address itself): «⭐ تحت الأضواء» counts no
// more than 10 devices from one network for one pin (src/server/points.ts countSeen).
export const networkOf = (headers: Headers, purpose: string) => createHash("sha256").update(`zawmo-${purpose}:${ipOf(headers)}`).digest("base64url").slice(0, 16);

// true = allowed. One atomic statement: start a new window, or count one more in this one.
export async function allow(action: Action, who: string) {
  const [max, windowS] = LIMITS[action];
  const key = `${action}:${who}`;
  try {
    const rows = await db.$queryRaw<{ count: number }[]>`
      INSERT INTO "RateLimit" ("key", "count", "resetAt") VALUES (${key}, 1, now() + make_interval(secs => ${windowS}))
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN "RateLimit"."resetAt" < now() THEN 1 ELSE "RateLimit"."count" + 1 END,
        "resetAt" = CASE WHEN "RateLimit"."resetAt" < now() THEN now() + make_interval(secs => ${windowS}) ELSE "RateLimit"."resetAt" END
      RETURNING "count"`;
    return Number(rows[0]?.count ?? 0) <= max;
  } catch (error) {
    console.error("rate limit check failed", action, error);
    return true;
  }
}

// For routes: null when allowed, else the 429 answer to return.
export async function limited(action: Action, request: Request, userId?: string | null) {
  const who = userId ?? `ip:${hashed(ipOf(request.headers))}`;
  if (await allow(action, who)) return null;
  return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(LIMITS[action][1]) } });
}

// For server actions (no Request object): by person, else by network.
export async function allowedFor(action: Action, headers: Headers, userId?: string | null) {
  return allow(action, userId ?? `ip:${hashed(ipOf(headers))}`);
}

export async function purgeRateLimits() {
  return (await db.rateLimit.deleteMany({ where: { resetAt: { lt: new Date(Date.now() - 24 * 3600 * 1000) } } })).count;
}
