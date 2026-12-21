import type { Montage } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { isQuranTitle } from "@/lib/quran-match";
import { isQuran } from "@/lib/sounds";
import { notify } from "@/server/notifications";
import { systemUser } from "@/server/daily";
import { resolveSound } from "@/server/sound-resolve";
import { bestShots, MIN_ANGLES, PARTS_SHOWN } from "./index";
import { renderMontage } from "./render";
import { blobExists, viewUrl } from "@/server/media";

// «أجزاء» (agreed with the owner of the site, 2026-10-15): a moment's film no longer squeezes every
// shot into one 40-second video that is remade as shots arrive (cutting duaas short, skipping
// words). Instead its shots, in the order they were taken, go into parts of up to 40 seconds —
// each shot whole: a video its full length, a photo with a sound as long as its sound, a silent
// photo a few seconds over Zawmo's calm sound. Part 1 is the first 40 seconds, part 2 the next…
// Each part is made once, by itself (no button), and then stays as it is (a lasting file and
// page for Google); a shot deleted from it remakes that part only. Everyone with a shot in the
// moment hears of each new part.
//
// Gently on the server: the cron makes ONE part per run (every 30 minutes) across the whole site.
// Until PARTS_SHOWN is on, parts are made but not shown or announced (checked first by hand).

export { PARTS_SHOWN } from "./index";

const LIMIT = 40;
const INTRO = 1.8;
const OUTRO = 2.6;
const T = 0.45;
const PHOTO = 3.2; // a photo without a sound
const PHOTO_MAX = 8; // …stretched up to this to fill a part made when things went quiet
const SOUND_MIN = 3.2; // a photo with a sound stays as long as its sound, within these
const SOUND_MAX = 14;
// (Until 2/12 a part with room left was made after two quiet hours, if it reached 38 seconds; new
// parts are now ten shots — see TEN — and wait for all ten.)
// A part counts as full from here: a shorter one is never closed just because the next shot is
// long (that shot waits for a part of its own, and later shots fill this one).
const FULL_FROM = 38;
const STALE_MS = 15 * 60 * 1000;
// How parts are made: a part made another way is made again (quietly, one per run, nobody told).
// "fill-1": each silent photo with a sound of its own (2026-10-15), not one sound under them all.
// "one-sound-1": back to ONE sound under the whole part, chosen for its pictures (and calm music
// when they say nothing — never frogs under sweets), and the part's own cover (2026-10-23).
// "gemini-sound-1" (2026-11-28, his «اختيار الأصوات غير موفق»): the sound chosen by Gemini from the
// whole library for what the pictures show — every part made again with it, one per cron run.
// "gemini-sound-2" (2026-11-30, his «نوّعها»): each part a sound its sisters don't carry (one verse
// was under all seven parts of «سماء اليوم»), and no verse on animals, things or mixed albums —
// every part made again, one per run.
const PART_STYLE = "gemini-sound-2";
// «عشرة» (his 2/12, when Vercel's credit ran low): NEW parts are TEN shots — never made before ten
// are there, never more — under ONE sound for the whole video (no shot's own sound, no video's own
// sound), and never past 40 seconds. And a new style no longer makes every old part again: the old
// parts stay as they are (330 of them were waiting to be remade, one per cron run, ~46% of the
// server's time). A part is only made again when one of its shots is gone.
const TEN_STYLE = "ten-1";
export const TEN = 10;
// The ten shots' seconds: about 4 each, so the part with its cards is just under 40 seconds — a
// video as a clip of that (or its whole length when shorter), what a short video leaves going to
// the photos (up to PHOTO_MAX).
export function tenSeconds(shots: Pick<Shot, "mediaType" | "durationSec">[]) {
  const total = LIMIT - 0.1 - INTRO - OUTRO + T * (shots.length + 1); // (partLength = 39.9)
  const even = total / Math.max(1, shots.length);
  const out = shots.map((s) => (s.mediaType === "VIDEO" ? Math.max(1, Math.min(even, s.durationSec ?? even)) : even));
  const photos = shots.map((s, i) => (s.mediaType === "VIDEO" ? -1 : i)).filter((i) => i >= 0);
  let left = total - out.reduce((a, b) => a + b, 0);
  for (let round = 0; round < 3 && left > 0.01; round++) {
    const open = photos.filter((i) => out[i] < PHOTO_MAX);
    if (!open.length) break;
    const share = left / open.length;
    for (const i of open) {
      const add = Math.min(share, PHOTO_MAX - out[i]);
      out[i] += add;
      left -= add;
    }
  }
  return out.map((x) => Math.floor(x * 100) / 100);
}
// A part is six shots at least (his call, 2026-10-23 — first «never one shot alone», the same video
// twice; then «never under six»): a moment's film is the moment from many sides. So a video goes
// into a part as a short clip — VIDEO_CLIP seconds, up to VIDEO_CLIP_MAX when the part needs filling
// — and plays whole on its own page. Parts made before keep their timing when made again.
const MIN_PART_SHOTS = 6;
const VIDEO_CLIP = 6.2; // (six clips make a full part: 38.5 seconds with the cards)
const VIDEO_CLIP_MAX = 10;

type Shot = { id: string; contributorId: string; mediaType: string; capturedAt: Date | null; uploadedAt: Date; pickedAt: Date | null; durationSec: number | null; soundKey: string | null };

// The length of a part: the cards, every shot, less the overlaps of the transitions — or, for
// one shot too long to leave room for the cards, the shot alone (see `withCards`).
export const withCards = (seconds: number[]) => !(seconds.length === 1 && INTRO + OUTRO + seconds[0] - 2 * T > LIMIT);
export const partLength = (seconds: number[]) =>
  withCards(seconds) ? INTRO + OUTRO + seconds.reduce((a, b) => a + b, 0) - T * (seconds.length + 1) : seconds.reduce((a, b) => a + b, 0);

// How long each shot stays in a part: a video as a short clip (`whole`: its full length, as parts
// made before 2026-10-23 had it).
export async function shotSeconds(shot: Pick<Shot, "mediaType" | "durationSec" | "soundKey">, whole = false) {
  const sound = await resolveSound(shot.soundKey);
  // A video stays on its last frame while a verse laid on it is still heard (render.ts
  // withShotSound): counted at the verse's length then, so the part never runs over.
  if (shot.mediaType === "VIDEO") return Math.max(1, Math.min(whole ? LIMIT : VIDEO_CLIP, shot.durationSec ?? 6), isQuran(sound) ? sound!.seconds + 0.8 + T : 0);
  if (!sound) return PHOTO;
  // A verse is heard once and whole, however long (as everywhere on Zawmo).
  // (Plus the cut into it: the verse starts after it, heard alone — render.ts withShotSound.)
  if (isQuran(sound)) return sound.seconds + 0.8 + T;
  return Math.min(SOUND_MAX, Math.max(SOUND_MIN, sound.seconds));
}

// The shots that go into the next part: the next ones in time order, as many as fit in 40
// seconds. `full` when it reached FULL_FROM and the next shot doesn't fit. A shot that doesn't fit
// a part not yet full is left for a later part (the shots after it fill this one). A shot that
// can't share a part with even one photo (a 39-second video) goes in none.
// Shortens the photos with a sound of their own (`soft`), longest first, down to SOUND_MIN, until
// `extra` seconds more fit in the part. False (nothing changed) when they can't make room.
function squeeze(seconds: number[], soft: boolean[], extra: number) {
  const trial = [...seconds];
  while (partLength([...trial, extra]) > LIMIT) {
    let at = -1;
    for (let i = 0; i < trial.length; i++) if (soft[i] && trial[i] > SOUND_MIN && (at < 0 || trial[i] > trial[at])) at = i;
    if (at < 0) return false;
    const over = partLength([...trial, extra]) - LIMIT;
    trial[at] = Math.max(SOUND_MIN, trial[at] - over);
  }
  seconds.splice(0, seconds.length, ...trial);
  return true;
}

export async function nextPart(pending: Shot[]) {
  const shots: Shot[] = [];
  const seconds: number[] = [];
  // Photos carrying a library sound (not a verse) may be cut shorter than their sound.
  const soft: boolean[] = [];
  for (const shot of pending) {
    const s = await shotSeconds(shot);
    const isSoft = shot.mediaType === "PHOTO" && s > SOUND_MIN && !isQuran(await resolveSound(shot.soundKey));
    if (partLength([s, PHOTO]) > LIMIT) continue;
    if (shots.length && partLength([...seconds, s]) > LIMIT) {
      if (partLength(seconds) >= FULL_FROM && shots.length >= MIN_PART_SHOTS) return { shots, seconds, full: true };
      // Not six shots yet: photos with a sound of their own, 14 seconds each, filled the part with
      // five and it could never be made (SGJPTD «سماء وغيوم من عندي», 23 shots and no film, 29/11).
      // So those photos give way — down to SOUND_MIN — to make room for this one.
      if (shots.length < MIN_PART_SHOTS && squeeze(seconds, soft, s)) {
        shots.push(shot);
        seconds.push(s);
        soft.push(isSoft);
        if (shots.length >= MIN_PART_SHOTS && partLength(seconds) >= FULL_FROM) return { shots, seconds, full: true };
      }
      continue;
    }
    shots.push(shot);
    seconds.push(s);
    soft.push(isSoft);
    if (shots.length < MIN_PART_SHOTS) continue;
    if (partLength(seconds) >= FULL_FROM && !withCards(seconds)) return { shots, seconds, full: true };
    if (partLength(seconds) >= LIMIT - 0.5) return { shots, seconds, full: true };
  }
  return { shots, seconds, full: false };
}

// How long each kept shot stays when a part is made again: as it was made (a part from before
// 2026-10-23 kept whole videos) — unless that runs past 40 seconds, then videos as short clips like
// every new part. (7/11: VNF4PU part 1, made at 40 s, came back at 81–86 s after a shot was
// deleted, its four phone videos now whole; 5FCGH7 part 1 at 57 s.) A verse still stays whole.
export async function remakeSeconds(kept: Pick<Shot, "mediaType" | "durationSec" | "soundKey">[]) {
  const whole = await Promise.all(kept.map((s) => shotSeconds(s, true)));
  if (partLength(whole) <= LIMIT) return whole;
  return Promise.all(kept.map((s) => shotSeconds(s)));
}

// A part made before it is full (things went quiet): its silent photos stay a little longer, so it
// comes as close to 40 seconds as it can.
export function stretch(shots: Pick<Shot, "mediaType" | "soundKey" | "durationSec">[], seconds: number[]) {
  const out = [...seconds];
  // (Silent photos up to PHOTO_MAX; a video's clip up to VIDEO_CLIP_MAX, never past its own end.)
  const cap = (s: (typeof shots)[number], i: number) =>
    s.mediaType === "VIDEO" ? (s.soundKey ? out[i] : Math.max(out[i], Math.min(VIDEO_CLIP_MAX, s.durationSec ?? 0))) : s.soundKey ? out[i] : PHOTO_MAX;
  const open = shots.map((s, i) => (cap(s, i) > out[i] ? i : -1)).filter((i) => i >= 0);
  let room = LIMIT - partLength(out);
  for (let left = open.length; left > 0 && room > 0.01; ) {
    const each = room / left;
    left = 0;
    for (const i of open) {
      const add = Math.min(each, cap(shots[i], i) - out[i]);
      if (add <= 0) continue;
      out[i] = Math.round((out[i] + add) * 100) / 100;
      room -= add;
      if (cap(shots[i], i) > out[i]) left++;
    }
  }
  return out;
}

// A moment's shots that may go into its films, in the order they were taken (near-duplicates out —
// the same person's same shot seconds apart; never one that is clearly someone else's).
async function liveShots(momentId: string) {
  const found = await db.angle.findMany({
    where: { momentId, status: "READY", mediaPath: { not: null }, AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, { OR: [{ screening: null }, { screening: { not: "repost" } }] }] },
    orderBy: [{ capturedAt: "asc" }, { uploadedAt: "asc" }],
    select: { id: true, contributorId: true, mediaType: true, capturedAt: true, uploadedAt: true, pickedAt: true, durationSec: true, soundKey: true, mediaPath: true },
  });
  return bestShots(found, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
}

const alive = (m: Pick<Montage, "status" | "createdAt">) => m.status === "READY" || ((m.status === "QUEUED" || m.status === "RENDERING") && Date.now() - m.createdAt.getTime() < STALE_MS);

// The shots' SEO titles (src/server/screening.ts), by id.
async function shotTitles(ids: string[]) {
  const rows = ids.length ? await db.angle.findMany({ where: { id: { in: ids }, aiTitle: { not: null } }, select: { id: true, aiTitle: true } }) : [];
  return new Map(rows.flatMap((r) => (r.aiTitle ? [[r.id, r.aiTitle] as const] : [])));
}

// …and their English titles (the /en pages, 2026-10-21).
async function shotTitlesEn(ids: string[]) {
  const rows = ids.length ? await db.angle.findMany({ where: { id: { in: ids }, aiTitleEn: { not: null } }, select: { id: true, aiTitleEn: true } }) : [];
  return new Map(rows.flatMap((r) => (r.aiTitleEn ? [[r.id, r.aiTitleEn] as const] : [])));
}

// A part's name in English — «Morning Coffee — Part 3: Arabic coffee among olive trees in Bethlehem,
// Palestine» — once its moment has an English name; null until then (the page shows the Arabic).
async function partTitleEn(momentTitleEn: string | null, part: number, shotIds: string[], known?: Map<string, string>) {
  if (!momentTitleEn) return null;
  const titled = known ?? (await shotTitlesEn(shotIds));
  const about = shotIds.map((id) => titled.get(id)).find((t): t is string => !!t) ?? "";
  return `${momentTitleEn} — Part ${part}${about ? `: ${about}` : ""}`.slice(0, 160);
}

// A part's name: the moment's, the part's number, and what its shots show (their SEO titles —
// src/server/screening.ts) — close to its sisters, never the same.
// `known`: the shots' titles already fetched (one query for all of a moment's parts).
// Test (6/12, his «آه، ابنيها»): on half the moments (filmTitleTest) the words people search come
// first, without the photo titles' «صور» (it is a video), and the moment's name and part number last:
// «نباتات خضراء وأشجار في حديقة عامة — من يومياتي، الجزء ٧» instead of «من يومياتي — الجزء ٧: صور
// نباتات خضراء وأشجار في حديقة عامة». The other half keep the old name: the comparison. Read ~20/12.
export const FILM_TITLE_TEST_FROM = new Date("2026-12-06T00:00:00+02:00");
export function filmTitleTest(momentId: string) {
  let h = 0;
  for (const c of momentId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 2 === 0;
}
// A shot's title as a video's words: the leading «صور / صورة» of the photo titles dropped.
export const videoWords = (title: string) => title.replace(/^\s*(صور|صورة|صوره)\s+/, "").trim();
// The different things a part's shots show (for its description), at most `max`.
export function partSubjects(shotIds: string[], titled: Map<string, string>, max = 3) {
  const out: string[] = [];
  for (const id of shotIds) {
    const t = titled.get(id);
    if (!t) continue;
    const w = videoWords(t);
    if (w && !out.includes(w)) out.push(w);
    if (out.length >= max) break;
  }
  return out;
}
async function partTitle(momentTitle: string, part: number, shotIds: string[], known?: Map<string, string>, momentId?: string) {
  const titled = known ?? (await shotTitles(shotIds));
  const words = shotIds.map((id) => titled.get(id)).filter((t): t is string => !!t);
  const about = words[0] ?? "";
  const n = part.toLocaleString("ar-EG");
  if (momentId && filmTitleTest(momentId) && videoWords(about)) return `${videoWords(about)} — ${momentTitle}، الجزء ${n}`.slice(0, 160);
  return `${momentTitle} — الجزء ${n}${about ? `: ${about}` : ""}`.slice(0, 160);
}

// What a moment needs next, if anything: a part to remake (one of its shots is gone), or a new part
// from the shots no part has yet. Null when nothing is due.
// `remakes: false`: only a new part (makeDuePart looks for those first).
export async function duePart(momentId: string, _now = new Date(), { remakes = true, hasFile = blobExists } = {}) {
  const moment = await db.moment.findUnique({ where: { id: momentId }, select: { id: true, title: true, kind: true, status: true } });
  if (!moment || moment.kind === "STORY" || moment.kind === "DAILY" || moment.status !== "ACTIVE") return null;
  // «📖 سور من القرآن» (his 20/11): pages of the mushaf never go into parts — each page has its own
  // recitation (src/server/quran-recite.ts), too long for a 40-second part, and a part's one sound
  // under them was music. Parts made before are retired; the mushaf's own film comes later.
  if (isQuranTitle(moment.title)) {
    await db.montage.updateMany({ where: { momentId, part: { not: null }, status: "READY" }, data: { status: "FAILED", error: "quran-pages" } });
    return null;
  }
  const parts = (await db.montage.findMany({ where: { momentId, part: { not: null } }, orderBy: { createdAt: "desc" } })).filter(alive);
  if (parts.some((p) => p.status !== "READY")) return null; // one is being made
  const latest = new Map<number, Montage>();
  for (const p of parts) if (!latest.has(p.part!)) latest.set(p.part!, p);
  const shots = await liveShots(momentId);
  const live = new Set(shots.map((s) => s.id));

  // A part that lost a shot: made again without it (the others stay where they are) — and one made
  // in an older style, again with the same shots. Retired instead (its page then leads on —
  // src/app/m/[code]/film/[part]/page.tsx): a part of one shot, and every part of a moment with
  // fewer than MIN_ANGLES shots (2026-10-23).
  for (const [part, made] of [...latest].sort((a, b) => a[0] - b[0])) {
    const kept = shots.filter((s) => made.angleIds.includes(s.id));
    // (A part made before keeps its shots: only one shot alone is retired — six is for new parts.)
    const retire = kept.length && (kept.length < 2 ? "single" : shots.length < MIN_ANGLES ? "too-few" : null);
    if (retire) {
      await db.montage.updateMany({ where: { momentId, part, status: "READY" }, data: { status: "FAILED", error: retire } });
      continue;
    }
    // A part made past 40 seconds that fits them now (not a long verse): made again, by itself.
    const tooLong = (made.durationSec ?? 0) > LIMIT + 1 && partLength(await remakeSeconds(kept)) <= LIMIT;
    // (Never again just for a newer style — his 2/12 «وقف الاعادة».)
    if (!tooLong && made.angleIds.every((id) => live.has(id))) continue;
    // Every shot of it gone: the part goes (its number is not reused while others follow it).
    if (!kept.length) {
      await db.montage.updateMany({ where: { momentId, part, status: "READY" }, data: { status: "FAILED", error: "emptied" } });
      continue;
    }
    if (!remakes) continue;
    // (A sound its owner picked by hand stays with it: «🎵 غيّر الصوت».) A part of ten stays one of ten.
    const ten = !!made.signature?.startsWith(`${TEN_STYLE}:`);
    const style = made.signature?.split(":")[0] || PART_STYLE;
    return { part, shots: kept, seconds: ten ? tenSeconds(kept) : stretch(kept, await remakeSeconds(kept)), title: made.title ?? (await partTitle(moment.title, part, kept.map((s) => s.id), undefined, moment.id)), remake: true, soundKey: made.soundKey, ten, style };
  }

  // A new part: the next TEN shots no part has yet, in the order they were taken — none before ten
  // are there (his 2/12: «ما بيصير الا ب10 صور… بس 10 وينعمل مرة وحدة»).
  const used = new Set([...latest.values()].flatMap((m) => m.angleIds));
  const pending = shots.filter((s) => !used.has(s.id));
  if (pending.length < TEN) return null;
  // Only shots whose file is there: three lost ones failed the same part three times a day for ten
  // days (21/12), and no other shot of that moment got its part.
  const ten: typeof pending = [];
  for (let i = 0; i < pending.length && ten.length < TEN; i += TEN) {
    const some = pending.slice(i, i + TEN);
    const there = await Promise.all(some.map((s) => hasFile(s.mediaPath!)));
    ten.push(...some.filter((_, j) => there[j]));
  }
  if (ten.length < TEN) return null;
  ten.length = TEN;
  const part = (Math.max(0, ...latest.keys()) || 0) + 1;
  return { part, shots: ten, seconds: tenSeconds(ten), title: await partTitle(moment.title, part, ten.map((s) => s.id), undefined, moment.id), remake: false, soundKey: null as string | null, ten: true, style: TEN_STYLE };
}

// Every 30 minutes (cron «montages»): ONE part made across the whole site — the most recently
// active moments first. A NEW part before any remake (his «قدّمها», 2026-12-01): with 147 parts
// being made again in a new style, KBVK9C/FW3FA3/PCF4EU/MPDKFR waited days for their first film
// behind the remakes of busier moments. Returns the montage made, or null.
export async function makeDuePart(host: string, now = new Date()) {
  const moments = await db.moment.findMany({
    where: { kind: { in: ["EVERYDAY", "BIG"] }, status: "ACTIVE", angles: { some: { status: "READY" } } },
    orderBy: { lastActivityAt: "desc" },
    select: { id: true },
    take: 200,
  });
  type Choice = { id: string; due: NonNullable<Awaited<ReturnType<typeof duePart>>> } | null;
  let chosen: Choice = null;
  let remake: Choice = null;
  for (const { id } of moments) {
    // (A moment whose parts keep failing waits: never a retry loop.)
    if (await partsFailing(id, now)) continue;
    const fresh = await duePart(id, now, { remakes: false });
    if (fresh) {
      chosen = { id, due: fresh };
      break;
    }
    // (The first remake due, made when no moment needs a new part.)
    if (!remake) {
      const again = await duePart(id, now);
      if (again) remake = { id, due: again };
    }
  }
  chosen ??= remake;
  if (chosen) {
    const { id, due } = chosen;
    const montage = await db.montage.create({
      data: { momentId: id, part: due.part, title: due.title, angleIds: due.shots.map((s) => s.id), signature: `${due.style}:part-${due.part}-${due.shots.map((s) => s.id).join(",")}`.slice(0, 190), soundKey: due.soundKey ?? null },
    });
    // The sounds the moment's other parts carry: this one takes another.
    const sisters = await db.montage.findMany({ where: { momentId: id, part: { not: null, notIn: [due.part] }, status: "READY", bedKey: { not: null } }, select: { bedKey: true } });
    await renderMontage(montage.id, host, { plan: due.seconds, fill: true, cards: withCards(due.seconds), avoid: sisters.map((x) => x.bedKey!), oneSound: due.ten });
    const made = await db.montage.findUnique({ where: { id: montage.id } });
    // Told only for parts of fresh shots (a week): an old moment turned into parts by itself is
    // not news to anyone.
    const fresh = due.shots.some((s) => now.getTime() - s.uploadedAt.getTime() < 7 * 24 * 60 * 60 * 1000);
    if (made?.status === "READY" && !due.remake && fresh && PARTS_SHOWN) await announcePart(made).catch((error) => console.error("part notice failed", made.id, error));
    return made;
  }
  return null;
}

// Three failed tries in a day: that moment's parts wait a day.
async function partsFailing(momentId: string, now: Date) {
  const failed = await db.montage.count({ where: { momentId, part: { not: null }, status: "FAILED", createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) }, NOT: [{ error: { startsWith: "partial " } }, { error: "emptied" }] } });
  return failed >= 3;
}

// «🎬 لقطتك صارت بفيديو!»: everyone whose shot is IN this part — and the moment's creator
// («🎬 فيديو جديد للحظتك جاهز!» when none of theirs is in it). The notice carries the person's own
// shot when they have one there (that is how its words know which to say — notifications.ts).
// One unread notice per person and moment, brought back to the top by each new part.
async function announcePart(montage: Montage) {
  const [moment, shots, zawmo] = await Promise.all([
    db.moment.findUnique({ where: { id: montage.momentId }, select: { creatorId: true } }),
    db.angle.findMany({ where: { id: { in: montage.angleIds }, status: "READY" }, select: { id: true, contributorId: true } }),
    systemUser(),
  ]);
  const told = new Set([moment?.creatorId, ...shots.map((p) => p.contributorId)].filter((id): id is string => !!id));
  for (const userId of told) {
    const angleId = montage.angleIds.find((id) => shots.some((s) => s.id === id && s.contributorId === userId)) ?? montage.angleIds[0];
    const pending = await db.notification.findFirst({ where: { userId, kind: "FILM_PART", readAt: null, angle: { momentId: montage.momentId } }, select: { id: true } });
    if (pending) await db.notification.update({ where: { id: pending.id }, data: { count: { increment: 1 }, createdAt: new Date(), angleId } });
    else await notify({ userId, actorId: zawmo.id, kind: "FILM_PART", angleId });
  }
}

// A moment's finished parts, in order — the latest make of each — with their names as they read
// now (a shot's SEO title may have come after the part was made). `lasting`: a public moment's
// parts play from their lasting addresses (/v/CODE-N.mp4), which Google keeps.
export async function filmParts(momentId: string, code: string, lasting: boolean) {
  const made = await db.montage.findMany({ where: { momentId, part: { not: null }, status: "READY", videoUrl: { not: null } }, orderBy: { createdAt: "desc" } });
  const latest = new Map<number, Montage>();
  for (const m of made) if (!latest.has(m.part!)) latest.set(m.part!, m);
  const [moment, titles, titlesEn] = await Promise.all([
    db.moment.findUnique({ where: { id: momentId }, select: { title: true, titleEn: true } }),
    shotTitles([...latest.values()].flatMap((m) => m.angleIds)),
    shotTitlesEn([...latest.values()].flatMap((m) => m.angleIds)),
  ]);
  return Promise.all(
    [...latest.values()]
      .sort((a, b) => a.part! - b.part!)
      .map(async (m) => ({
        part: m.part!,
        title: moment ? await partTitle(moment.title, m.part!, m.angleIds, titles, momentId) : (m.title ?? ""),
        titleEn: moment ? await partTitleEn(moment.titleEn, m.part!, m.angleIds, titlesEn) : null,
        durationSec: m.durationSec,
        at: m.finishedAt ?? m.createdAt,
        poster: m.angleIds[0] ?? null,
        url: lasting ? `/v/${code}-${m.part}.mp4` : await viewUrl(m.videoUrl),
      })),
  );
}
export type FilmPart = Awaited<ReturnType<typeof filmParts>>[number];

// A public moment's part, for its own page and lasting address.
// A part retired by the rules of 2026-10-23 (one shot; a moment under MIN_ANGLES shots), for its
// old page to lead on: to its one shot's page, or to the moment. Null: never such a part.
export async function retiredPart(code: string, part: number) {
  const m = await db.montage.findFirst({
    where: { part, status: "FAILED", error: { in: ["single", "too-few", "quran-pages"] }, moment: { code, visibility: "PUBLIC", status: "ACTIVE" } },
    orderBy: { createdAt: "desc" },
    select: { error: true, angleIds: true },
  });
  if (!m) return null;
  return { to: m.error === "single" && m.angleIds[0] ? `/m/${code}/a/${m.angleIds[0]}` : `/m/${code}` };
}

export async function publicPart(code: string, part: number) {
  const m = await db.montage.findFirst({
    where: { part, status: "READY", videoUrl: { not: null }, moment: { code, visibility: "PUBLIC", status: "ACTIVE", kind: { in: ["EVERYDAY", "BIG"] }, demo: false } },
    orderBy: { createdAt: "desc" },
    include: { moment: { select: { title: true, titleEn: true } } },
  });
  if (!m) return null;
  const titled = await shotTitles(m.angleIds);
  const test = filmTitleTest(m.momentId);
  return { path: m.videoUrl!, part, test, subjects: partSubjects(m.angleIds, titled), title: await partTitle(m.moment.title, part, m.angleIds, titled, m.momentId), titleEn: await partTitleEn(m.moment.titleEn, part, m.angleIds), durationSec: m.durationSec, at: m.finishedAt ?? m.createdAt, poster: m.angleIds[0] ?? null };
}

// A public moment's finished part numbers, in order (the film page's «◀ الجزء ٢ · الجزء ٤ ▶»).
export async function partNumbers(code: string) {
  const rows = await db.montage.findMany({
    where: { part: { not: null }, status: "READY", videoUrl: { not: null }, moment: { code, visibility: "PUBLIC", status: "ACTIVE", kind: { in: ["EVERYDAY", "BIG"] }, demo: false } },
    distinct: ["part"],
    select: { part: true },
  });
  return rows.map((r) => r.part!).sort((a, b) => a - b);
}

// Every public moment's parts, for the sitemap.
export async function sitemapParts() {
  const made = await db.montage.findMany({
    where: { part: { not: null }, status: "READY", videoUrl: { not: null }, moment: { visibility: "PUBLIC", status: "ACTIVE", kind: { in: ["EVERYDAY", "BIG"] }, demo: false } },
    orderBy: { createdAt: "desc" },
    select: { part: true, momentId: true, angleIds: true, durationSec: true, finishedAt: true, createdAt: true, moment: { select: { code: true, title: true, titleEn: true } } },
  });
  const seen = new Set<string>();
  const out = [];
  for (const m of made) {
    const key = `${m.moment.code}-${m.part}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ code: m.moment.code, part: m.part!, title: await partTitle(m.moment.title, m.part!, m.angleIds, undefined, m.momentId), titleEn: await partTitleEn(m.moment.titleEn, m.part!, m.angleIds), durationSec: m.durationSec, at: m.finishedAt ?? m.createdAt, poster: m.angleIds[0] ?? null });
  }
  return out;
}

// «🎵 غيّر الصوت» for a part (2026-11-30, his «يعطي مجال للأشخاص يغيروا الصوت لما يحطه جيمناي وما
// يعجبهم»): the moment's owner picks another sound from the library; the part is made again with
// the same shots under it (in the background — a minute or two), its page and address the same.
// A verse or spoken words are heard whole, so only those up to 45 seconds.
export class PartSoundError extends Error {
  constructor(public code: "not_found" | "forbidden" | "sound_length" | "busy") {
    super(code);
  }
}

export async function rechoosePartSound(user: { id: string; isAdmin: boolean }, code: string, part: number, soundKey: string) {
  const moment = await db.moment.findUnique({ where: { code }, select: { id: true, creatorId: true, status: true } });
  if (!moment || moment.status !== "ACTIVE") throw new PartSoundError("not_found");
  if (moment.creatorId !== user.id && !user.isAdmin) throw new PartSoundError("forbidden");
  const rows = (await db.montage.findMany({ where: { momentId: moment.id, part: { not: null } }, orderBy: { createdAt: "desc" } })).filter(alive);
  if (rows.some((r) => r.status !== "READY")) throw new PartSoundError("busy");
  const made = rows.find((r) => r.part === part);
  if (!made) throw new PartSoundError("not_found");
  const sound = await resolveSound(soundKey);
  if (!sound) throw new PartSoundError("not_found");
  if ((isQuran(sound) || ["spiritual", "wisdom", "rawaei"].includes(sound.cat)) && sound.seconds > 45) throw new PartSoundError("sound_length");
  const kept = (await liveShots(moment.id)).filter((s) => made.angleIds.includes(s.id));
  if (kept.length < 2) throw new PartSoundError("not_found");
  const seconds = stretch(kept, await remakeSeconds(kept));
  const montage = await db.montage.create({
    data: { momentId: moment.id, part, title: made.title, angleIds: kept.map((s) => s.id), signature: `${PART_STYLE}:part-${part}-${kept.map((s) => s.id).join(",")}`.slice(0, 190), soundKey: sound.key },
  });
  return { montageId: montage.id, plan: seconds, cards: withCards(seconds) };
}
