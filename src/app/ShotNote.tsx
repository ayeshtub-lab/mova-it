"use client";

import { useEffect, useRef, useState } from "react";

import { StoryVoice, type StoryVoiceLabels } from "@/app/StoryVoice";
import { NOTE_MAX as MAX, STORY_MIN_WORDS, STORY_POINTS, storyWords } from "@/lib/shot-note";

const fill = (s: string | undefined, n = 0) => (s ?? "").replace("{n}", String(n)).replace("{min}", String(STORY_MIN_WORDS)).replace("{p}", String(STORY_POINTS));

export type ShotNoteLabels = { note: string; noteHint: string; notePlaceholder: string; noteSave: string; noteSaved: string; noteBlocked: string; noteFailed: string; noteIdeas: string; noteQuestions: string[]; noteWords?: string; notePoints?: string; notePointsDone?: string; voice?: StoryVoiceLabels };

// A story written with «💬 زاومو AI» for a shot still before «نشر» (his 2/12: «بتطلع الصورة وما في
// كتابة»): the chat saved it, but the box under the shot stayed empty. Told here, it shows at once —
// in the box open now, and in the box of any other shot of the batch opened after.
const told = new Map<string, string>();
export function tellStory(angleId: string, note: string) {
  told.set(angleId, note);
  dispatchEvent(new CustomEvent("zawmo:story", { detail: { angleId, note } }));
}

// «✍️ احكي عن صورتك» (2026-11-12), inside «✏️ تعديل»: folded to one line until tapped; the words are
// read only then (one small request, nothing on the gallery's load) and saved on their own.
// Fresh (a shot just uploaded, before «انشر»): open at once, nothing to read, and saved when the
// finger leaves the box too — so words typed and then «انشر» aren't lost.
export function ShotNote({ angleId, labels, fresh = false }: { angleId: string; labels: ShotNoteLabels; fresh?: boolean }) {
  const [open, setOpen] = useState(fresh);
  const [text, setText] = useState<string | null>(fresh ? (told.get(angleId) ?? "") : null);
  const [saved, setSaved] = useState(fresh ? (told.get(angleId) ?? "") : "");
  // The chat's story arriving for this very shot while its box is open.
  useEffect(() => {
    const heard = (e: Event) => {
      const { angleId: id, note } = (e as CustomEvent<{ angleId: string; note: string }>).detail ?? {};
      if (id !== angleId) return;
      setOpen(true);
      setText(note);
      setSaved(note);
      setState("saved");
    };
    addEventListener("zawmo:story", heard);
    return () => removeEventListener("zawmo:story", heard);
  }, [angleId]);
  const [state, setState] = useState<"idle" | "busy" | "saved" | "blocked" | "failed">("idle");
  // «💡 شو أكتب؟» (13/11): questions that help someone who doesn't know what to write — the story of a
  // place, how a dish is made, how a piece is crafted. Folded behind a small button: the box stays clean.
  const [ideas, setIdeas] = useState(false);
  // What to change, when the words were refused (from the check itself, in Arabic).
  const [hint, setHint] = useState("");
  // «🎤 احكيها بصوتك»: the words in the box came (partly) from speaking — saved with them.
  const [voice, setVoice] = useState(false);
  // Fresh (before «انشر»): the spoken words are kept at once, like typed ones on leaving the box —
  // the shot isn't out yet, and they stay right there to read and change.
  const keepSpoken = useRef(false);
  useEffect(() => {
    if (!keepSpoken.current) return;
    keepSpoken.current = false;
    void save();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  useEffect(() => {
    if (!open || text !== null) return;
    let live = true;
    fetch(`/api/angles/${angleId}/note`)
      .then((r) => (r.ok ? r.json() : { note: "" }))
      .catch(() => ({ note: "" }))
      .then((d: { note?: string }) => {
        if (!live) return;
        setText(d.note ?? "");
        setSaved(d.note ?? "");
      });
    return () => {
      live = false;
    };
  }, [open, text, angleId]);

  async function save() {
    if (state === "busy" || text === null || text === saved) return;
    setState("busy");
    const res = await fetch(`/api/angles/${angleId}/note`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: text ?? "", ...(voice ? { voice: true } : {}) }) }).catch(() => null);
    if (res?.ok) {
      const d = (await res.json().catch(() => ({}))) as { note?: string };
      setText(d.note ?? "");
      setSaved(d.note ?? "");
      setState("saved");
      return;
    }
    const answer = res ? ((await res.json().catch(() => ({}))) as { error?: string; hint?: string }) : null;
    // (only an Arabic sentence is shown: the check sometimes answers in English)
    setHint(answer?.error === "note_blocked" && /[\u0600-\u06FF]/.test(answer.hint ?? "") ? answer.hint!.slice(0, 200) : "");
    setState(answer?.error === "note_blocked" ? "blocked" : "failed");
  }

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="flex min-h-12 items-center justify-between gap-3 rounded-2xl bg-surface px-4 text-start font-bold">
        <span>✍️ {labels.note}</span>
        <span className="text-sm text-secondary">＋ ‹</span>
      </button>
    );

  return (
    <div className="flex flex-col gap-2 rounded-2xl bg-surface p-3">
      <span className="font-bold">✍️ {labels.note}</span>
      <span className="text-xs text-muted">{labels.noteHint}</span>
      {labels.notePoints && (
        <span className={`text-xs font-bold ${storyWords(text) >= STORY_MIN_WORDS ? "text-secondary" : "text-accent-ink"}`}>
          {fill(storyWords(text) >= STORY_MIN_WORDS ? labels.notePointsDone : labels.notePoints)}
        </span>
      )}
      {labels.voice && (
        <StoryVoice
          angleId={angleId}
          labels={labels.voice}
          hasText={!!text?.trim()}
          onText={(words) => {
            setText((old) => [old?.trim(), words].filter(Boolean).join(" ").slice(0, MAX));
            setVoice(true);
            setState("idle");
            if (fresh) keepSpoken.current = true;
          }}
        />
      )}
      <button type="button" onClick={() => setIdeas((v) => !v)} aria-expanded={ideas} className="w-fit rounded-full bg-background px-3 py-1 text-sm font-bold text-secondary">
        {labels.noteIdeas}
      </button>
      {ideas && (
        <ul className="flex list-none flex-col gap-1 rounded-2xl bg-background p-3 text-sm leading-relaxed">
          {labels.noteQuestions.map((q) => (
            <li key={q}>{q}</li>
          ))}
        </ul>
      )}
      <textarea
        value={text ?? ""}
        disabled={text === null}
        maxLength={MAX}
        rows={4}
        placeholder={labels.notePlaceholder}
        onBlur={fresh ? save : undefined}
        onChange={(e) => {
          setText(e.target.value);
          if (state !== "busy") setState("idle");
        }}
        className="min-h-20 w-full resize-none rounded-2xl border border-line bg-background px-3 py-2 font-normal outline-none focus:border-accent disabled:opacity-60"
      />
      <div className="flex items-center gap-3">
        <button type="button" onClick={save} disabled={state === "busy" || text === null || text === saved} className="min-h-10 rounded-full bg-secondary px-4 text-sm font-bold text-white disabled:opacity-60 dark:text-background">
          {labels.noteSave}
        </button>
        {/* «⭐ نقاط الحكاية» (2026-11-24): the words counted as they are typed, toward the 25 that earn points. */}
        <span className="text-xs text-muted">{labels.noteWords ? fill(labels.noteWords, storyWords(text)) : `${[...(text ?? "")].length}/${MAX}`}</span>
        {state === "saved" && <span className="text-sm text-secondary">{labels.noteSaved}</span>}
        {(state === "blocked" || state === "failed") && (
          <span role="alert" className="text-sm font-semibold text-accent-ink">
            {state === "blocked" ? labels.noteBlocked : labels.noteFailed}
            {state === "blocked" && hint && <span className="mt-1 block font-bold">💡 {hint}</span>}
          </span>
        )}
      </div>
    </div>
  );
}
