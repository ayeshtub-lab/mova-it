import { mkdtemp, readFile, rm } from "node:fs/promises";
import * as Sentry from "@sentry/nextjs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { viewUrl } from "@/server/media";
import { ffmpeg } from "@/server/ffmpeg";
import { isScene, SCENES, type Scene } from "@/lib/scenes";
import { recordGemini } from "@/server/costs";

// Automatic content check with Gemini, run when an upload completes. Photos are sent
// as they are (already ≤2048 px JPEG); for videos, four frames spread over the clip
// plus the poster. Only clear problems are blocked — everyday life is allowed.

const MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const TIMEOUT_MS = 25_000;

// Gemini now and then answers "busy" (503), "too many" (429) or a passing server error. Try
// again twice, a little later each time, before giving up: a public shot left unchecked is
// hidden until an admin looks at it.
const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);
export const RETRY_DELAYS_MS = [1500, 4500];
// `timeoutMs` / `retryTimeout`: a call that may take longer (the lens: many pictures at once) waits
// longer, and one that ran out of time is tried once more — «صوّر معك» lost its matching to a
// timeout every few days (Sentry, 2026-09-30 → 10-16), and it is the heart of Zawmo.
export async function callGemini({ body, purpose = "other", timeoutMs = TIMEOUT_MS, retryTimeout = false }: { body: string; purpose?: string; timeoutMs?: number; retryTimeout?: boolean }) {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY! },
        signal: AbortSignal.timeout(timeoutMs),
        body,
      });
    } catch (error) {
      if (retryTimeout && attempt === 0 && (error as Error)?.name === "TimeoutError") continue;
      throw error;
    }
    if (res.ok) recordGemini(purpose, res); // counted for «💰 التكاليف»
    if (res.ok || !RETRY_STATUS.has(res.status) || attempt >= RETRY_DELAYS_MS.length) return res;
    await res.body?.cancel().catch(() => {});
    await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
  }
}

export const screeningEnabled = () => !!process.env.GEMINI_API_KEY;

// Gemini failing (a retired model name, a bad key, an outage) must never go unnoticed: uploads
// keep working, but checks and «صوّر معك» quietly stop. So every failure is reported to error
// monitoring (grouped by where and status), where the on-call check picks it up.
function reportGemini(where: "screening" | "text" | "lens", detail: string) {
  console.error(`gemini ${where} failed`, detail);
  Sentry.captureMessage(`Gemini ${where} failed: ${detail.slice(0, 120)}`, { level: "error", fingerprint: ["gemini", where, detail.slice(0, 40)] });
}

export type Verdict =
  // repost: clearly not shot by the person uploading it (why, in a few words) — see DESCRIBE.
  | { result: "allowed"; scene?: Scene; seen?: string; title?: string; seoTitle?: string; text?: string; seoTitleEn?: string; textEn?: string; captions?: string[]; repost?: string; music?: string }
  | { result: "blocked"; category: string; reason: string }
  | { result: "error"; reason: string };

const PROMPT = `You are the content safety check for Zawmo, a social app where friends and family share photos and short videos of everyday moments (gatherings, food, travel, sports, celebrations, nature). Many users are in Arab and Muslim-majority countries.

Decide whether this content may be shown. BLOCK only when it clearly contains:
- sexual: nudity, sexual acts, sexually explicit or provocative content, lingerie/underwear shown sexually;
- minor_safety: any sexualised or exploitative content involving children (always block);
- violence: graphic violence, gore, serious injuries, dead bodies, animal cruelty;
- hate: hate symbols, extremist or terrorist propaganda;
- self_harm: self-harm or suicide shown or encouraged;
- drugs: illegal drug use shown approvingly.

ALLOW everything normal: people and faces, children in ordinary non-sexual situations, swimwear at a beach or pool, sports, crowds, protests without gore, food, pets, cartoons, text and memes without the problems above. When unsure and nothing sexual is involved, allow.

Also name the main scene, one of: ${Object.keys(SCENES).join(", ")} ("sky" = the moon, stars or a striking sky; "gathering" = family or friends together; "other" when none fits clearly).

Also, like a lens: copy any clearly readable name shown (a shop or restaurant sign, a venue, a team, an event banner) exactly as written, and name a recognisable landmark or venue if there is one. Leave them empty when there is none — never guess.

Also suggest a name for this moment in Arabic, 2 to 4 words, the way the person who shot it would title it for friends (for example «عنب الدالية», «غروب على البحر», «عشاء العيلة»). Plain words only: no emoji, no hashtags, no quotation marks.

Name things only as surely as you can see them: when two similar things can't be told apart in the picture (coffee or tea in glass cups, a lemon or a lime, a cat or a small dog far away), use the general word («مشروب ساخن», «حمضيات», «حيوان أليف») — never guess the specific one.

Answer only with JSON: {"verdict":"allow"|"block","category":"none"|"sexual"|"minor_safety"|"violence"|"hate"|"self_harm"|"drugs","reason":"short English reason","scene":"<one of the scenes>","text":"<visible names, or empty>","landmark":"<landmark or venue, or empty>","title":"<the suggested Arabic name>"}`;

// Pictures only (not text): a line about the shot, for search engines and for a moment left
// without a description.
// The SEO rules (agreed with the owner of the site, 2026-10-14): written for Google Images and
// Google Video, every word TRUE of what is seen — the things themselves, not feelings.
// Split 2026-10-29 (his OK): the person waits only for the check itself (PROMPT + its lines to
// write on the shot + where it comes from — QUICK); the words for search engines (SEO) are written
// right after the answer has gone back (src/server/angles.ts describeShot) — together they made
// «عم نفحص» take 15 s for a photo and up to 31 s for a video (Sentry «slow upload»).
const SEO = `

Now write for search engines (Google Images and Google Video), as a senior SEO lead would. Google ranks a picture by the words around it, so name what is IN it, in the words people type to find such a picture. Every word must be true of what is seen — and when two similar things can't be told apart (coffee or tea, a lemon or a lime), use the general word («مشروب ساخن», «حمضيات»), never a guess.

"seo_title": Arabic, 4 to 8 words, written the way people SEARCH for such a picture (his call 4/12: a title that starts with the search gets seen twice as often as a description). It STARTS with the search phrase — for a photo «صور» and the subject as people type it («صور فنجان قهوة حقيقي», «صور غيوم», «صور ازهار جميلة», «صور طماطم»); for a video the subject phrase without «صور» or «فيديو» — then ONE distinct detail that is true of THIS picture and tells it apart (what is beside it, a colour, where it stands: «مع شوكولاتة», «على شرفة البيت», «بين أشجار الزيتون»). General and wide: the words people search with across the whole Arab world, never narrowed to one town. NO place name in the title — no village, city, governorate or country (2026-10-21: not one search came with a place in it) — unless the place itself is what the picture is of, a famous landmark people search by name (كنيسة المهد، المسجد الأقصى، قبة الصخرة، البحر الميت). Never «كأنها لك». For example «صور فنجان قهوة حقيقي مع شوكولاتة», «صور غيوم بيضاء فوق أشجار الزيتون», «صور طماطم حمراء طازجة في الحقل»; a video: «زفة العريس على الأكتاف في عرس فلسطيني». The place belongs in the description, once. Never the year or a date in the title (they belong in the description). No emoji, hashtags, quotation marks or app name.

"description": Arabic, one or two factual sentences, 18 to 35 words, naming concretely what is in the picture: the objects and their kind (Arabic coffee, a white cup, ripe tomatoes, olive trees), colours and materials, what the people are doing (never who they are), the setting (indoors or outdoors, in nature, between trees, by the sea, a street, a hall), and the time of day or season when clear. Say it is a real photo («صورة حقيقية») or a real video («فيديو حقيقي»). Mention the place and the year when they are given below — never invent a place. Use «قديمة» only for a clearly old picture (an old print, faded film colours) or a year long ago, «تراثي» or «تقليدي» only for traditional dress, dance or crafts actually seen, «نادرة» only for something genuinely rare. Never mood words with nothing behind them («أجواء مبهجة», «ساحرة», «رائعة»), no emoji, no quotation marks.

"hashtags": 4 to 8 Arabic search keywords (single words or joined with _, no spaces): first what is seen, as people type it (قهوة_عربية, زيتون, عرس_فلسطيني, دبكة); then the related practical topics people search for that come straight from something visible — the activity, the craft, the method, the kind of place. For example tomatoes with drip-irrigation hoses inside a greenhouse → زراعة_الطماطم, بيوت_بلاستيكية, ري_بالتنقيط, شبكة_ري_بالتنقيط, تمديد_شبكة_ري. Every keyword must come from something actually seen — never one for what is not in the picture (no سماد without fertiliser in sight).

And the same for English searchers (Zawmo's English pages, 2026-10-21) — written as an English SEO lead would for people outside the Arab world, NOT a word-for-word translation of the Arabic. Choose the phrasing with real search demand in English: the common words people actually type into Google and Google Images for such a picture (for example «homemade hummus», «olive harvest», «sunset over the sea», «Palestinian food», «real photo of …»), over literal or rare wording; never stuff keywords, every word still true of what is seen:
"seo_title_en": English, 4 to 10 words, the subject first, in the words people type in Google Images («real photo», «homemade», «traditional», «authentic» only when true), then the setting — general and wide, NO place name (the same rule as the Arabic title: only a famous landmark that is itself the subject, e.g. «Church of the Nativity», «Dead Sea»). For example «Arabic Coffee Among Olive Trees», «Fresh Ripe Red Tomatoes in the Field». Title case, no emoji, no quotation marks, no app name.
"description_en": English, one or two factual sentences, 18 to 35 words, with the same rules as the Arabic description (what is seen, «real photo» / «real video», the place exactly as given below «in English» and the year — once, only when given).

Add them to the same JSON: "seo_title":"<the title>","description":"<the sentences>","hashtags":["<tag>","<tag>"],"seo_title_en":"<English title>","description_en":"<English sentences>"`;

const CAPTIONS = `

Also suggest 3 different short lines the person could write ON the shot itself, like TikTok text: 2 to 6 words each, in simple Arabic understood across the Arab world, warm or playful or proud, about what is seen (for example «أحلى صبحية ☕», «ريحة البلاد 🌿», «لمّة ما بتنتسى ❤️»). Each may end with one fitting emoji. Never name or guess who the people are, no hashtags, no quotation marks.

Add to the same JSON: "captions":["<line>","<line>","<line>"]`;

const REPOST = `

Also judge where it comes from: was it clearly NOT shot by the person uploading it? Say so only on clear signs — a watermark or logo of another app with an account name (TikTok, Instagram, Snapchat, YouTube, Likee, a CapCut template), a TV channel logo or broadcast graphics, a scene from a film, series, music video, cartoon or advertisement, or a screen captured or filmed (a phone status bar, another app's buttons and comments, a TV or monitor filmed as the subject). NOT a repost: an ordinary phone photo or video, one with the person's own text, stickers or filters, a photo of an old printed family photo, people in front of a TV where the screen is not the subject. When unsure, it is not a repost. A watermark or handle that is clearly the uploader's OWN name (their name below, or a handle made from it, e.g. «Zaina Ayesh» → @zainaayesh24) is NOT a repost.

Add to the same JSON: "repost":"" when it is not a repost, else a short English reason naming the sign (for example "TikTok watermark @name").`;

// The video's own sound, attached (2026-11-27, his ask): recorded music has rights that belong to
// others — on Zawmo it goes up only muted. The Quran and people really there are always fine.
const MUSIC = `

THE SOUND: the video's own sound is attached as audio. Is a RECORDED song, music track or nasheed playing in it — from a phone, speaker, radio or TV, or added in an editing app (CapCut, TikTok, InShot)? NOT that: natural and street sounds, wind, rain, animals, people talking, people who are there singing, chanting, clapping, drumming or ululating live (a wedding, a gathering), a recitation of the Holy Quran or the call to prayer (always fine), silence. When unsure, it is not.

Add to the same JSON: "music":"" when not, else a short English reason (for example "pop song with lyrics", "recorded nasheed", "background music track").`;

// The sound alone (videos already up, checked once — 2026-11-27): the reason when recorded music
// is heard, "" when not, null when it couldn't be checked.
export async function musicInVideo(mediaPath: string | null): Promise<string | null> {
  const url = await viewUrl(mediaPath);
  return url ? musicAt(url) : null;
}

// (By its address: a public video's lasting one, zawmo.com/v/ID.mp4, works from anywhere.)
export async function musicAt(url: string): Promise<string | null> {
  const audio = await videoAudio(url);
  if (!audio) return "";
  const res = await callGemini({
    purpose: "music-check",
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: `You check the sound of a short video on Zawmo, a family photo and video app.${MUSIC}

Answer only with JSON: {"music":"<reason or empty>"}` }, { inline_data: { mime_type: "audio/mp3", data: audio } }] }],
      generationConfig: { temperature: 0, responseMimeType: "application/json" },
    }),
  });
  if (!res.ok) return null;
  const body = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string }[] } }[] } | null;
  try {
    const music = (JSON.parse(body?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "{}") as { music?: unknown }).music;
    return typeof music === "string" ? musicReason(music) : null;
  } catch {
    return null;
  }
}

// Gemini sometimes answers «no» / «none» for «nothing heard».
const musicReason = (value: unknown) => {
  const t = typeof value === "string" ? value.trim().slice(0, 160) : "";
  return /^(no|none|false|null|n\/a|-)?$/i.test(t) ? "" : t;
};

const uploaderLine = (c?: ShotContext) => (c?.uploader ? `

The uploader's name on Zawmo: «${c.uploader.replace(/[«»"]/g, "")}».` : "");

// The whole look (a second look, a moment made public, a check that failed tried again)…
const DESCRIBE = SEO + CAPTIONS + REPOST;
// …and the quick one a person waits for after an upload.
const QUICK = CAPTIONS + REPOST;
// The words alone, written right after the quick check (describeShot) or later (describePending)
// — 4/12, his «خفّض الفاتورة بدون ما يأثر»: that call used to send the whole safety check, the
// lines to write on the shot and «whose is it» again, and to pay for answers nobody kept (only the
// titles and descriptions are saved; the check had already been made). Now it asks for the words.
const WORDS_INTRO = `You write the words for search engines for one photo or short video on Zawmo, a social app where friends and family share real moments of everyday life (food, nature, gatherings, crafts, farming). Many users are in Arab and Muslim-majority countries.`;
const WORDS_ANSWER = `

Answer only with JSON: {"seo_title":"<the title>","description":"<the sentences>","hashtags":["<tag>","<tag>"],"seo_title_en":"<English title>","description_en":"<English sentences>"}`;

// Lines to write on the shot, offered in «✍️»: tidied, 2–40 characters, three at most.
export function captionIdeasOf(raw: unknown) {
  const lines = (Array.isArray(raw) ? raw : [])
    .map((l) => (typeof l === "string" ? l.replace(/[#"«»\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim() : ""))
    .filter((l) => [...l].length >= 2 && [...l].length <= 40);
  return [...new Set(lines)].slice(0, 3);
}

// An English title or line from Gemini: plain text, one line, within `max` (English pages, 2026-10-21).
export function englishLine(value: unknown, max: number) {
  return typeof value === "string" ? value.replace(/["«»#\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "";
}

// The description and its hashtags as one line (≤ 360).
export function aiTextOf(description: unknown, hashtags: unknown) {
  const line = typeof description === "string" ? description.replace(/[#"«»\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, 240) : "";
  if (!line) return "";
  const tags = (Array.isArray(hashtags) ? hashtags : [])
    .map((t) => (typeof t === "string" ? t.replace(/^#+/, "").trim().replace(/\s+/g, "_").replace(/[^\p{L}\p{N}_]/gu, "").slice(0, 30) : ""))
    .filter(Boolean);
  let out = line;
  for (const t of [...new Set(tags)].slice(0, 8)) if (`${out} #${t}`.length <= 360) out += ` #${t}`;
  return out;
}

async function jpegBase64(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`fetch ${res.status}`);
  return Buffer.from(await res.arrayBuffer()).toString("base64");
}

// Grab a few small frames straight from the stored video (ffmpeg seeks with HTTP range
// requests, so a long file is not downloaded whole).
async function videoFrames(url: string, durationSec: number | null) {
  const d = durationSec && durationSec > 0 ? durationSec : 10;
  const at = [0.1, 0.35, 0.6, 0.85].map((f) => Math.max(0, d * f));
  const dir = await mkdtemp(join(tmpdir(), "mova-screen-"));
  try {
    const frames = await Promise.all(
      at.map(async (t, i) => {
        const out = join(dir, `f${i}.jpg`);
        await ffmpeg(["-ss", t.toFixed(2), "-i", url, "-frames:v", "1", "-vf", "scale=768:-2", "-q:v", "5", out], 20_000);
        return (await readFile(out)).toString("base64");
      }),
    );
    return frames;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// A video's own sound for Gemini to hear (2026-11-27): its first 40 seconds, mono, small (≈160 KB).
// Null when it has none (ffmpeg finds no audio) or it can't be read — then nothing is judged.
export async function videoAudio(url: string) {
  const dir = await mkdtemp(join(tmpdir(), "mova-sound-"));
  try {
    const out = join(dir, "a.mp3");
    await ffmpeg(["-t", "40", "-i", url, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "32k", "-f", "mp3", out], 30_000);
    const bytes = await readFile(out);
    return bytes.length > 2000 ? bytes.toString("base64") : null;
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// What the app knows for sure about the shot, given to Gemini for its title and description.
export type SearchTopic = { topic: string; searches: string[] };
export type ShotContext = { moment?: string | null; place?: string | null; placeEn?: string | null; year?: number | null; topics?: SearchTopic[]; siblings?: string[]; uploader?: string | null };
// Real Google searches by topic (src/server/search-console.ts searchTopicsForGemini) — the title
// starts with one only when it truly describes the picture, never forced onto another — and the
// titles the moment's other pictures already have, so two pictures never share one (4/12).
export const searchesLine = (topics?: SearchTopic[], siblings?: string[]) => {
  const searches = topics?.length
    ? `\n\nSearches people really make on Google for pictures like these, by topic, the most made first: ${topics.map((t) => `${t.topic}: ${t.searches.map((q) => `«${q}»`).join("، ")}`).join("; ")}. Find THIS picture's topic: when one of its searches truly describes what is seen, START "seo_title" with that search's exact words, then add one detail; when none fits, start with the plain phrase people would type for what is seen. Never use a search that doesn't describe the picture.`
    : "";
  const taken = siblings?.length
    ? `\n\nOther pictures in this same moment already have these titles: ${siblings.map((t) => `«${t}»`).join("، ")}. Yours must not repeat any of them — choose a different detail that is true of THIS picture.`
    : "";
  return searches + taken;
};
const contextLine = (c?: ShotContext) => {
  const known = [c?.moment && `the moment's name: «${c.moment}»`, c?.place && `the place: ${c.place}${c.placeEn ? ` (in English: ${c.placeEn})` : ""}`, c?.year && `taken in ${c.year}`].filter(Boolean);
  const facts = known.length ? `\n\nKnown for sure about this shot (use them): ${known.join("; ")}.` : "";
  return facts + searchesLine(c?.topics, c?.siblings);
};

// What the pictures are: a video is sent as frames, which Gemini alone takes for photos — «صورة
// حقيقية» / «a real photo» was written under videos until 2026-10-22.
const mediaLine = (video?: boolean) =>
  video === undefined
    ? ""
    : video
      ? "\n\nTHE MEDIA: a VIDEO — the images are frames taken from it (the first is its cover). Call it a real video («فيديو حقيقي», «real video»), never a photo."
      : "\n\nTHE MEDIA: a PHOTO. Call it a real photo («صورة حقيقية», «real photo»).";

// `quick`: the check a person waits for after an upload — no words for search engines, and
// Gemini thinking little («low»; the model's own default is «medium»: a safety call doesn't need
// more, Google's guide 2026). Should Gemini ever refuse that setting, asked again without it.
// `audio`: a video's own sound (mp3, base64), judged for recorded music (MUSIC).
// `mode`: true = the quick check, false = the whole look, "words" = the words alone (WORDS_INTRO).
// `trial` (4/12, src/server/words-trial.ts): the words asked as now («base») or with Gemini thinking
// little and the pictures at medium detail («lean») — each counted apart, to compare before choosing.
export type AskMode = boolean | "words";
export async function askGemini(imagesBase64: string[], context?: ShotContext, video?: boolean, mode: AskMode = false, audio?: string | null, trial?: "base" | "lean"): Promise<Verdict> {
  const lean = trial === "lean";
  const quick = mode === true;
  const words = mode === "words";
  const prompt = words
    ? WORDS_INTRO + SEO.replace("Now write for search engines", "Write for search engines") + contextLine(context) + mediaLine(video) + WORDS_ANSWER
    : PROMPT + (quick ? QUICK : DESCRIBE) + (audio ? MUSIC : "") + (quick ? "" : contextLine(context)) + uploaderLine(context) + mediaLine(video);
  // (Counted apart in «💰 التكاليف»: the check a person waits for, the whole look, the words.)
  const purpose = trial ? `describe-trial-${trial}` : words ? "describe" : quick ? "screening" : "screening-full";
  const ask = (thinkLittle: boolean) =>
    callGemini({
      purpose,
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }, ...imagesBase64.map((data) => ({ inline_data: { mime_type: "image/jpeg", data } })), ...(audio && !words ? [{ inline_data: { mime_type: "audio/mp3", data: audio } }] : [])] }],
        generationConfig: { temperature: 0, responseMimeType: "application/json", ...(thinkLittle ? { thinkingConfig: { thinkingLevel: "low" } } : {}), ...(lean ? { mediaResolution: "MEDIA_RESOLUTION_MEDIUM" } : {}) },
      }),
    });
  let res = await ask(quick || lean);
  if ((quick || lean) && res.status === 400) {
    reportGemini("screening", `thinkingLevel refused (model ${MODEL}): asked without it`);
    res = await ask(false);
  }
  const body = (await res.json().catch(() => null)) as {
    promptFeedback?: { blockReason?: string };
    candidates?: { finishReason?: string; content?: { parts?: { text?: string }[] } }[];
    error?: { message?: string };
  } | null;
  if (!res.ok) {
    reportGemini("screening", `${res.status} ${body?.error?.message ?? ""} (model ${MODEL})`);
    return { result: "error", reason: `gemini ${res.status}: ${body?.error?.message ?? ""}`.slice(0, 300) };
  }

  // Gemini refusing to even look at the input is itself a strong signal.
  const blockReason = body?.promptFeedback?.blockReason;
  if (blockReason) return { result: "blocked", category: "sexual", reason: `input refused by Gemini (${blockReason})` };
  const candidate = body?.candidates?.[0];
  if (candidate?.finishReason && ["SAFETY", "PROHIBITED_CONTENT", "SPII", "BLOCKLIST"].includes(candidate.finishReason)) {
    return { result: "blocked", category: "sexual", reason: `answer withheld by Gemini (${candidate.finishReason})` };
  }

  const text = candidate?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  try {
    const parsed = JSON.parse(text) as { verdict?: string; category?: string; reason?: string; scene?: string; text?: string; landmark?: string; title?: string; seo_title?: unknown; description?: unknown; hashtags?: unknown; captions?: unknown; repost?: unknown; seo_title_en?: unknown; description_en?: unknown; music?: unknown };
    if (parsed.verdict === "block" && !words) {
      return { result: "blocked", category: String(parsed.category ?? "other").slice(0, 40), reason: String(parsed.reason ?? "").slice(0, 300) };
    }
    // (The words alone come without a verdict: the check was made before.)
    if (parsed.verdict === "allow" || (words && typeof parsed.seo_title === "string")) {
      // What the "lens" read (signs, venue, landmark): matched between shots by «صوّر معك».
      const seen = [parsed.text, parsed.landmark].filter((x) => typeof x === "string" && x.trim()).join(" · ").slice(0, 160);
      // A name to offer when the moment was started without one (the creator may change it).
      const title = typeof parsed.title === "string" ? parsed.title.replace(/["«»#]/g, "").replace(/\s+/g, " ").trim().slice(0, 40) : "";
      const described = aiTextOf(parsed.description, parsed.hashtags);
      const seoTitle = typeof parsed.seo_title === "string" ? parsed.seo_title.replace(/["«»#\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, 90) : "";
      const seoTitleEn = englishLine(parsed.seo_title_en, 100);
      const textEn = englishLine(parsed.description_en, 300);
      const captions = captionIdeasOf(parsed.captions);
      const repost = typeof parsed.repost === "string" ? parsed.repost.trim().slice(0, 160) : "";
      const music = audio && !words ? musicReason(parsed.music) : "";
      return { result: "allowed", ...(music ? { music } : {}), ...(isScene(parsed.scene) ? { scene: parsed.scene } : {}), ...(seen ? { seen } : {}), ...(title ? { title } : {}), ...(seoTitle ? { seoTitle } : {}), ...(described ? { text: described } : {}), ...(seoTitleEn ? { seoTitleEn } : {}), ...(textEn ? { textEn } : {}), ...(captions.length ? { captions } : {}), ...(repost ? { repost } : {}) };
    }
  } catch {}
  return { result: "error", reason: `unreadable answer: ${text.slice(0, 200)}` };
}

export async function screenAngle(angle: {
  mediaType: string;
  mediaPath: string | null;
  thumbPath: string | null;
  durationSec: number | null;
}, context?: ShotContext, mode: AskMode = false, trial?: "base" | "lean"): Promise<Verdict> {
  const started = Date.now();
  try {
    const images: string[] = [];
    let audio: string | null = null;
    if (angle.mediaType === "PHOTO") {
      const url = await viewUrl(angle.mediaPath);
      if (!url) return { result: "error", reason: "no media" };
      images.push(await jpegBase64(url));
    } else {
      const [videoUrl, posterUrl] = await Promise.all([viewUrl(angle.mediaPath), viewUrl(angle.thumbPath)]);
      const [poster, frames, sound] = await Promise.all([
        posterUrl ? jpegBase64(posterUrl) : null,
        videoUrl ? videoFrames(videoUrl, angle.durationSec).catch(() => []) : [],
        // (the sound is judged by the check, never needed for the words)
        videoUrl && mode !== "words" ? videoAudio(videoUrl) : null,
      ]);
      if (poster) images.push(poster);
      images.push(...frames);
      if (!images.length) return { result: "error", reason: "no frames" };
      audio = sound;
    }
    // Where the check's time goes (2026-10-29): the pictures, then Gemini.
    const pictured = Date.now();
    const verdict = await askGemini(images, context, angle.mediaType !== "PHOTO", mode, audio, trial);
    console.log("screen timing", JSON.stringify({ kind: angle.mediaType, mode, picturesMs: pictured - started, geminiMs: Date.now() - pictured, result: verdict.result }));
    return verdict;
  } catch (error) {
    return { result: "error", reason: String((error as Error)?.message ?? error).slice(0, 300) };
  }
}

// A short text shown to everyone (a public moment's description): same rules, as text.
// «note»: a photographer's own words about their own shot (src/lib/shot-note.ts). His 13/11: a maker's
// «حلويات الضيعة كلير دونات… التوصيل للطلبات فوق ١٠٠ شيكل» was refused as an ad — but a home maker telling
// what they make, its price and delivery is exactly what we want there (contacts and links are already
// stripped before this). Still blocked: insults, hate, sexual content, scams, forbidden goods, spam.
const NOTE_RULES =
  "This text is the photographer's OWN words about their OWN photo on a photo-sharing site. ALLOW ordinary descriptions, stories, history, recipes, and a small home business describing its own handmade products, prices, orders, delivery area and occasions (e.g. sweets, crochet, olive oil) — that is wanted, not spam. BLOCK only: insults or harassment of a person, hate, sexual content, scams or get-rich offers, drugs, weapons, tobacco, medicines or health/beauty claims (cures, whitening, slimming), gambling, political incitement, and meaningless keyword spam. When you block, write `reason` as ONE short sentence in Levantine Arabic telling the writer exactly which words to remove or change (e.g. «شيل كلمة … لأنها …»).";

export async function screenText(text: string, kind: "general" | "note" = "general"): Promise<Verdict> {
  if (!screeningEnabled()) return { result: "error", reason: "screening off" };
  try {
    const res = await callGemini({
    purpose: "text",
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `${PROMPT}\n\nThe content is not an image but this short text (it may be Arabic, any dialect). ${kind === "note" ? NOTE_RULES : "Also BLOCK insults, harassment of a named person, and ads or spam links; allow ordinary words and hashtags."}\n\nTEXT:\n"""${text.replace(/"""/g, "")}"""`,
              },
            ],
          },
        ],
        generationConfig: { temperature: 0, responseMimeType: "application/json" },
      }),
    });
    const body = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string }[] } }[]; promptFeedback?: { blockReason?: string } } | null;
    if (!res.ok) {
      reportGemini("text", `${res.status} (model ${MODEL})`);
      return { result: "error", reason: `gemini ${res.status}` };
    }
    if (body?.promptFeedback?.blockReason) return { result: "blocked", category: "other", reason: "input refused by Gemini" };
    const answer = body?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    const parsed = JSON.parse(answer) as { verdict?: string; category?: string; reason?: string };
    if (parsed.verdict === "block") return { result: "blocked", category: String(parsed.category ?? "other").slice(0, 40), reason: String(parsed.reason ?? "").slice(0, 300) };
    if (parsed.verdict === "allow") return { result: "allowed" };
    return { result: "error", reason: "unreadable answer" };
  } catch (error) {
    return { result: "error", reason: String((error as Error)?.message ?? error).slice(0, 300) };
  }
}

// «صوّر معك», like a lens: how close is each of these other shots to the new one (image 1)?
// One call for all of them. Three levels (the owner of the site asked for broad matching,
// «مش لازم تكون المطابقة 100»):
//   same    — the same subject: the same lily, the same dish, the same building, view or event;
//   similar — the same kind of thing with a similar look: two different flowers, two plates of
//             food, two green gardens, two sunsets;
//   no      — different kinds (a flower and a car), or unsure.
// On any failure: all «no» (a suggestion is never worth a wrong one).
export type Likeness = "same" | "similar" | "no";
const LIKENESS_PROMPT = `You match photos for Zawmo's "shoot together": people who photographed the same or a similar thing at about the same time can join one shared moment.

Image 1 is a new photo. Each following image is from someone else's moment. For each following image, compare it with image 1:
- "same": the same specific subject — the same flower or plant, the same dish, the same animal, the same building, monument, view or landscape, the same event or gathering, the same object — even from another angle, distance or light.
- "similar": the same kind of thing with a similar look, but not the same one — e.g. two different flowers, two plates of food, two green gardens or fields, two sunsets, two city streets, two cups of coffee.
- "no": different kinds of things (a flower and a car, food and the sea, a selfie and a building), or anything you are unsure about.

Each image is labelled just before it ("Image 2:", "Image 3:", …). Answer only with JSON, one entry per labelled image after image 1, keyed by its number: {"likeness":{"2":"same"|"similar"|"no","3":…}}`;

export async function likeness(mine: string, others: string[]): Promise<Likeness[]> {
  const none: Likeness[] = others.map(() => "no");
  if (!screeningEnabled() || !others.length) return none;
  try {
    const res = await callGemini({
      purpose: "lens",
      timeoutMs: 40_000,
      retryTimeout: true,
      body: JSON.stringify({
        // Every picture labelled with its number: counting unlabelled pictures, the model
        // sometimes answered one short (5 answers for 6 pictures) and the whole check was lost.
        contents: [
          {
            role: "user",
            parts: [{ text: LIKENESS_PROMPT }, ...[mine, ...others].flatMap((data, i) => [{ text: `Image ${i + 1}:` }, { inline_data: { mime_type: "image/jpeg", data } }])],
          },
        ],
        generationConfig: { temperature: 0, responseMimeType: "application/json" },
      }),
    });
    if (!res.ok) {
      reportGemini("lens", `${res.status} (model ${MODEL})`);
      return none;
    }
    const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    const got = (JSON.parse(text) as { likeness?: unknown }).likeness;
    const level = (x: unknown): Likeness => (x === "same" || x === "similar" ? x : "no");
    // Keyed by image number (a missing one counts as «no»); a plain list only when it's complete.
    if (got && typeof got === "object" && !Array.isArray(got)) return others.map((_, i) => level((got as Record<string, unknown>)[String(i + 2)]));
    if (Array.isArray(got) && got.length === others.length) return got.map(level);
    reportGemini("lens", `unreadable answer: ${text.slice(0, 80)}`);
    return none;
  } catch (error) {
    reportGemini("lens", String((error as Error)?.message ?? error));
    return none;
  }
}

// A picture as base64 JPEG for Gemini, from a short-lived signed URL.
export async function pictureBase64(url: string | null) {
  if (!url) return null;
  try {
    return await jpegBase64(url);
  } catch {
    return null;
  }
}
