"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { ZMark } from "@/app/Logo";
import { tellStory } from "@/app/ShotNote";
import { StoryVoice, type StoryVoiceLabels } from "@/app/StoryVoice";
import { NOTE_MAX, STORY_MIN_WORDS, STORY_POINTS, storyWords } from "@/lib/shot-note";

// «💬 زاومو AI» (his idea, 2/12 — src/server/story-chat.ts, reports/story-chat-design.md): a small
// sheet at the bottom. It opens by itself right after a member's public photos go up (Gemini looks at
// them and starts), or from the round Zawmo button. A few questions, then the story in their words:
// «✅ انشرها» or «✏️ عدّل» — nothing goes up without that tap. ✕ closes; a story left half-way with
// enough words waits as a draft, offered once on the next visit. Arabic only, like the members.

type Message = { by: "ai" | "me"; text: string };
type Shot = { id: string; src: string | null; video: boolean; draft?: boolean; waiting?: boolean };
type Mode = "closed" | "loading" | "chat" | "story" | "edit" | "after" | "pick" | "bye";

const IDLE_MS = 3 * 60_000; // no answer for 3 minutes: the chat is closed (a draft if there's enough)
// ✕ on the round button hides it on this device until tomorrow (a week until 3/12: his «ليش بتختفي
// نهائي؟» — not now isn't never).
const HIDE_DAYS = 1;
const HIDDEN_KEY = "zawmo-ai-hidden-until";
const BUBBLE_KEY = "zawmo-ai-bubble"; // «أنا موجود…» once a day
const MAX_TURNS = 6;

const T = {
  name: "زاومو AI",
  thinking: "زاومو AI عم يكتب…",
  online: "متصل هلأ · بيحب يسمع حكايتك",
  hint: "💬 ردّ عليّ هون بكلمتين، أو احكي بصوتك 🎤",
  placeholder: "اكتب ردّك…",
  send: "ابعت",
  close: "سكّر",
  left: (n: number) => (n === 1 ? "باقي رسالة وحدة" : `باقي ${n} رسايل`),
  storyTitle: "📖 هاي حكاية صورتك، الناس رح تحبها:",
  draftTitle: "📖 حكاية صورتك جاهزة:",
  points: `⭐ لما تنشرها بتاخد ${STORY_POINTS} نقطة`,
  morePoints: (n: number) => `✍️ زيد ${n} كلمات من «عدّل» وبتاخد ${STORY_POINTS} نقطة`,
  publish: "✅ انشرها",
  // (his 2/12: on a shot still before «نشر», «انشرها» made people think the photo went up too)
  place: "✅ حطها تحت الصورة",
  edit: "✏️ عدّل",
  published: "تمام، نزلت حكايتك تحت الصورة 🌿 وهيك صار لصورتك فرصة أكبر توصل للناس بجوجل. بتحب تحكيلنا عن صورة تانية؟",
  yes: "آه، بختار صورة",
  no: "لأ، شكراً",
  // (his 3/12: after «صورة تانية» the first photo still wasn't up — it waits for «نشر», say so plainly)
  waiting: "تمام، حكايتك صارت تحت صورتك 🌿 بس صورتك لسا ما نزلت: كبّس «🚀 انشر صوري هلأ» لتطلع مع حكايتها، أو احكيلي عن صورة تانية قبل.",
  publishNow: "🚀 انشر صوري هلأ",
  another: "📸 صورة تانية",
  bye: "يسلموا إيديك، أنا موجود وقت ما بدك 🌿",
  pick: "اختار صورة بدك تحكيلنا عنها:",
  noneToPick: "ما في صور للكل بلا حكاية آخر شهر. ارفع صور للكل وأنا بستناك 🌿",
  daily: "خلصت دردشات اليوم، منكمّل بكرة إن شاء الله 🌿",
  failed: "ما زبط هلأ، جرّب كمان شوي.",
  blocked: "في كلمة ما بتمشي بالحكاية، عدّلها وجرّب كمان مرة.",
  bubble: "أنا موجود وقت ما بدك ندردش عن صورك وفيديوهاتك 💬",
  // After ✕ on a chat (3/12): where it went, and that it waits.
  later: "مش هلأ؟ ولا يهمك، أنا هون 💬 كبّس عليّ وقت ما بدك نحكي عن صورتك",
  open: "احكي مع زاومو AI عن صورك",
  hide: "خبّي الزر",
  draftBadge: "📖 حكاية جاهزة",
};

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};

// A message «ding» when Zawmo writes by itself (his 2/12: like a message arriving). Phones play a
// page's sound only from a context the member's own tap started (4/12: the ding came after a server
// answer, so phones kept it silent) — so one context is woken on their taps (the upload's «نشر», the
// file picker…) and the ding plays on it later. Made with the browser's own sound, no file.
let audioCtx: AudioContext | null = null;
function audio() {
  try {
    if (!audioCtx) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      audioCtx = new Ctx();
    }
    return audioCtx;
  } catch {
    return null;
  }
}
const wakeAudio = () => {
  const ctx = audio();
  if (ctx && ctx.state !== "running") void ctx.resume().catch(() => {});
};
function ding() {
  try {
    const ctx = audio();
    if (ctx) {
      if (ctx.state !== "running") void ctx.resume().catch(() => {});
      const now = ctx.currentTime + 0.02;
      [988, 1319].forEach((hz, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const at = now + i * 0.13;
        osc.type = "sine";
        osc.frequency.value = hz;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.3, at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.4);
        osc.connect(gain).connect(ctx.destination);
        osc.start(at);
        osc.stop(at + 0.45);
      });
    }
    navigator.vibrate?.([40, 60, 40]);
  } catch {}
}

// His idea 4/12: the moment a photo is up, Zawmo greets them by name — «هلا ام عصام! خليني أشوف شو
// عنا اليوم من إبداعاتك» — while Gemini looks at the picture (5–15 s), then its own words follow.
// The same meaning, other words each time (never the last one again on this device); «أنا زاومو»
// only the first time ever. Ready-made: instant, no cost. Never a verb that guesses their gender.
const HELLO = ["هلا {n}!", "يا هلا بـ{n}!", "أهلين {n}!", "هلا والله بـ{n}!", "يا مرحبا {n}!", "أهلا أهلا {n}!", "نوّرت يا {n}!"];
const LOOK = [
  "خليني أشوف شو عنا اليوم من إبداعاتك 👀",
  "لحظة أتفرّج على الصورة الجديدة…",
  "وصلت الصورة، خليني أشوفها على مهلي ☺️",
  "شو جايبلنا اليوم؟ لحظة أشوف 👀",
  "ثواني وبحكيلك شو شايف بالصورة 😍",
  "خليني أتأمل هالصورة شوي 👀",
  "عم بتفرّج على الصورة هلأ… 🌸",
  "فرحتني الصورة الجديدة! ثانية أشوفها منيح",
  "يا ترى شو مخبّية هالصورة؟ خليني أشوف 👀",
];
const WELCOME_KEY = "zawmo-ai-welcome";
function welcomeLine(name: string, first: boolean) {
  const last = read(WELCOME_KEY);
  let h = 0;
  let l = 0;
  for (let i = 0; i < 6; i++) {
    h = Math.floor(Math.random() * HELLO.length);
    l = Math.floor(Math.random() * LOOK.length);
    if (`${h}-${l}` !== last && !last?.endsWith(`-${l}`)) break;
  }
  write(WELCOME_KEY, `${h}-${l}`);
  const hello = name ? HELLO[h].replace("{n}", name) : "هلا والله!";
  return `${hello} ${first ? "أنا زاومو 👋 " : ""}${LOOK[l]}`;
}

function Avatar({ small = false }: { small?: boolean }) {
  return (
    <span className={`relative grid shrink-0 place-items-center rounded-full bg-surface ring-1 ring-line ${small ? "size-7" : "size-10"}`}>
      <ZMark className={small ? "size-4" : "size-6"} />
      {!small && <span className="absolute -bottom-0.5 -end-0.5 size-3 rounded-full bg-green-500 ring-2 ring-background" />}
    </span>
  );
}

// Three dots jumping in a bubble, like a friend typing.
function Typing() {
  return (
    <div className="flex items-end gap-2" role="status" aria-label={T.thinking}>
      <Avatar small />
      <span className="flex items-center gap-1 rounded-2xl rounded-es-sm bg-surface px-3 py-3">
        {[0, 150, 300].map((d) => (
          <span key={d} className="size-2 animate-bounce rounded-full bg-muted" style={{ animationDelay: `${d}ms` }} />
        ))}
      </span>
    </div>
  );
}

async function post<R>(body: Record<string, unknown>): Promise<{ ok: true; data: R } | { ok: false; error: string; hint?: string }> {
  const res = await fetch("/api/story-chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (!res) return { ok: false, error: "failed" };
  const data = (await res.json().catch(() => ({}))) as R & { error?: string; hint?: string };
  return res.ok ? { ok: true, data } : { ok: false, error: data.error ?? "failed", hint: data.hint };
}

export function StoryChat({ voice }: { voice?: StoryVoiceLabels }) {
  const pathname = usePathname();
  const [on, setOn] = useState(false);
  const [mode, setMode] = useState<Mode>("closed");
  const [chatId, setChatId] = useState("");
  const [shot, setShot] = useState<Shot | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [story, setStory] = useState("");
  const [draftOffer, setDraftOffer] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false); // the story is on a shot still waiting for «نشر»
  const [notice, setNotice] = useState("");
  const [shots, setShots] = useState<Shot[]>([]);
  const [hidden, setHidden] = useState(() => Number(read(HIDDEN_KEY) ?? 0) > Date.now());
  const [bubble, setBubble] = useState<"" | "hello" | "later">("");
  // The photo of a chat closed with ✕ (3/12): the round button brings that chat back.
  const later = useRef<string | null>(null);
  const [aboveUpload, setAboveUpload] = useState(false);
  // Zawmo's welcome by name (shown first in the chat), and the chat head while it waits to be opened:
  // like a message arriving on Messenger — the circle, a red dot, the first words (his 4/12).
  const [welcome, setWelcome] = useState("");
  const [head, setHead] = useState<null | { preview: string; typing: boolean }>(null);
  const headOpened = useRef(false);
  const headDropped = useRef(false);
  const triedFresh = useRef(false);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useRef({ chatId: "", open: false });
  const list = useRef<HTMLDivElement>(null);
  const turns = messages.filter((m) => m.by === "me").length;

  useEffect(() => {
    live.current = { chatId, open: mode === "chat" && !!chatId };
  }, [chatId, mode]);

  const reset = () => {
    setChatId("");
    setShot(null);
    setMessages([]);
    setStory("");
    setText("");
    setNotice("");
    setDraftOffer(false);
    setWelcome("");
  };

  const begin = useCallback(async (angleId: string | null, auto = false) => {
    reset();
    setMode("loading");
    const r = await post<{ chatId: string; shot: Shot; messages: Message[]; story: string | null }>({ action: "open", angleId });
    if (!r.ok) {
      setNotice(r.error === "daily_limit" ? T.daily : T.failed);
      setMode("bye");
      return;
    }
    if (auto) ding();
    setChatId(r.data.chatId);
    setShot(r.data.shot);
    setMessages(r.data.messages);
    if (r.data.story) {
      setStory(r.data.story);
      setMode("story");
    } else setMode("chat");
  }, []);

  // Just uploaded: the welcome at once (with its ding), Gemini's first words under it when they come.
  // Nothing jumps up over the page: the chat head waits for a tap.
  const greet = useCallback(async (name: string, first: boolean) => {
    if (live.current.open || Number(read(HIDDEN_KEY) ?? 0) > Date.now()) return;
    reset();
    const hello = welcomeLine(name, first);
    setWelcome(hello);
    headOpened.current = false;
    headDropped.current = false;
    setHead({ preview: hello, typing: true });
    ding();
    const r = await post<{ chatId: string; shot: Shot; messages: Message[]; story: string | null }>({ action: "open", angleId: null });
    if (!r.ok) {
      setHead(null);
      if (headOpened.current) {
        setNotice(r.error === "daily_limit" ? T.daily : T.failed);
        setMode("bye");
      }
      return;
    }
    // ✕ on the head before the words came: closed at once, nothing more.
    if (headDropped.current) {
      void post({ action: "close", chatId: r.data.chatId });
      return;
    }
    setChatId(r.data.chatId);
    setShot(r.data.shot);
    setMessages(r.data.messages);
    if (headOpened.current) setMode("chat");
    else {
      setHead({ preview: r.data.messages[0]?.text ?? hello, typing: false });
      ding();
    }
  }, []);

  function openHead() {
    headOpened.current = true;
    const typing = head?.typing;
    setHead(null);
    setBubble("");
    setMode(typing ? "loading" : "chat");
  }

  function dropHead() {
    headDropped.current = !!head?.typing;
    if (!head?.typing && chatId) void post({ action: "close", chatId });
    if (shot) later.current = shot.id;
    setHead(null);
    reset();
    setBubble("later");
  }

  // On load and on opening a moment: is it on, a draft to offer, something just uploaded.
  useEffect(() => {
    let alive = true;
    fetch("/api/story-chat")
      .then((r) => (r.ok ? r.json() : { on: false }))
      .catch(() => ({ on: false }))
      .then((d: { on: boolean; fresh?: boolean; name?: string; first?: boolean; draft?: { chatId: string; story: string; shot: Shot } }) => {
        if (!alive) return;
        setOn(!!d.on);
        const today = new Date().toDateString();
        if (d.on && Number(read(HIDDEN_KEY) ?? 0) <= Date.now() && read(BUBBLE_KEY) !== today) {
          write(BUBBLE_KEY, today);
          setBubble("hello");
        }
        if (!d.on || live.current.open) return;
        if (d.draft) {
          reset();
          setChatId(d.draft.chatId);
          setShot(d.draft.shot);
          setStory(d.draft.story);
          setDraftOffer(true);
          setMode("story");
        } else if (d.fresh && !triedFresh.current) {
          triedFresh.current = true;
          void greet(d.name ?? "", !!d.first);
        }
      });
    return () => {
      alive = false;
    };
  }, [pathname, greet]);

  // Right after «نشر» (AngleUploader sends «zawmo:published») the page doesn't change, so look again a
  // few times while the shots finish (his 2/12: he uploaded and nothing opened).
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const look = () => {
      if (live.current.open || triedFresh.current) return;
      fetch("/api/story-chat")
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
        .then((d: { on?: boolean; fresh?: boolean; name?: string; first?: boolean } | null) => {
          if (!d?.on || !d.fresh || live.current.open || triedFresh.current) return;
          triedFresh.current = true;
          timers.forEach(clearTimeout);
          void greet(d.name ?? "", !!d.first);
        });
    };
    const published = () => {
      triedFresh.current = false;
      timers.forEach(clearTimeout);
      timers.length = 0;
      // (the first look at once: the welcome is meant to come while the photo goes up)
      for (const ms of [800, 4000, 10000, 20000, 35000]) timers.push(setTimeout(look, ms));
    };
    // «zawmo:uploaded»: a photo is up and checked, still before «نشر» (his 2/12: the chat comes then).
    // Each new one restarts the wait, so photos sent together are seen together.
    addEventListener("zawmo:published", published);
    addEventListener("zawmo:uploaded", published);
    return () => {
      removeEventListener("zawmo:published", published);
      removeEventListener("zawmo:uploaded", published);
      timers.forEach(clearTimeout);
    };
  }, [greet]);

  // Every tap wakes the sound for later (phones play it only so).
  useEffect(() => {
    addEventListener("pointerdown", wakeAudio, { passive: true });
    addEventListener("keydown", wakeAudio);
    return () => {
      removeEventListener("pointerdown", wakeAudio);
      removeEventListener("keydown", wakeAudio);
    };
  }, []);

  // While the upload sheet is open (AngleUploader) the chat sits above its «نشر» button instead of
  // on it (3/12: 15 of 25 members' chats were closed seconds after opening — it covered «نشر»).
  useEffect(() => {
    const look = () => setAboveUpload(!!(window as { zawmoUploadOpen?: boolean }).zawmoUploadOpen);
    look();
    addEventListener("zawmo:upload-sheet", look);
    return () => removeEventListener("zawmo:upload-sheet", look);
  }, []);

  // «أنا موجود…» once a day, for 5 seconds, when the round button is there.
  useEffect(() => {
    if (!bubble) return;
    const t = setTimeout(() => setBubble(""), bubble === "later" ? 7000 : 5000);
    return () => clearTimeout(t);
  }, [bubble]);

  // Leaving the page mid-chat: closed on the server (a draft if there's enough of their words).
  useEffect(() => {
    const away = () => {
      if (!live.current.open) return;
      navigator.sendBeacon?.("/api/story-chat", new Blob([JSON.stringify({ action: "close", chatId: live.current.chatId })], { type: "text/plain" }));
    };
    addEventListener("pagehide", away);
    return () => removeEventListener("pagehide", away);
  }, []);

  async function finishChat(showStory: boolean) {
    const id = chatId;
    if (!id) return;
    const r = await post<{ story: string | null }>({ action: "close", chatId: id });
    if (showStory && r.ok && r.data.story) {
      setStory(r.data.story);
      setMode("story");
    } else {
      setMode("closed");
      reset();
    }
  }

  // Three quiet minutes after its question (once they've answered at least once): closed, and the
  // story shown if there's one. Before any answer, it simply waits (only ✕ closes it).
  useEffect(() => {
    if (idle.current) clearTimeout(idle.current);
    if (mode !== "chat" || busy || turns === 0) return;
    idle.current = setTimeout(() => void finishChat(true), IDLE_MS);
    return () => {
      if (idle.current) clearTimeout(idle.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, busy, messages]);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy, mode]);

  function closeSheet() {
    if (mode === "chat" && chatId) void post({ action: "close", chatId }); // a draft for later if enough was said
    // Not now isn't never (his 3/12): the round button stays, says so, and brings this photo back.
    if (shot && (mode === "chat" || mode === "story" || mode === "edit")) {
      later.current = shot.id;
      setBubble("later");
    }
    setMode("closed");
    reset();
  }

  async function send(words?: string) {
    const said = (words ?? text).trim();
    if (!said || busy || !chatId) return;
    setText("");
    setNotice("");
    setMessages((m) => [...m, { by: "me", text: said }]);
    setBusy(true);
    const r = await post<{ messages: Message[]; story: string | null }>({ action: "reply", chatId, text: said });
    setBusy(false);
    if (!r.ok) {
      setMessages((m) => m.slice(0, -1));
      setText(said);
      setNotice(r.error === "rate_limited" ? T.daily : T.failed);
      return;
    }
    setMessages(r.data.messages);
    if (r.data.story) {
      setStory(r.data.story);
      setMode("story");
    } else if (r.data.messages.at(-1)?.text.includes("خليني أجمعها")) {
      setMode("closed");
      reset();
    }
  }

  async function publish() {
    if (busy || !story.trim()) return;
    setBusy(true);
    setNotice("");
    const r = await post<{ note: string; waiting?: boolean }>({ action: "publish", chatId, text: story });
    setBusy(false);
    if (!r.ok) {
      setNotice(r.error === "note_blocked" ? `${T.blocked}${r.hint && /[؀-ۿ]/.test(r.hint) ? ` 💡 ${r.hint.slice(0, 200)}` : ""}` : T.failed);
      setMode("edit");
      return;
    }
    // The box under the shot (before «نشر») shows the story at once (his 2/12: it stayed empty).
    if (shot) tellStory(shot.id, r.data.note);
    setWaiting(!!r.data.waiting);
    setMode("after");
  }

  async function openPicker() {
    reset();
    setMode("loading");
    const r = await post<{ shots: Shot[] }>({ action: "pick" });
    setShots(r.ok ? r.data.shots : []);
    setNotice(r.ok && !r.data.shots.length ? T.noneToPick : r.ok ? "" : T.failed);
    setMode(r.ok && r.data.shots.length ? "pick" : "bye");
  }

  if (!on) return null;
  const words = storyWords(story);

  return (
    <>
      {mode === "closed" && !hidden && (
        // Above the upload sheet's «نشر» while it's open (3/12: it hid behind that sheet, so ✕ there
        // looked like the chat was gone for good).
        <div className={`fixed end-4 flex items-end gap-2 print:hidden ${aboveUpload ? "bottom-[calc(8rem+env(safe-area-inset-bottom))] z-50" : "bottom-24 z-40 sm:bottom-6"}`}>
          {head ? (
            // The chat head (his 4/12 «مثل الدردشة في فيسبوك»): who wrote, the first words, tap to open.
            <button type="button" onClick={openHead} className="animate-[story-chat-in_250ms_ease-out] flex max-w-64 flex-col items-start rounded-2xl rounded-ee-sm bg-surface px-3 py-2 text-start shadow-lg ring-1 ring-line">
              <span className="text-xs font-extrabold">{T.name} 💬</span>
              <span className="line-clamp-2 text-sm leading-snug">{head.preview}</span>
              {head.typing && (
                <span className="mt-1 flex gap-1" aria-label={T.thinking}>
                  {[0, 150, 300].map((d) => (
                    <span key={d} className="size-1.5 animate-bounce rounded-full bg-muted" style={{ animationDelay: `${d}ms` }} />
                  ))}
                </span>
              )}
            </button>
          ) : (
            bubble && <span className="max-w-56 rounded-2xl bg-surface px-3 py-2 text-xs font-bold shadow-lg">{bubble === "later" ? T.later : T.bubble}</span>
          )}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                if (head) return openHead();
                const angleId = later.current;
                later.current = null;
                setBubble("");
                if (angleId) void begin(angleId);
                else void openPicker();
              }}
              aria-label={T.open} className="grid size-14 place-items-center rounded-full bg-surface shadow-lg ring-1 ring-line">
              <ZMark className="size-8" />
            </button>
            {head && <span className="absolute -top-1 -end-1 grid size-5 place-items-center rounded-full bg-red-500 text-[11px] font-bold text-white ring-2 ring-background">1</span>}
            <button
              type="button"
              aria-label={head ? T.close : T.hide}
              onClick={() => {
                if (head) return dropHead();
                write(HIDDEN_KEY, String(Date.now() + HIDE_DAYS * 86400_000));
                setHidden(true);
              }}
              className="absolute -top-1 -start-1 grid size-5 place-items-center rounded-full bg-background text-[10px] text-muted ring-1 ring-line"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {mode !== "closed" && (
        <section role="dialog" aria-label={T.name} className={`animate-[story-chat-in_250ms_ease-out] fixed inset-x-0 z-50 mx-auto flex w-full max-w-lg flex-col bg-background shadow-2xl ring-1 ring-line print:hidden ${aboveUpload ? "bottom-[calc(7rem+env(safe-area-inset-bottom))] max-h-[min(60vh,calc(100dvh-9rem))] rounded-3xl" : "bottom-0 max-h-[75vh] rounded-t-3xl"}`}>
          <header className="flex items-center gap-3 border-b border-line px-4 py-3">
            <Avatar />
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="font-extrabold">{T.name}</span>
              <span className="truncate text-xs text-green-600 dark:text-green-400">{T.online}</span>
            </span>
            {mode === "chat" && <span className="text-[11px] text-muted">{T.left(Math.max(MAX_TURNS - turns, 0))}</span>}
            <button type="button" onClick={closeSheet} aria-label={T.close} className="grid size-9 place-items-center rounded-full bg-surface text-lg">
              ✕
            </button>
          </header>

          <div ref={list} className="flex flex-1 flex-col gap-2 overflow-y-auto px-4 py-3">
            {shot?.src && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={shot.src} alt="" className="mx-auto max-h-32 rounded-2xl object-cover" />
            )}
            {welcome && (
              <div className="flex items-end gap-2">
                <Avatar small />
                <p className="max-w-[85%] rounded-2xl rounded-es-sm bg-surface px-3 py-2 leading-relaxed">{welcome}</p>
              </div>
            )}
            {messages.map((m, i) =>
              m.by === "ai" ? (
                <div key={i} className="flex flex-col gap-1">
                  <div className="flex items-end gap-2">
                    <Avatar small />
                    <p className="max-w-[85%] rounded-2xl rounded-es-sm bg-surface px-3 py-2 leading-relaxed">{m.text}</p>
                  </div>
                  {i === 0 && turns === 0 && mode === "chat" && !busy && <span className="ms-9 text-xs font-bold text-accent-ink">{T.hint}</span>}
                </div>
              ) : (
                <p key={i} className="max-w-[85%] self-end rounded-2xl rounded-ee-sm bg-secondary px-3 py-2 leading-relaxed text-white dark:text-background">
                  {m.text}
                </p>
              ),
            )}
            {(busy && mode === "chat") || mode === "loading" ? <Typing /> : null}

            {(mode === "story" || mode === "edit") && (
              <div className="flex flex-col gap-2 rounded-2xl bg-surface p-3">
                <span className="font-bold">{draftOffer ? T.draftTitle : T.storyTitle}</span>
                {mode === "story" ? (
                  <p className="leading-relaxed">«{story}»</p>
                ) : (
                  <textarea value={story} maxLength={NOTE_MAX} rows={5} onChange={(e) => setStory(e.target.value)} className="w-full resize-none rounded-2xl border border-line bg-background px-3 py-2 outline-none focus:border-accent" />
                )}
                <span className={`text-xs font-bold ${words >= STORY_MIN_WORDS ? "text-secondary" : "text-accent-ink"}`}>{words >= STORY_MIN_WORDS ? T.points : T.morePoints(STORY_MIN_WORDS - words)}</span>
                <div className="flex gap-2">
                  <button type="button" onClick={publish} disabled={busy || !story.trim()} className="min-h-11 flex-1 rounded-full bg-accent px-4 font-extrabold text-white disabled:opacity-60">
                    {shot?.waiting ? T.place : T.publish}
                  </button>
                  {mode === "story" && (
                    <button type="button" onClick={() => setMode("edit")} disabled={busy} className="min-h-11 rounded-full bg-background px-4 font-bold ring-1 ring-line">
                      {T.edit}
                    </button>
                  )}
                </div>
              </div>
            )}

            {mode === "after" && (
              <>
                <div className="flex items-end gap-2">
                  <Avatar small />
                  <p className="max-w-[85%] rounded-2xl rounded-es-sm bg-surface px-3 py-2">{waiting ? T.waiting : T.published}</p>
                </div>
                {/* Before «نشر» too: another of the photos just uploaded (his 2/12: «ما اعطاني خيار اكتب على
                    صورة ثانية») — the picker shows them first. */}
                {waiting ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        dispatchEvent(new Event("zawmo:publish-now")); // AngleUploader's «نشر»
                        setMode("closed");
                        reset();
                      }}
                      className="min-h-11 flex-1 rounded-full bg-accent px-4 font-extrabold text-white"
                    >
                      {T.publishNow}
                    </button>
                    <button type="button" onClick={openPicker} className="min-h-11 rounded-full bg-secondary px-4 font-bold text-white dark:text-background">
                      {T.another}
                    </button>
                  </div>
                ) : (
                <div className="flex gap-2">
                  <button type="button" onClick={openPicker} className="min-h-11 flex-1 rounded-full bg-secondary px-4 font-bold text-white dark:text-background">
                    {T.yes}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNotice(T.bye);
                      setMode("bye");
                    }}
                    className="min-h-11 rounded-full bg-surface px-4 font-bold"
                  >
                    {T.no}
                  </button>
                </div>
                )}
              </>
            )}

            {mode === "pick" && (
              <>
                <p className="font-bold">{T.pick}</p>
                <div className="grid grid-cols-3 gap-2">
                  {shots.map((s) => (
                    <button key={s.id} type="button" onClick={() => void begin(s.id)} className="relative aspect-square overflow-hidden rounded-2xl bg-surface">
                      {s.src && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={s.src} alt="" className="size-full object-cover" />
                      )}
                      {s.video && <span className="absolute bottom-1 start-1 rounded-full bg-black/60 px-1.5 text-xs text-white">▶</span>}
                      {s.draft && <span className="absolute inset-x-1 top-1 rounded-full bg-accent px-1 text-[10px] font-bold text-white">{T.draftBadge}</span>}
                    </button>
                  ))}
                </div>
              </>
            )}

            {notice && (
              <div className="flex items-end gap-2">
                <Avatar small />
                <p role={mode === "edit" ? "alert" : undefined} className="max-w-[85%] rounded-2xl bg-surface px-3 py-2 text-sm">
                  {notice}
                </p>
              </div>
            )}
          </div>

          {mode === "chat" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
              className="flex flex-col gap-2 border-t border-line px-4 py-3"
            >
              <div className="flex gap-2">
                <input
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  maxLength={400}
                  disabled={busy}
                  placeholder={T.placeholder}
                  className="min-h-11 flex-1 rounded-full border border-line bg-surface px-4 outline-none focus:border-accent"
                />
                <button type="submit" disabled={busy || !text.trim()} className="min-h-11 rounded-full bg-accent px-4 font-bold text-white disabled:opacity-50">
                  {T.send}
                </button>
              </div>
              {/* «احكيها بصوتك» under the chat (his 2/12, after trying it). */}
              {voice && shot && (
                <StoryVoice angleId={shot.id} labels={voice} hasText={!!text.trim()} onText={(said) => setText((old) => [old.trim(), said].filter(Boolean).join(" ").slice(0, 400))} />
              )}
            </form>
          )}
        </section>
      )}
    </>
  );
}
