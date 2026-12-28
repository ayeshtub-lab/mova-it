import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { put } from "@vercel/blob";
import type { User } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { parseCaption } from "@/lib/caption";
import { wordsMark } from "@/lib/lyrics";
import { CANONICAL_HOST } from "@/lib/hosts";
import { blobExists, viewUrl } from "@/server/media";
import { ensureMarked } from "@/server/marked";
import { buildBrandedShot } from "@/server/montage/render";

// «شارك بختم زاومو»: a video shot with the Zawmo mark, its sound and the closing card — what is
// sent whenever its owner shares it. Made AHEAD (after publishing, after any change, and by the
// cron for older videos), so a share never waits; one file per version (look, writing, stamp,
// sound), kept next to the shot.

// "mark-3" (2026-10-15): the name of who shot it on the mark — the file may go out from anyone now.
// mark-4 (2026-10-17): the bitrate ceiling (montage/render.ts ENCODE) — copies made before it were
// up to 50 MB for busy camera footage, too big for a phone to share; each is made again when next
// asked for (and by the cron, a few at a time).
const STYLE = "mark-4";

export class BrandedError extends Error {
  constructor(public code: "not_found" | "not_video") {
    super(code);
  }
}

type Shot = NonNullable<Awaited<ReturnType<typeof findShot>>>;
const findShot = (angleId: string) => db.angle.findUnique({ where: { id: angleId }, include: { moment: { select: { id: true, code: true, title: true, visibility: true } }, contributor: { select: { displayName: true } } } });

function brandedPath(angle: Shot) {
  const version = createHash("sha256")
    .update(JSON.stringify([STYLE, angle.contributor.displayName, angle.mediaPath, angle.filter, angle.stamp, parseCaption(angle.caption)?.path ?? null, angle.soundKey, angle.muteOriginal, angle.moment.code, CANONICAL_HOST, ...wordsMark(angle.soundKey, angle.lyrics)]))
    .digest("hex")
    .slice(0, 16);
  return `m/${angle.moment.id}/${angle.id}-zawmo-${version}.mp4`;
}

// Makes the current version if it isn't there yet; returns its path (null: not a ready video).
export async function ensureBranded(angleId: string) {
  const angle = await findShot(angleId);
  if (!angle || angle.status !== "READY" || angle.mediaType !== "VIDEO" || !angle.mediaPath) return null;
  const path = brandedPath(angle);
  if (await blobExists(path)) return path;
  const dir = await mkdtemp(join(tmpdir(), "zawmo-mark-"));
  try {
    const file = await buildBrandedShot(
      {
        mediaPath: angle.mediaPath,
        filter: angle.filter,
        caption: angle.caption,
        stamp: angle.stamp,
        uploadedAt: angle.uploadedAt,
        momentCode: angle.moment.code,
        momentTitle: angle.moment.title,
        soundKey: angle.soundKey,
        muteOriginal: angle.muteOriginal,
        lyrics: angle.lyrics,
        by: angle.contributor.displayName,
      },
      CANONICAL_HOST,
      dir,
    );
    await put(path, await readFile(file), { access: "private", contentType: "video/mp4", addRandomSuffix: false, allowOverwrite: true });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  return path;
}

// Its current stamped copy when already made (never makes one): /v/ID.mp4 serves it for a video
// whose sound is a library one — the plain file doesn't carry that sound (2026-11-30, his «في
// فيديوهات بيكون الها صوت ولما بشوفها بمكان ثاني بيكون رايح الصوت»).
export async function readyBranded(angleId: string) {
  const angle = await findShot(angleId);
  if (!angle || angle.status !== "READY" || angle.mediaType !== "VIDEO" || !angle.mediaPath) return null;
  const path = brandedPath(angle);
  return (await blobExists(path)) ? { path, sounded: !!angle.soundKey || angle.muteOriginal } : null;
}

// Asked for to share (usually ready already): by its owner — or, for a public shot that passed the
// check, by anyone, visitors too (the owner agreed 2026-10-15 and 10-17: it goes out with the Zawmo
// mark and the name of who shot it, so TikTok, YouTube and Reels take the video itself).
export async function brandedShotUrl(user: User | null, angleId: string) {
  const angle = await findShot(angleId);
  const mayShare = angle && ((user && angle.contributorId === user.id) || (angle.moment.visibility === "PUBLIC" && angle.screening === "allowed"));
  if (!angle || !mayShare || angle.status !== "READY" || !angle.mediaPath) throw new BrandedError("not_found");
  if (angle.mediaType !== "VIDEO") throw new BrandedError("not_video");
  const path = await ensureBranded(angleId);
  return path ? viewUrl(path) : null;
}

// After any change to a video (published, new look, writing, sound): make its new version
// now, in the background — and for a photo with a sound, its shared video (src/server/marked.ts).
// Never throws.
export async function brandAfterChange(angleId: string) {
  await ensureBranded(angleId).catch((error) => console.error("branded ahead failed", angleId, error));
  const photo = await db.angle.findUnique({ where: { id: angleId }, select: { mediaType: true, soundKey: true } });
  if (photo?.mediaType === "PHOTO" && photo.soundKey) await ensureMarked(angleId).catch((error) => console.error("marked ahead failed", angleId, error));
}

// The cron: older videos without their current stamped copy, a few per run — the newest first, and
// none started after `startBy` (a copy of busy footage takes ~3 minutes: the run's 5 were cut off
// mid-copy, its work lost, 2026-10-17).
// `since`: only shots touched since then (src/lib/night-rest.ts copiesSince).
export async function brandPending(limit = 3, startBy = Number.POSITIVE_INFINITY, since?: Date) {
  const videos = await db.angle.findMany({
    where: { mediaType: "VIDEO", status: "READY", mediaPath: { not: null }, ...(since ? { updatedAt: { gte: since } } : {}) },
    orderBy: { uploadedAt: "desc" },
    take: 300,
    include: { moment: { select: { id: true, code: true, title: true, visibility: true } }, contributor: { select: { displayName: true } } },
  });
  let made = 0;
  for (const v of videos) {
    if (made >= limit || Date.now() > startBy) break;
    if (await blobExists(brandedPath(v))) continue;
    await brandAfterChange(v.id);
    made++;
  }
  return made;
}
