import { db } from "@/lib/db";
import { systemUser } from "@/server/daily";
import { notify } from "@/server/notifications";
import { pushEnabled, pushTo } from "@/server/push";
import { NEWS_PUSH_ON, newsHref } from "@/lib/news";

// 🆕 «جديد بزاومو» (src/lib/news.ts): news number `n` told ONCE to every member — in «الوارد» and on the
// phone. Never twice to the same person, whenever it is run again. Answers how many were told.
// (`only`: for the tests, a few people instead of everyone)
export async function tellNews(n: number, only?: string[]) {
  const people = await db.user.findMany({
    where: {
      isGuest: false,
      isSystem: false,
      notifications: { none: { kind: "ZAWMO_NEWS", count: n } },
      // «🔔 فعّلت الإشعارات؟» is only for those with no device on.
      ...(n === NEWS_PUSH_ON ? { pushDevices: { none: {} } } : {}),
      ...(only ? { id: { in: only } } : {}),
    },
    select: { id: true },
  });
  if (!people.length) return 0;
  const zawmo = await systemUser();
  for (const p of people) {
    await notify({ userId: p.id, actorId: zawmo.id, kind: "ZAWMO_NEWS", count: n }, { key: `news-${n}:${p.id}`, where: { userId: p.id, kind: "ZAWMO_NEWS", count: n } });
  }
  return people.length;
}

// «🔔 رنّ على الجوالات» (admin, /admin/news): the phones of everyone already told news `n` ring for it
// now — for news told from a script, which can't reach phones (the push keys live only on the site:
// news 1–3 reached «الوارد» but never rang, found 30/11). Answers how many members have a phone on.
export async function ringNews(n: number) {
  if (!pushEnabled()) return { members: 0, enabled: false };
  const told = await db.notification.findMany({ where: { kind: "ZAWMO_NEWS", count: n }, select: { userId: true } });
  const withPhone = new Set((await db.pushDevice.findMany({ where: { userId: { in: told.map((t) => t.userId) } }, select: { userId: true } })).map((d) => d.userId));
  for (const userId of withPhone) {
    await pushTo(userId, { kind: "ZAWMO_NEWS", actorName: "زاومو", actorVerified: true, momentTitle: null, ownShot: false, comment: null, count: n, url: newsHref(n, userId) }).catch((error) => console.error("news ring failed", n, error));
  }
  console.info("news ring", n, withPhone.size);
  return { members: withPhone.size, enabled: true };
}

// For /admin/news: each piece of news, how many were told and how many of them have a phone on.
export async function newsCounts(numbers: number[]) {
  return Promise.all(
    numbers.map(async (n) => {
      const told = await db.notification.findMany({ where: { kind: "ZAWMO_NEWS", count: n }, select: { userId: true } });
      const phones = await db.pushDevice.findMany({ where: { userId: { in: told.map((t) => t.userId) } }, distinct: ["userId"], select: { userId: true } });
      return { n, told: told.length, phones: phones.length };
    }),
  );
}
