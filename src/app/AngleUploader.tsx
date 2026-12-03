"use client";

import { track } from "@/lib/funnel";
import { CoverPicker, type CoverLabels } from "@/app/CoverPicker";
import * as Sentry from "@sentry/nextjs";
import { upload } from "@vercel/blob/client";
import { useRouter } from "next/navigation";
import { JoinCard, type JoinLabels, type JoinSuggestion } from "@/app/JoinCard";
import { useEffect, useId, useRef, useState } from "react";
import { CaptionEditor, type CaptionLabels } from "@/app/CaptionEditor";
import { ShotEditor, type ShotEditorLabels } from "@/app/ShotEditor";
import { ShotNote } from "@/app/ShotNote";
import type { CaptionView } from "@/lib/caption";
import { SoundPicker, type SoundLabels } from "@/app/SoundPicker";
import { PlaceField, type PlaceOption } from "@/app/PlaceField";
import { filterCss, stampText } from "@/lib/filters";
import { MAX_VIDEO_SECONDS, PrepareError, prepareAngleFile, type PreparedAngle } from "@/lib/media-client";
import { PENDING_SOUND, soundByKey, soundName } from "@/lib/sounds";
import { SHARED_MARK } from "@/app/new/SharedArrival";
import { PlaceGuess, type PlaceGuessLabels } from "@/app/PlaceGuess";
import type { DraftView } from "@/server/drafts";

// «صوّر معك» after an upload (src/server/join.ts): off — see where it is asked below.
const JOIN_SUGGESTIONS = false;


type Labels = {
  cameraPhoto: string;
  cameraVideo: string;
  gallery: string;
  hint: string;
  preparing: string;
  uploading: string;
  checking: string;
  done: string;
  tooManyHint?: string;
  newMoment?: string;
  errors: { unsupported: string; not_ready: string; too_long: string; too_many: string; failed: string; blocked: string; official_required: string; duplicate?: string; too_close?: string; not_own?: string };
  // 🎵 Recorded music heard on a video (2026-11-27): its own sound was turned off — why, and a sound instead.
  musicNote?: string;
  musicPick?: string;
  // The same photo again / one nearly the same (src/lib/dhash.ts): said in full under the shots.
  twinHint?: { duplicate: string; too_close: string; see: string };
  longNotice: string;
  longAction: string;
  trimming: string;
  compressing?: string;
  join: JoinLabels;
  draft: string;
  publish: string;
  // «📸 ضيف صورك» (src/app/add): «✨ رتّب صوري ({n})» instead of «نشر».
  sortCta?: string;
  publishing: string;
  searching: string;
  waitUpload: string;
  publishFailed: string;
  nameLabel: string;
  namePlaceholder: string;
  nameSuggested: string;
  nameNeeded: string;
  composeTitle: string;
  composeMany: string;
  close: string;
  addMore: string;
  ready: string;
  checkingShort: string;
  leaveTitle: string;
  leaveText: string;
  leaveLater: string;
  leaveBusy: string;
  publishEarlyHint: string;
  queuedTitle: string;
  queuedStay: string;
  queuedLeave: string;
  published: string;
  remove: string;
};

type ItemState = {
  name: string;
  // long: a gallery video past 40 s, waiting for "send its first 40 seconds";
  // trimming: those seconds being taken (pct = seconds done).
  // draft: checked and fine, waiting for «نشر»; done: published.
  // removed: taken out of the sheet with its ✕ (kept in the list so the others keep their places).
  status: "preparing" | "long" | "trimming" | "compressing" | "uploading" | "checking" | "draft" | "done" | "error" | "removed";
  pct: number;
  error?: keyof Labels["errors"];
  angleId?: string;
  isVideo?: boolean;
  soundKey?: string | null;
  muteOriginal?: boolean;
  music?: boolean; // 🎵 recorded music heard on it: its own sound is off (the server's call)
  lyrics?: boolean;
  preview?: string; // local picture of the shot, for the edit sheet
  video?: string; // a video's own file on this phone, for «🖼️ الغلاف»
  stampAt?: string;
  filter?: string | null;
  stamp?: boolean;
  caption?: CaptionView | null;
  ideas?: string[]; // lines to write on it, from the lens («✍️»)
  suggestion?: JoinSuggestion | null; // «صوّر معك», offered once right after upload
  looking?: boolean; // «صوّر معك» still being asked (after the check, never waited for)
  queued?: boolean; // «نشر» pressed while it was still on its way: the server publishes it when checked
  placed?: boolean; // it has a place (from the photo itself or the moment)
  twin?: { code: string; title: string }; // duplicate / too_close: where the twin already is
  better?: { code: string; title: string; scene: string } | null; // 🔀 not this moment's topic: Zawmo's moment of it
  movedTo?: string; // 🔀 moved there before «نشر» (its title)
};
// «📍 وين صوّرت؟»: asked when a shot has no place (phones strip a photo's location on the web).
type PlaceLabels = { ask: string; hint: string; failed: string; placeholder: string; guess?: PlaceGuessLabels; here: { label: string; why: string; finding: string; denied: string; blocked: string; outside: string; approx: string } };
type UploaderSoundLabels = SoundLabels & { add: string; failed: string; pending: string; pendingClear: string; perShot?: string; applyAll?: string };

// The files shared from the gallery (kept by public/sw.js), when this visit started a moment from
// the share: its mark (set on /new) under 30 minutes old, files under an hour. Taken once.
async function takeSharedFiles() {
  let mark = 0;
  try {
    mark = Number(sessionStorage.getItem(SHARED_MARK) ?? 0);
    sessionStorage.removeItem(SHARED_MARK);
  } catch {}
  if (!mark || Date.now() - mark > 30 * 60_000 || !("caches" in window)) return [];
  const cache = await caches.open("zawmo-share");
  const files: File[] = [];
  for (const key of await cache.keys()) {
    const kept = await cache.match(key);
    if (!kept || Date.now() - Number(kept.headers.get("x-at") ?? 0) > 60 * 60_000) continue;
    files.push(new File([await kept.blob()], decodeURIComponent(kept.headers.get("x-name") ?? "zawmo"), { type: kept.headers.get("content-type") ?? "" }));
  }
  await caches.delete("zawmo-share");
  return files;
}

// The time now, for an upload's timing (outside the component: it is read in event handlers only).
const clock = () => Date.now();

// A shot still being prepared on the phone after 20 seconds (its file read, its cover taken).
function slowPrepare(file: File) {
  const ua = navigator.userAgent;
  const device = /iPhone|iPad/.test(ua) ? "iphone" : /Android/.test(ua) ? "android" : "other";
  const kind = file.type.startsWith("video/") ? "VIDEO" : "PHOTO";
  Sentry.captureMessage(`slow prepare (${device}, ${kind})`, { level: "warning", fingerprint: ["slow-prepare", device, kind], extra: { device, kind, type: file.type || "(none)", mb: Math.round((file.size / 1048576) * 10) / 10 } });
}

async function postJson(url: string, body?: unknown) {
  // keepalive: a request still on its way when the page is left (the check, after «نشر») finishes.
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}), keepalive: true });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? "failed"), { code: data.error, where: data.where });
  return data;
}

// `afterUpload` is shown once at least one angle was added (e.g. "send it to friends").
export function AngleUploader({
  code,
  labels,
  afterUpload,
  locale,
  soundLabels,
  editLabels,
  captionLabels,
  placeLabels,
  placeGuess = null,
  needsName = false,
  initialDrafts = [],
  sortHref,
}: {
  code: string;
  // «📸 ضيف صورك»: the photos are not published here — Zawmo sorts them first (this page).
  sortHref?: string;
  needsName?: boolean; // the viewer started this moment without a name: asked for before «نشر»
  labels: Labels;
  afterUpload?: React.ReactNode;
  locale: string;
  soundLabels: UploaderSoundLabels;
  editLabels: ShotEditorLabels & { open: string; failed: string; cover: CoverLabels };
  captionLabels?: CaptionLabels; // «✍️ كتابة على اللقطة» after upload
  placeLabels?: PlaceLabels;
  // «📍 أرطاس؟»: the place the moment's name says (src/server/place-guess.ts), offered first.
  placeGuess?: PlaceOption | null;
  // Shots this person added here before and left without «نشر» (kept 48 hours): back, ready.
  initialDrafts?: DraftView[];
}) {
  const [uploaded, setUploaded] = useState(false);
  const inputId = useId();
  // «＋ ضيف زاويتك» on a shot in the viewer above (src/app/m/[code]/AngleGallery.tsx): the picker
  // opens straight away, within the person's tap.
  useEffect(() => {
    const onAsk = (event: Event) => {
      const ask = (event as CustomEvent<{ code: string; handled: boolean }>).detail;
      if (ask.code !== code) return;
      const input = document.getElementById(inputId) as HTMLInputElement | null;
      if (!input) return;
      ask.handled = true;
      input.click();
    };
    window.addEventListener("zawmo:add-angle", onAsk);
    return () => window.removeEventListener("zawmo:add-angle", onAsk);
  }, [code, inputId]);
  const router = useRouter();
  const [items, setItems] = useState<ItemState[]>(() => initialDrafts.map((d) => ({ name: "", status: "draft" as const, pct: 100, suggestion: null, ...d, preview: d.preview ?? undefined })));
  // The publish sheet (like WhatsApp's): the shots big, their tools above, one «نشر» below —
  // open while something is on its way or waiting; closing it first says the shot isn't up yet.
  const [open, setOpen] = useState(initialDrafts.length > 0);
  const [leaving, setLeaving] = useState(false);
  const [published, setPublished] = useState(false);
  // Several shots in the sheet: the one the tools work on (the first until another is tapped).
  const [selected, setSelected] = useState(0);
  // The shots in the sheet (not those taken out), and the one the tools work on.
  const shown = items.map((it, i) => ({ it, i })).filter(({ it }) => it.status !== "removed");
  const current = shown.some(({ i }) => i === selected) ? selected : (shown[0]?.i ?? 0);
  const busy = items.some((i) => i.status === "preparing" || i.status === "compressing" || i.status === "uploading" || i.status === "checking");
  const drafts = items.map((it, i) => ({ it, i })).filter(({ it }) => it.status === "draft" && it.angleId);
  // Still on its way but already known to the server: «نشر» may be pressed for it now.
  const onTheWay = items.map((it, i) => ({ it, i })).filter(({ it }) => (it.status === "uploading" || it.status === "checking") && it.angleId && !it.queued);
  const preparing = items.some((it) => it.status === "preparing" || it.status === "compressing" || (it.status === "uploading" && !it.angleId));
  // Its bytes still going up from this phone: the page must stay open for those.
  const sending = items.some((it) => it.status === "preparing" || it.status === "compressing" || it.status === "uploading" || it.status === "trimming");
  const [queuedNote, setQueuedNote] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishFailed, setPublishFailed] = useState(false);
  // The moment's name, when it was started without one: the lens's suggestion until the
  // person types their own, then theirs.
  const [name, setName] = useState("");
  const [typed, setTyped] = useState(false);
  const [named, setNamed] = useState(!needsName);
  const missingName = !named && !name.trim();
  // The place picked for this visit's shots, and whether saving it failed.
  const [place, setPlace] = useState<PlaceOption | null>(null);
  const [placeFailed, setPlaceFailed] = useState(false);
  const [placing, setPlacing] = useState(false);
  const unplaced = drafts.filter(({ it }) => !it.placed);

  // One answer places every shot of this visit that has none (they were taken in one place).
  async function placeAll(picked: PlaceOption | null) {
    if (!picked || placing) return;
    setPlaceFailed(false);
    setPlacing(true);
    let failed = false;
    for (const { it, i } of unplaced) {
      const res = await fetch(`/api/angles/${it.angleId}/place`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ placeId: picked.id }) }).catch(() => null);
      if (res?.ok) update(i, { placed: true });
      else failed = true;
    }
    setPlacing(false);
    if (failed) setPlaceFailed(true);
    else setPlace(picked);
  }

  // «نشر»: every checked draft of this visit goes up (the first one names the moment).
  async function publishAll() {
    if (missingName) return;
    setPublishing(true);
    setPublishFailed(false);
    let failed = false;
    // Not checked yet: «نشر» is remembered by the server, which publishes each when it's fine
    // and tells its owner («✅ زاويتك صارت باللحظة») — no waiting on a spinning circle.
    let queued = 0;
    for (const { it, i } of onTheWay) {
      const res = await fetch(`/api/angles/${it.angleId}/publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: name.trim() }),
      }).catch(() => null);
      if (res?.ok) {
        track("publish_shot");
        dispatchEvent(new Event("zawmo:published")); // «💬 زاومو AI» looks for what just went up
        update(i, { queued: true });
        setNamed(true);
        queued++;
      } else failed = true;
    }
    if (queued && !drafts.length) {
      setPublishing(false);
      setPublishFailed(failed);
      if (!failed) {
        setOpen(false);
        setQueuedNote(true);
      }
      return;
    }
    if (queued) setQueuedNote(true);
    for (const { it, i } of drafts) {
      const res = await fetch(`/api/angles/${it.angleId}/publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: name.trim() }),
      }).catch(() => null);
      if (res?.ok) {
        track("publish_shot");
        dispatchEvent(new Event("zawmo:published")); // «💬 زاومو AI» looks for what just went up
        update(i, { status: "done", suggestion: null });
        setNamed(true);
      } else failed = true;
    }
    setPublishing(false);
    setPublishFailed(failed);
    setUploaded(true);
    router.refresh();
    if (failed) return;
    // Up: back on the moment, the new shot in sight and lit for a moment, and a word that it's in.
    setOpen(false);
    setLeaving(false);
    setPublished(true);
    // The next sheet starts fresh: what is up now is in the moment, not here.
    setItems((all) => all.filter((it) => it.status !== "done" && it.status !== "error" && it.status !== "removed"));
    setSelected(0);
    const first = drafts[0]?.it.angleId;
    // Published from somewhere else («اكتشف»…): straight to the moment, opened on the new shot.
    if (first && window.location.pathname !== `/m/${code}`) {
      router.push(`/m/${code}#angle-${first}`);
      return;
    }
    // (The refreshed moment takes a moment to arrive — a video longer: look for up to 30 seconds.)
    let tries = 0;
    const light = () => {
      const tile = first ? document.getElementById(`angle-${first}`) : null;
      if (!tile) return void (++tries < 150 && setTimeout(light, 200));
      tile.scrollIntoView({ behavior: "smooth", block: "center" });
      tile.classList.add("just-added");
    };
    light();
    setTimeout(() => setPublished(false), 5000);
  }

  // Leaving the page with a shot not yet up (or still uploading): the browser asks first.
  const unsaved = drafts.length > 0 || sending || items.some((it) => it.status === "checking" && !it.queued);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  // «✕» on a shot: added by mistake — gone from the sheet, and from the server once it got there.
  async function remove(index: number) {
    const item = items[index];
    if (!item || item.status === "removed") return;
    update(index, { status: "removed" });
    // Its sound list, writing or look, if open, go with it.
    if (picking === index) setPicking(null);
    if (editing === index) setEditing(null);
    if (captioning === index) setCaptioning(null);
    if (shown.length <= 1) setOpen(false);
    if (!item.angleId) return;
    const res = await fetch(`/api/angles/${item.angleId}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok && res?.status !== 404) {
      update(index, { status: item.status });
      setOpen(true);
    }
  }

  function close() {
    if (busy || (drafts.length > 0 && !publishing)) return setLeaving(true);
    setOpen(false);
    setBatchSound(null);
    setItems((all) => all.filter((it) => it.status === "done"));
  }
  // A sound chosen on a sound's page, waiting for the next shot.
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => {
    try {
      const key = localStorage.getItem(PENDING_SOUND);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the browser after hydration
      if (soundByKey(key)) setPending(key);
    } catch {}
  }, []);
  const [picking, setPicking] = useState<number | null>(null);
  // «🎵 اختار الصوت أول»: the picker before any shot — the sound waits for the next one.
  const [choosingFirst, setChoosingFirst] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [covering, setCovering] = useState<number | null>(null);
  const [captioning, setCaptioning] = useState<number | null>(null);
  const longFiles = useRef(new Map<number, File>());
  const [saving, setSaving] = useState(false);
  const [soundError, setSoundError] = useState(false);
  // The sound chosen first went on the first shot of a batch (2026-11-05, his call): with several
  // shots, one tap offers it to the rest too — each can still get its own.
  const [batchSound, setBatchSound] = useState<string | null>(null);

  function clearPending() {
    setPending(null);
    try {
      localStorage.removeItem(PENDING_SOUND);
    } catch {}
  }

  async function saveLook(index: number, angleId: string, filter: string | null, stamp: boolean) {
    setSaving(true);
    setSoundError(false);
    const res = await fetch(`/api/angles/${angleId}/look`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ filter, stamp }) }).catch(() => null);
    setSaving(false);
    if (!res?.ok) return setSoundError(true);
    update(index, { filter, stamp });
    setEditing(null);
    router.refresh();
  }

  async function saveSound(index: number, angleId: string, soundKey: string | null, muteOriginal: boolean, lyrics = true) {
    setSaving(true);
    setSoundError(false);
    const res = await fetch(`/api/angles/${angleId}/sound`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ soundKey, muteOriginal, lyrics }) }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      setSoundError(true);
      return false;
    }
    const saved = (await res.json()) as { soundKey: string | null; muteOriginal: boolean; lyrics: boolean };
    update(index, saved);
    setPicking(null);
    router.refresh();
    return true;
  }

  // «🕐 ختم الساعة» offered before «نشر»: on (or off) for every shot waiting, keeping each one's look.
  const stampAll = drafts.length > 0 && drafts.every(({ it }) => it.stamp);
  async function setStampAll(on: boolean) {
    setSaving(true);
    setSoundError(false);
    let failed = false;
    for (const { it, i } of drafts) {
      const res = await fetch(`/api/angles/${it.angleId}/look`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ filter: it.filter ?? null, stamp: on }) }).catch(() => null);
      if (res?.ok) update(i, { stamp: on });
      else failed = true;
    }
    setSaving(false);
    setSoundError(failed);
  }

  const update = (index: number, patch: Partial<ItemState>) =>
    setItems((all) => all.map((item, i) => (i === index ? { ...item, ...patch } : item)));

  async function send(input: File | PreparedAngle, index: number) {
    try {
      const started = clock();
      // «تجهيز» on the phone taking long: told at once, from the phone itself (2026-10-19 — an
      // iPhone member's video hung there and no report ever reached the server, which only hears of
      // uploads that arrive).
      const slow = input instanceof File ? setTimeout(() => slowPrepare(input), 20_000) : null;
      // A big video is made smaller on the phone first (src/lib/phone-cut.ts compressVideo), its progress shown.
      const compressing = (share: number) => {
        if (slow) clearTimeout(slow);
        update(index, { status: "compressing", pct: Math.round(share * 100) });
      };
      const prepared = input instanceof File ? await prepareAngleFile(input, false, undefined, compressing).finally(() => slow && clearTimeout(slow)) : input;
      const preparedAt = clock();
      // Seen as soon as it is ready here, while it goes up (a video by its cover).
      const picture = prepared.mediaType === "VIDEO" ? prepared.poster : (prepared.preview ?? prepared.file);
      const preview = picture ? URL.createObjectURL(picture) : undefined;
      if (preview) update(index, { preview });
      const { angleId, mediaPath, thumbPath } = await postJson("/api/angles", {
        code,
        mediaType: prepared.mediaType,
        contentType: prepared.contentType,
        capturedAt: prepared.capturedAt,
        placeId: prepared.placeId ?? null,
        durationSec: prepared.durationSec,
        width: prepared.width,
        height: prepared.height,
        dhash: prepared.dhash, // a photo sent twice is refused before it goes up (src/server/angles.ts)
      });
      update(index, { status: "uploading", angleId });

      if (thumbPath && prepared.poster) {
        await upload(thumbPath, prepared.poster, {
          access: "private",
          handleUploadUrl: "/api/angles/upload",
          contentType: "image/jpeg",
        });
      }
      await upload(mediaPath, prepared.file, {
        access: "private",
        handleUploadUrl: "/api/angles/upload",
        contentType: prepared.contentType,
        multipart: prepared.file.size > 8 * 1024 * 1024,
        onUploadProgress: ({ percentage }) => update(index, { pct: Math.round(percentage) }),
      });
      update(index, { status: "checking", pct: 100 });
      // How long this phone took to get the file ready and send it — logged with the check's own
      // times (src/app/api/angles/[id]/complete), to see where an upload is slow (iPhone, 2026-10-17).
      const timing = { prepareMs: preparedAt - started, sendMs: clock() - preparedAt, bytes: prepared.file.size };
      const result = await postJson(`/api/angles/${angleId}/complete`, { ...(prepared.trim ? { trim: true } : {}), timing });
      // Hidden by the automatic content check: it never shows up.
      // (A video not shot by its uploader — another account's mark, a TV channel — is not taken either.)
      if (result.status === "HIDDEN") return update(index, { status: "error", error: result.reason === "not_own" ? "not_own" : "blocked" });
      // «نشر» was pressed while it was on its way: the server has just published it.
      if (result.status === "READY") {
        update(index, { status: "done", angleId, suggestion: null });
        setUploaded(true);
        router.refresh();
        return;
      }
      // The lens's name for the first shot fills the name box, unless the person wrote one.
      const lensName = typeof result.titleSuggestion === "string" ? result.titleSuggestion : "";
      if (lensName && !typed) setName((current) => current.trim() || lensName);
      dispatchEvent(new Event("zawmo:uploaded")); // «💬 زاومو AI» opens for it, before «نشر» (his 2/12)
      update(index, {
        status: "draft",
        angleId,
        isVideo: prepared.mediaType === "VIDEO",
        video: prepared.mediaType === "VIDEO" ? URL.createObjectURL(prepared.file) : undefined,
        soundKey: null,
        ...(result.music === true ? { music: true, muteOriginal: true } : {}),
        preview,
        // The retro stamp: now, on this phone's clock (not the file's own date).
        stampAt: new Date().toISOString(),
        filter: "auto", // «✨ تحسين», set on the server when the shot was created
        stamp: false,
        suggestion: result.suggestion ?? null,
        better: result.better && typeof result.better.code === "string" ? result.better : null,
        placed: !!result.placeId,
        ideas: Array.isArray(result.captionIdeas) ? result.captionIdeas.filter((l: unknown) => typeof l === "string") : [],
      });
      // «صوّر معك» (2026-10-24): asked now, while the person names the shot — never waited for (it
      // added 7–15 s to «عم نفحص»). Its card shows if it comes while the shot is still a draft.
      // Off since 2026-10-29 (his call: its matches weren't right) — JOIN_SUGGESTIONS brings it back.
      if (JOIN_SUGGESTIONS && !result.suggestion) {
        update(index, { looking: true });
        postJson(`/api/angles/${angleId}/join-suggestion`)
          .then((r: { suggestion?: JoinSuggestion | null }) =>
            setItems((all) => all.map((it, k) => (k === index && it.angleId === angleId ? { ...it, looking: false, ...(it.status === "draft" && r.suggestion ? { suggestion: r.suggestion } : {}) } : it))),
          )
          .catch(() => update(index, { looking: false }));
      }
      // A sound chosen beforehand (on a sound's page) goes on now. Otherwise nothing opens by
      // itself: the person picks a sound only if they want, from the shot's «🎵» button.
      if (pending && (await saveSound(index, angleId, pending, false))) {
        setBatchSound(pending);
        clearPending();
      }
    } catch (error) {
      // A gallery video past 40 s: offer to send its first 40 seconds instead.
      if (error instanceof PrepareError && error.code === "too_long" && input instanceof File) {
        longFiles.current.set(index, input);
        return update(index, { status: "long" });
      }
      // «غير مدعومة»: told to error monitoring with what the file was and where it failed, so the
      // cause is known and not guessed (2026-10-20).
      if (error instanceof PrepareError && (error.code === "unsupported" || error.code === "not_ready") && input instanceof File) {
        const ua = navigator.userAgent;
        const cause = (error as { cause?: unknown }).cause;
        Sentry.captureMessage(`unsupported file (${/iPhone|iPad/.test(ua) ? "iphone" : /Android/.test(ua) ? "android" : "other"})`, {
          level: "warning",
          fingerprint: ["unsupported-file", (error as { stage?: string }).stage ?? "?"],
          extra: { stage: (error as { stage?: string }).stage ?? "type", type: input.type || "(none)", ext: /\.([a-z0-9]{1,5})$/i.exec(input.name)?.[1] ?? "(none)", mb: Math.round((input.size / 1048576) * 10) / 10, cause: cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause ?? "") },
        });
      }
      const serverCode = (error as { code?: string }).code;
      const reason =
        error instanceof PrepareError
          ? error.code
          : serverCode === "too_many" || serverCode === "too_long" || serverCode === "official_required" || serverCode === "duplicate" || serverCode === "too_close"
            ? serverCode
            : "failed";
      const where = (error as { where?: { code: string; title: string } }).where;
      update(index, { status: "error", error: reason, ...(where ? { twin: where } : {}) });
    }
  }

  async function sendFirstSeconds(index: number) {
    const file = longFiles.current.get(index);
    if (!file) return;
    update(index, { status: "trimming", pct: 0 });
    try {
      // Cut to its first 40 seconds here, by copy — no quality lost, a second or two — so only
      // those go up; what the phone can't cut so goes up whole for the server to cut, as before
      // (src/lib/phone-cut.ts). (Re-recording it on the phone in real time stalled on some phones —
      // stuck at 25 of 40 — and needed the screen on all along.)
      const prepared = await prepareAngleFile(
        file,
        true,
        (share) => update(index, { pct: Math.round(share * MAX_VIDEO_SECONDS) }),
        (share) => update(index, { status: "compressing", pct: Math.round(share * 100) }),
      );
      // Told when a phone couldn't: how often, and on which phones, the whole video still goes up.
      if (prepared.phoneCut === false && !/webm/i.test(prepared.contentType)) {
        const ua = navigator.userAgent;
        const device = /iPhone|iPad/.test(ua) ? "iphone" : /Android/.test(ua) ? "android" : "other";
        Sentry.captureMessage(`phone cut skipped (${device})`, { level: "info", fingerprint: ["phone-cut-skipped", device], extra: { device, type: file.type || "(none)", mb: Math.round((file.size / 1048576) * 10) / 10 } });
      }
      longFiles.current.delete(index);
      update(index, { status: "preparing" });
      await send(prepared, index);
    } catch {
      update(index, { status: "long" });
    }
    router.refresh();
  }


  async function onPick(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    await addFiles(files);
  }

  async function addFiles(files: File[]) {
    if (!files.length) return;
    setOpen(true);
    setLeaving(false);
    const start = items.length;
    setSelected(start);
    // Each shot shows once it is ready on the phone, from its own smaller copy — never the originals:
    // many picked at once, all shown full size, filled the phone's memory and the page reloaded after
    // two or three (2026-11-03), the rest never going up and the first ones back as drafts.
    setItems((all) => [...all, ...files.map((f) => ({ name: f.name, status: "preparing" as const, pct: 0 }))]);
    // One at a time: phones on weak connections do better than with parallel uploads.
    for (const [i, file] of files.entries()) await send(file, start + i);
    router.refresh();
  }

  // «شارك لزاومو» from the gallery: the files kept by the service worker (public/sw.js) are added
  // here by themselves — only right after starting a moment from the share (its mark, set on
  // /new, is under 30 minutes old), and only once.
  useEffect(() => {
    takeSharedFiles()
      .then(addFiles)
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the uploader first shows
  }, []);

  const disabled = busy ? "pointer-events-none opacity-60" : "";

  // «🚀 انشر صوري هلأ» in «💬 زاومو AI» (his 3/12: after a story and «صورة تانية» the first photo
  // still wasn't up): the chat presses this sheet's «نشر», only when that button could be pressed.
  const publishNow = useRef<() => void>(() => {});
  useEffect(() => {
    publishNow.current = () => {
      if (sortHref) {
        if (!busy && !saving && drafts.length) router.push(sortHref);
      } else if (!preparing && !publishing && !saving && drafts.length + onTheWay.length > 0 && !missingName) void publishAll();
    };
  });
  useEffect(() => {
    const go = () => publishNow.current();
    addEventListener("zawmo:publish-now", go);
    return () => removeEventListener("zawmo:publish-now", go);
  }, []);
  // The chat sits above this sheet's «نشر» while the sheet is open (3/12: it covered it).
  useEffect(() => {
    (window as { zawmoUploadOpen?: boolean }).zawmoUploadOpen = open;
    dispatchEvent(new Event("zawmo:upload-sheet"));
    return () => {
      (window as { zawmoUploadOpen?: boolean }).zawmoUploadOpen = false;
      dispatchEvent(new Event("zawmo:upload-sheet"));
    };
  }, [open]);

  return (
    <div className="flex flex-col gap-3">
      {/* Like TikTok: the sound first, then shoot or pick — it goes on the shot by itself. */}
      {!pending && soundLabels.own?.chooseFirst && (
        <button type="button" onClick={() => setChoosingFirst(true)} className="min-h-11 rounded-full border-2 border-accent px-5 text-sm font-extrabold text-accent-ink">
          {soundLabels.own.chooseFirst}
        </button>
      )}
      {/* `capture` opens the camera directly, but only with a single media type: with
          "image/*,video/*" many Android browsers show the gallery or a chooser instead. */}
      <div className="flex gap-2">
        <label
          htmlFor={`${inputId}-photo`}
          className={`flex min-h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-full bg-accent px-4 text-base font-bold text-white ${disabled}`}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
            <circle cx="12" cy="13" r="3.5" />
          </svg>
          {labels.cameraPhoto}
        </label>
        {/* Video: the phone's own camera app. Recording in the browser had no stabilisation
            and poor quality; a video past 40 seconds is offered its first 40 afterwards. */}
        <label
          htmlFor={`${inputId}-video`}
          className={`flex min-h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-full bg-accent px-4 text-base font-bold text-white ${disabled}`}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="6" width="13" height="12" rx="2" />
            <path d="M16 10l5-3v10l-5-3z" />
          </svg>
          {labels.cameraVideo}
        </label>
      </div>
      <label
        htmlFor={inputId}
        className={`flex min-h-11 cursor-pointer items-center justify-center rounded-full border border-line px-5 text-sm font-bold ${disabled}`}
      >
        {labels.gallery}
      </label>
      <input id={`${inputId}-photo`} type="file" accept="image/*" capture="environment" onChange={onPick} className="sr-only" />
      <input id={`${inputId}-video`} type="file" accept="video/*" capture="environment" onChange={onPick} className="sr-only" />
      <input id={inputId} type="file" accept="image/*,video/mp4,video/quicktime,video/webm" multiple onChange={onPick} className="sr-only" />
      <p className="text-sm text-muted">{labels.hint}</p>
      {pending && (
        <p className="flex items-center justify-between gap-2 rounded-2xl bg-secondary-soft px-4 py-2.5 text-sm font-bold text-secondary">
          <span>{soundLabels.pending.replace("{name}", soundName(soundByKey(pending)!, locale))}</span>
          <button type="button" onClick={clearPending} className="min-h-9 shrink-0 rounded-full px-2 text-muted underline-offset-4 hover:underline">
            {soundLabels.pendingClear}
          </button>
        </p>
      )}

      {published && (
        <p role="status" className="rounded-2xl bg-secondary-soft px-4 py-3 text-center font-extrabold text-secondary">
          {labels.published}
        </p>
      )}
      {open && shown.length > 0 && (
        <div role="dialog" aria-modal="true" aria-label={labels.composeTitle} className="fixed inset-0 z-[45] flex flex-col bg-background">
          <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-2">
            <h2 className="text-lg font-extrabold">{shown.length > 1 ? labels.composeMany.replace("{n}", String(shown.length)) : labels.composeTitle}</h2>
            <button type="button" onClick={close} aria-label={labels.close} className="flex size-11 items-center justify-center rounded-full text-2xl text-muted hover:bg-surface">
              ✕
            </button>
          </header>
          <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
            {/* The shots themselves, big — not file names. One fills the screen; several share it
                (two columns, three from five), and a tap picks the one the tools below work on. */}
            <ul className={shown.length === 1 ? "flex flex-col" : `grid gap-2 ${shown.length >= 5 ? "grid-cols-3" : "grid-cols-2"}`} aria-live="polite">
              {shown.map(({ it: item, i }) => {
                const one = shown.length === 1;
                const picked = !one && i === current;
                const removable = (item.status === "draft" || item.status === "error" || item.status === "long") && !publishing;
                return (
                  <li key={i} className="relative">
                    <button
                      type="button"
                      onClick={() => setSelected(i)}
                      disabled={one}
                      aria-pressed={one ? undefined : picked}
                      className={`relative flex w-full items-center justify-center overflow-hidden bg-black ${one ? "aspect-[4/5] max-h-[52vh] rounded-3xl" : "aspect-square rounded-2xl"} ${picked ? "ring-4 ring-accent ring-offset-2 ring-offset-background" : ""}`}
                    >
                      {item.preview ? (
                        // eslint-disable-next-line @next/next/no-img-element -- a local picture of the shot (blob: or a signed link)
                        <img src={item.preview} alt="" className={`size-full ${one ? "object-contain" : "object-cover"}`} style={{ filter: filterCss(item.filter) }} />
                      ) : (
                        <span aria-hidden="true" className="size-10 animate-spin rounded-full border-4 border-white/25 border-t-white" />
                      )}
                      {item.caption && (
                        // eslint-disable-next-line @next/next/no-img-element -- the writing on the shot, as saved
                        <img src={item.caption.url} alt={item.caption.text} className="pointer-events-none absolute left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ top: `${item.caption.y * 100}%`, width: `${item.caption.w * 100}%` }} />
                      )}
                      {(item.isVideo || (!one && soundByKey(item.soundKey))) && (
                        <span className="absolute start-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-xs font-bold text-white">
                          {item.isVideo ? "▶︎" : ""}
                          {!one && soundByKey(item.soundKey) ? "🎵" : ""}
                        </span>
                      )}
                      <span
                        className={`absolute rounded-full text-center font-bold ${one ? "inset-x-3 bottom-3 px-3 py-1.5 text-sm" : "inset-x-1.5 bottom-1.5 truncate px-2 py-1 text-[11px]"} ${item.status === "error" ? "bg-accent text-white" : item.status === "draft" ? "bg-secondary text-white dark:text-background" : "bg-black/65 text-white"}`}
                      >
                        {item.status === "preparing" && labels.preparing}
                        {item.status === "compressing" && (labels.compressing ?? labels.preparing).replace("{pct}", String(item.pct))}
                        {item.status === "trimming" && labels.trimming.replace("{s}", String(item.pct)).replaceAll("{max}", String(MAX_VIDEO_SECONDS))}
                        {item.status === "uploading" && labels.uploading.replace("{pct}", String(item.pct))}
                        {item.status === "checking" && labels.checkingShort}
                        {item.status === "draft" && labels.ready}
                        {item.status === "done" && labels.done}
                        {item.status === "error" && (labels.errors[(item.error ?? "failed") as keyof typeof labels.errors] ?? labels.errors.failed)}
                        {item.status === "long" && labels.longNotice}
                      </span>
                    </button>
                    {removable && (
                      <button
                        type="button"
                        onClick={() => remove(i)}
                        aria-label={labels.remove}
                        className="absolute end-2 top-2 flex size-9 items-center justify-center rounded-full bg-black/65 text-lg font-bold text-white shadow-md hover:bg-black/80"
                      >
                        ✕
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            {/* The same photo again, or one nearly the same (src/lib/dhash.ts): kindly, with where it is. */}
            {labels.twinHint &&
              items
                .filter((it) => it.status === "error" && (it.error === "duplicate" || it.error === "too_close") && it.twin)
                .slice(0, 1)
                .map((it) => (
                  <div key="twin" role="status" className="flex flex-col items-center gap-2 rounded-2xl bg-surface p-3 text-center text-sm font-bold">
                    <p>{(it.error === "duplicate" ? labels.twinHint!.duplicate : labels.twinHint!.too_close).replace("{title}", it.twin!.title)}</p>
                    <a href={`/m/${it.twin!.code}`} className="text-secondary underline underline-offset-4">
                      {labels.twinHint!.see}
                    </a>
                  </div>
                ))}
            {/* The person's own limit on this moment reached (src/server/angles.ts): said in full, with the
                way on — a tile has room for three words only (2026-11-09: «تجاوزت الحد» meant nothing). */}
            {labels.tooManyHint && items.some((it) => it.status === "error" && it.error === "too_many") && (
              <div role="status" className="flex flex-col items-center gap-2 rounded-2xl bg-surface p-3 text-center text-sm font-bold">
                <p>{labels.tooManyHint}</p>
                {labels.newMoment && (
                  <a href="/new" className="flex min-h-11 items-center justify-center rounded-full bg-accent px-5 font-extrabold text-white">
                    {labels.newMoment}
                  </a>
                )}
              </div>
            )}
            {/* The tools, once, for the shot picked (the only one, or the one tapped). */}
            {items[current]?.status === "long" && (
              <button type="button" onClick={() => sendFirstSeconds(current)} className="min-h-11 rounded-full bg-accent px-4 text-sm font-bold text-white">
                {labels.longAction}
              </button>
            )}
            {/* 🎵 Recorded music was heard on it: told why its sound is off, and offered one of Zawmo's. */}
            {items[current]?.status === "draft" && items[current].music && labels.musicNote && (
              <div role="status" className="flex flex-col gap-2 rounded-2xl bg-amber-100 p-3 text-sm leading-relaxed text-amber-950 dark:bg-amber-400/15 dark:text-amber-100">
                <p>{labels.musicNote}</p>
                {!items[current].soundKey && labels.musicPick && (
                  <button type="button" onClick={() => setPicking(current)} className="min-h-10 self-start rounded-full bg-amber-500 px-4 text-sm font-bold text-white">
                    {labels.musicPick}
                  </button>
                )}
              </div>
            )}
            {items[current]?.status === "draft" && items[current].angleId && (
              <div className="flex flex-wrap justify-center gap-2">
                {/* The sound, in sight: its name once chosen. */}
                <button type="button" onClick={() => setPicking(current)} className="min-h-11 max-w-48 truncate rounded-full bg-accent px-4 text-sm font-bold text-white shadow-sm">
                  {soundByKey(items[current].soundKey) ? `🎵 ${soundName(soundByKey(items[current].soundKey)!, locale)}` : soundLabels.add}
                </button>
                {captionLabels && (
                  <button type="button" onClick={() => setCaptioning(current)} className="min-h-11 rounded-full bg-surface px-4 text-sm font-bold text-secondary">
                    {captionLabels.add}
                    {items[current].caption ? " ✓" : ""}
                  </button>
                )}
                <button type="button" onClick={() => setEditing(current)} className="min-h-11 rounded-full bg-surface px-4 text-sm font-bold text-secondary">
                  {editLabels.open}
                </button>
                {items[current].video && (
                  <button type="button" onClick={() => setCovering(current)} className="min-h-11 rounded-full bg-surface px-4 text-sm font-bold text-secondary">
                    {editLabels.cover.open}
                  </button>
                )}
              </div>
            )}
            {/* «✍️ احكي عن صورتك», right here before «انشر» (his meaning, 2026-11-12: «بعد رفعها وقبل
                النشر»), open and empty — no request — and kept as soon as the finger leaves the box. */}
            {items[current]?.status === "draft" && items[current].angleId && (
              <div className="w-full max-w-md text-start">
                <ShotNote key={items[current].angleId} angleId={items[current].angleId!} labels={editLabels} fresh />
              </div>
            )}
            {/* Several shots: each its own sound (tap one, then «🎵»), or the sound chosen first on all. */}
            {shown.length > 1 && drafts.length > 0 && (
              <div className="flex flex-col items-center gap-2">
                {soundLabels.perShot && <p className="text-center text-xs font-bold text-muted">{soundLabels.perShot}</p>}
                {(() => {
                  const sound = soundByKey(batchSound);
                  const missing = drafts.filter(({ it }) => !it.soundKey);
                  if (!sound || !missing.length || !soundLabels.applyAll) return null;
                  return (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={async () => {
                        for (const { it, i } of missing) if (!(await saveSound(i, it.angleId!, sound.key, false))) break;
                      }}
                      className="min-h-10 rounded-full border-2 border-accent px-4 text-sm font-bold text-accent-ink disabled:opacity-60"
                    >
                      {soundLabels.applyAll.replace("{name}", soundName(sound, locale))}
                    </button>
                  );
                })()}
              </div>
            )}
            {(() => {
              // One suggestion at a time, for the first shot that has one.
              const i = items.findIndex((it) => it.status === "draft" && it.angleId && it.suggestion);
              if (i < 0)
                return items.some((it) => it.status === "draft" && it.looking) ? (
                  <p role="status" className="animate-pulse text-center text-xs font-bold text-muted">
                    {labels.join.looking}
                  </p>
                ) : null;
              const it = items[i];
              return (
                <JoinCard
                  angleId={it.angleId!}
                  suggestion={it.suggestion!}
                  locale={locale}
                  labels={labels.join}
                  onKeep={() => update(i, { suggestion: null })}
                  onJoined={(momentCode) => {
                    // Joining publishes it there; go there unless other shots still wait for «نشر».
                    update(i, { status: "done", suggestion: null });
                    setUploaded(true);
                    if (drafts.length <= 1) router.push(`/m/${momentCode}#angle-${it.angleId}`);
                  }}
                />
              );
            })()}

            {(() => {
              // 🔀 (his 2/12): a shot that clearly isn't this moment's topic — Zawmo's moment of it,
              // one at a time; moved there with a tap, and it goes up there at «نشر».
              const i = items.findIndex((it) => it.status === "draft" && it.angleId && it.better);
              const moved = items.filter((it) => it.status === "draft" && it.movedTo);
              if (i < 0 && !moved.length) return null;
              const it = i >= 0 ? items[i] : null;
              return (
                <div className="flex flex-col gap-2">
                  {moved.map((m) => (
                    <p key={m.angleId} role="status" className="rounded-2xl bg-surface p-3 text-sm font-bold">
                      ✅ رح تنزل بلحظة «{m.movedTo}» لما تكبس «نشر»
                    </p>
                  ))}
                  {it && (
                    <div className="flex flex-col gap-2 rounded-2xl bg-surface p-3 text-sm">
                      <p className="font-bold">
                        {it.better!.scene} هالصورة شكلها من موضوع تاني غير هاللحظة. مكانها الأحلى بلحظة «{it.better!.title}»، هناك الناس بتدوّر عليها 🌿
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            const target = it.better!;
                            const ok = await postJson(`/api/angles/${it.angleId}/move`, { code: target.code }).then(() => true, () => false);
                            update(i, ok ? { better: null, movedTo: target.title } : { better: null });
                          }}
                          className="min-h-11 flex-1 rounded-full bg-secondary px-4 font-bold text-white dark:text-background"
                        >
                          🔀 انقلها لهناك
                        </button>
                        <button type="button" onClick={() => update(i, { better: null })} className="min-h-11 rounded-full bg-background px-4 font-bold ring-1 ring-line">
                          خليها هون
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {!named && (
              <label className="flex flex-col gap-1.5 rounded-2xl bg-surface p-3 text-sm font-bold">
                {labels.nameLabel}
                <input
                  value={name}
                  maxLength={80}
                  placeholder={labels.namePlaceholder}
                  onChange={(e) => {
                    setTyped(true);
                    setName(e.target.value);
                  }}
                  aria-invalid={missingName && drafts.length > 0}
                  className="min-h-11 w-full rounded-full border border-line bg-background px-4 font-normal outline-none focus:border-accent"
                />
                <span className="text-xs font-normal text-muted">{name.trim() && !typed ? labels.nameSuggested : missingName && drafts.length > 0 ? labels.nameNeeded : " "}</span>
              </label>
            )}
            {placeLabels && drafts.length > 0 && (unplaced.length > 0 || place) && (
              <div className="flex flex-col gap-1.5 rounded-2xl bg-surface p-3 text-sm">
                <span className="font-bold">{placeLabels.ask}</span>
                {place ? (
                  <span className="font-semibold text-secondary">📍 {place.name} ✓</span>
                ) : (
                  <>
                    {placeGuess && placeLabels.guess ? <PlaceGuess guess={placeGuess} labels={placeLabels.guess} busy={placing} onYes={placeAll} /> : <span className="text-xs text-muted">{placeLabels.hint}</span>}
                    <PlaceField
                      textName="shotPlaceName"
                      idName="shotPlaceId"
                      placeholder={placeLabels.placeholder}
                      className="min-h-11 w-full rounded-full border border-line bg-background px-4 outline-none focus:border-accent"
                      here={placeLabels.here}
                      onPick={placeAll}
                    />
                  </>
                )}
                {placeFailed && (
                  <span role="alert" className="text-xs font-semibold text-accent-ink">
                    {placeLabels.failed}
                  </span>
                )}
              </div>
            )}
            {drafts.length > 0 && !busy && (
              <label className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-2">
                <span className="flex flex-col">
                  <span className="text-sm font-bold">🕐 {editLabels.stampSuggest}</span>
                  <span className="stamp mt-1 self-start text-[10px]">{stampText(new Date(drafts[0].it.stampAt!), locale)}</span>
                </span>
                <input type="checkbox" checked={stampAll} disabled={saving || publishing} onChange={(e) => setStampAll(e.target.checked)} className="size-5 accent-[var(--accent)]" />
              </label>
            )}
            <label htmlFor={inputId} className={`flex min-h-11 cursor-pointer items-center justify-center self-center rounded-full border border-line px-5 text-sm font-bold ${disabled}`}>
              {labels.addMore}
            </label>
          </div>
          {/* «نشر», always in sight at the bottom (like WhatsApp's send). */}
          <footer className="flex flex-col gap-1.5 border-t border-line bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {sortHref ? (
              <button
                type="button"
                onClick={() => router.push(sortHref)}
                disabled={busy || saving || drafts.length === 0}
                className="min-h-14 w-full rounded-full bg-accent px-6 text-lg font-extrabold text-white shadow-md transition-opacity disabled:opacity-50"
              >
                {busy ? labels.waitUpload : (labels.sortCta ?? labels.publish).replace("{n}", drafts.length > 1 ? `(${drafts.length})` : "")}
              </button>
            ) : (
            <button
              type="button"
              onClick={publishAll}
              disabled={preparing || publishing || saving || drafts.length + onTheWay.length === 0 || missingName}
              className="min-h-14 w-full rounded-full bg-accent px-6 text-lg font-extrabold text-white shadow-md transition-opacity disabled:opacity-50"
            >
              {publishing
                ? labels.publishing
                : preparing
                  ? labels.waitUpload
                  : labels.publish.replace("{n}", drafts.length + onTheWay.length > 1 ? `(${drafts.length + onTheWay.length})` : "")}
            </button>
            )}
            {publishFailed && (
              <p role="alert" className="text-sm font-semibold text-accent-ink">
                {labels.publishFailed}
              </p>
            )}
            {onTheWay.length > 0 && !publishing && !sortHref && <p className="text-center text-xs text-muted">{labels.publishEarlyHint}</p>}
          </footer>
          {leaving && (
            <div className="absolute inset-0 z-10 flex items-end justify-center bg-black/50 p-4" onClick={() => setLeaving(false)}>
              <div role="alertdialog" aria-label={labels.leaveTitle} onClick={(e) => e.stopPropagation()} className="flex w-full max-w-md flex-col gap-3 rounded-3xl bg-background p-5 shadow-xl">
                <h3 className="text-lg font-extrabold">{busy ? labels.waitUpload : labels.leaveTitle}</h3>
                <p className="text-sm leading-relaxed text-muted">{busy ? labels.leaveBusy : labels.leaveText}</p>
                {!busy && (
                  <button type="button" onClick={sortHref ? () => router.push(sortHref) : publishAll} disabled={publishing || saving || missingName} className="min-h-12 rounded-full bg-accent px-6 font-extrabold text-white disabled:opacity-50">
                    {(sortHref && labels.sortCta ? labels.sortCta : labels.publish).replace("{n}", drafts.length > 1 ? `(${drafts.length})` : "")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setLeaving(false);
                    if (!busy) setOpen(false);
                  }}
                  className="min-h-11 rounded-full border border-line px-6 font-bold"
                >
                  {busy ? labels.close : labels.leaveLater}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {queuedNote && items.some((it) => it.queued && it.status !== "done" && it.status !== "error" && it.status !== "removed") && (
        <div role="status" className="flex items-start gap-3 rounded-2xl border border-accent/30 bg-accent-soft p-4 text-sm font-bold leading-relaxed">
          <span aria-hidden="true" className="text-xl">{sending ? "📤" : "✅"}</span>
          <span className="flex flex-col gap-0.5">
            <span>{labels.queuedTitle}</span>
            <span className="font-semibold text-muted">{sending ? labels.queuedStay : labels.queuedLeave}</span>
          </span>
        </div>
      )}
      {soundError && (
        <p role="alert" className="text-sm font-semibold text-accent-ink">
          {soundLabels.failed}
        </p>
      )}
      {editing !== null && items[editing]?.angleId && (
        <ShotEditor
          imageUrl={items[editing].preview ?? null}
          locale={locale}
          labels={editLabels}
          initialFilter={items[editing].filter ?? null}
          initialStamp={items[editing].stamp ?? false}
          stampPreview={stampText(new Date(items[editing].stampAt!), locale)}
          soundName={soundByKey(items[editing].soundKey) ? soundName(soundByKey(items[editing].soundKey)!, locale) : null}
          busy={saving}
          onSave={(filter, stamp) => saveLook(editing, items[editing].angleId!, filter, stamp)}
          onSound={() => {
            setPicking(editing);
            setEditing(null);
          }}
          hasCaption={!!items[editing].caption}
          onCaption={
            captionLabels
              ? () => {
                  setCaptioning(editing);
                  setEditing(null);
                }
              : undefined
          }
          onClose={() => setEditing(null)}
        />
      )}
      {captioning !== null && captionLabels && items[captioning]?.angleId && (
        <CaptionEditor
          angleId={items[captioning].angleId!}
          imageUrl={items[captioning].preview ?? null}
          filter={filterCss(items[captioning].filter)}
          initial={items[captioning].caption ?? null}
          ideas={items[captioning].ideas}
          labels={captionLabels}
          onSaved={(caption) => {
            const at = captioning;
            setItems((list) => list.map((it, i) => (i === at ? { ...it, caption } : it)));
            setCaptioning(null);
            router.refresh();
          }}
          onClose={() => setCaptioning(null)}
        />
      )}
      {covering !== null && items[covering]?.angleId && items[covering].video && (
        <CoverPicker
          angleId={items[covering].angleId!}
          videoUrl={items[covering].video!}
          labels={editLabels.cover}
          onSaved={(preview) => {
            const at = covering;
            setItems((list) => list.map((it, i) => (i === at ? { ...it, preview } : it)));
            setCovering(null);
            router.refresh();
          }}
          onClose={() => setCovering(null)}
        />
      )}
      {choosingFirst && (
        <SoundPicker
          locale={locale}
          labels={soundLabels}
          initialKey={null}
          onSave={(key) => {
            setChoosingFirst(false);
            if (!key) return clearPending();
            setPending(key);
            try {
              localStorage.setItem(PENDING_SOUND, key);
            } catch {}
          }}
          onClose={() => setChoosingFirst(false)}
        />
      )}
      {picking !== null && items[picking]?.angleId && (
        <SoundPicker
          locale={locale}
          labels={soundLabels}
          initialKey={items[picking].soundKey ?? null}
          initialMute={items[picking].muteOriginal}
          initialLyrics={items[picking].lyrics}
          lyricsToggle
          isVideo={items[picking].isVideo}
          busy={saving}
          onSave={(key, mute, lyrics) => saveSound(picking, items[picking].angleId!, key, mute, lyrics)}
          onClose={() => setPicking(null)}
        />
      )}
      {uploaded && !busy && afterUpload}
    </div>
  );
}
