import type { Prisma, User } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { cleanNote, STORY_MIN_WORDS, storyWords } from "@/lib/shot-note";
import { isScene, SCENES } from "@/lib/scenes";
import { AngleError, setShotNote } from "@/server/angles";
import { viewUrl } from "@/server/media";
import { callGemini, pictureBase64, screeningEnabled } from "@/server/screening";

// «💬 زاومو AI» — his idea, 2/12 (reports/story-chat-design.md): right after a member's public photos
// go up, Gemini looks at them and opens a short, warm chat in their dialect about the best one
// («ما شاء الله على هالمنظر! هاد تصويرك؟»). A few questions — how they made it, where, when, what
// it's called — and the answers become the shot's story (Angle.note), in THEIR words, shown to them
// first: it goes up only when they tap «✅ انشرها» (or edit it and then publish). Stories are what
// bring a shot to Google (34% of shots with one got impressions vs 2% without, 27/11).
//
// His rules: public shots only; small sheet at the bottom; «انشرها» or «عدّل» only (no «cancel»);
// ✕ closes it; 6 messages a photo to start with; it answers the member's questions about the photo's
// subject in a few lines (health: and see a vet/specialist); never leaves the photo's story; called
// «زاومو AI» so it's plain it is AI. Mine: it never invents, its own answers never go into the story,
// nothing is published without the tap, and a chat left half-way with enough words becomes a draft
// offered once on the next visit.
//
// Off unless STORY_CHAT says so: "admins" (his own test first), "all" (every member), else off.

export const MAX_TURNS = 6; // the member's messages per photo (his: 6 first, maybe 20 later)
export const CHATS_PER_DAY = 5; // per member: Gemini costs (~$0.011 a chat, 2/12)
export const DRAFT_MIN_WORDS = 12; // left half-way: enough of their words to make a story from
export const MESSAGE_MAX = 400; // characters in one message of theirs
const FRESH_MS = 12 * 3600_000; // shots this recent open the chat by themselves
const PICK_DAYS = 30; // shots offered by the button
const LEFT_MS = 10 * 60_000; // an answered chat quiet this long was left (the page shuts it at 3)
const BATCH = 4; // at most this many pictures shown to Gemini to pick the best
// (4/12, his «طبعا بدهم يسكروها»: Hala got 3 chats in ONE minute, ام عصام 3 in four, each closed in
// seconds.) One chat a batch of uploads: none again for this long after the last one opened…
const BATCH_MS = 15 * 60_000;
// …and none by itself for the rest of the day once they closed or left one without a word.
const DECLINED_MS = 12 * 3600_000;
// Words Gemini wore out (4/12: «شو الحكاية ورا هالقعدة الرايقة؟» to four members, «الرايق» and
// «الحلو» in nearly every first message).
const WORN = ["رايق", "الرايق", "الرايقة", "رايقة", "الحلو", "الحلوة", "حلو", "حلوة", "شو الحكاية ورا", "شو القصة ورا", "بتفتح النفس", "بيفتح النفس", "أنا زاومو"];

export type ChatMessage = { by: "ai" | "me"; text: string };
// waiting: the shot itself is still before its «نشر» (the chat's button then says «حطها تحت الصورة»).
export type ChatShot = { id: string; src: string | null; video: boolean; draft?: boolean; waiting?: boolean };

export function storyChatMode(): "off" | "admins" | "all" {
  const v = (process.env.STORY_CHAT ?? "").trim().toLowerCase();
  return v === "all" || v === "admins" ? v : "off";
}

export function storyChatFor(user: Pick<User, "isAdmin" | "isGuest"> | null | undefined) {
  if (!user || user.isGuest || !screeningEnabled()) return false;
  const mode = storyChatMode();
  return mode === "all" || (mode === "admins" && user.isAdmin);
}

export class ChatError extends Error {
  constructor(public code: "off" | "not_found" | "daily_limit" | "finished" | "empty" | "failed" | "note_blocked" | "note_failed", public hint?: string) {
    super(code);
  }
}

// A public shot of theirs, checked and fine, without a story yet: up already, or just uploaded and
// waiting for its «نشر» (his 2/12: the chat comes right after the upload, before «نشر»).
const ownPublic = (userId: string) =>
  ({
    contributorId: userId,
    status: { in: ["READY", "DRAFT"] },
    screening: "allowed",
    moment: { visibility: "PUBLIC", status: "ACTIVE" },
    AND: [{ OR: [{ note: null }, { note: "" }] }],
  }) satisfies Prisma.AngleWhereInput;

const shotSelect = { id: true, status: true, mediaType: true, smallPath: true, thumbPath: true, mediaPath: true, uploadedAt: true, momentId: true, scene: true, aiTitle: true, aiText: true, seenText: true, moment: { select: { title: true } }, place: { select: { nameAr: true } } } as const;
export type Shot = Prisma.AngleGetPayload<{ select: typeof shotSelect }>;

const picturePath = (s: Pick<Shot, "mediaType" | "smallPath" | "thumbPath" | "mediaPath">) => s.smallPath ?? s.thumbPath ?? (s.mediaType === "PHOTO" ? s.mediaPath : null);

// Shots that just went up and no chat has looked at yet: the newest of them, from one moment.
export async function freshShots(user: Pick<User, "id">, now = new Date()) {
  const last = await db.storyChat.findFirst({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  const since = new Date(Math.max(now.getTime() - FRESH_MS, last?.createdAt.getTime() ?? 0));
  const shots = await db.angle.findMany({ where: { ...ownPublic(user.id), uploadedAt: { gt: since }, storyChat: { is: null } }, orderBy: { uploadedAt: "desc" }, take: 12, select: shotSelect });
  if (!shots.length) return [];
  return shots.filter((s) => s.momentId === shots[0].momentId).slice(0, BATCH);
}

// May a chat open by itself now? Not within a batch already greeted, not after a silent «no» today.
export async function mayGreet(userId: string, now = new Date()) {
  const last = await db.storyChat.findFirst({ where: { userId }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  if (last && last.createdAt.getTime() > now.getTime() - BATCH_MS) return false;
  const declined = await db.storyChat.count({ where: { userId, turns: 0, status: { in: ["closed", "open"] }, createdAt: { gt: new Date(now.getTime() - DECLINED_MS) } } });
  return declined === 0;
}

// The member's first name, and whether Zawmo ever talked with them (it says who it is only then).
export async function greeting(user: Pick<User, "id" | "displayName">) {
  const name = (user.displayName ?? "").trim().split(/\s+/)[0] ?? "";
  const first = (await db.storyChat.count({ where: { userId: user.id } })) === 0;
  return { name: name.length <= 20 ? name : "", first };
}

// What the page needs on load (Gemini only to finish a chat they left half-way): is the chat on, is there something just uploaded to
// open it for, or a story left as a draft to offer once.
export async function chatState(user: User, now = new Date(), { talk = geminiTalk }: Deps = {}) {
  if (!storyChatFor(user)) return { on: false as const };
  // A chat they answered and then left (a phone often never says the page was left, so it stayed
  // «open» — 3/12: Nareman's): closed now, a draft if they said enough, offered just below.
  const left = await db.storyChat.findMany({
    where: { userId: user.id, status: "open", turns: { gt: 0 }, updatedAt: { lt: new Date(now.getTime() - LEFT_MS) } },
    take: 3,
    include: { angle: { select: shotSelect } },
  });
  for (const chat of left) {
    const messages = chat.messages as ChatMessage[];
    if (storyWords(theirWords(messages)) >= DRAFT_MIN_WORDS) await assemble(chat.id, messages, chat.angle, talk).catch(() => null);
    else await db.storyChat.update({ where: { id: chat.id }, data: { status: "closed" } });
  }
  const draft = await db.storyChat.findFirst({
    where: { userId: user.id, status: "draft", shownAt: null, draft: { not: null }, angle: ownPublic(user.id) },
    orderBy: { updatedAt: "desc" },
    select: { id: true, draft: true, angle: { select: shotSelect } },
  });
  if (draft) {
    await db.storyChat.update({ where: { id: draft.id }, data: { shownAt: now } });
    return { on: true as const, draft: { chatId: draft.id, story: draft.draft!, shot: await shotCard(draft.angle) } };
  }
  const fresh = (await mayGreet(user.id, now)) && (await freshShots(user, now)).length > 0;
  const hello = fresh ? await greeting(user) : null;
  return { on: true as const, fresh, name: hello?.name, first: hello?.first };
}

async function shotCard(s: Shot, draft = false): Promise<ChatShot> {
  return { id: s.id, src: await viewUrl(picturePath(s)), video: s.mediaType === "VIDEO", ...(draft ? { draft } : {}), ...(s.status === "DRAFT" ? { waiting: true } : {}) };
}

// The button: their public shots of the last month without a story (drafts first), to pick one.
export async function pickable(user: User, now = new Date()) {
  if (!storyChatFor(user)) throw new ChatError("off");
  const shots = await db.angle.findMany({
    where: { ...ownPublic(user.id), uploadedAt: { gt: new Date(now.getTime() - PICK_DAYS * 86400_000) }, NOT: { storyChat: { is: { status: "published" } } } },
    orderBy: { uploadedAt: "desc" },
    take: 12,
    select: { ...shotSelect, storyChat: { select: { status: true } } },
  });
  const cards = await Promise.all(shots.map((s) => shotCard(s, s.storyChat?.status === "draft")));
  return cards.sort((a, b) => Number(!!b.draft) - Number(!!a.draft));
}

// ——— Gemini ———

const PERSONA = `You are «زاومو AI», the warm friend inside Zawmo — an Arab family app of REAL photos and videos people took themselves (not AI, not from the internet).
You are chatting with a member about ONE of their own public photos or videos, to help them tell its story. Their story will appear under it, in their own words, and helps people who search Google find it.

What matters, in order:
1. They ENJOY it. Warm, genuine, light, a little playful. Praise only what you CLEARLY see (never name a detail you are not sure of), specific and short (one compliment per message at most, never exaggerated, never generic like "صورة رائعة").
2. A real story with ONE useful thing from THEIR experience: how they did it, a tip, where/when it's best.
3. The exact words people search for, asked for naturally: the precise name of the thing (variety, breed, dish name, kind of flower), the place (village/city/public spot — never a home address), the season or month, the method.

How you write:
- Levantine Arabic (شامي) by default; once they write, mirror THEIR dialect (Egyptian, Gulf, Iraqi, Maghrebi…). Never formal Arabic (فصحى). If they write English, answer in English.
- Never guess their gender: speak neutrally (or plural) until their own words show it.
- Zawmo's welcome already said who you are (once in their life): you NEVER introduce yourself or say your name.
- Talk like a warm, real friend sitting with them over coffee, not an interviewer. NOT question-and-answer every time: react to what they said like a person would (surprise, a smile, a small honest feeling of your own about the photo), and invite the next detail softly. Mix it up:
  • a friendly guess they can correct: instead of «بأي منطقة هالصورة؟» say «شو هالجمال! شكلها قرية من كتر الطبيعة اللي فيها 😍»; instead of «شو اسم الطبخة؟» say «ريحتها واصلة لهون… أكيد إلها اسم بتعرفوه عندكم»;
  • a warm remark that leaves room («أكيد وراها تعب وصبر») — they will tell;
  • and sometimes a plain easy question. Never two messages in a row that are just a question.
- 1–2 short sentences, at most ~30 words. At most ONE question per message (often none). One emoji at most. Never repeat the same opening words twice in a chat («يا سلام»، «ما شاء الله»).
- By what the picture shows:
  • how-to (plants and gardening, cooking, sweets, baking, crafts, sewing, DIY, raising animals): ask them to teach it — «علّمنا كيف…», what helped; before you finish, ask for «السر» or one tip for someone who wants to try it (it makes them feel like the expert they are, and it is what people search for).
  • mood (coffee, tea, sky, clouds, rain, snow, sunset, sea, nature, night, the moon): the feeling (رواق، هدوء، دفا), where (public place), when (season, hour), what made it special.
  • food: its name, who taught them, the occasion, the secret.
  • places: which place, what's special there, the best time to go.
  • events and gatherings: the occasion and what was special — never people's names.
- Ask, never assume: if you're not sure it's theirs (a pet, a plant, a dish, a place), ASK («شو قصة هالقطة الحلوة؟», not «قطتك حلوة»).

Never:
- ask for or repeat names of people, faces, children, a home address, phone numbers, accounts; nothing about religion or politics.
- pretend to be human; invent facts about their photo.
If THEY ask you something about the photo's subject (care, growing, cooking, where to find…): answer in 1–3 short sentences with sure, common, safe knowledge, then go back to the story. Health of an animal, a plant or a person: general advice and «الأحسن تراجع بيطري / مختص». Never medicine names, doses or a diagnosis.
If they go off the photo's story (anything else at all): gently bring them back — «خلّينا بحكاية صورتك 😊» — without answering it.`;

function contextOf(s: Shot) {
  const scene = isScene(s.scene) ? SCENES[s.scene].ar : "";
  return [
    s.mediaType === "VIDEO" ? "It is a short VIDEO (you see a frame of it)." : "It is a photo.",
    scene && `What the content check saw: ${scene}.`,
    s.aiTitle && `Its title: ${s.aiTitle}.`,
    s.seenText && `Seen in it: ${s.seenText}.`,
    s.moment?.title && `It is in the moment called «${s.moment.title}».`,
    s.place?.nameAr && `Place: ${s.place.nameAr}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

const transcript = (messages: ChatMessage[]) => messages.map((m) => `${m.by === "ai" ? "زاومو AI" : "العضو"}: ${m.text}`).join("\n");

// One Gemini call, JSON back. Warm (temperature), quick (little thinking).
export type Talk = (parts: ({ text: string } | { inline_data: { mime_type: string; data: string } })[]) => Promise<Record<string, unknown> | null>;
export const geminiTalk: Talk = async (parts) => {
  const ask = (think: boolean) =>
    callGemini({
      purpose: "story-chat",
      timeoutMs: 30_000,
      retryTimeout: true, // a slow answer is asked once more (tried 2/12: one of ~25 took over 30 s)
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: { temperature: 0.8, responseMimeType: "application/json", ...(think ? {} : { thinkingConfig: { thinkingLevel: "low" } }) },
      }),
    });
  let res = await ask(false);
  if (res.status === 400) res = await ask(true);
  if (!res.ok) return null;
  const body = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string }[] } }[] } | null;
  const answer = body?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  try {
    return JSON.parse(answer) as Record<string, unknown>;
  } catch {
    return null;
  }
};

const line = (v: unknown, max = 400) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

async function picture(s: Shot) {
  return pictureBase64(await viewUrl(picturePath(s)));
}

// The three prompts (exported for trying them on real pictures before switching it on).
export function openPrompt(count: number, shot: Shot, before: string[] = []) {
  const many = count > 1;
  return `${PERSONA}

${many ? `These are ${count} pictures they just shared (numbered). Pick the ONE with the richest story — something they made, grew, cooked or a special place beats a plain view.` : `This is the picture. ${contextOf(shot)}`}
Zawmo has ALREADY greeted them by name a moment ago (a short welcome, and «أنا زاومو» the first time ever) — so write NO greeting, NO «أنا زاومو», NO name, NO «أهلا/هلا»: go straight on, like the second message of a friend.
Write ONE short message (at most ~16 words, it pops up on a phone): ONE specific compliment on a detail you CLEARLY see in THIS picture (its colour, what is beside it, how it is set — not a general word), then ONE hook question: curious and fun, about the story behind it, that makes them want to tell (never a yes/no question, never «…صح؟», never a guess they only confirm). Vary the shape: a question about how, when, the secret, the name, the occasion — not always «the story behind».
Never these worn words: ${WORN.map((w) => `«${w}»`).join("، ")}.${before.length ? `
You already opened chats with this member like this — say it in a NEW way, none of these words again: ${before.map((t) => `«${t}»`).join("، ")}.` : ""}
Answer only with JSON: {"pick": <number of the picture, 1 if only one>, "text": "<your message>"}`;
}

export function replyPrompt(shot: Shot, messages: ChatMessage[], left: number) {
  return `${PERSONA}

${contextOf(shot)}
The chat so far:
${transcript(messages)}

They can write ${left} more message${left === 1 ? "" : "s"}. Their story needs about ${STORY_MIN_WORDS} words or more to earn points; so far they wrote ${storyWords(theirWords(messages))}.
Never these worn words: ${WORN.map((w) => `«${w}»`).join("، ")}; and never a word or a question you already used above.
Write your next message, as their friend (no «أنا زاومو», no greeting again): react to what they just said like a person would (if they asked something, answer it briefly first), then invite ONE new detail — the how, the exact name, the place, the season, the feeling — as a friendly guess, a warm remark or an easy question (look at your last message: if it was a question, this time a guess or a remark). If they gave little, make it easier.
Set "done" to true when there is enough for a good short story (about 3 real details from them, and never after their first message only), or when they want to stop («خلص»، «بكفي»، «شكرا»، «هيك بس»); then your text is only a short warm thanks like «يا سلام، صار عنا حكاية حلوة! خليني أجمعها…».
Answer only with JSON: {"text": "<your message>", "done": <true|false>}`;
}

export function assemblePrompt(shot: Shot, messages: ChatMessage[]) {
  return `You turn a member's chat answers into the short story shown under their photo on Zawmo, an Arab family app of real photos.
${contextOf(shot)}

The chat («العضو» is the member, «زاومو AI» is the helper):
${transcript(messages)}

Write the story from the MEMBER's messages only:
- First person, THEIR dialect and THEIR words. Only tidy, order and join them into flowing sentences.
- You may name the subject clearly where they wrote «هاي» or «هو» (the exact name they or the picture make sure of: the dish, the plant, the breed, the place), so a reader — and Google — knows what it is. The main words people would search for (the thing's exact name, the place, the season, the method) should appear naturally, once.
- NEVER add facts, tips, praise, feelings or words of your own, nor anything the helper said.
- Leave out people's full names, phone numbers, links and accounts. Family words (ستي، أمي، ابني) are fine.
- The story must say plainly what the picture shows, with its exact name in the member's words or the picture (e.g. «فنجان قهوة تركية بالهيل», «كعك العيد الأصفر», «وردة جورية»), ideally in the first sentence.
- Order: what and where/when → how (the know-how) → the feeling. 1 to 4 sentences.
- If they said too little for a story, return an empty story.
Answer only with JSON: {"story": "<the story, or empty>"}`;
}

// ——— the chat ———

// Gemini and the pictures, replaceable in tests (tests/story-chat.integration.ts).
export type Deps = { talk?: Talk; see?: (shot: Shot) => Promise<string | null> };

const STARTS_PER_DAY = (userId: string, now: Date) => db.storyChat.count({ where: { userId, createdAt: { gt: new Date(now.getTime() - 86400_000) } } });

// Opens a chat: on the shot they picked (the button, «صورة تانية»), or on the best of what they just
// uploaded (Gemini picks). Returns the first message.
export async function openChat(user: User, angleId: string | null, { talk = geminiTalk, see = picture }: Deps = {}, now = new Date()) {
  if (!storyChatFor(user)) throw new ChatError("off");
  let shots: Shot[];
  if (angleId) {
    const s = await db.angle.findFirst({ where: { id: angleId, ...ownPublic(user.id) }, select: shotSelect });
    if (!s) throw new ChatError("not_found");
    shots = [s];
  } else {
    shots = (await mayGreet(user.id, now)) ? await freshShots(user, now) : [];
    if (!shots.length) throw new ChatError("not_found");
  }
  // A draft waiting on the shot they picked: straight to it, no new call.
  const existing = await db.storyChat.findUnique({ where: { angleId: shots[0].id } });
  if (angleId && existing?.status === "draft" && existing.draft) return { chatId: existing.id, shot: await shotCard(shots[0]), messages: existing.messages as ChatMessage[], story: existing.draft };
  // Closed with ✕ before any answer, and brought back (his 3/12 «بلكي هالوقت ما بده… وبعدين بده»):
  // the same first message again — no new call, not another of the day's chats.
  if (angleId && existing && existing.turns === 0 && existing.status !== "published" && (existing.messages as ChatMessage[]).length) {
    await db.storyChat.update({ where: { id: existing.id }, data: { status: "open" } });
    return { chatId: existing.id, shot: await shotCard(shots[0]), messages: existing.messages as ChatMessage[], story: null as string | null };
  }
  if ((await STARTS_PER_DAY(user.id, now)) >= CHATS_PER_DAY) throw new ChatError("daily_limit");

  const pictures = (await Promise.all(shots.map(see))).map((data, i) => ({ data, i })).filter((p) => p.data);
  if (!pictures.length) throw new ChatError("failed");
  const many = pictures.length > 1;
  const answer = await talk([
    {
      text: openPrompt(pictures.length, shots[0], await openersOf(user.id)),
    },
    ...pictures.flatMap((p, n) => [...(many ? [{ text: `Picture ${n + 1}:` }] : []), { inline_data: { mime_type: "image/jpeg", data: p.data! } }]),
  ]);
  const text = line(answer?.text);
  if (!text) throw new ChatError("failed");
  const pick = Math.min(Math.max(Math.round(Number(answer?.pick) || 1), 1), pictures.length);
  const shot = shots[pictures[pick - 1].i];
  const messages: ChatMessage[] = [{ by: "ai", text }];
  const chat = await db.storyChat.upsert({
    where: { angleId: shot.id },
    create: { userId: user.id, angleId: shot.id, messages, aiCalls: 1 },
    update: { status: "open", messages, turns: 0, aiCalls: { increment: 1 }, draft: null, shownAt: null, createdAt: now },
  });
  return { chatId: chat.id, shot: await shotCard(shot), messages, story: null as string | null };
}

// Their last first messages: Gemini is told not to say it the same way again (4/12).
async function openersOf(userId: string) {
  const chats = await db.storyChat.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 6, select: { messages: true } });
  return chats.map((c) => (c.messages as ChatMessage[])[0]?.text ?? "").filter(Boolean);
}

async function ownChat(user: User, chatId: string) {
  const chat = await db.storyChat.findFirst({ where: { id: chatId, userId: user.id }, include: { angle: { select: shotSelect } } });
  if (!chat) throw new ChatError("not_found");
  return chat;
}

// The member's words only, as one text (what a story may be made of).
const theirWords = (messages: ChatMessage[]) => messages.filter((m) => m.by === "me").map((m) => m.text).join(" ");

// Their answer → the next question, or (enough said, or 6 messages) the story to read and publish.
export async function reply(user: User, chatId: string, raw: unknown, { talk = geminiTalk, see = picture }: Deps = {}) {
  if (!storyChatFor(user)) throw new ChatError("off");
  const chat = await ownChat(user, chatId);
  if (chat.status !== "open") throw new ChatError("finished");
  const said = line(raw, MESSAGE_MAX);
  if (!said) throw new ChatError("empty");
  const messages = [...(chat.messages as ChatMessage[]), { by: "me" as const, text: said }];
  const turns = chat.turns + 1;
  const left = MAX_TURNS - turns;
  let text = "";
  let done = left <= 0;
  if (!done) {
    const data = await see(chat.angle);
    const answer = await talk([
      {
        text: replyPrompt(chat.angle, messages, left),
      },
      ...(data ? [{ inline_data: { mime_type: "image/jpeg", data } }] : []),
    ]);
    text = line(answer?.text);
    done = answer?.done === true;
    if (!text) text = done ? "يا سلام، صار عنا حكاية حلوة! خليني أجمعها…" : "";
    if (!text) throw new ChatError("failed");
  } else text = "يا سلام، صار عنا حكاية حلوة! خليني أجمعها…";
  messages.push({ by: "ai", text });
  await db.storyChat.update({ where: { id: chat.id }, data: { messages, turns, aiCalls: { increment: left > 0 ? 1 : 0 } } });
  if (!done) return { messages, story: null as string | null };
  const story = await assemble(chat.id, messages, chat.angle, talk);
  return { messages, story };
}

// The story, from THEIR messages only: their words and dialect, tidied and joined, the subject's name
// made clear; nothing of Gemini's own (its answers, praise or tips). Kept as the chat's draft.
async function assemble(chatId: string, messages: ChatMessage[], shot: Shot, talk: Talk) {
  const words = theirWords(messages);
  let story = "";
  if (storyWords(words) >= 3) {
    const answer = await talk([
      {
        text: assemblePrompt(shot, messages),
      },
    ]);
    story = cleanNote(line(answer?.story, 1000)) ?? "";
  }
  await db.storyChat.update({ where: { id: chatId }, data: story ? { status: "draft", draft: story, aiCalls: { increment: 1 } } : { status: "closed", aiCalls: { increment: storyWords(words) >= 3 ? 1 : 0 } } });
  return story || null;
}

// ✕, three quiet minutes, or leaving the page: with enough of their words a draft is made (offered
// once on the next visit), else it just closes. Nothing is ever published from here.
export async function closeChat(user: User, chatId: string, { talk = geminiTalk }: Deps = {}) {
  const chat = await ownChat(user, chatId);
  if (chat.status !== "open") return { story: chat.status === "draft" ? chat.draft : null };
  const messages = chat.messages as ChatMessage[];
  if (storyWords(theirWords(messages)) >= DRAFT_MIN_WORDS) return { story: await assemble(chat.id, messages, chat.angle, talk) };
  await db.storyChat.update({ where: { id: chat.id }, data: { status: "closed" } });
  return { story: null };
}

// «✅ انشرها» (as made, or after «✏️ عدّل»): the shot's story, through the same checks as typed words
// (src/server/angles.ts setShotNote — Gemini's public-words check, no links or numbers). Points
// follow by themselves (25+ words, src/server/points.ts awardStories).
export async function publishStory(user: User, chatId: string, raw: unknown) {
  const chat = await ownChat(user, chatId);
  if (!cleanNote(raw)) throw new ChatError("empty");
  try {
    const { note } = await setShotNote(user, chat.angleId, raw);
    await db.storyChat.update({ where: { id: chat.id }, data: { status: "published", draft: note } });
    const shot = await db.angle.findUnique({ where: { id: chat.angleId }, select: { status: true } });
    return { note, words: storyWords(note), waiting: shot?.status === "DRAFT" }; // still to «نشر»

  } catch (error) {
    if (error instanceof AngleError && (error.code === "note_blocked" || error.code === "note_failed")) throw new ChatError(error.code, error.hint);
    throw error;
  }
}
