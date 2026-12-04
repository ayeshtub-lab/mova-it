import { db } from "@/lib/db";
import { RETITLE_TEST } from "@/lib/photo-tests";
import { callGemini, screeningEnabled, searchesLine } from "@/server/screening";
import { searchTopicsForGemini } from "@/server/search-console";
import { named, placePatterns } from "@/server/retitle";

// Old titles rewritten as searches (his OK 4/12, «200 من القديم اللي ماله ظهور»): the 200 photos of
// src/lib/photo-tests.ts RETITLE_TEST — not one Google impression in four months under titles that
// describe («تلال جبلية وبيوت قرية مع شجرة سرو») — get titles that start the way people search
// («صور …» + one true detail), from their own words only (the description Gemini wrote when it saw
// the picture). Text only, 25 a call (a fraction of a cent). A photo whose title is no longer its
// old one is done; a photo whose answer breaks a rule keeps its title and is asked again on the next
// run, until RETITLE_UNTIL. RETITLE_CONTROL is never touched: the comparison.

const RETITLE_UNTIL = new Date("2026-12-14T00:00:00+02:00");
const PER_CALL = 25;

const PROMPT = `You rewrite the Arabic titles of real photos on Zawmo so they read the way people SEARCH Google for such a picture. Each item has its old title, what was seen in it (its description and hashtags) and the titles of the other photos in the same moment.

Write a new title for each: 4 to 8 words. It STARTS with the search phrase: «صور» and the subject as people type it — the exact words of one of the searches below when one truly describes the photo, else the plain phrase people would type for it («صور غيوم», «صور تلال خضراء»). Then ONE true detail from the old title or the description that tells this photo apart («مع شوكولاتة», «فوق أشجار الزيتون», «على شرفة البيت»). Every word must be true of the old title or the description — never invent. No place name (no village, town, city, governorate or country), no year, never «كأنها لك», no emoji, hashtags or quotation marks. Never the same as another title in its moment, or as another new title here.

Answer only with JSON: {"<id>":"<the new title>"}`;

const words = (t: string) => t.split(" ").filter(Boolean).length;

export async function retitleSearchRound(now = new Date()) {
  if (!screeningEnabled() || now >= RETITLE_UNTIL) return 0;
  const old = new Map(RETITLE_TEST);
  const shots = await db.angle.findMany({ where: { id: { in: [...old.keys()] }, status: "READY" }, select: { id: true, momentId: true, aiTitle: true, aiText: true } });
  // (in a random order: a photo whose answers keep breaking a rule never holds up the others)
  const pending = shots.filter((s) => s.aiTitle?.trim() === old.get(s.id)).sort(() => Math.random() - 0.5).slice(0, PER_CALL);
  if (!pending.length) return 0;
  const others = await db.angle.findMany({ where: { momentId: { in: [...new Set(pending.map((s) => s.momentId))] }, aiTitle: { not: null } }, select: { id: true, momentId: true, aiTitle: true } });
  const siblings = (s: { id: string; momentId: string }) => others.filter((o) => o.momentId === s.momentId && o.id !== s.id).map((o) => o.aiTitle!.trim()).filter(Boolean);
  const items = pending.map((s) => {
    const text = s.aiText ?? "";
    return { id: s.id, old: s.aiTitle, description: text.replace(/#\S+/g, "").replace(/\s+/g, " ").trim().slice(0, 300), hashtags: (text.match(/#\S+/g) ?? []).join(" "), others: siblings(s).slice(0, 12) };
  });
  const res = await callGemini({
    purpose: "retitle-search",
    timeoutMs: 60_000,
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: `${PROMPT}${searchesLine(await searchTopicsForGemini().catch(() => []))}\n\nPHOTOS:\n${JSON.stringify(items)}` }] }],
      generationConfig: { temperature: 0.2, responseMimeType: "application/json" },
    }),
  });
  if (!res.ok) throw new Error(`retitle-search ${res.status}`);
  const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const answer = JSON.parse(body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "{}") as Record<string, unknown>;

  const patterns = await placePatterns();
  const used = new Set<string>();
  let done = 0;
  for (const s of pending) {
    const got = typeof answer[s.id] === "string" ? (answer[s.id] as string).replace(/["«»#\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, 90) : "";
    const taken = new Set(siblings(s));
    const ok = /^صور(ة)?\s/.test(got) && words(got) >= 4 && words(got) <= 9 && !/كأنها|كانها/.test(got) && !named(got, patterns) && !taken.has(got) && !used.has(got);
    if (!ok) {
      console.log("retitle-search kept", s.id, JSON.stringify(got));
      continue;
    }
    used.add(got);
    // (only if nobody changed it meanwhile — an admin's edit wins)
    const n = await db.angle.updateMany({ where: { id: s.id, aiTitle: s.aiTitle }, data: { aiTitle: got } });
    if (n.count) {
      console.log("retitle-search", s.id, `${s.aiTitle} → ${got}`);
      done++;
    }
  }
  return done;
}
