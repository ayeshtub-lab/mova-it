import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { put } from "@vercel/blob";
import type { User } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { SOUNDS, type Sound } from "@/lib/sounds";
import { blobExists, viewUrl } from "@/server/media";
import { buildMontageVideo } from "@/server/montage/render";
import { callGemini, screeningEnabled } from "@/server/screening";
import { ffmpeg } from "@/server/ffmpeg";
import { videoTestTopic } from "@/lib/video-test";
import { resolveSound } from "@/server/sound-resolve";

// «✨ حالة بكبسة» (his idea and «ابنيها الان», 2026-11-28): a member makes a ready status video from
// THEIR OWN shots in a moment with one tap — no editing. Zawmo picks the best of them (up to six),
// Gemini picks a fitting sound from Zawmo's library (never a song: the rights problem never comes up)
// and writes one short warm line for the opening card; the film is made in the status/story frame
// (9:16) with the Zawmo mark, then shared to WhatsApp or saved.
//
// Kept apart from the «🎬 فيديو للحالة والمونتاج» test (src/lib/video-test.ts, read ~15/12): this is
// for the member inside the app — nothing changes on public pages, titles or the test's download
// button, the videos are private files never listed or indexed, and its GA events have names of
// their own («reel_*», not «video_download»).

const STYLE = "reel-4"; // (reel-4: no emoji in the opening card — the font draws a box)

export class ReelError extends Error {
  constructor(public code: "not_found" | "too_short" | "failed" | "sound_length") {
    super(code);
  }
}

// Sounds Gemini may choose (his call, 28/11: «من مكتبة زاومو كلها»): the whole library — Quran,
// nasheeds, remembrance, wisdom, «💎 روائع», nature, calm music, daf, occasions — and the members'
// sounds a curator put in a list; not the funny ones, nor a member's sound left only «من الناس».
// A verse or spoken words are heard whole, once (never cut, never looped): offered only when they
// fit a reel (30–40 s), and the reel is then made exactly as long as them (fitPlan).
type Choice = { key: string; cat: string; name: string; seconds: number };
const WHOLE = new Set(["quran", "spiritual", "wisdom", "rawaei"]);
const LOOPABLE = SOUNDS.filter((s) => !["funny", "people"].includes(s.cat) && !WHOLE.has(s.cat));
const BY_SCENE: Record<string, string> = { rain: "n07", nature: "n02", sky: "n02", sunset: "n02", sea: "n02", wedding: "d01", celebration: "d01" };

async function choices(): Promise<Choice[]> {
  const curated = await db.userSound.findMany({ where: { status: "public", shared: true, category: { not: null }, path: { not: null } }, select: { key: true, name: true, seconds: true, category: true } });
  const all: Choice[] = [
    ...SOUNDS.filter((s) => !["funny", "people"].includes(s.cat)).map((s) => ({ key: s.key, cat: s.cat, name: s.en, seconds: s.seconds })),
    ...curated.map((c) => ({ key: c.key, cat: c.category!, name: c.name, seconds: c.seconds })),
  ];
  return all.filter((c) => !WHOLE.has(c.cat) || (c.seconds >= REEL_MIN_SECONDS - 1 && c.seconds <= REEL_MAX_SECONDS));
}

type Shot = { aiTitle: string | null; aiText: string | null; scene: string | null };

const lineOk = (s: unknown) => (typeof s === "string" ? s.replace(/[«»"<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 40) : "");

// The sound and the opening line, from what the shots show. Falls back to a calm sound by scene and
// the moment's own name.
export async function reelIdea(title: string, shots: Shot[]): Promise<{ sound: Choice; line: string }> {
  const scene = shots.map((s) => s.scene).find((s) => s && s !== "other") ?? "other";
  const loop = (key?: string) => LOOPABLE.find((s) => s.key === key) ?? LOOPABLE.find((s) => s.cat === "calm") ?? LOOPABLE[0];
  const asChoice = (s: Sound): Choice => ({ key: s.key, cat: s.cat, name: s.en, seconds: s.seconds });
  const fallback = { sound: asChoice(loop(BY_SCENE[scene])), line: title.slice(0, 40) };
  if (!screeningEnabled()) return fallback;
  const list = await choices();
  const text = `A member of Zawmo (a family photo app, Arab and Muslim families) is making a short WhatsApp status video from their own photos and videos of the album «${title.replace(/[«»"]/g, "")}».

WHAT THE SHOTS SHOW:
${shots.map((s, i) => `${i + 1}. ${(s.aiTitle ?? "").replace(/"""/g, "")}`).join("\n")}

1) Choose the ONE sound from Zawmo's WHOLE library that fits these shots best. Every kind is welcome: a Quran verse, a duaa or remembrance, wise or warm spoken words («rawaei»), a nasheed, nature sounds, a calm melody, a daf. Match the mood: a verse or a duaa for something solemn, peaceful or about faith, the sky or nature; spoken reflections for a quiet moment; birds or rain for nature; a calm melody for coffee or home; a daf for a wedding or celebration. Never a Quran verse for food, jokes or parties.
${list.map((c) => `${c.key}: ${c.name} (${c.cat}, ${Math.round(c.seconds)} s)`).join("\n")}

2) Write ONE short warm line in Levantine Arabic for the opening card, 2 to 6 words, like a status caption (e.g. «صباح القهوة والورد», «ريحة الشتا»). No names, no hashtags, no emojis.

Answer only JSON: {"sound":"<key>","line":"<the line>"}`;
  try {
    const res = await callGemini({ purpose: "reel", body: JSON.stringify({ contents: [{ role: "user", parts: [{ text }] }], generationConfig: { temperature: 0.4, responseMimeType: "application/json", thinkingConfig: { thinkingLevel: "low" } } }) });
    if (!res.ok) return fallback;
    const body = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string }[] } }[] } | null;
    const idea = JSON.parse(body?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "{}") as { sound?: unknown; line?: unknown };
    return { sound: list.find((c) => c.key === idea.sound) ?? fallback.sound, line: lineOk(idea.line) || fallback.line };
  } catch {
    return fallback;
  }
}

// A verse or spoken words chosen: the reel is made as long as they are (a breath after a verse),
// photos (2–8 s) and then clips (2 s up to their own length) made longer or shorter. Null when the
// shots can't be stretched or squeezed that far.
export function fitPlan(shots: { mediaType: string; durationSec: number | null }[], plan: number[], target: number) {
  const out = [...plan];
  const max = shots.map((s) => (s.mediaType === "VIDEO" ? Math.max(2, s.durationSec ?? 6) : 8));
  for (let step = 0; step < 2000; step++) {
    const diff = target - reelLength(out);
    if (Math.abs(diff) <= 0.3) return out.map((x) => Math.round(x * 100) / 100);
    const grow = diff > 0;
    // Photos first, then clips: the one with the most room moves by a tenth of a second.
    const order = out.map((_, i) => i).sort((i, j) => Number(shots[i].mediaType === "VIDEO") - Number(shots[j].mediaType === "VIDEO"));
    const i = order.find((k) => (grow ? out[k] < max[k] : out[k] > 2));
    if (i === undefined) return null;
    out[i] = grow ? Math.min(max[i], out[i] + 0.1) : Math.max(2, out[i] - 0.1);
  }
  return null;
}

// What sets a reel apart from a moment's usual film (his call, 28/11): the member's own VIDEO clips go
// in first whenever they have any (each playing long), photos fill around them — or photos alone —
// and it lasts between 30 and 40 seconds. The shots with a story come first (their words go on
// the reel's page — his idea). Never one of the «🎬 فيديو للحالة» test's videos.
export const REEL_MIN_SECONDS = 30;
export const REEL_MAX_SECONDS = 40;
const REEL_TARGET = 35; // stop adding shots once past this
const CLIP_MAX = 15; // a clip plays up to this long
const PHOTO_SECONDS = 4;
const PHOTO_MAX = 6; // photos stretch up to this when there are few shots
const CARDS = 1.8 + 2.6; // the opening and closing cards (render.ts)
const T = 0.45; // each transition overlaps two shots
const reelLength = (seconds: number[]) => CARDS + seconds.reduce((a, b) => a + b, 0) - T * (seconds.length + 1);
const clipSeconds = (s: { durationSec: number | null }) => Math.max(2, Math.min(CLIP_MAX, s.durationSec ?? 6));

export async function reelShots(user: User, code: string) {
  const moment = await db.moment.findUnique({ where: { code: code.toUpperCase() }, select: { id: true, code: true, title: true, kind: true, status: true, inbox: true, visibility: true } });
  if (!moment || moment.status !== "ACTIVE" || moment.inbox) throw new ReelError("not_found");
  const shots = (
    await db.angle.findMany({
      where: { momentId: moment.id, contributorId: user.id, status: "READY", screening: "allowed" },
      orderBy: { uploadedAt: "asc" },
      include: { contributor: { select: { displayName: true } } },
    })
  ).filter((s) => !videoTestTopic(s.id));
  const told = (s: (typeof shots)[number]) => (s.note?.trim() ? 1 : 0);
  const videos = shots.filter((s) => s.mediaType === "VIDEO").sort((a, b) => told(b) - told(a) || (b.durationSec ?? 0) - (a.durationSec ?? 0));
  const photos = shots.filter((s) => s.mediaType !== "VIDEO").sort((a, b) => told(b) - told(a));
  const secondsOf = (s: (typeof shots)[number], photo: number) => (s.mediaType === "VIDEO" ? clipSeconds(s) : photo);
  // Clips first, then photos, until past the target — never over the 40 seconds.
  const chosen: (typeof shots)[number][] = [];
  for (const s of [...videos, ...photos]) {
    if (chosen.length >= 14 || reelLength(chosen.map((c) => secondsOf(c, PHOTO_SECONDS))) >= REEL_TARGET) break;
    if (reelLength([...chosen, s].map((c) => secondsOf(c, PHOTO_SECONDS))) > REEL_MAX_SECONDS) continue;
    chosen.push(s);
  }
  // In the order they were taken; photos stretch (up to PHOTO_MAX) when the reel is still short.
  const ordered = shots.filter((s) => chosen.includes(s));
  let photo = PHOTO_SECONDS;
  const plan = () => ordered.map((s) => secondsOf(s, photo));
  while (reelLength(plan()) < REEL_MIN_SECONDS && photo < PHOTO_MAX && ordered.some((s) => s.mediaType !== "VIDEO")) photo += 0.5;
  while (reelLength(plan()) > REEL_MAX_SECONDS && photo > 2) photo -= 0.5;
  if (reelLength(plan()) < REEL_MIN_SECONDS) throw new ReelError("too_short");
  // A video whose own sound is a song (heard at upload, src/server/screening.ts) never carries it.
  return { moment, shots: ordered.map((s) => ({ ...s, muteOriginal: s.muteOriginal || !!s.musicNote })), plan: plan() };
}

// Whether this member may make one here (the moment page shows the button only then).
// (The same count as reelShots, quickly: enough clips and photos for 30 seconds.)
export async function canReel(userId: string, momentId: string) {
  const own = await db.angle.findMany({ where: { momentId, contributorId: userId, status: "READY", screening: "allowed" }, select: { id: true, mediaType: true, durationSec: true }, take: 60 });
  const usable = own.filter((s) => !videoTestTopic(s.id));
  const seconds = usable.slice(0, 14).map((s) => (s.mediaType === "VIDEO" ? clipSeconds(s) : PHOTO_MAX));
  return reelLength(seconds) >= REEL_MIN_SECONDS;
}

// Makes (or finds, when the same shots and sound were made into one already) the member's status
// video. From a public moment it is public at once: its own page /r/ID and the video sitemap.
// Answers a short-lived link to the file, its line, and its page when public.
// `chosen` (2026-11-30, his «يعطي مجال للأشخاص يغيروا الصوت لما يحطه جيمناي وما يعجبهم»): a
// sound the member picked instead of Gemini's — the same line as their last reel here, a new film.
export async function makeReel(user: User, code: string, host: string, chosen?: string) {
  const { moment, shots, plan: planned } = await reelShots(user, code);
  let idea: { sound: Choice; line: string };
  if (chosen) {
    const sound = await resolveSound(chosen);
    if (!sound) throw new ReelError("not_found");
    if (WHOLE.has(sound.cat) && (sound.seconds < REEL_MIN_SECONDS - 1 || sound.seconds > REEL_MAX_SECONDS)) throw new ReelError("sound_length");
    const last = await db.reel.findFirst({ where: { userId: user.id, momentId: moment.id }, orderBy: { createdAt: "desc" }, select: { line: true } });
    idea = { sound: { key: sound.key, cat: sound.cat, name: sound.en, seconds: sound.seconds }, line: last?.line ?? (await reelIdea(moment.title, shots)).line };
  } else idea = await reelIdea(moment.title, shots);
  let plan = planned;
  if (WHOLE.has(idea.sound.cat)) {
    // (A verse: a breath after it — the film holds its last frame; spoken words: just their length.)
    const fitted = fitPlan(shots, planned, Math.min(REEL_MAX_SECONDS, idea.sound.seconds + (idea.sound.cat === "quran" ? 0.8 : 0.2)));
    if (fitted) plan = fitted;
    else if (chosen) throw new ReelError("sound_length");
    else idea.sound = { key: "m01", cat: "calm", name: "calm", seconds: 30 };
  }
  const key = createHash("sha256").update(JSON.stringify([STYLE, shots.map((s) => [s.id, s.filter, s.muteOriginal]), plan, idea.sound.key])).digest("hex").slice(0, 24);
  const isPublic = moment.visibility === "PUBLIC";
  const found = await db.reel.findUnique({ where: { key } });
  if (found && (await blobExists(found.videoPath))) return { url: await viewUrl(found.videoPath), line: found.line, page: found.public ? `/r/${found.id}` : null, made: false };
  const path = `r/${user.id}/${key}.mp4`;
  const poster = `r/${user.id}/${key}.jpg`;
  const dir = await mkdtemp(join(tmpdir(), "zawmo-reel-"));
  try {
    const { output, total } = await buildMontageVideo(
      { moment: { id: moment.id, code: moment.code, title: idea.line, kind: moment.kind }, angles: shots, participants: 1, soundKey: idea.sound.key, siteHost: host, kicker: "حالة من صوري", plan, reel: { meta: `بعدسة ${user.displayName}`, label: `بعدسة ${user.displayName}` }, stopAt: Date.now() + 4 * 60_000 },
      dir,
    );
    await put(path, await readFile(output), { access: "private", contentType: "video/mp4", addRandomSuffix: false, allowOverwrite: true });
    // The poster: a frame after the opening card, where the first shot shows.
    const frame = join(dir, "poster.jpg");
    const hasPoster = await ffmpeg(["-ss", Math.min(3, total / 2).toFixed(2), "-i", output, "-frames:v", "1", "-q:v", "3", frame]).then(() => true, () => false);
    if (hasPoster) await put(poster, await readFile(frame), { access: "private", contentType: "image/jpeg", addRandomSuffix: false, allowOverwrite: true });
    const reel = await db.reel.upsert({
      where: { key },
      create: { key, userId: user.id, momentId: moment.id, videoPath: path, posterPath: hasPoster ? poster : null, line: idea.line, soundKey: idea.sound.key, angleIds: shots.map((s) => s.id), seconds: Math.round(total * 10) / 10, public: isPublic },
      update: { videoPath: path, posterPath: hasPoster ? poster : null, seconds: Math.round(total * 10) / 10, public: isPublic },
    });
    return { url: await viewUrl(path), line: idea.line, page: reel.public ? `/r/${reel.id}` : null, made: true };
  } catch (error) {
    console.error("reel failed", moment.code, error);
    throw new ReelError("failed");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// A public reel, for its page, /v/r-ID.mp4 and /i/r-ID.jpg: gone when its moment is no longer public
// or a shot in it isn't (then it is never shown again — its shots' owner decided).
export async function publicReel(id: string) {
  const reel = await db.reel.findUnique({
    where: { id },
    include: { user: { select: { id: true, displayName: true } }, moment: { select: { code: true, title: true, visibility: true, status: true } } },
  });
  if (!reel || !reel.public || reel.moment.visibility !== "PUBLIC" || reel.moment.status !== "ACTIVE") return null;
  const shots = await db.angle.findMany({ where: { id: { in: reel.angleIds } }, select: { id: true, status: true, screening: true, note: true, aiTitle: true, mediaType: true } });
  if (shots.length !== reel.angleIds.length || shots.some((s) => s.status !== "READY" || s.screening !== "allowed")) return null;
  return { ...reel, shots: reel.angleIds.map((i) => shots.find((s) => s.id === i)!) };
}

// A member's public reels, newest first (their profile's «🎬 حالاتي»).
export async function reelsOf(userId: string, take = 12) {
  return db.reel.findMany({ where: { userId, public: true, moment: { visibility: "PUBLIC", status: "ACTIVE" } }, orderBy: { createdAt: "desc" }, take, select: { id: true, line: true, seconds: true, posterPath: true } });
}

// Every public reel, for the video sitemap.
export async function sitemapReels() {
  const reels = await db.reel.findMany({
    where: { public: true, moment: { visibility: "PUBLIC", status: "ACTIVE" } },
    orderBy: { createdAt: "desc" },
    take: 500,
    select: { id: true, line: true, seconds: true, createdAt: true, angleIds: true, user: { select: { displayName: true } }, moment: { select: { title: true } } },
  });
  const ids = reels.flatMap((r) => r.angleIds);
  const ok = new Set((await db.angle.findMany({ where: { id: { in: ids }, status: "READY", screening: "allowed" }, select: { id: true } })).map((a) => a.id));
  return reels.filter((r) => r.angleIds.every((i) => ok.has(i)));
}
