// «عشرة» (his 2/12, src/server/montage/parts.ts duePart): a new part waits for TEN shots no part has,
// takes exactly ten, ≤ 40 s; an old part is never made again for a newer style — only when one of its
// shots is gone. Run: npx tsx tests/parts-ten.integration.ts — rows are removed.
import "./env";
import assert from "node:assert/strict";
import { db } from "../src/lib/db";
import { duePart as due10, partLength } from "../src/server/montage/parts";

const TAG = "[tentest]";
// (These rows have no files: every one counts as there, but the ones named lost.)
const lost = new Set<string>();
const duePart = (id: string, now?: Date) => due10(id, now, { hasFile: async (p) => !lost.has(p) });
const out: string[] = [];
const check = async (name: string, fn: () => Promise<void>) => {
  await fn();
  out.push("PASS " + name);
};
const code = () => `TN${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

async function main() {
  const owner = await db.user.create({ data: { displayName: `${TAG} owner`, isGuest: false } });
  const moment = await db.moment.create({ data: { code: code(), title: `${TAG} سما`, named: true, visibility: "PUBLIC", creatorId: owner.id, participants: { create: { userId: owner.id, role: "HOST" } } } });
  const shot = (i: number) =>
    db.angle.create({ data: { momentId: moment.id, contributorId: owner.id, mediaType: "PHOTO", status: "READY", screening: "allowed", mediaPath: `x${i}.jpg`, scene: "sky", capturedAt: new Date(Date.UTC(2026, 10, 1, 8, i)), uploadedAt: new Date(Date.UTC(2026, 10, 1, 8, i)) } });
  try {
    const ids: string[] = [];
    for (let i = 0; i < 9; i++) ids.push((await shot(i)).id);

    await check("nine shots: no part yet (never before ten), even long after the last one", async () => {
      assert.equal(await duePart(moment.id, new Date(Date.UTC(2026, 11, 30))), null);
    });

    await check("the tenth: a part of exactly ten, the next ten in time order, ≤ 40 s, one sound", async () => {
      for (let i = 9; i < 12; i++) ids.push((await shot(i)).id);
      const due = await duePart(moment.id);
      assert.ok(due);
      assert.equal(due.part, 1);
      assert.equal(due.shots.length, 10);
      assert.deepEqual(due.shots.map((s) => s.id), ids.slice(0, 10));
      assert.ok(partLength(due.seconds) <= 40, String(partLength(due.seconds)));
      assert.equal(due.ten, true);
      assert.equal(due.style, "ten-1");
    });

    await check("a shot whose file is gone is passed over; fewer than ten left: no part", async () => {
      lost.add("x2.jpg");
      assert.deepEqual((await duePart(moment.id))?.shots.map((s) => s.id), [...ids.slice(0, 2), ...ids.slice(3, 11)]);
      for (const i of [3, 4]) lost.add(`x${i}.jpg`);
      assert.equal(await duePart(moment.id), null);
      lost.clear();
    });

    await check("an old part in an older style is never made again for the style; the 2 left wait for ten", async () => {
      await db.montage.create({ data: { momentId: moment.id, part: 1, title: "p1", angleIds: ids.slice(0, 10), status: "READY", videoUrl: "m/p1.mp4", durationSec: 39.9, signature: `gemini-sound-1:part-1-${ids.slice(0, 10).join(",")}` } as never });
      assert.equal(await duePart(moment.id), null);
    });

    await check("…but a part that lost a shot is made again without it (still ≤ 40 s)", async () => {
      await db.angle.delete({ where: { id: ids[3] } });
      const due = await duePart(moment.id);
      assert.ok(due);
      assert.equal(due.remake, true);
      assert.equal(due.shots.length, 9);
      assert.ok(partLength(due.seconds) <= 41, String(partLength(due.seconds)));
    });
  } finally {
    await db.montage.deleteMany({ where: { momentId: moment.id } });
    await db.angle.deleteMany({ where: { momentId: moment.id } });
    await db.participant.deleteMany({ where: { momentId: moment.id } });
    await db.moment.delete({ where: { id: moment.id } });
    await db.user.delete({ where: { id: owner.id } });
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
