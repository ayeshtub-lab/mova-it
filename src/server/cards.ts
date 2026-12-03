import { del, put } from "@vercel/blob";
import { unstable_cache } from "next/cache";
import sharp from "sharp";
import { CARD_GEMINI, cardLang, CARD_TEXT_MAX, isCardKind, isCardStyle, type CardKind } from "@/lib/card-styles";
import { db } from "@/lib/db";
import { isScene, type Scene } from "@/lib/scenes";
import type { User } from "@/generated/prisma/client";
import { systemUser } from "@/server/daily";
import { viewUrl } from "@/server/media";
import { notify } from "@/server/notifications";
import { callGemini, screenText, screeningEnabled } from "@/server/screening";
import { publicShot, shownAngle } from "@/server/seo";

// «💌 بطاقة» (his idea, 2026-10-23): words on a public shot — «صباح الخير», a line of love poetry,
// a wisdom — to send as a greeting card. The card is drawn on the phone (src/app/card/new); one
// shared privately never reaches the server. One made public («انشرها عامة») is kept, once its
// words pass the same check as a public comment, for others to find ready-made on /cards.

export class CardError extends Error {
  constructor(public code: "not_found" | "words" | "bad_text" | "bad_image" | "members_only" | "forbidden") {
    super(code);
  }
}

// ── Lines for a picture ─────────────────────────────────────────────────────────────────────────
// Gemini looks at the picture and writes lines that fit IT: a moon at night → «وإني أرى جمالكِ
// كجمال القمر»; coffee in the morning → a morning line about coffee. Several of each kind people
// send every day. Written fresh — never a famous poet's line or a verse of the Quran quoted from
// memory (a misquote on a card goes round a thousand phones).
const IDEAS_PROMPT = `You write the words for greeting cards on Zawmo, a site of real photos from Palestine and the Arab world. People pick one of your lines, it is written over THIS picture, and they send the card on WhatsApp to family, friends or someone they love.

Look at the picture first. Every line must fit what is actually in it (the moon, coffee, flowers, the sea, rain, bread, a sunset…) — say that thing or its feeling, so the words and the picture belong together. For example a moon at night → «وإني أرى جمالكِ كجمال القمر».

Write 11 lines in Arabic, warm and natural — Modern Standard Arabic or gentle Levantine, as people really send them:
- 3 of kind "morning" (صباح الخير, صباحكم…),
- 3 of kind "evening" (مساء الخير, مسا الورد, تصبحون على خير…),
- 2 of kind "love": gentle ghazal, romantic but clean — nothing sexual, nothing vulgar,
- 1 of kind "wisdom": a short wise saying fitting the picture,
- 1 of kind "friday": a Friday greeting (جمعة مباركة) fitting the picture,
- 1 of kind "coffee": a line about coffee (قهوة، فنجان، هيل، قهوة الصبح) in the picture's mood — the kind people share with a morning coffee.
Each line at most 90 characters, at most one emoji, no hashtags, no quotation marks. Write your own lines: never quote a famous poet's verse or a verse of the Quran or a hadith.

Then choose how the words look on THIS picture (his ask, 2026-11-17: «اللون المناسب… والمكان المناسب على الصورة»):
- "place": "top", "center" or "bottom" — the calmest, emptiest part (sky, a wall, a plain table), never over a face or the main subject;
- "color": the most beautiful readable colour for the words there, one of: white, cream, gold, rose, sky, black, navy (light colours on dark areas, black or navy on bright ones).

Answer only with JSON: {"ideas":[{"kind":"morning","text":"…"}],"look":{"place":"top","color":"cream"}}`;

// The English page's lines (his idea, 2026-11-24: «ليش جيمناي ما يكتب بطاقات بالانجليزي»). English
// speakers search «good morning images with quotes», «good morning coffee images», and — many of them
// Muslims in India, Pakistan, the UK — «jumma mubarak images / status / dua». Their own lines, in their
// own way: the same kinds and the same look, never a translation of the Arabic ones.
export const IDEAS_PROMPT_EN = IDEAS_PROMPT.slice(0, IDEAS_PROMPT.indexOf("Look at the picture first.")).replace("real photos from Palestine and the Arab world", "real photos from Palestine and the Arab world (this is its English page)").replace("on WhatsApp", "on WhatsApp, Instagram or Facebook") + `Look at the picture first. Every line must fit what is actually in it (the moon, coffee, flowers, the sea, rain, bread, a sunset…) — say that thing or its feeling, so the words and the picture belong together. For example coffee in the morning → "Good morning — may your coffee be strong and your day be gentle ☕".

Write 11 lines in English, warm and natural, the way people really post them (simple words; many readers speak English as a second language):
- 3 of kind "morning" (Good morning…, Rise and shine…),
- 3 of kind "evening" (Good evening…, Good night…, Sweet dreams…),
- 2 of kind "love": gentle and romantic, clean — nothing sexual, nothing vulgar,
- 1 of kind "wisdom": a short wise saying fitting the picture,
- 1 of kind "friday": a Friday greeting for Muslims, starting with "Jumma Mubarak" (a blessed Friday), gentle and fitting the picture,
- 1 of kind "coffee": a line about coffee in the picture's mood.
` + IDEAS_PROMPT.slice(IDEAS_PROMPT.indexOf("Each line at most 90 characters"));

// Where the words sit and their colour, as Gemini sees the picture (null: the editor's own guess).
export type CardLook = { place: "top" | "center" | "bottom"; color: "white" | "cream" | "gold" | "rose" | "sky" | "black" | "navy" };
const LOOK_PLACES = ["top", "center", "bottom"];
const LOOK_COLORS = ["white", "cream", "gold", "rose", "sky", "black", "navy"];
export function cardLookOf(raw: unknown): CardLook | null {
  const look = (raw as { look?: { place?: unknown; color?: unknown } })?.look;
  if (!look || !LOOK_PLACES.includes(look.place as string) || !LOOK_COLORS.includes(look.color as string)) return null;
  return { place: look.place as CardLook["place"], color: look.color as CardLook["color"] };
}

export type CardIdea = { kind: CardKind; text: string };

export const cleanCardText = (raw: string) =>
  raw
    .replace(/#\S+/g, " ")
    .replace(/[\u0000-\u001f«»"#]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, CARD_TEXT_MAX);

export function cardIdeasOf(raw: unknown): CardIdea[] {
  const list = (raw as { ideas?: unknown })?.ideas;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: CardIdea[] = [];
  for (const item of list) {
    const kind = (item as { kind?: unknown })?.kind;
    const text = typeof (item as { text?: unknown })?.text === "string" ? cleanCardText((item as { text: string }).text) : "";
    if (!isCardKind(kind) || [...text].length < 4 || seen.has(text)) continue;
    seen.add(text);
    out.push({ kind, text });
  }
  return out.slice(0, 12);
}

async function askIdeas(angleId: string, lang: "ar" | "en" = "ar"): Promise<{ ideas: CardIdea[]; look: CardLook | null }> {
  const none = { ideas: [], look: null };
  if (!CARD_GEMINI || !screeningEnabled()) return none;
  const shot = await publicShot(angleId);
  const path = shot && (shot.smallPath ?? (shot.mediaType === "PHOTO" ? shot.mediaPath : shot.thumbPath));
  const url = path ? await viewUrl(path) : null;
  if (!url) return none;
  const picture = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!picture.ok) return none;
  const data = Buffer.from(await picture.arrayBuffer()).toString("base64");
  const res = await callGemini({
    purpose: "card",
    timeoutMs: 30_000,
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: lang === "en" ? IDEAS_PROMPT_EN : IDEAS_PROMPT }, { inline_data: { mime_type: "image/jpeg", data } }] }],
      generationConfig: { temperature: 0.9, responseMimeType: "application/json" },
    }),
  });
  if (!res.ok) throw new Error(`card ideas ${res.status}: ${((await res.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message ?? ""}`.slice(0, 300));
  const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "{}";
  const parsed = JSON.parse(text);
  return { ideas: cardIdeasOf(parsed), look: cardLookOf(parsed) };
}

// (Uncached, for trying the prompt.)
export const cardIdeasNow = askIdeas;

// Asked once per picture, kept a week (a fraction of a cent each time it is asked).
// (The Arabic lines keep their key; the English ones have their own.)
export const cardIdeas = (angleId: string, lang: "ar" | "en" = "ar") =>
  unstable_cache(() => askIdeas(angleId, lang), lang === "en" ? ["card-ideas-en-1", angleId] : ["card-ideas-3", angleId], { revalidate: 7 * 24 * 3600 })();

// ── A public card ───────────────────────────────────────────────────────────────────────────────
const JPEG = (b: Buffer) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const IMAGE_MAX = 2 * 1024 * 1024;

// The grids of /cards show a card at ~170 px; the full picture (1080 px, 200–400 KB) left them
// blank for seconds on 3G (his guest tour, 2026-10-31). Each card keeps a small copy beside it
// (cards/ID-small.jpg), made when it is saved — or, for older cards, on its first visit (src/app/i).
const SMALL_WIDTH = 480; // a grid cell on a phone at 3× pixel density
export const smallCardPath = (imagePath: string) => imagePath.replace(/\.jpg$/, "-small.jpg");

export async function saveSmallCard(imagePath: string, image: Buffer) {
  const small = await sharp(image).resize({ width: SMALL_WIDTH, withoutEnlargement: true }).jpeg({ quality: 75, mozjpeg: true }).toBuffer();
  await put(smallCardPath(imagePath), small, { access: "private", contentType: "image/jpeg", addRandomSuffix: false, allowOverwrite: true });
  return small;
}
const dropCardFiles = (imagePath: string) => Promise.all([del(imagePath), del(smallCardPath(imagePath))]).catch(() => {});

export async function publishCard(user: User, input: { angleId: unknown; text: unknown; kind: unknown; style: unknown; image: Buffer; replace?: unknown }) {
  // Everyone may publish (2026-10-26), visitors too: the words are checked by Gemini, the team can hide it.
  const shot = typeof input.angleId === "string" ? await publicShot(input.angleId) : null;
  if (!shot) throw new CardError("not_found");
  const text = typeof input.text === "string" ? cleanCardText(input.text) : "";
  if ([...text].length < 2 || !isCardKind(input.kind) || !isCardStyle(input.style)) throw new CardError("bad_text");
  if (!JPEG(input.image) || input.image.length > IMAGE_MAX) throw new CardError("bad_image");
  if (typeof input.replace === "string" && input.replace) return replaceCard(user, input.replace, shot.id, { text, kind: input.kind, style: input.style, image: input.image });
  // The same words on the same picture are one card (2026-10-23): two pages of one image are a
  // duplicate to search engines — the one already there is opened to send instead.
  const same = await db.card.findFirst({ where: { angleId: shot.id, text, ...shownCard() }, orderBy: { createdAt: "asc" } });
  if (same) return same;
  // The words go public only once checked (as a public comment's are); unsure → not published.
  const verdict = await screenText(text);
  if (verdict.result !== "allowed") throw new CardError("words");
  const card = await db.card.create({ data: { angleId: shot.id, creatorId: user.id, text, kind: input.kind, style: input.style, public: true, screening: "allowed" } });
  const imagePath = `cards/${card.id}.jpg`;
  await put(imagePath, input.image, { access: "private", contentType: "image/jpeg", addRandomSuffix: false, allowOverwrite: true });
  await saveSmallCard(imagePath, input.image).catch((error) => console.error("small card", error));
  return db.card.update({ where: { id: card.id }, data: { imagePath } });
}

// «✏️ عدّل» (his ask, 2026-10-25): its maker (or an admin) changes a published card — new words or
// look on the same picture. The words are checked again when they change; the picture is saved
// under a new name (so no cached copy of the old one lingers) and the old one removed.
async function replaceCard(user: User, id: string, angleId: string, input: { text: string; kind: CardKind; style: string; image: Buffer }) {
  const card = await ownCard(user, id);
  if (card.angleId !== angleId) throw new CardError("bad_text");
  if (input.text !== card.text && (await screenText(input.text)).result !== "allowed") throw new CardError("words");
  const imagePath = `cards/${card.id}-${Date.now().toString(36)}.jpg`;
  await put(imagePath, input.image, { access: "private", contentType: "image/jpeg", addRandomSuffix: false, allowOverwrite: true });
  await saveSmallCard(imagePath, input.image).catch((error) => console.error("small card", error));
  const updated = await db.card.update({ where: { id: card.id }, data: { text: input.text, kind: input.kind, style: input.style, imagePath, screening: "allowed" } });
  if (card.imagePath && card.imagePath !== imagePath) await dropCardFiles(card.imagePath);
  return updated;
}

// A card its maker (or an admin) may change or remove.
export async function ownCard(user: User, id: string) {
  const card = /^[a-z0-9]{20,40}$/.test(id) ? await db.card.findUnique({ where: { id } }) : null;
  if (!card) throw new CardError("not_found");
  if (card.creatorId !== user.id && !user.isAdmin) throw new CardError("forbidden");
  return card;
}

// «🗑️ احذفها» (his ask, 2026-10-25): gone for good — the card and its picture.
export async function deleteCard(user: User, id: string) {
  const card = await ownCard(user, id);
  await db.card.delete({ where: { id: card.id } });
  if (card.imagePath) await dropCardFiles(card.imagePath);
}

// Shown: public, checked, its picture still public.
const shownCard = (now = new Date()) => ({ public: true, screening: "allowed", imagePath: { not: null }, angle: shownAngle(now) });

export async function publicCard(id: string) {
  if (!/^[a-z0-9]{20,40}$/.test(id)) return null;
  return db.card.findFirst({
    where: { id, ...shownCard() },
    include: { creator: { select: { id: true, displayName: true, isGuest: true } }, angle: { select: { id: true, moment: { select: { code: true } }, contributor: { select: { displayName: true } } } } },
  });
}

// (2026-11-24) Each language's page shows its own cards (src/lib/card-styles.ts cardLang).
export async function listCards(kind: CardKind | null, take = 60, exclude?: string, lang: "ar" | "en" = "ar") {
  const rows = await db.card.findMany({
    where: { ...shownCard(), ...(kind ? { kind } : {}), ...(exclude ? { id: { not: exclude } } : {}) },
    orderBy: [{ shares: "desc" }, { createdAt: "desc" }],
    take: take * 4,
    select: { id: true, text: true, kind: true, imagePath: true },
  });
  return rows.filter((c) => cardLang(c.text) === lang).slice(0, take);
}

// For the sitemap (2026-10-23): once there are enough cards for /cards to be worth a visit (12), the
// page and the cards that were sent on at least once — the strongest first, so a young site's
// crawl goes to them, not to every card.
export const CARDS_IN_SITEMAP_FROM = 12;
export async function sitemapCards(lang: "ar" | "en" = "ar") {
  if ((await countCards(undefined, lang)) < CARDS_IN_SITEMAP_FROM) return [];
  // Every public card since 2026-11-06 (only the ones sent on before: 32 of 60), so Google finds
  // each card's own page — its picture now shows in Google Images from there only (src/app/i).
  return db.card.findMany({ where: shownCard(), orderBy: [{ shares: "desc" }, { createdAt: "desc" }], take: 1000, select: { id: true, createdAt: true, imagePath: true, text: true } }).then((rows) => rows.filter((c) => cardLang(c.text) === lang).slice(0, 500));
}

// «💌 اعمل بطاقة» without a picture yet (2026-10-24): public photos to pick from — 60, varied (one
// per moment, at most four of one person's), Zawmo's picks first, then the newest — with what they
// show, for the scene chips. Kept 10 minutes.
export const cardPictures = unstable_cache(
  async () => {
    const shots = await db.angle.findMany({
      where: { ...shownAngle(new Date()), mediaType: "PHOTO" },
      orderBy: [{ pickedAt: { sort: "desc", nulls: "last" } }, { uploadedAt: "desc" }],
      take: 600,
      select: { id: true, scene: true, momentId: true, contributorId: true },
    });
    const moments = new Set<string>();
    const people = new Map<string, number>();
    const out: { id: string; scene: Scene | null }[] = [];
    for (const s of shots) {
      if (out.length >= 60) break;
      if (moments.has(s.momentId) || (people.get(s.contributorId) ?? 0) >= 4) continue;
      moments.add(s.momentId);
      people.set(s.contributorId, (people.get(s.contributorId) ?? 0) + 1);
      out.push({ id: s.id, scene: isScene(s.scene) ? s.scene : null });
    }
    return out;
  },
  ["card-pictures-2"],
  { revalidate: 600 },
);

// On the home pages' grid (his idea, 2026-10-24): the newest public card, once there are enough
// cards for /cards to be worth the visit — kept 5 minutes.
export const homeCard = unstable_cache(
  async () => {
    if ((await countCards()) < CARDS_IN_SITEMAP_FROM) return null;
    return db.card.findFirst({ where: shownCard(), orderBy: { createdAt: "desc" }, select: { id: true, text: true, imagePath: true } });
  },
  ["home-card-1"],
  { revalidate: 300 },
);

export async function countCards(kind?: CardKind, lang?: "ar" | "en") {
  const where = { ...shownCard(), ...(kind ? { kind } : {}) };
  if (!lang) return db.card.count({ where });
  return (await db.card.findMany({ where, select: { text: true } })).filter((c) => cardLang(c.text) === lang).length;
}

// The steps at which a card's maker hears how far it went («🎉 بطاقتك انبعتت 10 مرات»), once each.
export const SENT_STEPS = [5, 10, 25, 50, 100, 250, 500, 1000];

export async function sharedCard(id: string) {
  const card = await db.card.update({ where: { id, public: true }, data: { shares: { increment: 1 } }, select: { id: true, shares: true, creatorId: true } }).catch(() => null);
  if (!card || !SENT_STEPS.includes(card.shares)) return;
  const zawmo = await systemUser();
  await notify(
    { userId: card.creatorId, actorId: zawmo.id, kind: "CARD_SENT", cardId: card.id, count: card.shares },
    { key: `card-sent:${card.id}:${card.shares}`, where: { userId: card.creatorId, kind: "CARD_SENT", cardId: card.id, count: card.shares } },
  );
}

// ❤️ on a public card (2026-11-01): its maker hears of it (once per person — a heart taken back and
// given again tells nothing new).
export async function likeCard(user: User, id: string, liked: unknown) {
  if (typeof liked !== "boolean") throw new CardError("bad_text");
  const card = await publicCard(id);
  if (!card) throw new CardError("not_found");
  if (liked) {
    const made = await db.cardLike.createMany({ data: [{ cardId: card.id, userId: user.id }], skipDuplicates: true });
    if (made.count) await notify({ userId: card.creator.id, actorId: user.id, kind: "CARD_LIKE", cardId: card.id });
  } else await db.cardLike.deleteMany({ where: { cardId: card.id, userId: user.id } });
  return cardLikes(card.id, user);
}

export async function cardLikes(id: string, user: User | null) {
  const [count, mine] = await Promise.all([db.cardLike.count({ where: { cardId: id } }), user ? db.cardLike.count({ where: { cardId: id, userId: user.id } }) : 0]);
  return { count, liked: mine > 0 };
}
