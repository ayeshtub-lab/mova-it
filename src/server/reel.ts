import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { put } from "@vercel/blob";
import type { User } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { SOUNDS, type Sound } from "@/lib/sounds";
import { blobExists, viewUrl } from "@/server/media";
import { bestShots } from "@/server/montage";
import { buildMontageVideo } from "@/server/montage/render";
import { callGemini, screeningEnabled } from "@/server/screening";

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

export const REEL_MAX_SHOTS = 6;
export const REEL_MIN_SHOTS = 2;
const REEL_SECONDS = 30; // shorter than a film's 40: a status is watched in a breath
const STYLE = "reel-1";

export class ReelError extends Error {
  constructor(public code: "not_found" | "too_few" | "failed") {
    super(code);
  }
}

// Sounds Zawmo may choose: calm, nature, warm, a daf, occasions, nasheeds without music — never the
// Quran (a verse is the member's own choice), nor the funny ones or people's own.
const CHOICES = SOUNDS.filter((s) => ["nature", "calm", "warm", "daf", "occasions", "spiritual", "nasheed"].includes(s.cat));
const BY_SCENE: Record<string, string> = { rain: "n07", nature: "n02", sky: "n02", sunset: "n02", sea: "n02", wedding: "d01", celebration: "d01" };

type Shot = { aiTitle: string | null; aiText: string | null; scene: string | null };

const lineOk = (s: unknown) => (typeof s === "string" ? s.replace(/[«»"<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 40) : "");

// The sound and the opening line, from what the shots show. Falls back to a calm sound by scene and
// the moment's own name.
export async function reelIdea(title: string, shots: Shot[]): Promise<{ sound: Sound; line: string }> {
  const scene = shots.map((s) => s.scene).find((s) => s && s !== "other") ?? "other";
  const fallback = { sound: CHOICES.find((s) => s.key === BY_SCENE[scene]) ?? CHOICES.find((s) => s.cat === "calm") ?? CHOICES[0], line: title.slice(0, 40) };
  if (!screeningEnabled()) return fallback;
  const text = `A member of Zawmo (a family photo app, Arab and Muslim families) is making a short WhatsApp status video from their own photos and videos of the album «${title.replace(/[«»"]/g, "")}».

WHAT THE SHOTS SHOW:
${shots.map((s, i) => `${i + 1}. ${(s.aiTitle ?? "").replace(/"""/g, "")}`).join("\n")}

1) Choose the ONE sound from Zawmo's library that fits best (calm melody for coffee or a quiet home, nature for nature, rain for rain, a daf for a wedding or celebration):
${CHOICES.map((s) => `${s.key}: ${s.en} (${s.cat})`).join("\n")}

2) Write ONE short warm line in Levantine Arabic for the opening card, 2 to 6 words, like a status caption (e.g. «صباح القهوة والورد», «ريحة الشتا»). No names, no hashtags, no emojis, nothing religious unless the shots are about it.

Answer only JSON: {"sound":"<key>","line":"<the line>"}`;
  try {
    const res = await callGemini({ purpose: "reel", body: JSON.stringify({ contents: [{ role: "user", parts: [{ text }] }], generationConfig: { temperature: 0.4, responseMimeType: "application/json", thinkingConfig: { thinkingLevel: "low" } } }) });
    if (!res.ok) return fallback;
    const body = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string }[] } }[] } | null;
    const idea = JSON.parse(body?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "{}") as { sound?: unknown; line?: unknown };
    return { sound: CHOICES.find((s) => s.key === idea.sound) ?? fallback.sound, line: lineOk(idea.line) || fallback.line };
  } catch {
    return fallback;
  }
}

// The member's own shots in the moment, ready and public-checked, best first (at most six).
export async function reelShots(user: User, code: string) {
  const moment = await db.moment.findUnique({ where: { code: code.toUpperCase() }, select: { id: true, code: true, title: true, kind: true, status: true, inbox: true } });
  if (!moment || moment.status !== "ACTIVE" || moment.inbox) throw new ReelError("not_found");
  const shots = await db.angle.findMany({
    where: { momentId: moment.id, contributorId: user.id, status: "READY", screening: "allowed" },
    orderBy: { uploadedAt: "asc" },
    include: { contributor: { select: { displayName: true } } },
  });
  if (shots.length < REEL_MIN_SHOTS) throw new ReelError("too_few");
  const chosen = await bestShots(shots, REEL_MAX_SHOTS, REEL_SECONDS);
  // A video whose own sound is a song (heard at upload, src/server/screening.ts) never carries it.
  return { moment, shots: chosen.map((s) => ({ ...s, muteOriginal: s.muteOriginal || !!s.musicNote })) };
}

// Whether this member may make one here (the moment page shows the button only then).
export async function canReel(userId: string, momentId: string) {
  return (await db.angle.count({ where: { momentId, contributorId: userId, status: "READY", screening: "allowed" } })) >= REEL_MIN_SHOTS;
}

// Makes (or finds, when the same shots were made into one already) the member's status video.
// Answers a short-lived link to the file and its length.
export async function makeReel(user: User, code: string, host: string) {
  const { moment, shots } = await reelShots(user, code);
  const idea = await reelIdea(moment.title, shots);
  const key = createHash("sha256").update(JSON.stringify([STYLE, shots.map((s) => [s.id, s.filter, s.muteOriginal]), idea.sound.key])).digest("hex").slice(0, 24);
  const path = `r/${user.id}/${key}.mp4`;
  if (await blobExists(path)) return { url: await viewUrl(path), line: idea.line, sound: idea.sound.key, made: false };
  const dir = await mkdtemp(join(tmpdir(), "zawmo-reel-"));
  try {
    const { output } = await buildMontageVideo(
      { moment: { id: moment.id, code: moment.code, title: idea.line, kind: moment.kind }, angles: shots, participants: 1, soundKey: idea.sound.key, siteHost: host, kicker: "✨", stopAt: Date.now() + 4 * 60_000 },
      dir,
    );
    await put(path, await readFile(output), { access: "private", contentType: "video/mp4", addRandomSuffix: false, allowOverwrite: true });
    return { url: await viewUrl(path), line: idea.line, sound: idea.sound.key, made: true };
  } catch (error) {
    console.error("reel failed", moment.code, error);
    throw new ReelError("failed");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
