"use client";

import { useEffect, useRef, useState } from "react";
import { track } from "@/lib/funnel";
import { SoundPicker, type SoundLabels } from "@/app/SoundPicker";

export type StatusReelLabels = {
  title: string; // «✨ حالة بكبسة»
  hint: string; // what it does, in one line
  make: string; // «اعملّي فيديو حالة»
  working: string; // «عم نعمل فيديو الحالة…»
  workingSub: string; // «بنختار أحلى صورك وصوت مناسب، دقيقة تقريباً»
  ready: string; // «✓ جاهز»
  share: string; // «📲 حطّه حالة»
  save: string; // «⬇️ احفظ»
  page: string; // «🔗 صفحة الحالة (بتبين بصفحتك وبجوجل)»
  failed: string;
  tooShort: string;
  busy: string; // rate limited
  changeSound: string; // «🎵 غيّر الصوت»
  changing: string;
  soundLength: string;
};

// «✨ حالة بكبسة» (src/server/reel.ts): on a moment where the member has 2+ shots of their own, one
// tap makes a status video from them — best shots, a sound from Zawmo's library, a short line —
// then «📲 حطّه حالة» (the phone's share sheet, straight to WhatsApp) or «⬇️ احفظ». The video plays
// here first. Only the member sees this; nothing on the public page changes.
// «🎵 غيّر الصوت» (2026-11-30): Gemini's sound not to their liking — they pick another from the
// library and the same video is made again with it.
export function StatusReel({ code, labels, soundLabels, locale }: { code: string; labels: StatusReelLabels; soundLabels: SoundLabels; locale: string }) {
  const [state, setState] = useState<"idle" | "working" | "ready" | "failed">("idle");
  const [problem, setProblem] = useState("");
  const [video, setVideo] = useState<{ url: string; line: string; page: string | null } | null>(null);
  const file = useRef<File | null>(null);
  const [picking, setPicking] = useState(false);
  const [changing, setChanging] = useState(false);

  useEffect(() => () => { if (video) URL.revokeObjectURL(video.url); }, [video]);

  async function make(soundKey?: string) {
    if (state === "working") return;
    setState("working");
    setChanging(!!soundKey);
    setProblem("");
    try {
      const res = await fetch(`/api/moments/${code}/reel`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(soundKey ? { soundKey } : {}) });
      const d = (await res.json().catch(() => ({}))) as { url?: string; line?: string; page?: string | null; error?: string };
      if (!res.ok || !d.url) {
        setProblem(res.status === 429 ? labels.busy : d.error === "too_short" ? labels.tooShort : d.error === "sound_length" ? labels.soundLength : labels.failed);
        setState("failed");
        return;
      }
      const blob = await fetch(d.url).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))));
      file.current = new File([blob], `zawmo-${code}.mp4`, { type: "video/mp4" });
      setVideo({ url: URL.createObjectURL(blob), line: d.line ?? "", page: d.page ?? null });
      setState("ready");
      track(soundKey ? "reel_sound" : "reel_made", { moment: code });
    } catch {
      setProblem(labels.failed);
      setState("failed");
    }
  }

  async function share() {
    const f = file.current;
    if (!f) return;
    const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
    if (nav.canShare?.({ files: [f] })) {
      try {
        await nav.share({ files: [f], text: video?.line || undefined });
        track("reel_share", { moment: code });
      } catch {}
      return;
    }
    save(); // no share sheet (a computer): saving is the way
  }

  function save() {
    const f = file.current;
    if (!f) return;
    const href = URL.createObjectURL(f);
    const link = document.createElement("a");
    link.href = href;
    link.download = f.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 30_000);
    track("reel_save", { moment: code });
  }

  return (
    <section data-nosnippet className="flex flex-col gap-3 rounded-2xl bg-surface p-4">
      <div className="flex flex-col gap-1">
        <span className="font-extrabold">{labels.title}</span>
        <span className="text-sm text-muted">{labels.hint}</span>
      </div>
      {state === "working" ? (
        <div className="flex flex-col items-center gap-2 py-4 text-center" role="status">
          <span className="h-10 w-10 animate-spin rounded-full border-4 border-line border-t-accent" aria-hidden />
          <span className="font-bold">{changing ? labels.changing : labels.working}</span>
          <span className="text-xs text-muted">{labels.workingSub}</span>
        </div>
      ) : state === "ready" && video ? (
        <>
          <video src={video.url} controls playsInline autoPlay muted={false} className="mx-auto max-h-[60vh] w-auto rounded-2xl bg-black" />
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={share} className="min-h-12 flex-1 rounded-full bg-accent px-4 font-bold text-white">
              {labels.share}
            </button>
            <button type="button" onClick={save} className="min-h-12 rounded-full bg-background px-4 font-bold">
              {labels.save}
            </button>
          </div>
          <button type="button" onClick={() => setPicking(true)} className="min-h-11 rounded-full border-2 border-line px-4 text-sm font-bold">
            {labels.changeSound}
          </button>
          {video.page && (
            <a href={video.page} className="text-center text-sm font-bold text-secondary">
              {labels.page}
            </a>
          )}
        </>
      ) : (
        <>
          <button type="button" onClick={() => make()} className="min-h-12 rounded-full bg-accent px-4 font-bold text-white">
            {labels.make}
          </button>
          {problem && (
            <span role="alert" className="text-sm font-semibold text-accent-ink">
              {problem}
            </span>
          )}
        </>
      )}
      {picking && (
        <SoundPicker
          locale={locale}
          labels={soundLabels}
          initialKey={null}
          onSave={(key) => {
            setPicking(false);
            if (key) void make(key);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </section>
  );
}
