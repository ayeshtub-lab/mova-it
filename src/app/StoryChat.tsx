"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { ZMark } from "@/app/Logo";
import { StoryVoice, type StoryVoiceLabels } from "@/app/StoryVoice";
import { NOTE_MAX, STORY_MIN_WORDS, STORY_POINTS, storyWords } from "@/lib/shot-note";

// «💬 زاومو AI» (his idea, 2/12 — src/server/story-chat.ts, reports/story-chat-design.md): a small
// sheet at the bottom. It opens by itself right after a member's public photos go up (Gemini looks at
// them and starts), or from the round Zawmo button. A few questions, then the story in their words:
// «✅ انشرها» or «✏️ عدّل» — nothing goes up without that tap. ✕ closes; a story left half-way with
// enough words waits as a draft, offered once on the next visit. Arabic only, like the members.

type Message = { by: "ai" | "me"; text: string };
type Shot = { id: string; src: string | null; video: boolean; draft?: boolean };
type Mode = "closed" | "loading" | "chat" | "story" | "edit" | "after" | "pick" | "bye";

const IDLE_MS = 3 * 60_000; // no answer for 3 minutes: the chat is closed (a draft if there's enough)
const HIDE_DAYS = 7; // ✕ on the round button hides it on this device for a week
const HIDDEN_KEY = "zawmo-ai-hidden-until";
const BUBBLE_KEY = "zawmo-ai-bubble"; // «أنا موجود…» once a day
const MAX_TURNS = 6;

const T = {
  name: "زاومو AI",
  thinking: "زاومو AI عم يكتب…",
  placeholder: "احكيلنا…",
  send: "ابعت",
  close: "سكّر",
  left: (n: number) => (n === 1 ? "باقي رسالة وحدة" : `باقي ${n} رسايل`),
  storyTitle: "📖 هاي حكاية صورتك، الناس رح تحبها:",
  draftTitle: "📖 حكاية صورتك جاهزة:",
  points: `⭐ لما تنشرها بتاخد ${STORY_POINTS} نقطة`,
  morePoints: (n: number) => `✍️ زيد ${n} كلمات من «عدّل» وبتاخد ${STORY_POINTS} نقطة`,
  publish: "✅ انشرها",
  edit: "✏️ عدّل",
  published: "تمام، نزلت حكايتك تحت الصورة 🌿 وهيك صار لصورتك فرصة أكبر توصل للناس بجوجل. بتحب تحكيلنا عن صورة تانية؟",
  yes: "آه، بختار صورة",
  no: "لأ، شكراً",
  bye: "يسلموا إيديك، أنا موجود وقت ما بدك 🌿",
  pick: "اختار صورة بدك تحكيلنا عنها:",
  noneToPick: "ما في صور للكل بلا حكاية آخر شهر. ارفع صور للكل وأنا بستناك 🌿",
  daily: "خلصت دردشات اليوم، منكمّل بكرة إن شاء الله 🌿",
  failed: "ما زبط هلأ، جرّب كمان شوي.",
  blocked: "في كلمة ما بتمشي بالحكاية، عدّلها وجرّب كمان مرة.",
  bubble: "أنا موجود وقت ما بدك ندردش عن صورك وفيديوهاتك 💬",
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
  const [notice, setNotice] = useState("");
  const [shots, setShots] = useState<Shot[]>([]);
  const [hidden, setHidden] = useState(() => Number(read(HIDDEN_KEY) ?? 0) > Date.now());
  const [bubble, setBubble] = useState(false);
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
  };

  const begin = useCallback(async (angleId: string | null) => {
    reset();
    setMode("loading");
    const r = await post<{ chatId: string; shot: Shot; messages: Message[]; story: string | null }>({ action: "open", angleId });
    if (!r.ok) {
      setNotice(r.error === "daily_limit" ? T.daily : T.failed);
      setMode("bye");
      return;
    }
    setChatId(r.data.chatId);
    setShot(r.data.shot);
    setMessages(r.data.messages);
    if (r.data.story) {
      setStory(r.data.story);
      setMode("story");
    } else setMode("chat");
  }, []);

  // On load and on opening a moment: is it on, a draft to offer, something just uploaded.
  useEffect(() => {
    let alive = true;
    fetch("/api/story-chat")
      .then((r) => (r.ok ? r.json() : { on: false }))
      .catch(() => ({ on: false }))
      .then((d: { on: boolean; fresh?: boolean; draft?: { chatId: string; story: string; shot: Shot } }) => {
        if (!alive) return;
        setOn(!!d.on);
        const today = new Date().toDateString();
        if (d.on && Number(read(HIDDEN_KEY) ?? 0) <= Date.now() && read(BUBBLE_KEY) !== today) {
          write(BUBBLE_KEY, today);
          setBubble(true);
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
          void begin(null);
        }
      });
    return () => {
      alive = false;
    };
  }, [pathname, begin]);

  // «أنا موجود…» once a day, for 5 seconds, when the round button is there.
  useEffect(() => {
    if (!bubble) return;
    const t = setTimeout(() => setBubble(false), 5000);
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
    const r = await post<{ note: string }>({ action: "publish", chatId, text: story });
    setBusy(false);
    if (!r.ok) {
      setNotice(r.error === "note_blocked" ? `${T.blocked}${r.hint && /[؀-ۿ]/.test(r.hint) ? ` 💡 ${r.hint.slice(0, 200)}` : ""}` : T.failed);
      setMode("edit");
      return;
    }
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
        <div className="fixed bottom-24 end-4 z-40 flex items-end gap-2 print:hidden sm:bottom-6">
          {bubble && <span className="max-w-56 rounded-2xl bg-surface px-3 py-2 text-xs font-bold shadow-lg">{T.bubble}</span>}
          <div className="relative">
            <button type="button" onClick={openPicker} aria-label={T.open} className="grid size-14 place-items-center rounded-full bg-surface shadow-lg ring-1 ring-line">
              <ZMark className="size-8" />
            </button>
            <button
              type="button"
              aria-label={T.hide}
              onClick={() => {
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
        <section role="dialog" aria-label={T.name} className="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[70vh] w-full max-w-lg flex-col rounded-t-3xl bg-background shadow-2xl ring-1 ring-line print:hidden">
          <header className="flex items-center gap-3 border-b border-line px-4 py-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-surface">
              <ZMark className="size-6" />
            </span>
            <span className="flex-1 font-extrabold">{T.name}</span>
            {mode === "chat" && <span className="text-xs text-muted">{T.left(Math.max(MAX_TURNS - turns, 0))}</span>}
            <button type="button" onClick={closeSheet} aria-label={T.close} className="grid size-9 place-items-center rounded-full bg-surface text-lg">
              ✕
            </button>
          </header>

          <div ref={list} className="flex flex-1 flex-col gap-2 overflow-y-auto px-4 py-3">
            {shot?.src && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={shot.src} alt="" className="mx-auto max-h-32 rounded-2xl object-cover" />
            )}
            {messages.map((m, i) =>
              m.by === "ai" ? (
                <div key={i} className="flex items-end gap-2">
                  <ZMark className="size-5 shrink-0" />
                  <p className="max-w-[85%] rounded-2xl rounded-es-sm bg-surface px-3 py-2 leading-relaxed">{m.text}</p>
                </div>
              ) : (
                <p key={i} className="max-w-[85%] self-end rounded-2xl rounded-ee-sm bg-secondary px-3 py-2 leading-relaxed text-white dark:text-background">
                  {m.text}
                </p>
              ),
            )}
            {(busy && mode === "chat") || mode === "loading" ? (
              <div className="flex items-center gap-2 text-sm text-muted">
                <ZMark className="size-5 animate-pulse" />
                {T.thinking}
              </div>
            ) : null}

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
                    {T.publish}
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
                  <ZMark className="size-5 shrink-0" />
                  <p className="max-w-[85%] rounded-2xl bg-surface px-3 py-2">{T.published}</p>
                </div>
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
                <ZMark className="size-5 shrink-0" />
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
