import { db } from "@/lib/db";
import { shotContext } from "@/server/angles";
import { screenAngle, screeningEnabled } from "@/server/screening";

// A trial, once (4/12, his «موافق ع 4» — lowering the Gemini bill without touching Zawmo): the words
// of 20 public photos asked twice — as they are asked now («base»), and with Gemini thinking little
// and the picture at medium detail («lean»). NOTHING is saved on the photos: the two answers go to
// the log («words-trial»), and their tokens are counted apart (CostDay gemini:describe-trial-*), so
// the titles and the cost can be compared side by side before anything is switched.

const TRIAL_UNTIL = new Date("2026-12-10T00:00:00+02:00");
const PHOTOS = 20;

export async function wordsTrial(now = new Date()) {
  if (!screeningEnabled() || now >= TRIAL_UNTIL) return 0;
  // Once: a run already counted means it was made (counted a moment after each answer).
  if (await db.costDay.count({ where: { service: { startsWith: "gemini:describe-trial-" } } })) return 0;
  const shots = await db.angle.findMany({
    where: { mediaType: "PHOTO", status: "READY", screening: "allowed", aiTitle: { not: "" }, uploadedAt: { gte: new Date("2026-11-20") }, moment: { visibility: "PUBLIC", status: "ACTIVE" } },
    orderBy: { uploadedAt: "desc" },
    take: PHOTOS,
    select: { id: true, momentId: true, placeId: true, capturedAt: true, mediaType: true, mediaPath: true, thumbPath: true, durationSec: true },
  });
  const line = (v: Awaited<ReturnType<typeof screenAngle>>) => (v.result === "allowed" ? { title: v.seoTitle ?? "", text: v.text ?? "", en: v.seoTitleEn ?? "" } : { error: v.result === "error" ? v.reason : v.category });
  let done = 0;
  // (5 photos at once: the cron run has 5 minutes)
  for (let i = 0; i < shots.length; i += 5) {
    await Promise.all(
      shots.slice(i, i + 5).map(async (s) => {
        const context = await shotContext(s).catch(() => undefined);
        const [base, lean] = await Promise.all([screenAngle(s, context, "words", "base"), screenAngle(s, context, "words", "lean")]);
        console.log("words-trial", s.id, JSON.stringify({ base: line(base), lean: line(lean) }));
        done++;
      }),
    );
  }
  return done;
}
