// «✨ حالة بكبسة» (src/server/reel.ts, 2026-11-28): only the member's OWN ready shots go in (never
// someone else's in the same moment), at least two, at most six; a video with a song (musicNote)
// goes in muted. The film itself is made on the live server (the media are there), not here.
// Run: npx tsx tests/reel.integration.ts — every row it creates is removed.
import "./env";
import assert from "node:assert/strict";
import { db } from "../src/lib/db";
import { canReel, publicReel, REEL_MAX_SECONDS, REEL_MIN_SECONDS, ReelError, reelsOf, reelShots } from "../src/server/reel";

const TAG = "[reeltest]";
const out: string[] = [];
const check = async (name: string, fn: () => Promise<void>) => {
  await fn();
  out.push("PASS " + name);
};

async function main() {
  const me = await db.user.create({ data: { displayName: `${TAG} me`, isGuest: false } });
  const other = await db.user.create({ data: { displayName: `${TAG} other`, isGuest: false } });
  const ids = [me.id, other.id];
  try {
    const m = await db.moment.create({ data: { code: `RL${Math.random().toString(36).slice(2, 6).toUpperCase()}`, title: "قهوة", visibility: "PUBLIC", creatorId: me.id, participants: { create: { userId: me.id, role: "HOST" } } } });
    const shot = (by: string, extra: object = {}) => db.angle.create({ data: { momentId: m.id, contributorId: by, mediaType: "PHOTO", status: "READY", screening: "allowed", mediaPath: "x.jpg", ...extra } });
    await shot(me.id);
    await shot(other.id);
    await shot(other.id);

    await check("one photo of mine (others' don't count): too short for 30 seconds", async () => {
      await db.angle.create({ data: { momentId: m.id, contributorId: other.id, mediaType: "VIDEO", status: "READY", screening: "allowed", mediaPath: "o.mp4", durationSec: 30 } });
      assert.equal(await canReel(me.id, m.id), false, "the button only shows where 30 s is possible");
      await assert.rejects(() => reelShots(me, m.code), (e) => e instanceof ReelError && e.code === "too_short");
    });
    await check("photos alone: 30 to 40 seconds", async () => {
      for (let i = 0; i < 7; i++) await shot(me.id);
      assert.equal(await canReel(me.id, m.id), true);
      const { plan } = await reelShots(me, m.code);
      const length = 4.4 + plan.reduce((a, b) => a + b, 0) - 0.45 * (plan.length + 1);
      assert.ok(length >= REEL_MIN_SECONDS && length <= REEL_MAX_SECONDS, `length ${length}`);
    });
    await check("my clips go in when I have them, a song muted, still 30 to 40 seconds", async () => {
      await shot(me.id, { mediaType: "VIDEO", musicNote: "pop song", mediaPath: "v.mp4", durationSec: 20 });
      await shot(me.id, { mediaType: "VIDEO", mediaPath: "v2.mp4", durationSec: 9 });
      for (let i = 0; i < 6; i++) await shot(me.id);
      const { shots, plan } = await reelShots(me, m.code);
      assert.ok(shots.every((s) => s.contributorId === me.id));
      assert.equal(shots.filter((s) => s.mediaType === "VIDEO").length, 2);
      assert.ok(shots.filter((s) => s.musicNote).every((s) => s.muteOriginal));
      const length = 4.4 + plan.reduce((a, b) => a + b, 0) - 0.45 * (plan.length + 1);
      assert.ok(length >= REEL_MIN_SECONDS && length <= REEL_MAX_SECONDS, `length ${length}`);
    });
    await check("a public reel shows; not once a shot in it is hidden", async () => {
      const mine = await db.angle.findMany({ where: { momentId: m.id, contributorId: me.id }, take: 2, select: { id: true } });
      const reel = await db.reel.create({ data: { key: `${TAG}${m.id}`, userId: me.id, momentId: m.id, videoPath: "r/x.mp4", line: "صباح القهوة", angleIds: mine.map((a) => a.id), public: true } });
      assert.ok(await publicReel(reel.id));
      assert.equal((await reelsOf(me.id)).length, 1);
      await db.angle.update({ where: { id: mine[0].id }, data: { status: "HIDDEN" } });
      assert.equal(await publicReel(reel.id), null);
    });
    await check("the test's videos never go in", async () => {
      const { VIDEO_TEST } = await import("../src/lib/video-test");
      const testId = Object.keys(VIDEO_TEST)[0];
      const { shots } = await reelShots(me, m.code);
      assert.ok(!shots.some((s) => s.id === testId));
    });
  } finally {
    await db.reel.deleteMany({ where: { userId: { in: ids } } });
    await db.angle.deleteMany({ where: { contributorId: { in: ids } } });
    await db.participant.deleteMany({ where: { userId: { in: ids } } });
    await db.moment.deleteMany({ where: { creatorId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
}

main()
  .then(() => console.log(out.join("\n") + `\n${out.length} checks`))
  .catch((error) => {
    console.log(out.join("\n"));
    console.error("FAIL", error);
    process.exit(1);
  });
