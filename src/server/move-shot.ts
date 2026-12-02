import type { User } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { isScene, SCENES, SKY_SCENES, type Scene } from "@/lib/scenes";
import { staffOver } from "@/lib/staff";
import { systemUser } from "@/server/daily";
import { notify } from "@/server/notifications";

// 🔀 «انقلها» (his 2/12: Umm Issam's rain video went into «حيوانات على زاومو»). Two ways a shot gets
// to the moment of its topic:
// - Zawmo's own accounts (admins) move any shot of a public moment to another public moment; its
//   owner is told once (SHOT_MOVED) — never deleted, never their points touched.
// - Right after an upload, before «نشر»: when the shot is clearly not what the moment is about, the
//   uploader suggests Zawmo's moment of its topic, and the owner moves their own draft with a tap.
// A moment's topic is the scene most of its shots show (src/lib/scenes.ts, from the content check).

export class MoveError extends Error {
  constructor(public code: "not_found" | "forbidden" | "same") {
    super(code);
  }
}

// Scenes clear enough to tell a shot is in the wrong place (food, nature, street… are spread over
// many moments: coffee vs a dish — never suggested from those).
const CLEAR: readonly string[] = ["pets", "sea", ...SKY_SCENES];
const TOPIC_MIN_SHOTS = 6; // a moment needs this many shots to have a topic
const TOPIC_SHARE = 0.6; // …and most of them (60%) showing one scene

const sameFamily = (a: string, b: string) => a === b || (SKY_SCENES.includes(a) && SKY_SCENES.includes(b));

// Zawmo's own public moments (made by its accounts) and the scene each is mostly about.
async function officialTopics() {
  const moments = await db.moment.findMany({
    where: { creator: { isAdmin: true }, visibility: "PUBLIC", status: "ACTIVE", kind: { not: "DAILY" }, inbox: false },
    select: { id: true, code: true, title: true },
  });
  const counts = await db.angle.groupBy({ by: ["momentId", "scene"], where: { momentId: { in: moments.map((m) => m.id) }, status: "READY" }, _count: true });
  return moments
    .map((m) => {
      const rows = counts.filter((c) => c.momentId === m.id).sort((a, b) => b._count - a._count);
      const total = rows.reduce((sum, r) => sum + r._count, 0);
      const top = rows[0];
      const topic = top && isScene(top.scene) && top.scene !== "other" && total >= TOPIC_MIN_SHOTS && top._count / total >= TOPIC_SHARE ? (top.scene as Scene) : null;
      return { ...m, total, topic };
    })
    .sort((a, b) => b.total - a.total);
}

async function topicOf(momentId: string) {
  const rows = await db.angle.groupBy({ by: ["scene"], where: { momentId, status: "READY" }, _count: true });
  const total = rows.reduce((sum, r) => sum + r._count, 0);
  const top = rows.sort((a, b) => b._count - a._count)[0];
  return top && isScene(top.scene) && top.scene !== "other" && total >= TOPIC_MIN_SHOTS && top._count / total >= TOPIC_SHARE ? top.scene : null;
}

// Right after an upload: a better moment for this shot, when it clearly doesn't fit the one it's in.
export async function betterMoment(angleId: string) {
  const angle = await db.angle.findUnique({ where: { id: angleId }, select: { scene: true, momentId: true, moment: { select: { visibility: true, kind: true, inbox: true } } } });
  if (!angle?.scene || !CLEAR.includes(angle.scene) || angle.moment.visibility !== "PUBLIC" || angle.moment.kind === "DAILY" || angle.moment.inbox) return null;
  const here = await topicOf(angle.momentId);
  if (!here || sameFamily(here, angle.scene)) return null;
  const scene = angle.scene;
  const official = await officialTopics();
  const target = official.find((m) => m.id !== angle.momentId && m.topic === scene) ?? official.find((m) => m.id !== angle.momentId && m.topic && sameFamily(m.topic, scene));
  if (!target) return null;
  const s = SCENES[scene as Scene];
  return { code: target.code, title: target.title, scene: `${s.emoji} ${s.ar}` };
}

// For the 🔀 button: Zawmo's moments, those of this shot's topic first.
export async function moveTargets(user: User, angleId: string) {
  const angle = await db.angle.findUnique({ where: { id: angleId }, select: { scene: true, momentId: true, moment: { select: { visibility: true } } } });
  if (!angle || !staffOver(user, angle.moment)) throw new MoveError("not_found");
  const scene = angle.scene ?? "";
  const rank = (topic: string | null) => (!topic || !scene ? 2 : topic === scene ? 0 : sameFamily(topic, scene) ? 1 : 2);
  const list = (await officialTopics()).filter((m) => m.id !== angle.momentId && m.total > 0);
  return list
    .sort((a, b) => rank(a.topic) - rank(b.topic) || b.total - a.total)
    .slice(0, 12)
    .map((m) => ({ code: m.code, title: m.title, count: m.total, match: rank(m.topic) < 2 }));
}

// Moves a shot. Zawmo's accounts: any shot of a public moment, to a public moment. Its owner: their
// own draft (before «نشر»), to one of Zawmo's public moments.
export async function moveShot(user: User, angleId: string, rawCode: unknown) {
  const code = typeof rawCode === "string" ? rawCode.trim().toUpperCase() : "";
  const angle = await db.angle.findUnique({ where: { id: angleId }, select: { id: true, contributorId: true, status: true, momentId: true, moment: { select: { visibility: true, kind: true } } } });
  if (!angle || !code) throw new MoveError("not_found");
  const target = await db.moment.findUnique({ where: { code }, select: { id: true, code: true, title: true, visibility: true, status: true, kind: true, inbox: true, creator: { select: { isAdmin: true } } } });
  if (!target || target.visibility !== "PUBLIC" || target.status !== "ACTIVE" || target.kind === "DAILY" || target.inbox) throw new MoveError("not_found");
  if (target.id === angle.momentId) throw new MoveError("same");
  const staff = staffOver(user, angle.moment) && angle.moment.kind !== "DAILY";
  const ownDraft = angle.contributorId === user.id && angle.status === "DRAFT" && target.creator.isAdmin;
  if (!staff && !ownDraft) throw new MoveError("forbidden");

  await db.$transaction([
    // Videos made with it in its old moment are made again without it (as when a shot is deleted).
    db.montage.deleteMany({ where: { momentId: angle.momentId, angleIds: { has: angle.id } } }),
    db.angle.update({ where: { id: angle.id }, data: { momentId: target.id } }),
    db.participant.upsert({
      where: { momentId_userId: { momentId: target.id, userId: angle.contributorId } },
      create: { momentId: target.id, userId: angle.contributorId, role: "CONTRIBUTOR" },
      update: {},
    }),
  ]);
  // Told once, when someone else moved it (not their own move before «نشر»).
  if (angle.contributorId !== user.id) {
    const zawmo = await systemUser();
    await notify({ userId: angle.contributorId, actorId: zawmo.id, kind: "SHOT_MOVED", angleId: angle.id }, { key: `moved-${angle.id}-${target.id}`, where: { userId: angle.contributorId, kind: "SHOT_MOVED", angleId: angle.id } });
  }
  console.info("shot moved", angle.id, "→", target.code, staff ? "by staff" : "by owner");
  return { code: target.code, title: target.title };
}
