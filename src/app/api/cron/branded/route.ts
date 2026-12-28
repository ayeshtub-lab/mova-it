import { NextResponse } from "next/server";
import { copiesSince, restNow } from "@/lib/night-rest";
import { brandPending } from "@/server/branded";
import { markPending } from "@/server/marked";
import { describePending, recheckUnscreened } from "@/server/angles";
import { stampWeather } from "@/server/weather";
import { translatePending } from "@/server/translate";
import { retitlePending } from "@/server/retitle";
import { retitleSearchRound } from "@/server/retitle-search";
import { wordsTrial } from "@/server/words-trial";

// Until the English has been read and found good: show, don't keep. (Read 2026-10-21 — faithful to the
// Arabic, the place as the city, natural search words: kept from then on.)
const TRANSLATE_PREVIEW = false;
// The old titles rewritten without the place (src/server/retitle.ts) — shown first, kept once read
// (his «احفظ», 2026-10-22). The English waits until none is left (his call, 2026-10-21): it is
// written once, from the new titles.
const RETITLE_PREVIEW = false;

// Each render takes a while (the whole clip is re-encoded once).
export const maxDuration = 300;

// Every 30 minutes (vercel.json, since 2026-10-29; once an hour at night — src/lib/night-rest.ts): fresh shots get the weather they were taken in (quick, a few
// calls), then older videos get their stamped copy made ahead, a few per run, and photos with a
// sound their shared video. A weather failure never stops the videos.
export async function GET(request: Request) {
  const started = Date.now();
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  // The night rest (src/lib/night-rest.ts): one run an hour from 01:00 to 07:00, the database asleep between.
  if (restNow()) return NextResponse.json({ resting: true });
  const weather = await stampWeather().catch((error) => {
    console.error("weather failed", error);
    return 0;
  });
  // Shots whose automatic check failed: checked again (src/server/angles.ts).
  const rechecked = await recheckUnscreened().catch((error) => {
    console.error("recheck failed", error);
    return 0;
  });
  // Public shots given their SEO title and words (the rules of 2026-10-14), a few per run.
  const described = await describePending().catch((error) => {
    console.error("describe pending failed", error);
    return 0;
  });
  // Zawmo in English: public shots and moments still without their English words (src/server/translate.ts),
  // two small batches a run — text only, a fraction of a cent.
  // TRANSLATE_PREVIEW: the first runs only show what they would write (in the logs, «translate
  // preview»), so the English is read before any of it is kept.
  // Titles without the place first (25 a call, a second batch while there's time).
  let retitled = 0;
  let titlesLeft = true;
  for (let batch = 0; batch < 3; batch++) {
    const preview = RETITLE_PREVIEW ? { write: (line: string) => console.log("retitle preview", line) } : undefined;
    const n = await retitlePending(preview).catch((error) => (console.error("retitle failed", error), -1));
    if (RETITLE_PREVIEW || n < 0) break;
    // (an answered call with nothing to do: none left)
    if (n === 0) titlesLeft = false;
    retitled += n;
    if (!n || Date.now() > started + 45_000) break;
  }
  // 200 old titles that Google never showed, rewritten as searches (his OK 4/12 — src/server/retitle-search.ts):
  // one call of 25 a run, until done.
  const searchTitled = await retitleSearchRound().catch((error) => (console.error("retitle-search failed", error), 0));
  // The words of 20 photos asked two ways, once, log only (4/12 — src/server/words-trial.ts).
  const trialled = await wordsTrial().catch((error) => (console.error("words-trial failed", error), 0));
  let translated = 0;
  for (let batch = 0; !titlesLeft && batch < 2; batch++) {
    const preview = TRANSLATE_PREVIEW ? { write: (line: string) => console.log("translate preview", line) } : undefined;
    const n = await translatePending(preview).catch((error) => (console.error("translate failed", error), 0));
    if (TRANSLATE_PREVIEW) break;
    translated += n;
    // (a second only while it leaves the branded copies their time)
    if (!n || Date.now() > started + 30_000) break;
  }
  // A new copy is started only within the first 90 s of the run, so it ends within the 300 s.
  // Only the shots touched lately, and all of them once a night (src/lib/night-rest.ts).
  const since = copiesSince(new Date(started));
  const made = await brandPending(3, started + 90_000, since);
  const photos = await markPending(2, since);
  console.log("branded ahead", { made, photos, weather, rechecked, described, retitled, searchTitled, trialled, translated });
  return NextResponse.json({ made, photos, weather, rechecked, described, retitled, searchTitled, trialled, translated });
}
