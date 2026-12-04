// «💬 زاومو AI» (2/12, src/server/story-chat.ts): off unless switched on; only for the member's own
// PUBLIC shots without a story; Gemini picks the best of what just went up; 6 messages at most; the
// story is made from the member's words and goes up only on «انشرها»; a chat left half-way with
// enough words becomes a draft offered once; 5 chats a day. Gemini and the pictures are stand-ins
// here (nothing is sent anywhere). Run: npx tsx tests/story-chat.integration.ts — rows are removed.
import "./env";
import assert from "node:assert/strict";
import { db } from "../src/lib/db";
import { ChatError, CHATS_PER_DAY, chatState, closeChat, freshShots, greeting, MAX_TURNS, mayGreet, openChat, openPrompt, pickable, publishStory, reply, storyChatFor, type Talk } from "../src/server/story-chat";

const TAG = "[storychattest]";
const out: string[] = [];
const check = async (name: string, fn: () => Promise<void>) => {
  await fn();
  out.push("PASS " + name);
};

// Gemini stand-in: what it was asked is kept; it answers by the kind of prompt.
const asked: string[] = [];
const story = "هاي وردة جورية من حديقتي، زرعتها من عقلة من جارتنا.";
const talk: Talk = async (parts) => {
  const text = parts.map((p) => ("text" in p ? p.text : "[picture]")).join("\n");
  asked.push(text);
  if (text.includes('{"story"')) return { story };
  if (text.includes('{"pick"')) return { pick: 2, text: "أنا زاومو AI 👋 ما أحلى هالوردة! من حديقتك؟" };
  return { text: "حلو كتير! وإمتى بتورّد؟", done: text.includes("خلص هيك") };
};
const see = async () => "AAAA"; // a picture, as far as the chat knows
const deps = { talk, see };

async function main() {
  const env = { mode: process.env.STORY_CHAT, key: process.env.GEMINI_API_KEY };
  process.env.GEMINI_API_KEY ||= "test-key"; // the chat needs Gemini to be configured
  const me = await db.user.create({ data: { displayName: `${TAG} me`, isGuest: false, isAdmin: true } });
  const other = await db.user.create({ data: { displayName: `${TAG} other`, isGuest: false } });
  const moment = (visibility: "PUBLIC" | "FRIENDS") => db.moment.create({ data: { code: `SC${Math.random().toString(36).slice(2, 6).toUpperCase()}`, title: "ورد الحديقة", visibility, creatorId: me.id, participants: { create: { userId: me.id, role: "HOST" } } } });
  const shotIn = (momentId: string, minutesAgo: number, extra: Record<string, unknown> = {}) =>
    db.angle.create({ data: { momentId, contributorId: me.id, mediaType: "PHOTO", status: "READY", screening: "allowed", mediaPath: "x.jpg", scene: "nature", uploadedAt: new Date(Date.now() - minutesAgo * 60_000), ...extra } });
  try {
    const pub = await moment("PUBLIC");
    const friends = await moment("FRIENDS");
    const older = await shotIn(pub.id, 600);
    const a = await shotIn(pub.id, 5);
    const b = await shotIn(pub.id, 4);
    await shotIn(pub.id, 3, { note: "عندها حكاية من قبل" });
    await shotIn(friends.id, 2); // friends-only: never

    await check("off by default; «admins»: only admins; «all»: every member", async () => {
      delete process.env.STORY_CHAT;
      assert.equal(storyChatFor(me), false);
      assert.deepEqual(await chatState(me), { on: false });
      process.env.STORY_CHAT = "admins";
      assert.equal(storyChatFor(me), true);
      assert.equal(storyChatFor(other), false);
      process.env.STORY_CHAT = "all";
      assert.equal(storyChatFor(other), true);
      assert.equal(storyChatFor({ isAdmin: false, isGuest: true }), false, "guests never");
    });

    await check("just uploaded: own public shots without a story, newest moment first", async () => {
      const fresh = (await freshShots(me)).map((s) => s.id).sort();
      assert.deepEqual(fresh, [older.id, a.id, b.id].sort());
      assert.equal((await chatState(me)).fresh, true);
    });

    let chatId = "";
    await check("opening: Gemini sees the pictures and picks one; the first message is kept", async () => {
      const opened = await openChat(me, null, deps);
      chatId = opened.chatId;
      assert.match(opened.messages[0].text, /زاومو AI/);
      assert.ok(asked.at(-1)!.includes("Picture 2:"), "several pictures, numbered");
      const row = await db.storyChat.findUniqueOrThrow({ where: { id: chatId } });
      assert.equal(row.status, "open");
      assert.equal(row.aiCalls, 1);
    });

    await check("after a chat started, the same upload doesn't open it again", async () => {
      assert.equal((await freshShots(me)).length, 0);
      assert.equal((await chatState(me)).fresh, false);
    });

    await check("someone else can't answer or close my chat", async () => {
      process.env.STORY_CHAT = "all";
      await assert.rejects(() => reply(other, chatId, "مرحبا", deps), (e) => e instanceof ChatError && e.code === "not_found");
      await assert.rejects(() => closeChat(other, chatId, deps), (e) => e instanceof ChatError && e.code === "not_found");
    });

    await check("answers go on; empty answers don't count", async () => {
      await assert.rejects(() => reply(me, chatId, "   ", deps), (e) => e instanceof ChatError && e.code === "empty");
      const r = await reply(me, chatId, "آه من حديقتي، وردة جورية", deps);
      assert.equal(r.story, null);
      assert.equal(r.messages.length, 3);
      assert.equal((await db.storyChat.findUniqueOrThrow({ where: { id: chatId } })).turns, 1);
    });

    await check("«خلص هيك»: Gemini says done → the story from their words, kept as a draft, nothing published", async () => {
      const r = await reply(me, chatId, "خلص هيك", deps);
      assert.equal(r.story, story);
      const prompt = asked.at(-1)!;
      assert.ok(prompt.includes("MEMBER's messages only"));
      const row = await db.storyChat.findUniqueOrThrow({ where: { id: chatId }, include: { angle: true } });
      assert.equal(row.status, "draft");
      assert.equal(row.angle.note, null, "not published without the tap");
      await assert.rejects(() => reply(me, chatId, "كمان", deps), (e) => e instanceof ChatError && e.code === "finished");
    });

    await check("«انشرها»: through the public-words check; if it can't run, nothing goes up (fail-closed)", async () => {
      await assert.rejects(() => publishStory(me, chatId, ""), (e) => e instanceof ChatError && e.code === "empty");
      // (no real Gemini here: the check can't run, so the story must not be saved)
      await assert.rejects(() => publishStory(me, chatId, story), (e) => e instanceof ChatError && (e.code === "note_failed" || e.code === "note_blocked"));
      assert.equal((await db.angle.findUniqueOrThrow({ where: { id: (await db.storyChat.findUniqueOrThrow({ where: { id: chatId } })).angleId } })).note, null);
    });

    await check("six messages at most: the sixth ends it without asking Gemini again", async () => {
      await db.angle.update({ where: { id: a.id }, data: { note: null } });
      const second = await openChat(me, b.id, deps);
      for (let i = 1; i < MAX_TURNS; i++) await reply(me, second.chatId, `جواب رقم ${i} عن الوردة`, deps);
      const calls = asked.length;
      const last = await reply(me, second.chatId, "آخر جواب", deps);
      assert.equal(asked.length, calls + 1, "only the story was asked for");
      assert.equal(last.story, story);
      assert.equal((await db.storyChat.findUniqueOrThrow({ where: { id: second.chatId } })).turns, MAX_TURNS);
    });

    await check("left half-way: enough words → a draft, offered once on the next visit; too few → closed", async () => {
      const c = await shotIn(pub.id, 1);
      const third = await openChat(me, c.id, deps);
      await reply(me, third.chatId, "هاي من حديقة بيتي بجنين، زرعتها قبل تلات سنين وبسقيها كل تلات أيام", deps);
      assert.equal((await closeChat(me, third.chatId, deps)).story, story);
      const offer = await chatState(me);
      assert.ok(offer.on && "draft" in offer && offer.draft, "offered");
      // (each draft once: the next visit offers another one, if any, never the same)
      const again = await chatState(me);
      assert.ok(!("draft" in again && again.draft?.chatId === offer.draft.chatId), "the same draft only once");

      const d = await shotIn(pub.id, 1);
      const fourth = await openChat(me, d.id, deps);
      await reply(me, fourth.chatId, "آه", deps);
      assert.equal((await closeChat(me, fourth.chatId, deps)).story, null);
      assert.equal((await db.storyChat.findUniqueOrThrow({ where: { id: fourth.chatId } })).status, "closed");
    });

    await check("answered then left without a word to the page (a phone): closed on the next visit, a draft if enough was said; ✕ then back: the same chat (3/12)", async () => {
      const yesterday = new Date(Date.now() - 86400_000); // (room under the 5-a-day limit for these two)
      await db.storyChat.updateMany({ where: { userId: me.id }, data: { createdAt: yesterday } });
      const e = await shotIn(pub.id, 1);
      const left = await openChat(me, e.id, deps);
      await reply(me, left.chatId, "هاي من حديقة بيتي بجنين، زرعتها قبل تلات سنين وبسقيها كل تلات أيام", deps);
      const f = await shotIn(pub.id, 1);
      const short = await openChat(me, f.id, deps);
      await reply(me, short.chatId, "آه حلوة", deps);
      const later = new Date(Date.now() + 11 * 60_000);
      assert.equal((await chatState(me, new Date(Date.now() + 5 * 60_000), deps)).on, true);
      assert.equal((await db.storyChat.findUniqueOrThrow({ where: { id: left.chatId } })).status, "open", "5 minutes: still theirs");
      const offer = await chatState(me, later, deps);
      assert.ok(offer.on && "draft" in offer && offer.draft?.chatId === left.chatId, "offered");
      assert.equal((await db.storyChat.findUniqueOrThrow({ where: { id: short.chatId } })).status, "closed");
      // ✕ before any answer, then the round button brings it back: same chat, same first message, no new call.
      const g = await shotIn(pub.id, 1);
      const first = await openChat(me, g.id, deps);
      await closeChat(me, first.chatId, deps);
      const calls = asked.length;
      const back = await openChat(me, g.id, deps);
      assert.equal(back.chatId, first.chatId);
      assert.deepEqual(back.messages, first.messages);
      assert.equal(asked.length, calls, "no new Gemini call");
      assert.equal((await db.storyChat.findUniqueOrThrow({ where: { id: back.chatId } })).status, "open");
      await db.storyChat.updateMany({ where: { userId: me.id }, data: { createdAt: new Date() } });
    });

    await check("the button: own public shots without a story, drafts first; friends-only never", async () => {
      const shots = await pickable(me);
      assert.ok(shots.length >= 3);
      assert.equal(shots[0].draft, true);
      const ids = new Set(shots.map((s) => s.id));
      const friendsShots = await db.angle.findMany({ where: { momentId: friends.id } });
      assert.ok(friendsShots.every((s) => !ids.has(s.id)));
      await assert.rejects(() => openChat(me, friendsShots[0].id, deps), (e) => e instanceof ChatError && e.code === "not_found");
    });

    // 4/12 (his «ما عرفوا انها دردشة… نفس الاسئلة بتتكرر»): one chat a batch, none by itself after a
    // silent «no» today, «أنا زاومو» only the first time ever, and Gemini told not to say it the same way.
    await check("one chat a batch of uploads; none by itself again today after one closed without a word; the name and «first» for the welcome", async () => {
      const u = await db.user.create({ data: { displayName: `Hala ${TAG}`, isGuest: false } });
      try {
        assert.deepEqual(await greeting(u), { name: "Hala", first: true });
        assert.equal(await mayGreet(u.id), true);
        const s1 = await db.angle.create({ data: { momentId: pub.id, contributorId: u.id, mediaType: "PHOTO", status: "READY", screening: "allowed", mediaPath: "x.jpg" } });
        await db.storyChat.create({ data: { userId: u.id, angleId: s1.id, messages: [{ by: "ai", text: "ما أحلى هالغيوم!" }], turns: 2, status: "published" } });
        assert.equal(await mayGreet(u.id), false, "within the same batch");
        assert.equal(await mayGreet(u.id, new Date(Date.now() + 20 * 60_000)), true, "a later upload, after a real chat");
        assert.equal((await greeting(u)).first, false);
        const s2 = await db.angle.create({ data: { momentId: pub.id, contributorId: u.id, mediaType: "PHOTO", status: "READY", screening: "allowed", mediaPath: "x.jpg" } });
        await db.storyChat.create({ data: { userId: u.id, angleId: s2.id, messages: [{ by: "ai", text: "شو هالسما!" }], turns: 0, status: "closed" } });
        assert.equal(await mayGreet(u.id, new Date(Date.now() + 60 * 60_000)), false, "closed without a word: not again today");
        assert.equal(await mayGreet(u.id, new Date(Date.now() + 13 * 3600_000)), true, "tomorrow again");
      } finally {
        await db.storyChat.deleteMany({ where: { userId: u.id } });
        await db.angle.deleteMany({ where: { contributorId: u.id } });
        await db.user.delete({ where: { id: u.id } });
      }
    });

    await check("the first message: no greeting or «أنا زاومو» (the welcome said it), worn words and the member's earlier openers named to avoid", async () => {
      const shot = { mediaType: "PHOTO", scene: "nature", aiTitle: null, seenText: null, moment: null, place: null } as unknown as Parameters<typeof openPrompt>[1];
      const p = openPrompt(1, shot, ["شو الحكاية ورا هالقعدة الرايقة؟"]);
      assert.match(p, /NO «أنا زاومو»/);
      assert.match(p, /«الرايق»/);
      assert.match(p, /«شو الحكاية ورا هالقعدة الرايقة؟»/);
      assert.doesNotMatch(p, /«أنا زاومو AI 👋», ONE short compliment/);
    });

    await check(`${CHATS_PER_DAY} chats a day`, async () => {
      while ((await db.storyChat.count({ where: { userId: me.id } })) < CHATS_PER_DAY) await openChat(me, (await shotIn(pub.id, 1)).id, deps);
      const e = await shotIn(pub.id, 1);
      await assert.rejects(() => openChat(me, e.id, deps), (err) => err instanceof ChatError && err.code === "daily_limit");
    });
  } finally {
    process.env.STORY_CHAT = env.mode;
    if (env.mode === undefined) delete process.env.STORY_CHAT;
    if (env.key === undefined) delete process.env.GEMINI_API_KEY;
    await db.storyChat.deleteMany({ where: { userId: { in: [me.id, other.id] } } });
    await db.angle.deleteMany({ where: { contributorId: { in: [me.id, other.id] } } });
    await db.participant.deleteMany({ where: { userId: { in: [me.id, other.id] } } });
    await db.moment.deleteMany({ where: { creatorId: { in: [me.id, other.id] } } });
    await db.user.deleteMany({ where: { id: { in: [me.id, other.id] } } });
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
