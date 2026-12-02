"use client";

import { useEffect, useState } from "react";

// 🔀 «انقلها» (Zawmo's accounts, his 2/12 — src/server/move-shot.ts): where this shot should go.
// Zawmo's moments of its topic come first; any public moment's code works too. Its owner is told.
type Target = { code: string; title: string; count: number; match: boolean };

export function MoveSheet({ angleId, onClose, onMoved }: { angleId: string; onClose: () => void; onMoved: () => void }) {
  const [list, setList] = useState<Target[] | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    fetch(`/api/angles/${angleId}/move`)
      .then((r) => (r.ok ? r.json() : { moments: [] }))
      .catch(() => ({ moments: [] }))
      .then((d: { moments: Target[] }) => alive && setList(d.moments));
    return () => {
      alive = false;
    };
  }, [angleId]);

  async function move(to: string, title?: string) {
    if (busy || !to.trim()) return;
    if (!window.confirm(`تنقل الصورة لـ«${title ?? to.trim().toUpperCase()}»؟ صاحبها بيوصله إشعار.`)) return;
    setBusy(true);
    setError("");
    const res = await fetch(`/api/angles/${angleId}/move`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: to }) }).catch(() => null);
    setBusy(false);
    if (res?.ok) return onMoved();
    const why = ((await res?.json().catch(() => null)) as { error?: string } | null)?.error;
    setError(why === "same" ? "هي أصلاً بهاللحظة." : why === "not_found" ? "ما لقينا لحظة للكل بهالرمز." : "ما زبط النقل، جرّب كمان مرة.");
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50" onClick={onClose}>
      <section dir="rtl" role="dialog" aria-label="انقلها" className="flex max-h-[80vh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-t-3xl bg-background p-4 text-foreground" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="font-extrabold">🔀 انقلها للحظة من موضوعها</h2>
          <button type="button" onClick={onClose} aria-label="سكّر" className="grid size-9 place-items-center rounded-full bg-surface">
            ✕
          </button>
        </div>
        {list === null ? (
          <p className="text-sm text-muted">عم نجيب اللحظات…</p>
        ) : (
          <div className="flex flex-col gap-2">
            {list.map((m) => (
              <button key={m.code} type="button" disabled={busy} onClick={() => void move(m.code, m.title)} className="flex min-h-11 items-center justify-between gap-2 rounded-2xl bg-surface px-3 py-2 text-start disabled:opacity-60">
                <span className="font-bold">
                  {m.match && "⭐ "}
                  {m.title}
                </span>
                <span className="shrink-0 text-xs text-muted">{m.count} صورة</span>
              </button>
            ))}
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void move(code);
          }}
          className="flex gap-2"
        >
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="أو اكتب رمز اللحظة، متل QWU7UG" className="min-h-11 flex-1 rounded-full border border-line bg-surface px-4 outline-none focus:border-accent" />
          <button type="submit" disabled={busy || !code.trim()} className="min-h-11 rounded-full bg-accent px-4 font-bold text-white disabled:opacity-50">
            انقلها
          </button>
        </form>
        {error && <p role="alert" className="text-sm font-bold text-accent-ink">{error}</p>}
      </section>
    </div>
  );
}
