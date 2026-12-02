// 🔀 «انقلها» (2/12, src/server/move-shot.ts): Zawmo's accounts move a shot of a public moment to
// another public moment (its owner told once, its old videos dropped); an owner moves only their own
// draft, only to one of Zawmo's moments; a shot clearly off its moment's topic is offered Zawmo's
// moment of it. Run: npx tsx tests/move-shot.integration.ts — rows are removed.
import "./env";
import assert from "node:assert/strict";
import { db } from "../src/lib/db";
import { betterMoment, MoveError, moveShot, moveTargets } from "../src/server/move-shot";

const TAG = "[moveshottest]";
const out: string[] = [];
const check = async (name: string, fn: () => Promise<void>) => {
  await fn();
  out.push("PASS " + name);
};
const code = () => `MV${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

async function main() {
  const staff = await db.user.create({ data: { displayName: `${TAG} zawmo`, isGuest: false, isAdmin: true } });
  const owner = await db.user.create({ data: { displayName: `${TAG} owner`, isGuest: false } });
  const other = await db.user.create({ data: { displayName: `${TAG} other`, isGuest: false } });
  const moment = (creatorId: string, title: string, visibility: "PUBLIC" | "FRIENDS" = "PUBLIC") =>
    db.moment.create({ data: { code: code(), title, named: true, visibility, creatorId, participants: { create: { userId: creatorId, role: "HOST" } } } });
  const shot = (momentId: string, contributorId: string, scene: string, status: "READY" | "DRAFT" = "READY") =>
    db.angle.create({ data: { momentId, contributorId, mediaType: "PHOTO", status, screening: "allowed", mediaPath: "x.jpg", scene, uploadedAt: new Date() } });
  try {
    const pets = await moment(staff.id, "حيوانات");
    const sky = await moment(staff.id, "سماء اليوم");
    const mine = await moment(owner.id, "لحظتي");
    const friends = await moment(owner.id, "للأصحاب", "FRIENDS");
    for (let i = 0; i < 7; i++) await shot(pets.id, staff.id, "pets");
    for (let i = 0; i < 7; i++) await shot(sky.id, staff.id, "sky");

    await check("a rain shot in the animals moment: Zawmo's sky moment is offered; a cat there: nothing", async () => {
      const rain = await shot(pets.id, owner.id, "rain", "DRAFT");
      const better = await betterMoment(rain.id);
      assert.equal(better?.code, sky.code);
      assert.match(better!.scene, /مطر/);
      const cat = await shot(pets.id, owner.id, "pets", "DRAFT");
      assert.equal(await betterMoment(cat.id), null);
      const food = await shot(pets.id, owner.id, "food", "DRAFT");
      assert.equal(await betterMoment(food.id), null, "food is spread over many moments: never suggested");
    });

    await check("its owner moves their own draft to Zawmo's moment; never a shot already up, never to a member's moment", async () => {
      const rain = await shot(pets.id, owner.id, "rain", "DRAFT");
      assert.equal((await moveShot(owner, rain.id, sky.code)).code, sky.code);
      assert.equal((await db.angle.findUniqueOrThrow({ where: { id: rain.id } })).momentId, sky.id);
      assert.equal(await db.notification.count({ where: { userId: owner.id, kind: "SHOT_MOVED" } }), 0, "their own move: no notice");
      const up = await shot(pets.id, owner.id, "rain");
      await assert.rejects(() => moveShot(owner, up.id, sky.code), (e) => e instanceof MoveError && e.code === "forbidden");
      const draft = await shot(pets.id, owner.id, "rain", "DRAFT");
      await assert.rejects(() => moveShot(owner, draft.id, mine.code), (e) => e instanceof MoveError && e.code === "forbidden");
    });

    await check("Zawmo's account moves a shot that is up: its owner is told once, its old videos go", async () => {
      const up = await shot(pets.id, owner.id, "rain");
      await db.montage.create({ data: { momentId: pets.id, angleIds: [up.id], videoUrl: "m/x.mp4", status: "READY" } as never }).catch(() => null);
      await moveShot(staff, up.id, sky.code);
      const moved = await db.angle.findUniqueOrThrow({ where: { id: up.id } });
      assert.equal(moved.momentId, sky.id);
      assert.equal(moved.contributorId, owner.id, "still theirs");
      assert.equal(await db.montage.count({ where: { momentId: pets.id, angleIds: { has: up.id } } }), 0);
      assert.equal(await db.notification.count({ where: { userId: owner.id, kind: "SHOT_MOVED", angleId: up.id } }), 1);
      assert.ok(await db.participant.findUnique({ where: { momentId_userId: { momentId: sky.id, userId: owner.id } } }));
    });

    await check("the 🔀 list: Zawmo's moments, the shot's topic first; only for Zawmo's accounts", async () => {
      const rain = await shot(pets.id, owner.id, "rain");
      const list = await moveTargets(staff, rain.id);
      const ours = list.filter((m) => m.code === sky.code || m.code === pets.code);
      assert.equal(ours[0]?.code, sky.code);
      assert.ok(ours[0].match);
      assert.ok(!list.some((m) => m.code === pets.code), "not where it is");
      await assert.rejects(() => moveTargets(other, rain.id), (e) => e instanceof MoveError && e.code === "not_found");
      await assert.rejects(() => moveShot(other, rain.id, sky.code), (e) => e instanceof MoveError && e.code === "forbidden");
    });

    await check("never into or out of a friends-only moment; the same moment says so", async () => {
      const rain = await shot(pets.id, owner.id, "rain");
      await assert.rejects(() => moveShot(staff, rain.id, friends.code), (e) => e instanceof MoveError && e.code === "not_found");
      await assert.rejects(() => moveShot(staff, rain.id, pets.code), (e) => e instanceof MoveError && e.code === "same");
      const hidden = await shot(friends.id, owner.id, "rain");
      await assert.rejects(() => moveShot(staff, hidden.id, sky.code), (e) => e instanceof MoveError && e.code === "forbidden");
    });
  } finally {
    const ids = [staff.id, owner.id, other.id];
    await db.notification.deleteMany({ where: { userId: { in: ids } } });
    await db.angle.deleteMany({ where: { contributorId: { in: ids } } });
    await db.montage.deleteMany({ where: { moment: { creatorId: { in: ids } } } });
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
