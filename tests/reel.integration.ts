// «✨ حالة بكبسة» (src/server/reel.ts, 2026-11-28): only the member's OWN ready shots go in (never
// someone else's in the same moment), at least two, at most six; a video with a song (musicNote)
// goes in muted. The film itself is made on the live server (the media are there), not here.
// Run: npx tsx tests/reel.integration.ts — every row it creates is removed.
import "./env";
import assert from "node:assert/strict";
import { db } from "../src/lib/db";
import { canReel, REEL_MAX_SHOTS, ReelError, reelShots } from "../src/server/reel";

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

    await check("one own shot (others' don't count): too few", async () => {
      assert.equal(await canReel(me.id, m.id), false);
      await assert.rejects(() => reelShots(me, m.code), (e) => e instanceof ReelError && e.code === "too_few");
    });
    await check("only my shots, at most six, a song muted", async () => {
      await shot(me.id, { mediaType: "VIDEO", musicNote: "pop song", mediaPath: "v.mp4" });
      for (let i = 0; i < 8; i++) await shot(me.id);
      assert.equal(await canReel(me.id, m.id), true);
      const { shots } = await reelShots(me, m.code);
      assert.ok(shots.length >= 2 && shots.length <= REEL_MAX_SHOTS);
      assert.ok(shots.every((s) => s.contributorId === me.id));
      assert.ok(shots.filter((s) => s.musicNote).every((s) => s.muteOriginal));
    });
  } finally {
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
