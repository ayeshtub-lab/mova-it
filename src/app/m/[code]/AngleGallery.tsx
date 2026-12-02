"use client";

import { askSignIn } from "@/app/SignInSheet";
import { plain } from "@/lib/clip";
import { isStatusPilot } from "@/lib/status-pilot";
import { ShareSheet } from "@/app/ShareSheet";
import { download, progressText, shareFile } from "@/lib/share-file";
import Link from "next/link";
import { VerifiedBadge } from "@/app/VerifiedBadge";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AutoVideo } from "@/app/AutoVideo";
import { LocalTime } from "@/app/LocalTime";
import type { MomentDetailsLabels } from "@/app/MomentDetails";
import { ShotEditor, type ShotEditorLabels } from "@/app/ShotEditor";
import { StreamVideo } from "@/app/StreamVideo";
import { CaptionEditor, CaptionOverlay, type CaptionLabels } from "@/app/CaptionEditor";
import { LyricsLine } from "@/app/LyricsLine";
import { tagged } from "@/lib/source";
import { track } from "@/lib/funnel";
import type { CaptionView } from "@/lib/caption";
import { SoundPicker, type SoundLabels } from "@/app/SoundPicker";
import { filterCss, stampText } from "@/lib/filters";
import { StampText } from "@/app/StampText";
import { isQuran, soundByKey, soundFile, soundName } from "@/lib/sounds";
import { weatherLine } from "@/lib/weather";
import { useFreshLikes } from "@/lib/fresh-likes";
import { ReportSheet, type ReportLabels } from "./ReportSheet";
import { MoveSheet } from "./MoveSheet";
import type { NextMoment } from "@/server/next-moments";

type Likes = { count: number; liked: boolean };

type CommentView = { id: string; body: string; createdAt: string; authorName: string; authorVerified?: boolean; authorAvatar?: string | null; parentId: string | null; likes: number; liked: boolean; mine: boolean; canDelete: boolean };

export type GalleryAngle = {
  id: string;
  mediaType: "PHOTO" | "VIDEO";
  presence: "THERE" | "REMOTE";
  soundKey: string | null;
  muteOriginal: boolean;
  lyrics: boolean; // «📝» its sound's words on it
  // «📖 سور من القرآن»: its recitation's own name («البقرة ٢٥٤ · العفاسي») — heard once, like the library's verses.
  recitation?: string | null;
  filter: string | null;
  stamp: boolean;
  takenAt: string;
  stampAt: string; // when it was shared: the retro stamp's date and time
  contributorName: string;
  aiText?: string | null; // the line written for the shot (image alt text)
  note?: string | null; // «📝 حكايات الصور»: its owner's own words
  aiTitle?: string | null; // its own name («فنجان قهوة بين الأشجار»), on it in the viewer
  contributorVerified?: boolean;
  contributorAvatar: string | null;
  profileId: string | null;
  following: boolean;
  saved: boolean;
  capturedAt: string | null;
  mediaUrl: string | null;
  thumbUrl: string | null;
  hlsUrl?: string | null; // videos: Cloudflare Stream's adaptive stream, once ready
  gridUrl: string | null; // small copy for the grid
  place: { slug: string; name: string } | null; // where it was taken
  placeVerified: boolean; // the place came from the (recent) photo itself
  weather?: string | null; // the weather it was taken in (src/lib/weather.ts), when known
  weatherTemp?: number | null;
  likes: Likes;
  commentCount: number;
  canDelete: boolean;
  canMove?: boolean; // 🔀 Zawmo's accounts (src/server/move-shot.ts)
  isMine: boolean;
  repost: boolean; // clearly someone else's (src/server/screening.ts): kept from everyone else
  views: number;
  isNew: boolean; // first 24 hours
  picked?: boolean; // «⭐ اختيار زاومو»
  caption: CaptionView | null; // writing on the shot
};

type Labels = {
  verified: { badge: string; team: string; official: string };
  pick: { pick: string; unpick: string; badge: string; done: string };
  placeVerified: string;
  open: string;
  close: string;
  prev: string;
  next: string;
  counter: string;
  swipeHint: string;
  label: string;
  seenBy: string;
  thereTag: string;
  remoteTag: string;
  reactions: { like: string; unlike: string; joinToReact: string };
  save: string;
  unsave: string;
  saved: string;
  addAngle: string; // «＋ ضيف زاويتك» on the shot itself
  addShort: string;
  share: string;
  copied: string;
  shareText: string;
  profile: string;
  follow: string;
  views: string;
  play: string;
  pause: string;
  actionFailed: string;
  isNew: string;
  edit: ShotEditorLabels & { open: string; failed: string };
  branded: { make: string; working: string; share: string; failed: string; photoWorking: string; waitLabel: string; progress: string; ready: string; readySheet: string };
  repost: { note: string; ask: string; asked: string };
  storyMore: string; // «… المزيد» under a shot's 2-line story
  caption: CaptionLabels;
  sounds: SoundLabels & { add: string; failed: string; mute: string; unmute: string; openSound: string };
  similar: { find: string; scanning: string; title: string; empty: string; close: string };
  delete: string;
  confirmDelete: string;
  deleteFailed: string;
  reportAngle: string;
  reportComment: string;
  report: ReportLabels;
  comments: {
    open: string;
    title: string;
    empty: string;
    loading: string;
    placeholder: string;
    send: string;
    failed: string;
    tooMany: string;
    delete: string;
    joinToComment: string;
    reply: string;
    replyingTo: string;
    cancelReply: string;
    like: string;
  };
};

// Moving between moments, as on TikTok (2026-10-26): the shot goes on from where the finger let
// go, easing out — not quick and sharp; the next moment comes up with the same curve and timing.
const SLIDE_MS = 450;
const SLIDE = `transform ${SLIDE_MS}ms cubic-bezier(.22,.61,.36,1)`;
const HEART = "M12 20.5s-7.6-4.6-9.5-9.3C1.2 7.8 3.3 4.5 6.7 4.5c2.1 0 3.6 1.2 5.3 3.1 1.7-1.9 3.2-3.1 5.3-3.1 3.4 0 5.5 3.3 4.2 6.7-1.9 4.7-9.5 9.3-9.5 9.3z";

function timeAgo(iso: string, locale: string) {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const minutes = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  if (Math.abs(minutes) < 60) return rtf.format(Math.min(minutes, -1), "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return rtf.format(hours, "hour");
  return rtf.format(Math.round(hours / 24), "day");
}

const compact = (n: number, locale: string) => (n ? new Intl.NumberFormat(locale, { notation: "compact" }).format(n) : "");

// «⬇️ اللحظة الجاية»: a public moment's angles for a viewer already open (the next moment, carried
// on to inside it — src/app/api/moments/[code]/viewer). Null when it can't be had.
type Chain = { code: string; title: string; url: string; angles: GalleryAngle[]; next: NextMoment[] };
// The next moment's first picture, fetched ahead so its viewer opens on it, not on black — only once
// a finger starts taking the viewer there (or «⬇️» is tapped), so no bytes for those who never go.
const warm = (a?: GalleryAngle) => {
  const src = a?.mediaType === "VIDEO" ? a.thumbUrl : a?.mediaUrl;
  if (!src) return Promise.resolve();
  const img = new Image();
  img.src = src;
  return img.decode().catch(() => {});
};
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const fetchChain = (code: string) =>
  fetch(`/api/moments/${code}/viewer`)
    .then((r) => (r.ok ? (r.json() as Promise<Chain>) : null))
    .then((c) => (c && c.angles.length ? c : null))
    .catch(() => null);

// The grid of a moment's angles, plus a full-screen viewer that swipes sideways
// between angles of the same moment — the horizontal half of Zawmo's two-way feed.
// Swiping is native scroll-snap, so it follows the finger on phones with no library.
// TikTok-style: a rail on the right (the contributor, ❤️, comments, save, share),
// double-tap to like, tap a video to pause.
export function AngleGallery({
  angles,
  locale,
  labels,
  canReact,
  canPick = false,
  admin = false,
  viewerId,
  share,
  momentEdit,
  altBase = "",
  story = false,
  noAdd = false,
  continueTo,
  cardLabel,
  statusLabel,
  saveLabel,
  autoOpen = false,
  arrived = false,
  onShown,
  onLeave,
  onBack,
}: {
  angles: GalleryAngle[];
  story?: boolean; // «مع الوقت»: each shot shows its day
  noAdd?: boolean; // a maker's «🏪» moment seen by someone else: no «＋ ضيف زاويتك»
  locale: string;
  labels: Labels;
  canReact: boolean;
  canPick?: boolean; // an official account: may mark «⭐ اختيار زاومو»
  // A Zawmo admin: their report on a shot hides it at once (src/server/moderation.ts reportContent).
  admin?: boolean;
  viewerId: string | null;
  share: { url: string; title: string };
  // The moment's creator edits its title and description from «تعديل» too.
  momentEdit?: { code: string; title: string; description: string | null; labels: MomentDetailsLabels };
  altBase?: string; // «روااااق — بيت لحم»: each grid picture's alt is this and whose shot it is
  // «⬇️ اللحظة الجاية»: the public moments the viewer carries on to (src/server/next-moments.ts).
  continueTo?: { code: string; next: NextMoment[]; labels: { next: string; done: string; hint: string; back: string } };
  // «💌 اعملها بطاقة» on the rail (2026-10-23): given for a public moment only (a card is of a public shot).
  cardLabel?: string;
  // «📲 اعملها حالة» on the rail (2026-11-23 pilot, src/lib/status-pilot.ts).
  statusLabel?: string;
  // «⬇️ نزّلها» on the rail (2026-11-08): a public moment's photo saved as its marked copy.
  saveLabel?: string;
  // The next moment carried on to inside the viewer: it opens at once on its first angle, and
  // closing it leaves for that moment's page.
  autoOpen?: boolean;
  arrived?: boolean; // (chained) its first picture came up with the finger already: opens in place
  onShown?: () => void; // (chained) its viewer is on screen: the one under it may close now
  onLeave?: () => void;
  // «⬆️ اللحظة اللي قبل»: back to the moment this one was carried on from, on the angle left there.
  onBack?: () => void;
}) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  // «📝 حكايات الصور»: the shot whose story is open in full (2 lines otherwise).
  const [openStory, setOpenStory] = useState<string | null>(null);
  // Bumped on every opening, so effects run even when it reopens on the same slide.
  const [opened, setOpened] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const [reportTarget, setReportTarget] = useState<{ angleId: string } | { commentId: string } | null>(null);
  const [likes, setLikes] = useState(() => new Map(angles.map((a) => [a.id, a.likes])));
  // Shown from an old copy (back button…)? The hearts as they are now.
  useFreshLikes(angles.map((a) => a.id).slice(0, 100), (fresh) => setLikes((m) => {
    const next = new Map(m);
    for (const [id, l] of fresh) next.set(id, l);
    return next;
  }));
  const [saved, setSaved] = useState(() => new Set(angles.filter((a) => a.saved).map((a) => a.id)));
  const [picks, setPicks] = useState(() => new Set(angles.filter((a) => a.picked).map((a) => a.id)));
  const [following, setFollowing] = useState(() => new Set(angles.filter((a) => a.following && a.profileId).map((a) => a.profileId!)));
  const [commentCounts, setCommentCounts] = useState(() => new Map(angles.map((a) => [a.id, a.commentCount])));
  const [paused, setPaused] = useState(() => new Set<string>());
  const [burst, setBurst] = useState<{ id: string; x: number; y: number; key: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  // Falling hearts with the names of people who liked it, when the owner opens their own
  // shot (once per opening). Positions are picked when the names arrive, not in render.
  type Drop = { name: string; left: number; delay: number; fall: number; sway: number };
  const [rain, setRain] = useState<{ angleId: string; key: number; drops: Drop[] } | null>(null);
  const rained = useRef(new Set<string>());
  // Library sounds: per angle (the contributor may change it here), one shared player,
  // and a mute switch remembered on this device.
  const [sounds, setSounds] = useState(() => new Map(angles.map((a) => [a.id, { key: a.soundKey, mute: a.muteOriginal, lyrics: a.lyrics }])));
  const [muted, setMuted] = useState(false);
  const [soundFor, setSoundFor] = useState<string | null>(null);
  // The look (filter, date stamp): the owner can change it from the viewer.
  const [looks, setLooks] = useState(() => new Map(angles.map((a) => [a.id, { filter: a.filter, stamp: a.stamp }])));
  const lookOf = (id: string) => looks.get(id) ?? { filter: byIdLook(id)?.filter ?? null, stamp: byIdLook(id)?.stamp ?? false };
  const byIdLook = (id: string) => angles.find((x) => x.id === id);
  const [editFor, setEditFor] = useState<string | null>(null);
  const [savingSound, setSavingSound] = useState(false);
  const player = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the browser after hydration
      setMuted(localStorage.getItem("zawmo:muted") === "1");
    } catch {}
  }, []);
  // Leaving without the close button (the phone's back button, a link on the rail, going
  // to another app) must not leave the sound playing: stop everything on the way out.
  useEffect(() => {
    const track = trackRef.current;
    const stop = () => {
      player.current?.pause();
      track?.querySelectorAll("video").forEach((v) => v.pause());
    };
    const onHide = () => document.hidden && stop();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", stop);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, []);
  // Angles that arrive later (a new upload refreshes the page) are not in the state maps
  // yet: fall back to what the server sent for them.
  const byId = new Map(angles.map((a) => [a.id, a]));
  const likesOf = (id: string): Likes => likes.get(id) ?? byId.get(id)?.likes ?? { count: 0, liked: false };
  const soundOf = (id: string) => sounds.get(id) ?? { key: byId.get(id)?.soundKey ?? null, mute: byId.get(id)?.muteOriginal ?? false, lyrics: byId.get(id)?.lyrics ?? true };
  // The name shown for a shot's sound: its recitation's own, while it is the one on it.
  const recitationOf = (id: string, key: string | null | undefined) => (key && byId.get(id)?.soundKey === key ? (byId.get(id)?.recitation ?? null) : null);
  const soundLabel = (id: string) => {
    const key = soundOf(id)?.key;
    const sound = soundByKey(key);
    return sound ? (recitationOf(id, key) ?? soundName(sound, locale)) : "";
  };
  // Writing on shots: as the server sent it, or as its owner just changed it here.
  const [captions, setCaptions] = useState(() => new Map<string, CaptionView | null>());
  const [captionFor, setCaptionFor] = useState<string | null>(null);
  const captionOf = (id: string) => (captions.has(id) ? captions.get(id)! : (byId.get(id)?.caption ?? null));
  // Places the owner removed in this visit.
  const [placeRemoved, setPlaceRemoved] = useState(() => new Set<string>());
  const placeOf = (id: string) => (placeRemoved.has(id) ? null : (byId.get(id)?.place ?? null));

  const slides = () => Array.from(trackRef.current?.children ?? []) as HTMLElement[];
  const goTo = (index: number, smooth = true) =>
    slides()[index]?.scrollIntoView({ behavior: smooth ? "smooth" : "instant", inline: "center", block: "nearest" });

  function open(index: number) {
    setCurrent(index);
    setOpened((n) => n + 1);
    dialogRef.current?.showModal();
    // (two frames: painted, not just opened)
    if (onShown) requestAnimationFrame(() => requestAnimationFrame(onShown));
    // Focus the close button, not the first control (the hidden video play/pause one).
    dialogRef.current?.querySelector<HTMLElement>("[data-close]")?.focus();
    requestAnimationFrame(() => goTo(index, false));
  }

  // «⬇️ اللحظة الجاية» (his idea, 2026-10-16): sideways = this moment's angles; down = the next
  // public moment, opened on its first shot — so nobody reaches the end and has to go back.
  // Moments already passed in this visit are skipped. A first-time hint says how it works.
  // First, the first time a moment with several angles opens (his idea, 2026-10-23): «⬅️ اسحب يمين
  // ويسار ➡️» — sideways before down — until the first swipe, or a few seconds; the down hint after.
  const [sideHint, setSideHint] = useState(false);
  const sideFirst = useRef(false);
  useEffect(() => {
    if (!opened || angles.length < 2) return;
    try {
      sideFirst.current = !localStorage.getItem("zawmo:hint-side");
      if (sideFirst.current) localStorage.setItem("zawmo:hint-side", "1");
    } catch {}
    if (!sideFirst.current) return;
    const on = setTimeout(() => setSideHint(true), 0);
    const off = setTimeout(() => setSideHint(false), 4500);
    return () => {
      clearTimeout(on);
      clearTimeout(off);
    };
  }, [opened, angles.length]);
  const firstAngle = useRef<number | null>(null);
  useEffect(() => {
    if (!sideHint) return;
    if (firstAngle.current === null) firstAngle.current = current;
    else if (current !== firstAngle.current) {
      const t = setTimeout(() => setSideHint(false), 0);
      return () => clearTimeout(t);
    }
  }, [current, sideHint]);
  const [upcoming, setUpcoming] = useState<NextMoment | null>(null);
  const [hint, setHint] = useState(false);
  const touch = useRef<{ x: number; y: number; at: number; axis: "x" | "y" | null } | null>(null);
  const dragFrame = useRef(0);
  // The next moment, under this one: it comes up with the finger, as on TikTok (2026-11-12).
  const peekRef = useRef<HTMLDivElement>(null);
  const wheelAt = useRef(0);
  useEffect(() => {
    if (!opened || !continueTo?.next.length) return;
    let passed: string[] = [];
    try {
      passed = JSON.parse(sessionStorage.getItem("zawmo:passed") ?? "[]");
    } catch {}
    const pick = continueTo.next.find((m) => m.code !== continueTo.code && !passed.includes(m.code)) ?? continueTo.next[0];
    let first = false;
    try {
      first = !localStorage.getItem("zawmo:hint-down");
      if (first) localStorage.setItem("zawmo:hint-down", "1");
    } catch {}
    // (after the sideways hint, when that one shows first)
    const wait = sideFirst.current ? 4500 : 0;
    const t = setTimeout(() => setUpcoming(pick), 0);
    const on = first ? setTimeout(() => setHint(true), wait) : undefined;
    const off = first ? setTimeout(() => setHint(false), wait + 3500) : undefined;
    return () => {
      clearTimeout(t);
      if (on) clearTimeout(on);
      if (off) clearTimeout(off);
    };
  }, [opened, continueTo]);
  // A sheet or a panel is open over the viewer: a swipe belongs to it.
  const busyOver = () => !!(sheetFor || soundFor || editFor || captionFor || shareFor || reportTarget);
  // The next moment's angles are fetched as soon as it is known (src/app/api/moments/[code]/viewer),
  // so going down shows its first shot at once, inside this same viewer — no page in between.
  const prefetched = useRef<{ code: string; data: Promise<Chain | null> } | null>(null);
  const [chain, setChain] = useState<Chain | null>(null);
  const handingOver = useRef(false);
  const leaving = useRef(false);
  const [going, setGoing] = useState(false);
  // Coming back from the next moment: this viewer comes down from above, not up from below.
  const [enter, setEnter] = useState<"up" | "down">("up");
  // The chained viewer opens in place (no slide of its own): its picture already came up as the peek.
  const [slid, setSlid] = useState(false);
  const shownRef = useRef<() => void>(() => {});
  // The peek gets its picture only now — the small copy straight from storage — and the full one
  // is fetched behind it: nothing at all for a viewer nobody takes further down.
  const warmNext = () => {
    const img = peekRef.current?.querySelector("img");
    if (!img || img.dataset.on) return;
    img.dataset.on = "1";
    void prefetched.current?.data.then((c) => {
      const first = c?.angles[0];
      img.src = first?.gridUrl ?? first?.thumbUrl ?? upcoming?.cover ?? "";
      return warm(first);
    });
  };
  useEffect(() => {
    if (upcoming && prefetched.current?.code !== upcoming.code) prefetched.current = { code: upcoming.code, data: fetchChain(upcoming.code) };
  }, [upcoming]);
  async function goNext() {
    if (!upcoming || !continueTo || leaving.current) return;
    leaving.current = true;
    setGoing(true);
    setEnter("up"); // (next time this viewer opens, it comes up as usual)
    try {
      const passed: string[] = JSON.parse(sessionStorage.getItem("zawmo:passed") ?? "[]");
      sessionStorage.setItem("zawmo:passed", JSON.stringify([...passed.filter((c) => c !== continueTo.code), continueTo.code].slice(-40)));
    } catch {}
    // Like a feed: this moment goes on up and away, and the next one comes up under it from where
    // the finger let go — both together, the same curve — while its shots are fetched (usually
    // already are). Its own viewer then opens in place over the peek, and this one closes.
    const track = trackRef.current;
    const peek = peekRef.current;
    warmNext();
    for (const el of [track, peek]) if (el) el.style.transition = SLIDE;
    if (track) track.style.transform = "translateY(-100%)";
    if (peek) peek.style.transform = "translateY(0)";
    const ready = prefetched.current?.code === upcoming.code ? prefetched.current.data : fetchChain(upcoming.code);
    const [next] = await Promise.all([Promise.race([ready, new Promise<null>((r) => setTimeout(() => r(null), 6000))]), wait(SLIDE_MS)]);
    if (!next) {
      // Couldn't fetch it: its page, opened on its first shot (a full load).
      setGoing(false);
      dialogRef.current?.close();
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/m/${upcoming.code}#angle-${upcoming.firstAngleId}`);
      return;
    }
    // Its first picture in hand (or a second at most), so its viewer opens on it, not on black.
    await Promise.race([warm(next.angles[0]), wait(1000)]);
    history.replaceState(null, "", `/m/${next.code}`);
    setSlid(!!peek);
    // This viewer closes only once the next one is really on screen (2026-11-12: a fixed wait let the
    // moment page show through for a second on a slow phone), or after a few seconds whatever happens.
    let fallback = 0;
    const handOver = () => {
      if (!leaving.current) return;
      clearTimeout(fallback);
      handingOver.current = true;
      dialogRef.current?.close();
      for (const el of [track, peek]) {
        if (!el) continue;
        el.style.transition = "";
        el.style.transform = "";
        el.style.willChange = "";
      }
      setGoing(false);
      leaving.current = false;
    };
    shownRef.current = handOver;
    fallback = window.setTimeout(handOver, 4000);
    setChain(next);
  }

  // ⬆️ back to the moment before: it comes down over this one, then this one closes (as going
  // down, the other way round).
  function goBack() {
    if (!onBack || leaving.current) return;
    leaving.current = true;
    const track = trackRef.current;
    if (track) {
      track.style.transition = SLIDE;
      track.style.transform = "translateY(100%)";
    }
    onBack();
    setTimeout(() => {
      handingOver.current = true;
      dialogRef.current?.close();
    }, SLIDE_MS + 60);
  }
  // (the parent's side: reopen on the angle it was left on, then let the next moment go)
  function comeBack() {
    setEnter("down");
    openRef.current(current);
    if (continueTo) history.replaceState(null, "", `/m/${continueTo.code}`);
    setTimeout(() => setChain(null), SLIDE_MS + 90);
  }

  // The angle wheel above the grid opens the viewer through a window event, so the
  // two components stay independent. A shared link (…#angle-ID) opens it on arrival.
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  });
  useEffect(() => {
    const onOpen = (event: Event) => {
      const index = angles.findIndex((a) => a.id === (event as CustomEvent<string>).detail);
      if (index >= 0) openRef.current(index);
    };
    window.addEventListener("zawmo:open-angle", onOpen);
    const fromLink = angles.findIndex((a) => window.location.hash === `#angle-${a.id}`);
    if (fromLink >= 0) openRef.current(fromLink);
    return () => window.removeEventListener("zawmo:open-angle", onOpen);
  }, [angles]);

  // A chained viewer (the next moment, carried on to) opens by itself on its first angle.
  useEffect(() => {
    if (!autoOpen) return;
    const t = setTimeout(() => openRef.current(0), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it is mounted
  }, []);

  // Track which slide is on screen, and pause any video that scrolled away.
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const index = slides().indexOf(entry.target as HTMLElement);
          if (entry.isIntersecting) setCurrent(index);
          else entry.target.querySelector("video")?.pause();
        }
      },
      { root: track, threshold: 0.6 },
    );
    slides().forEach((s) => observer.observe(s));
    return () => observer.disconnect();
  }, [angles.length]);

  // Videos play by themselves when they come on screen, like a feed; the angle's sound
  // plays with it (looped), and a video's own sound goes softer — or silent — under it.
  useEffect(() => {
    if (!dialogRef.current?.open) return;
    const angle = angles[current];
    const s = angle ? (sounds.get(angle.id) ?? { key: angle.soundKey, mute: angle.muteOriginal, lyrics: angle.lyrics }) : null;
    const video = slides()[current]?.querySelector("video");
    if (video) {
      video.muted = muted || !!s?.mute;
      video.volume = s?.key ? 0.35 : 1;
      video.play().catch(() => {});
    }
    if (!player.current) {
      player.current = new Audio();
      player.current.loop = true;
    }
    const audio = player.current;
    if (!s?.key) return void audio.pause();
    // Muted, the sound plays on silently, so its words («📝») stay in time.
    audio.muted = muted;
    const src = soundFile(s.key);
    audio.loop = !isQuran(soundByKey(s.key)) && !(angle?.recitation && angle.soundKey === s.key); // a verse is heard once
    if (!audio.src.endsWith(src)) audio.src = src;
    audio.play().catch(() => {});
  }, [current, opened, sounds, muted, angles]);

  useEffect(() => {
    const angle = angles[current];
    if (!dialogRef.current?.open || !angle?.isMine || !(likes.get(angle.id)?.count ?? angle.likes.count)) return;
    const once = `${opened}:${angle.id}`;
    const seen = rained.current;
    if (seen.has(once)) return;
    seen.add(once);
    let cancelled = false;
    let shown = false;
    fetch(`/api/angles/${angle.id}/likers`)
      .then((r) => (r.ok ? r.json() : { names: [] }))
      .then(({ names }: { names: string[] }) => {
        if (cancelled || !names.length) return;
        shown = true;
        const drops = names.map((name, i) => ({
          name,
          left: 12 + ((i * 37 + Math.random() * 20) % 70),
          delay: i * 0.45 + Math.random() * 0.3,
          fall: 3.6 + Math.random() * 1.6,
          sway: (Math.random() - 0.5) * 60,
        }));
        setRain({ angleId: angle.id, key: Date.now(), drops });
        const last = Math.max(...drops.map((d) => d.delay + d.fall));
        setTimeout(() => setRain((r) => (r?.angleId === angle.id ? null : r)), (last + 0.3) * 1000);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      // Interrupted before the hearts showed (a re-render, or React checking effects in
      // development): let the next run try again.
      if (!shown) seen.delete(once);
    };
  }, [current, opened, angles, likes]);

  async function saveLook(angleId: string, filter: string | null, stamp: boolean) {
    setSavingSound(true);
    const res = await fetch(`/api/angles/${angleId}/look`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ filter, stamp }) }).catch(() => null);
    setSavingSound(false);
    if (!res?.ok) return flash(labels.edit.failed);
    setLooks((m) => new Map(m).set(angleId, { filter, stamp }));
    setEditFor(null);
  }

  async function removePlace(angleId: string) {
    setSavingSound(true);
    const res = await fetch(`/api/angles/${angleId}/place`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ placeId: null }) }).catch(() => null);
    setSavingSound(false);
    if (!res?.ok) return flash(labels.edit.failed);
    setPlaceRemoved((s) => new Set(s).add(angleId));
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    try {
      localStorage.setItem("zawmo:muted", next ? "1" : "0");
    } catch {}
  }

  async function saveSound(angleId: string, key: string | null, mute: boolean, lyrics: boolean) {
    setSavingSound(true);
    const res = await fetch(`/api/angles/${angleId}/sound`,{ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ soundKey: key, muteOriginal: mute, lyrics }) }).catch(() => null);
    setSavingSound(false);
    if (!res?.ok) return flash(labels.sounds.failed);
    const saved = (await res.json()) as { soundKey: string | null; muteOriginal: boolean; lyrics: boolean };
    setSounds((m) => new Map(m).set(angleId, { key: saved.soundKey, mute: saved.muteOriginal, lyrics: saved.lyrics }));
    setSoundFor(null);
    // A photo's shared copy carries its sound: the one fetched before is out of date.
    const shot = byId.get(angleId);
    if (shot?.mediaType === "PHOTO" && marked?.id === angleId) loadMarked(shot);
  }

  // «من تصويري، راجعوها»: an admin looks at the shot again (src/server/moderation.ts).
  const [reviewAsked, setReviewAsked] = useState<Set<string>>(() => new Set());
  async function askReview(angleId: string) {
    const res = await fetch(`/api/angles/${angleId}/repost-review`, { method: "POST" }).catch(() => null);
    if (!res?.ok) return flash(labels.edit.failed);
    setReviewAsked((s) => new Set(s).add(angleId));
  }

  function flash(text: string) {
    setToast(text);
    setTimeout(() => setToast((t) => (t === text ? null : t)), 1800);
  }

  // "Seen by": note each angle shown full screen (not your own), sent in small
  // batches so swiping through many angles costs only a few requests.
  const seenQueue = useRef(new Set<string>());
  const seenSent = useRef(new Set<string>());
  useEffect(() => {
    const angle = angles[current];
    if (canReact && angle && !angle.isMine && dialogRef.current?.open && !seenSent.current.has(angle.id)) seenQueue.current.add(angle.id);
    if (!seenQueue.current.size) return;
    const timer = setTimeout(() => {
      const ids = [...seenQueue.current];
      seenQueue.current.clear();
      if (!ids.length) return;
      ids.forEach((id) => seenSent.current.add(id));
      fetch("/api/angles/views", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) }).catch(() => {});
    }, 1500);
    return () => clearTimeout(timer);
  }, [current, opened, angles, canReact]);

  // ── Likes ────────────────────────────────────────────────────────────────
  // Quick taps on a slow connection: requests for one angle are sent one after another
  // (so the server applies them in tap order), and only the answer to the latest tap
  // may overwrite what is on screen.
  const latestTap = useRef(new Map<string, number>());
  const queue = useRef(new Map<string, Promise<unknown>>());

  // Optimistic: show the change at once, then settle on what the server counted.
  async function setLiked(angleId: string, liked: boolean) {
    const before = likesOf(angleId);
    if (before.liked === liked) return;
    setLikes((m) => new Map(m).set(angleId, { liked, count: before.count + (liked ? 1 : -1) }));

    const tap = (latestTap.current.get(angleId) ?? 0) + 1;
    latestTap.current.set(angleId, tap);
    const send = async () => {
      const res = await fetch(`/api/angles/${angleId}/reaction`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ liked }),
      }).catch(() => null);
      // A visitor's free hearts are used up (src/server/quiet-guest.ts): their name, or Google.
      if (res?.status === 403) askSignIn("like");
      const settled: Likes = res?.ok ? await res.json() : before;
      if (latestTap.current.get(angleId) === tap) setLikes((m) => new Map(m).set(angleId, settled));
    };
    const run = (queue.current.get(angleId) ?? Promise.resolve()).then(send);
    queue.current.set(angleId, run);
    await run;
  }

  // One tap on a video pauses/plays it; two quick taps like the angle (never unlike)
  // with a heart where the finger was. `touch-action: manipulation` stops the zoom.
  const lastTap = useRef({ id: "", at: 0 });
  const singleTap = useRef<ReturnType<typeof setTimeout>>(undefined);
  // ── «📸 لقطات بتشبهها»: the picture is scanned (a second at least, so it is seen), then the
  // public shots that look like it open in a sheet. ──
  const [scanning, setScanning] = useState<string | null>(null);
  const [similar, setSimilar] = useState<{ angleId: string; shots: { id: string; momentCode: string; title: string; video: boolean; coverUrl: string | null }[] } | null>(null);
  async function findSimilar(a: GalleryAngle) {
    if (scanning) return;
    setScanning(a.id);
    // The search, and the scan shown for 1.3 s at least.
    const [body] = await Promise.all([
      fetch(`/api/angles/${a.id}/similar`)
        .then((r) => r.json())
        .catch(() => null) as Promise<{ shots?: NonNullable<typeof similar>["shots"] } | null>,
      new Promise((r) => setTimeout(r, 1300)),
    ]);
    setScanning(null);
    setSimilar({ angleId: a.id, shots: body?.shots ?? [] });
  }

  function onMediaTap(event: React.MouseEvent<HTMLElement>, a: GalleryAngle) {
    const now = event.timeStamp;
    const area = event.currentTarget; // React clears currentTarget once the handler returns
    if (lastTap.current.id === a.id && now - lastTap.current.at < 300) {
      clearTimeout(singleTap.current);
      lastTap.current = { id: "", at: 0 };
      const box = area.getBoundingClientRect();
      setBurst({ id: a.id, x: event.clientX - box.left, y: event.clientY - box.top, key: now });
      setLiked(a.id, true);
      return;
    }
    lastTap.current = { id: a.id, at: now };
    // One tap: a video pauses; a photo — nothing (2026-10-16: a tap scanning for look-alikes
    // happened by mistake all the time; «📸 لقطات بتشبهها» is the 🔍 on the side). Two: ❤️.
    if (a.mediaType === "VIDEO") singleTap.current = setTimeout(() => togglePlay(area.parentElement!), 260);
  }

  function togglePlay(figure: HTMLElement) {
    const video = figure.querySelector("video");
    if (!video) return;
    // The added sound pauses and resumes with the video.
    if (video.paused) {
      video.play().catch(() => {});
      if (soundOf(angles[current]?.id ?? "").key) player.current?.play().catch(() => {});
    } else {
      video.pause();
      player.current?.pause();
    }
  }

  // ── Save, follow, share ─────────────────────────────────────────────────
  async function toggleSave(angleId: string) {
    if (!canReact) return join();
    const next = !saved.has(angleId);
    const apply = (on: boolean) =>
      setSaved((s) => {
        const copy = new Set(s);
        if (on) copy.add(angleId);
        else copy.delete(angleId);
        return copy;
      });
    apply(next);
    const res = await fetch(`/api/angles/${angleId}/save`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ saved: next }) }).catch(() => null);
    if (!res?.ok) {
      apply(!next);
      flash(labels.actionFailed);
    } else if (next) flash(labels.saved);
  }

  // «⭐ اختيار زاومو» (official accounts only): on or off, right away, undone if it fails.
  async function togglePick(angleId: string) {
    const next = !picks.has(angleId);
    const apply = (on: boolean) =>
      setPicks((s) => {
        const copy = new Set(s);
        if (on) copy.add(angleId);
        else copy.delete(angleId);
        return copy;
      });
    apply(next);
    const res = await fetch(`/api/angles/${angleId}/pick`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ picked: next }) }).catch(() => null);
    if (!res?.ok) {
      apply(!next);
      flash(labels.actionFailed);
    } else if (next) flash(labels.pick.done);
  }

  async function follow(profileId: string) {
    if (!canReact) return join();
    setFollowing((s) => new Set(s).add(profileId));
    const res = await fetch(`/api/users/${profileId}/follow`, { method: "POST" }).catch(() => null);
    if (!res?.ok) {
      setFollowing((s) => {
        const copy = new Set(s);
        copy.delete(profileId);
        return copy;
      });
      flash(labels.actionFailed);
    }
  }

  // «＋ ضيف زاويتك»: the page's own add tool (src/app/AngleUploader.tsx) opens the phone's picker at
  // once — within this same tap, as phones require — for this moment; with no such tool here (a
  // visitor, another page, or a moment the viewer carried on to), that moment's «ضيف زاويتك» part.
  function addAngle() {
    const code = share.url.split("/").pop() ?? "";
    const ask = new CustomEvent("zawmo:add-angle", { detail: { code, handled: false } });
    if (!autoOpen) window.dispatchEvent(ask);
    handingOver.current = true;
    dialogRef.current?.close();
    if (ask.detail.handled) return;
    const join = !autoOpen ? document.getElementById("join") : null;
    if (join) join.scrollIntoView({ behavior: "smooth", block: "start" });
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load lands on #join, the way the chained viewer leaves too
    else window.location.assign(`/m/${code}#join`);
  }

  // «شارك»: for a member, Zawmo's sheet first — their people (a card in «الدردشة»), then the phone's
  // own sheet (below, unchanged) and the link (src/app/ShareSheet.tsx).
  const [shareFor, setShareFor] = useState<GalleryAngle | null>(null);
  const busyStamp = (id: string) => !!stamped[id] && !stamped[id].file && !stamped[id].failed;
  function openShare(a: GalleryAngle) {
    setShareFor(a);
    // (a video: its stamped file fetched now if it isn't here yet, ready for «📹 فيديو»)
    if (a.mediaType === "VIDEO") prepareBranded(a, true);
  }

  async function shareAngle(a: GalleryAngle) {
    // A video goes out as the file with the Zawmo mark and who shot it (so TikTok and the rest take
    // it): yours, made in the background when it opened; someone else's, fetched when «شارك» opened
    // its sheet — while it is still on its way, a word to tap again; if it can't be had, the link.
    // Everyone's, members' and visitors' alike (2026-10-17: a visitor used to get the link). Not
    // here yet: it is fetched now, its progress on the share arrow — and the share itself is the
    // next tap (a phone refuses to share after a wait).
    if (a.mediaType === "VIDEO" && "canShare" in navigator) {
      const ready = stamped[a.id];
      if (ready?.file) return shareBranded(a.id, ready.file);
      if (!ready?.failed) {
        prepareBranded(a);
        return flash(ready?.pct ? labels.branded.progress.replace("{pct}", ready.pct) : labels.branded.working);
      }
    }
    fetch(`/api/angles/${a.id}/share`, { method: "POST", keepalive: true }).catch(() => {}); // counted for «trending»
    // …and in Google Analytics too (2026-11-22), beside the visits the shared link brings
    // («?src=share-…» → campaign source, src/app/GoogleAnalytics.tsx).
    track("share_shot", { kind: a.mediaType === "VIDEO" ? "video" : "photo" });
    // A photo goes out as a picture with the Zawmo mark (ready since it opened) — for a story or
    // a status — with the link beside it; the plain link when the phone can't share files. A
    // photo with a sound goes out as a short video carrying it: while that is still being made,
    // the tap waits for it (a link would lose the sound) — unless making it failed.
    const mine = a.mediaType === "PHOTO" && marked?.id === a.id ? marked : null;
    const photo = mine?.file ?? null;
    if (a.mediaType === "PHOTO" && soundOf(a.id).key && !photo && !mine?.failed && "canShare" in navigator) {
      if (!mine) loadMarked(a);
      return flash(labels.branded.photoWorking);
    }
    if (photo && navigator.canShare?.({ files: [photo] })) {
      await shareFile(photo, `${share.title} — ${tagged(share.url, "share-photo")}`);
      return;
    }
    const url = `${tagged(share.url, "share-shot")}#angle-${a.id}`;
    if (navigator.share) {
      await navigator.share({ title: share.title, text: labels.shareText, url }).catch(() => {});
      return;
    }
    const copied = await navigator.clipboard?.writeText(url).then(
      () => true,
      () => false,
    );
    flash(copied ? labels.copied : url);
  }

  // ── «📤 شارك بختم زاومو»: a video shot with the Zawmo mark and closing card ──
  // Made on the server (once, then kept), then fetched here as a file, its progress shown: the
  // phone's share sheet needs a fresh tap (iPhone refuses a share after a wait), so the file must be
  // here before the tap. The last three are kept (2026-10-17: only one was, so going back to a video
  // made it all again — the ring spinning anew; three, as each is 5–13 MB of the phone's memory).
  // `pct`: null while the server stamps it, then how far the download has come.
  const [stamped, setStamped] = useState<Record<string, { pct: string | null; file: File | null; failed?: boolean }>>({});
  const keptOrder = useRef<string[]>([]);
  const stamping = useRef(new Set<string>());
  async function prepareBranded(a: GalleryAngle, quiet = false) {
    const had = stamped[a.id];
    if (stamping.current.has(a.id) || had?.file) return;
    stamping.current.add(a.id);
    setStamped((all) => ({ ...all, [a.id]: { pct: null, file: null } }));
    try {
      const res = await fetch(`/api/angles/${a.id}/branded`, { method: "POST" });
      if (!res.ok) throw new Error(String(res.status));
      const { url } = (await res.json()) as { url: string };
      const blob = await download(url, (got, total) => setStamped((all) => ({ ...all, [a.id]: { pct: progressText(got, total), file: null } })));
      const code = share.url.split("/").pop() ?? "zawmo";
      const file = new File([blob], `zawmo-${code}.mp4`, { type: "video/mp4" });
      keptOrder.current = [...keptOrder.current.filter((id) => id !== a.id), a.id];
      const drop = keptOrder.current.slice(0, -3);
      keptOrder.current = keptOrder.current.slice(-3);
      setStamped((all) => {
        const next = { ...all, [a.id]: { pct: null, file } };
        for (const id of drop) delete next[id];
        return next;
      });
    } catch {
      setStamped((all) => ({ ...all, [a.id]: { pct: null, file: null, failed: true } }));
      if (!quiet) flash(labels.branded.failed);
    } finally {
      stamping.current.delete(a.id);
    }
  }
  // A video on screen gets its stamped copy ready, so the share arrow sends it at once: your own at
  // once; a member on someone else's after two seconds on it (one only flicked past costs nothing).
  useEffect(() => {
    const a = angles[current];
    if (!opened || !a || a.mediaType !== "VIDEO" || !("canShare" in navigator) || !(a.isMine || viewerId)) return;
    if (a.isMine) {
      prepareBranded(a, true);
      return;
    }
    const timer = setTimeout(() => prepareBranded(a, true), 2000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per video on screen
  }, [current, opened]);

  // ── «📤 شارك بختم زاومو» for a photo (anyone's, for whoever can see it): the marked picture is
  // fetched when the photo is on screen, so the share arrow sends it at once (src/server/marked.ts).
  // (A photo with a sound comes back as a video — src/server/marked.ts.)
  const [marked, setMarked] = useState<{ id: string; file: File | null; failed?: boolean } | null>(null);
  async function loadMarked(a: GalleryAngle) {
    setMarked({ id: a.id, file: null });
    const res = await fetch(`/api/angles/${a.id}/marked`, { method: "POST" }).catch(() => null);
    const url = res?.ok ? ((await res.json()) as { url?: string }).url : null;
    const blob = url ? await fetch(url).then((r) => (r.ok ? r.blob() : null), () => null) : null;
    const code = share.url.split("/").pop() ?? "zawmo";
    const video = blob?.type === "video/mp4";
    setMarked((m) =>
      m?.id !== a.id ? m : blob ? { id: a.id, file: new File([blob], `zawmo-${code}.${video ? "mp4" : "jpg"}`, { type: video ? "video/mp4" : "image/jpeg" }) } : { id: a.id, file: null, failed: true },
    );
  }
  useEffect(() => {
    const a = angles[current];
    if (!opened || !a || a.mediaType !== "PHOTO" || marked?.id === a.id) return;
    const timer = setTimeout(() => loadMarked(a), 800); // a photo only flicked past isn't made
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per photo on screen
  }, [current, opened]);

  async function shareBranded(id: string, file: File) {
    fetch(`/api/angles/${id}/share`, { method: "POST", keepalive: true }).catch(() => {}); // counted for «trending»
    track("share_shot", { kind: "video" });
    if (navigator.canShare?.({ files: [file] })) {
      await shareFile(file, tagged(share.url, "share-video"));
      return;
    }
    const href = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = href;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
  }

  // «⬇️ نزّلها» (his idea, 2026-11-08): a public photo saved as it is shared — its marked copy, ready
  // since it came on screen (above), so the tap saves at once; not there yet, made now and a word to
  // tap again. Counted in Google Analytics («save_shot»), like the shot page's button (src/app/SaveFile.tsx).
  function saveAngle(a: GalleryAngle) {
    const mine = marked?.id === a.id ? marked : null;
    if (!mine?.file) {
      if (!mine || mine.failed) loadMarked(a);
      return flash(labels.branded.photoWorking);
    }
    const href = URL.createObjectURL(mine.file);
    const link = document.createElement("a");
    link.href = href;
    link.download = mine.file.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 30_000);
    track("save_shot", { from: "viewer" });
  }

  // ── Comments (a sheet over the viewer, for the angle on screen) ─────────
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  const [comments, setComments] = useState<CommentView[] | null>(null);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<{ id: string; name: string } | null>(null);

  // ❤️ on a comment: optimistic, then settle on the server's count.
  async function likeComment(c: CommentView) {
    const liked = !c.liked;
    const patch = (likes: number, on: boolean) => setComments((list) => (list ?? []).map((x) => (x.id === c.id ? { ...x, likes, liked: on } : x)));
    patch(c.likes + (liked ? 1 : -1), liked);
    const res = await fetch(`/api/comments/${c.id}/like`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ liked }) }).catch(() => null);
    if (res?.ok) {
      const r = (await res.json()) as { likes: number; liked: boolean };
      patch(r.likes, r.liked);
    } else patch(c.likes, c.liked);
  }

  async function openComments(angleId: string) {
    if (!canReact) return join();
    setSheetFor(angleId);
    setComments(null);
    setCommentError(null);
    setReplyTo(null);
    const res = await fetch(`/api/angles/${angleId}/comments`).catch(() => null);
    if (res?.ok) setComments((await res.json()).comments);
    else setCommentError(labels.comments.failed);
  }

  async function sendComment(event: React.FormEvent) {
    event.preventDefault();
    const angleId = sheetFor;
    if (!angleId || !draft.trim() || sending) return;
    setSending(true);
    setCommentError(null);
    const res = await fetch(`/api/angles/${angleId}/comments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: draft, parentId: replyTo?.id ?? null }),
    }).catch(() => null);
    setSending(false);
    if (res?.ok) {
      const added: CommentView = await res.json();
      // A reply goes at the end of its thread; a new comment at the end of the list.
      setComments((list) => {
        const all = list ?? [];
        if (!added.parentId) return [...all, added];
        let at = all.length;
        for (let i = all.length - 1; i >= 0; i--) if (all[i].id === added.parentId || all[i].parentId === added.parentId) { at = i + 1; break; }
        return [...all.slice(0, at), added, ...all.slice(at)];
      });
      setReplyTo(null);
      setCommentCounts((m) => new Map(m).set(angleId, (m.get(angleId) ?? 0) + 1));
      setDraft("");
    } else if (res?.status === 403) askSignIn();
    else setCommentError(res?.status === 429 ? labels.comments.tooMany : labels.comments.failed);
  }

  async function removeComment(id: string) {
    const angleId = sheetFor;
    if (!angleId) return;
    const res = await fetch(`/api/comments/${id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) return setCommentError(labels.comments.failed);
    setComments((list) => (list ?? []).filter((c) => c.id !== id && c.parentId !== id)); // replies go with their comment
    setCommentCounts((m) => new Map(m).set(angleId, Math.max(0, (m.get(angleId) ?? 1) - 1)));
  }

  // ── Deleting an angle ───────────────────────────────────────────────────
  // 🔀 «انقلها» (Zawmo's accounts): the sheet to pick where; moved → it leaves this moment.
  const [moveFor, setMoveFor] = useState<string | null>(null);
  function moved() {
    setMoveFor(null);
    dialogRef.current?.close();
    router.refresh();
  }

  async function remove(angle: GalleryAngle) {
    if (!window.confirm(labels.confirmDelete)) return;
    setDeleting(true);
    const res = await fetch(`/api/angles/${angle.id}`, { method: "DELETE" }).catch(() => null);
    setDeleting(false);
    if (!res?.ok) {
      window.alert(labels.deleteFailed);
      return;
    }
    dialogRef.current?.close();
    router.refresh();
  }

  // Visitors without a name yet: close the viewer and take them to the name form.
  // A visitor's comment, save or follow: the sign-in sheet over the viewer (src/app/SignInSheet.tsx),
  // so they stay on this shot.
  function join() {
    askSignIn();
  }

  function onKeyDown(event: React.KeyboardEvent) {
    // Arrow keys move the cursor inside the comment box; they only swipe elsewhere.
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    const rtl = document.documentElement.dir === "rtl";
    if (event.key === "ArrowLeft") goTo(current + (rtl ? 1 : -1));
    if (event.key === "ArrowRight") goTo(current + (rtl ? -1 : 1));
    if (event.key === "ArrowDown" && !busyOver()) goNext();
    if (event.key === "ArrowUp" && !busyOver()) goBack();
  }

  const caption = (a: GalleryAngle) => (
    <>
      <span className="truncate">{a.contributorName}</span>
      {a.contributorVerified && <VerifiedBadge label={labels.verified.badge} />}
      {/* Only «من بعيد» is worth a tag: «كنت هناك» was on every tile (2026-10-16). */}
      {a.presence === "REMOTE" && <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-[10px]">{labels.remoteTag}</span>}
    </>
  );

  // Icons straight on the picture, with a shadow (no circles), like TikTok.
  const railButton = "flex size-12 items-center justify-center rounded-full transition-transform active:scale-90 [filter:drop-shadow(0_1px_3px_rgb(0_0_0/0.6))]";
  const railCount = "-mt-1 min-h-4 text-xs font-bold text-white [text-shadow:0_1px_3px_rgb(0_0_0/0.8)]";
  // What each icon of the left rail does, in a word under it (his 2/12: icons alone looked random).
  const side = locale === "ar"
    ? { share: "شارك", keep: "احفظ", pick: "اختيار", download: "نزّلها", status: "حالة", card: "بطاقة", sound: "صوت" }
    : { share: "Share", keep: "Keep", pick: "Pick", download: "Save", status: "Status", card: "Card", sound: "Sound" };

  return (
    <>
      {shareFor && (
        <ShareSheet
          media={shareFor.mediaType === "VIDEO" ? "video" : "photo"}
          target={{ code: share.url.split("/").pop() ?? "", angleId: shareFor.id }}
          status={
            shareFor.mediaType !== "VIDEO" || !stamped[shareFor.id]
              ? undefined
              : stamped[shareFor.id].file
                ? labels.branded.readySheet
                : stamped[shareFor.id].failed
                  ? labels.branded.failed
                  : stamped[shareFor.id].pct
                    ? labels.branded.progress.replace("{pct}", stamped[shareFor.id].pct!)
                    : labels.branded.waitLabel
          }
          onOther={() => shareAngle(shareFor)}
          onClose={() => setShareFor(null)}
        />
      )}
      <ul className="contents">
        {angles.map((a, i) => (
          <li key={a.id} id={`angle-${a.id}`} className="relative overflow-hidden rounded-2xl bg-surface">
            <button type="button" onClick={() => open(i)} aria-label={`${labels.open}: ${a.contributorName}`} className="relative block w-full">
              {/* Loading shimmer behind the image; the opaque image simply covers it once loaded. */}
              <span aria-hidden="true" className="absolute inset-0 animate-pulse bg-gradient-to-br from-line via-surface to-line" />
              {a.mediaType === "VIDEO" && a.mediaUrl ? (
                // Videos play silently in the grid while on screen, so they stand out.
                <AutoVideo src={a.mediaUrl} hls={a.hlsUrl} poster={a.thumbUrl} className="relative aspect-[3/4] w-full object-cover" style={{ filter: filterCss(lookOf(a.id).filter) }} />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URLs, not optimizable
                <img src={a.gridUrl ?? ""} alt={altBase ? [altBase, a.aiText?.replace(/#\S+/g, "").trim(), a.contributorName].filter(Boolean).join(" — ") : ""} loading={i < 2 ? "eager" : "lazy"} fetchPriority={i === 0 ? "high" : undefined} className="relative aspect-[3/4] w-full object-cover" style={{ filter: filterCss(lookOf(a.id).filter) }} />
              )}
              <CaptionOverlay caption={captionOf(a.id)} />
              {story && (
                <span className="pointer-events-none absolute start-2 top-2 z-[2] rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-extrabold text-white">
                  {/* Mecca time, as everywhere on Zawmo: the same on the server and the phone. */}
                  {new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "Asia/Riyadh" }).format(new Date(a.capturedAt ?? a.takenAt))}
                </span>
              )}
              {(a.isNew || picks.has(a.id)) && (
                <span className="pointer-events-none absolute end-2 top-2 flex flex-col items-end gap-1">
                  {picks.has(a.id) && (
                    <span role="img" aria-label={labels.pick.badge} className="flex size-6 items-center justify-center rounded-full bg-gradient-to-r from-amber-300 to-yellow-400 text-xs shadow">
                      ⭐
                    </span>
                  )}
                  {a.isNew && <span className="rounded-full bg-moment px-2 py-0.5 text-[11px] font-extrabold text-black shadow">{labels.isNew}</span>}
                </span>
              )}
              {a.mediaType === "VIDEO" && (
                <span aria-hidden="true" className="absolute bottom-9 end-2 flex size-7 items-center justify-center rounded-full bg-black/55">
                  <svg viewBox="0 0 24 24" className="size-3.5 fill-white">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                </span>
              )}
              {(likesOf(a.id).count > 0 || (commentCounts.get(a.id) ?? 0) > 0 || a.views > 0) && (
                <span className="pointer-events-none absolute start-2 top-2 flex gap-2 rounded-full bg-black/50 px-2 py-0.5 text-xs font-bold text-white">
                  {a.views > 0 && <span>👁 {compact(a.views, locale)}</span>}
                  {likesOf(a.id).count > 0 && <span>❤️ {compact(likesOf(a.id).count, locale)}</span>}
                  {(commentCounts.get(a.id) ?? 0) > 0 && <span>💬 {commentCounts.get(a.id)}</span>}
                </span>
              )}
              <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-gradient-to-t from-black/70 to-transparent p-2 pt-6 text-xs font-bold text-white">
                {caption(a)}
              </span>
            </button>
          </li>
        ))}
      </ul>

      <dialog
        ref={dialogRef}
        aria-label={labels.label}
        onKeyDown={onKeyDown}
        onTouchStart={(event) => {
          const t = event.touches[0];
          touch.current = t ? { x: t.clientX, y: t.clientY, at: Date.now(), axis: null } : null;
          // (Its own layer before it moves: no hitch on the first frame of a drag.)
          if (trackRef.current) trackRef.current.style.willChange = "transform";
        }}
        onTouchMove={(event) => {
          // An upward drag (more up than sideways) moves the shot with the finger, toward the next moment.
          const start = touch.current;
          const t = event.touches[0];
          const track = trackRef.current;
          if (!start || !t || !track || busyOver() || leaving.current) return;
          const dy = t.clientY - start.y;
          const dx = t.clientX - start.x;
          // One way per drag (2026-10-26, «بشعر بدقرة»): decided in the first few pixels, so a
          // slightly slanted swipe never jerks the shot up and down while the angles slide sideways.
          if (!start.axis) {
            if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return;
            start.axis = Math.abs(dy) > Math.abs(dx) ? "y" : "x";
          }
          if (start.axis !== "y" || !((dy < 0 && upcoming) || (dy > 0 && onBack))) return;
          if (dy < 0) warmNext();
          // With the finger, one paint per frame: this shot, and the next moment coming up under it.
          cancelAnimationFrame(dragFrame.current);
          dragFrame.current = requestAnimationFrame(() => {
            track.style.transition = "none";
            track.style.transform = `translateY(${Math.round(dy)}px)`;
            const peek = peekRef.current;
            if (peek) {
              peek.style.transition = "none";
              peek.style.transform = `translateY(calc(100% + ${Math.round(Math.min(dy, 0))}px))`;
            }
          });
        }}
        onTouchEnd={(event) => {
          const start = touch.current;
          touch.current = null;
          const t = event.changedTouches[0];
          const track = trackRef.current;
          if (!start || !t || busyOver()) return;
          // A clear swipe up (the page "goes down"), not a sideways one: on to the next moment —
          // a long drag, or a quick flick (2026-10-26: shorter than before, as on TikTok).
          cancelAnimationFrame(dragFrame.current);
          const dy = t.clientY - start.y;
          // Past a fifth of the screen, or a real flick (fast, not a twitch) — as on TikTok.
          const speed = Math.abs(dy) / Math.max(1, Date.now() - start.at);
          const far = start.axis === "y" && (Math.abs(dy) > window.innerHeight * 0.2 || (Math.abs(dy) > 50 && speed > 0.45));
          if (far && dy < 0) return void goNext();
          // …and a clear swipe down: back to the moment before (when there is one).
          if (far && onBack && dy > 0) return void goBack();
          if (track) track.style.willChange = "";
          // Not far enough: both go back where they were.
          for (const el of [track, peekRef.current]) {
            if (!el || !el.style.transform) continue;
            el.style.transition = "transform .3s cubic-bezier(.22,.61,.36,1)";
            el.style.transform = "";
          }
        }}
        onWheel={(event) => {
          if (Math.abs(event.deltaY) < 60 || busyOver() || Date.now() - wheelAt.current < 1500) return;
          wheelAt.current = Date.now();
          if (event.deltaY > 0) goNext();
          else goBack();
        }}
        onClose={() => {
          slides().forEach((s) => s.querySelector("video")?.pause());
          player.current?.pause();
          if (handingOver.current) handingOver.current = false;
          else onLeave?.();
          setSheetFor(null);
          setSoundFor(null);
          if (window.location.hash.startsWith("#angle-")) history.replaceState(null, "", window.location.pathname + window.location.search);
        }}
        className={`m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-black p-0 text-white backdrop:bg-black ${enter === "down" ? "animate-[viewer-down_.45s_cubic-bezier(.22,.61,.36,1)]" : autoOpen && !arrived ? "animate-[viewer-up_.45s_cubic-bezier(.22,.61,.36,1)]" : ""}`}
      >
        {/* Sideways only for the browser (2026-11-12, «بيروح للصورة من الجنب وبعدها بينزل»): a drag
            that starts up or down is the finger's own — to the next moment — and never also slides
            the angles sideways; one that starts sideways slides them, as before. */}
        <div ref={trackRef} className="flex h-full snap-x snap-mandatory overflow-x-auto overscroll-contain [scrollbar-width:none] [touch-action:pan-x_pinch-zoom]">
          {angles.map((a) => {
            const like = likesOf(a.id);
            const isSaved = saved.has(a.id);
            const canFollow = !!a.profileId && a.profileId !== viewerId && !following.has(a.profileId);
            const initial = [...a.contributorName][0] ?? "?";
            return (
              <figure key={a.id} className="relative flex h-full w-screen shrink-0 snap-center snap-always items-center justify-center">
                {a.mediaType === "VIDEO" ? (
                  <StreamVideo
                    file={a.mediaUrl}
                    hls={a.hlsUrl}
                    poster={a.thumbUrl ?? undefined}
                    playsInline
                    loop
                    preload="none"
                    onPlay={() => {
                      setPaused((s) => (s.has(a.id) ? new Set([...s].filter((x) => x !== a.id)) : s));
                      if (soundOf(a.id)?.key && dialogRef.current?.open) player.current?.play().catch(() => {});
                    }}
                    onPause={() => {
                      setPaused((s) => new Set(s).add(a.id));
                      if (angles[current]?.id === a.id) player.current?.pause();
                    }}
                    // Full size, not the stream's own: adaptive streams start at a small
                    // quality, and a video sized by it shows up small in a black frame.
                    className="relative z-0 size-full object-contain"
                    style={{ filter: filterCss(lookOf(a.id).filter) }}
                  />
                ) : (
                  // Lazy (2026-11-03): the viewer is closed when the page opens, yet without it React
                  // preloaded every full-size picture (5.7 MB of a 7 MB moment page). The address stays
                  // in the page for search engines; the phone fetches it, and its neighbours, on opening.
                  // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URLs, not optimizable
                  <img src={a.mediaUrl ?? ""} alt={[altBase, a.aiText?.replace(/#\S+/g, "").trim(), a.contributorName].filter(Boolean).join(" — ")} loading="lazy" className="max-h-full max-w-full object-contain" style={{ filter: filterCss(lookOf(a.id).filter) }} />
                )}
                {lookOf(a.id).stamp && (
                  <span className="stamp absolute bottom-24 left-4 z-10 text-base">
                    <StampText at={a.stampAt} locale={locale} />
                  </span>
                )}
                <CaptionOverlay caption={captionOf(a.id)} framed />
                {scanning === a.id && (
                  <div className="scan-grid pointer-events-none absolute inset-0 z-[3] overflow-hidden" aria-hidden="true">
                    <span className="scan-line" />
                  </div>
                )}
                {scanning === a.id && (
                  <p role="status" className="pointer-events-none absolute inset-x-0 top-[12%] z-[3] mx-auto w-fit rounded-full bg-black/60 px-4 py-1.5 text-sm font-bold text-white">
                    {labels.similar.scanning}
                  </p>
                )}
                {angles[current]?.id === a.id && <LyricsLine player={player} soundKey={soundOf(a.id).key} on={soundOf(a.id).lyrics} />}

                {/* The tap area over the picture: double-tap to like, tap a video to pause. */}
                <div
                  aria-hidden="true"
                  onClick={(e) => onMediaTap(e, a)}
                  className="absolute inset-0 [touch-action:manipulation] [-webkit-tap-highlight-color:transparent]"
                >
                  {a.mediaType === "VIDEO" && paused.has(a.id) && (
                    <span className="absolute left-1/2 top-1/2 flex size-18 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/40">
                      <svg viewBox="0 0 24 24" className="size-9 fill-white">
                        <path d="M8 5v14l11-7z" />
                      </svg>
                    </span>
                  )}
                  {burst?.id === a.id && (
                    <svg key={burst.key} viewBox="0 0 24 24" className="heart-burst pointer-events-none absolute size-28 fill-accent" style={{ left: burst.x, top: burst.y }}>
                      <path d={HEART} />
                    </svg>
                  )}
                </div>
                {a.mediaType === "VIDEO" && (
                  <button
                    type="button"
                    onClick={(e) => togglePlay(e.currentTarget.parentElement!)}
                    className="sr-only focus:not-sr-only focus:absolute focus:left-1/2 focus:top-1/2 focus:rounded-full focus:bg-black/60 focus:px-4 focus:py-2"
                  >
                    {paused.has(a.id) ? labels.play : labels.pause}
                  </button>
                )}

                {/* What this shot is, then the moment it is in (the viewer carries on into other moments —
                    2026-10-17: people swiped not knowing what they were watching), then the row below. */}
                <figcaption className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-1.5 bg-gradient-to-t from-black/80 to-transparent p-4 pl-16 pr-20 pt-14 text-sm font-bold">
                  {a.aiTitle && <p className="line-clamp-2 text-lg font-extrabold leading-snug [text-shadow:0_1px_6px_rgb(0_0_0/0.5)]">{a.aiTitle}</p>}
                  {/* «📝 حكايات الصور» (his 13/11): its owner's story, in the caption band — never over the
                      picture itself: 2 lines, a tap opens all of it (scrolls if long), a tap folds it. */}
                  {a.note && (
                    <button
                      type="button"
                      onClick={() => setOpenStory((s) => (s === a.id ? null : a.id))}
                      aria-expanded={openStory === a.id}
                      className={`pointer-events-auto text-start text-sm font-normal leading-relaxed [text-shadow:0_1px_4px_rgb(0_0_0/0.6)] ${openStory === a.id ? "max-h-[40vh] overflow-y-auto rounded-2xl bg-black/60 p-3" : "line-clamp-2"}`}
                    >
                      📝 {a.note}
                      {openStory !== a.id && <span className="sr-only"> {labels.storyMore}</span>}
                    </button>
                  )}
                  {a.note && openStory !== a.id && [...a.note].length > 90 && (
                    <button type="button" onClick={() => setOpenStory(a.id)} className="pointer-events-auto w-fit text-xs font-extrabold text-white/90 underline underline-offset-4">
                      {labels.storyMore}
                    </button>
                  )}
                  <p className="truncate text-xs font-bold text-white/85">🎬 {plain(share.title)}</p>
                  <div className="flex items-center gap-2">
                  {a.profileId ? (
                    <>
                      <Link prefetch={false} href={`/u/${a.profileId}`} className="pointer-events-auto truncate underline-offset-4 hover:underline">
                        {a.contributorName}
                      </Link>
                      {a.contributorVerified && <VerifiedBadge label={labels.verified.badge} />}
                      <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-[10px]">{a.presence === "REMOTE" ? labels.remoteTag : labels.thereTag}</span>
                      {a.isNew && <span className="rounded-full bg-moment px-2 py-0.5 text-[11px] font-extrabold text-black shadow">{labels.isNew}</span>}
                      {picks.has(a.id) && <span className="rounded-full bg-gradient-to-r from-amber-300 to-yellow-400 px-2 py-0.5 text-[11px] font-extrabold text-black shadow">{labels.pick.badge}</span>}
                    </>
                  ) : (
                    <>
                      {caption(a)}
                      {picks.has(a.id) && <span className="rounded-full bg-gradient-to-r from-amber-300 to-yellow-400 px-2 py-0.5 text-[11px] font-extrabold text-black shadow">{labels.pick.badge}</span>}
                    </>
                  )}
                  {soundByKey(soundOf(a.id)?.key) && (
                    <Link prefetch={false} href={`/sound/${soundOf(a.id)!.key}`} className="pointer-events-auto flex min-w-0 items-center gap-1 truncate rounded-full bg-white/15 px-2 py-0.5 text-xs font-semibold">
                      <span aria-hidden="true">🎵</span>
                      <span className="truncate">{soundLabel(a.id)}</span>
                    </Link>
                  )}
                  {placeOf(a.id) && (
                    <Link prefetch={false} href={`/p/${encodeURIComponent(placeOf(a.id)!.slug)}`} className="pointer-events-auto flex min-w-0 shrink items-center gap-1 truncate rounded-full bg-white/15 px-2 py-0.5 text-xs font-semibold">
                      <span aria-hidden="true">📍</span>
                      <span className="truncate">{placeOf(a.id)!.name}</span>
                      {a.placeVerified && (
                        <span title={labels.placeVerified} aria-label={labels.placeVerified} className="text-secondary">
                          ✓
                        </span>
                      )}
                    </Link>
                  )}
                  {weatherLine(a.weather, a.weatherTemp, locale) && (
                    <span className="shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-xs font-semibold">{weatherLine(a.weather, a.weatherTemp, locale)}</span>
                  )}
                  {a.capturedAt && (
                    <span className="ms-auto whitespace-nowrap font-normal text-white/80">
                      <LocalTime iso={a.capturedAt} locale={locale} />
                    </span>
                  )}
                  </div>
                </figcaption>

                {/* Side rail, TikTok-style, on the right in both languages. */}
                <div className="absolute bottom-20 right-2 flex flex-col items-center gap-2">
                  {/* The contributor: their page, and ＋ to follow them right here. */}
                  <div className="relative mb-3">
                    {a.profileId ? (
                      <Link prefetch={false} href={`/u/${a.profileId}`} aria-label={labels.profile.replace("{name}", a.contributorName)} className="block rounded-full border-2 border-white">
                        {a.contributorAvatar ? (
                          // eslint-disable-next-line @next/next/no-img-element -- profile photo
                          <img src={a.contributorAvatar} alt="" referrerPolicy="no-referrer" loading="lazy" className="size-12 rounded-full object-cover" />
                        ) : (
                          <span className="flex size-12 items-center justify-center rounded-full bg-secondary text-lg font-extrabold">{initial}</span>
                        )}
                      </Link>
                    ) : (
                      <span aria-hidden="true" className="flex size-12 items-center justify-center rounded-full border-2 border-white bg-secondary text-lg font-extrabold">
                        {initial}
                      </span>
                    )}
                    {canFollow && (
                      <button
                        type="button"
                        onClick={() => follow(a.profileId!)}
                        aria-label={labels.follow.replace("{name}", a.contributorName)}
                        className="absolute -bottom-3 left-1/2 flex size-6 -translate-x-1/2 items-center justify-center rounded-full bg-accent text-base font-extrabold leading-none shadow"
                      >
                        <span aria-hidden="true">+</span>
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    aria-pressed={like.liked}
                    aria-label={like.liked ? labels.reactions.unlike : labels.reactions.like}
                    onClick={() => setLiked(a.id, !like.liked)}
                    className={railButton}
                  >
                    <svg viewBox="0 0 24 24" className={`size-9 ${like.liked ? "heart-pop fill-accent" : "fill-white"}`}>
                      <path d={HEART} />
                    </svg>
                  </button>
                  <span className={railCount}>{compact(like.count, locale) || "0"}</span>

                  <button
                    type="button"
                    onClick={() => openComments(a.id)}
                    aria-label={canReact ? labels.comments.open : labels.comments.joinToComment}
                    className={railButton}
                  >
                    <svg viewBox="0 0 24 24" className="size-8 fill-white">
                      <path d="M12 3.5c5 0 9 3.4 9 7.7s-4 7.7-9 7.7c-1 0-2-.1-2.9-.4L4.5 20.4l1.2-3.6C4 15.4 3 13.4 3 11.2 3 6.9 7 3.5 12 3.5z" />
                    </svg>
                  </button>
                  <span className={railCount}>{compact(commentCounts.get(a.id) ?? 0, locale) || "0"}</span>

                  {/* Your video's stamped copy still being made: the arrow turns into a spinning ring, with words under it. */}
                  <button type="button" aria-label={labels.share} aria-busy={busyStamp(a.id)} onClick={() => (viewerId ? openShare(a) : shareAngle(a))} className={railButton}>
                    {busyStamp(a.id) ? (
                      <span aria-hidden="true" className="size-8 animate-spin rounded-full border-4 border-white/30 border-t-white" />
                    ) : (
                      <svg viewBox="0 0 24 24" className="size-8 fill-white">
                        <path d="M13.5 4.5 21.5 12l-8 7.5v-4.3c-5.4 0-8.8 1.6-11 5.3.7-5.6 3.8-10.2 11-11.2z" />
                      </svg>
                    )}
                  </button>
                  {/* …and says so in words: a ring alone means nothing to someone new. */}
                  {busyStamp(a.id) ? (
                    <span role="status" className="-mt-1 w-20 text-center text-[11px] font-bold leading-tight text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.8)]">
                      {stamped[a.id]?.pct ? labels.branded.progress.replace("{pct}", stamped[a.id]!.pct!) : labels.branded.waitLabel}
                    </span>
                  ) : stamped[a.id]?.file && !viewerId ? (
                    <span role="status" className="-mt-1 w-20 text-center text-[11px] font-bold leading-tight text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.8)]">
                      {labels.branded.ready}
                    </span>
                  ) : (
                    <span className={railCount}>{side.share}</span>
                  )}
                  {/* «＋ ضيف زاويتك» right on the shot (2026-10-17: in place of the lens 🔍 — people who
                      liked what they saw didn't find how to add theirs: out of the viewer, down the page). */}
                  {!noAdd && (
                    <>
                      <button type="button" onClick={addAngle} aria-label={labels.addAngle} className={`${railButton} mt-2`}>
                        <span aria-hidden="true" className="flex size-10 items-center justify-center rounded-full bg-accent text-2xl font-extrabold leading-none text-white">＋</span>
                      </button>
                      <span className={railCount}>{labels.addShort}</span>
                    </>
                  )}
                </div>

                {/* The other rail, on the left (his 2/12: «العارض مزحوم… نقسم الايقونات على الطرفين»; then «بدون
                    ترتيب»): the same size and spacing as the right one, bottom-aligned with it, always in this order,
                    and each icon says what it does under it — keep, (⭐ pick), save to the phone, status, card, sound.
                    (⬇️ 📲 💌 are for a public moment's photos only; the sound only when there is one, or it's yours.) */}
                <div className="absolute bottom-20 left-2 flex w-14 flex-col items-center gap-2">
                  <button type="button" aria-pressed={isSaved} aria-label={isSaved ? labels.unsave : labels.save} onClick={() => toggleSave(a.id)} className={railButton}>
                    <svg viewBox="0 0 24 24" className={`size-8 ${isSaved ? "heart-pop fill-moment" : "fill-white"}`}>
                      <path d="M6.5 3h11c.8 0 1.5.7 1.5 1.5V21l-7-4.6L5 21V4.5C5 3.7 5.7 3 6.5 3z" />
                    </svg>
                  </button>
                  <span className={railCount}>{side.keep}</span>
                  {canPick && (
                    <>
                      <button type="button" aria-pressed={picks.has(a.id)} aria-label={picks.has(a.id) ? labels.pick.unpick : labels.pick.pick} onClick={() => togglePick(a.id)} className={railButton}>
                        <svg viewBox="0 0 24 24" className={`size-8 ${picks.has(a.id) ? "heart-pop fill-amber-400" : "fill-white"}`}>
                          <path d="M12 2.8l2.8 5.7 6.3.9-4.6 4.4 1.1 6.2L12 17l-5.6 3 1.1-6.2L2.9 9.4l6.3-.9z" />
                        </svg>
                      </button>
                      <span className={railCount}>{side.pick}</span>
                    </>
                  )}
                  {saveLabel && a.mediaType === "PHOTO" && (
                    <>
                      <button type="button" onClick={() => saveAngle(a)} aria-label={saveLabel} className={`${railButton} text-3xl`}>
                        <span aria-hidden="true">⬇️</span>
                      </button>
                      <span className={railCount}>{side.download}</span>
                    </>
                  )}
                  {/* (2026-11-23) The viewer's links are not preloaded (prefetch={false}). Each slide's 💌, sound
                      and profile links were fetched as they came on screen: 6.7K /card/new requests a week
                      with hardly any cards made (Vercel CDN Requests). */}
                  {/* «📲 اعملها حالة» (the 2026-11-23 pilot): only on the pilot accounts' photos. */}
                  {cardLabel && statusLabel && a.mediaType === "PHOTO" && a.profileId && isStatusPilot(a.profileId) && (
                    <>
                      <Link prefetch={false} href={`/card/new?shot=${a.id}&story=1`} rel="nofollow" aria-label={statusLabel} className={`${railButton} text-3xl`}>
                        <span aria-hidden="true">📲</span>
                      </Link>
                      <span className={railCount}>{side.status}</span>
                    </>
                  )}
                  {cardLabel && a.mediaType === "PHOTO" && (
                    <>
                      <Link prefetch={false} href={`/card/new?shot=${a.id}`} aria-label={cardLabel} className={`${railButton} text-3xl`}>
                        <span aria-hidden="true">💌</span>
                      </Link>
                      <span className={railCount}>{side.card}</span>
                    </>
                  )}
                  {/* The sound disc, TikTok-style: spins, and opens the sound's page. */}
                  {soundByKey(soundOf(a.id)?.key) ? (
                    <Link prefetch={false}
                      href={`/sound/${soundOf(a.id)!.key}`}
                      aria-label={labels.sounds.openSound.replace("{name}", soundLabel(a.id))}
                      className="flex size-12 items-center justify-center rounded-full border-[6px] border-neutral-800 bg-gradient-to-br from-brand-red via-moment to-brand-blue shadow-lg motion-safe:animate-[spin_4s_linear_infinite]"
                    >
                      <span aria-hidden="true" className="text-sm">🎵</span>
                    </Link>
                  ) : (
                    a.isMine && (
                      <>
                        <button type="button" onClick={() => setSoundFor(a.id)} aria-label={labels.sounds.add} className={`${railButton} text-2xl`}>
                          <span aria-hidden="true">🎵</span>
                        </button>
                        <span className={railCount}>{side.sound}</span>
                      </>
                    )
                  )}
                </div>
              </figure>
            );
          })}
        </div>

        {/* Falling hearts with names: one layer over the whole viewer, above any playing video
            (phones draw a video over what sits beside it inside the slide). */}
        {rain && angles[current]?.id === rain.angleId && (
          <div key={rain.key} aria-hidden="true" className="pointer-events-none fixed inset-0 z-50 overflow-hidden [transform:translateZ(0)]">
            {rain.drops.map((d, i) => (
              <span
                key={i}
                className="heart-fall absolute top-0 flex items-center gap-1.5 whitespace-nowrap rounded-full bg-black/45 py-1 pe-3 ps-1.5 text-xs font-bold text-white opacity-0 backdrop-blur-sm will-change-transform"
                style={{ left: `${d.left}%`, animationDelay: `${d.delay}s`, ["--fall" as string]: `${d.fall}s`, ["--sway" as string]: `${d.sway}px` }}
              >
                <svg viewBox="0 0 24 24" className="size-5 fill-accent">
                  <path d={HEART} />
                </svg>
                {d.name}
              </span>
            ))}
          </div>
        )}

        {/* Which angle of the moment, as dots — the way «اكتشف» shows it (his ask, 2026-10-26). */}
        {angles.length > 1 && angles.length <= 24 && (
          // (between the two rails: inset-x-16, wrapping when there are many)
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-16 top-[66%] z-[1] flex flex-wrap justify-center gap-1.5">
            {angles.map((a, i) => (
              <span key={a.id} className={`h-1.5 rounded-full shadow-[0_0_4px_rgb(0_0_0/0.6)] transition-all ${i === current ? "w-5 bg-moment" : "w-1.5 bg-white/75"}`} />
            ))}
          </div>
        )}

        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between p-3">
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-black/50 px-3 py-1 text-sm font-bold" aria-live="polite">
              {labels.counter.replace("{i}", String(current + 1)).replace("{n}", String(angles.length))}
            </span>
            {angles[current] && (
              <span className="rounded-full bg-black/50 px-3 py-1 text-sm font-bold" title={labels.seenBy}>
                <span aria-hidden="true">👁 </span>
                {compact(angles[current].views, locale) || "0"}
                <span className="sr-only"> {labels.views}</span>
              </span>
            )}
            {/* «🔍 لقطات بتشبهها»: up here since «＋ ضيف زاويتك» took its place on the side (2026-10-17). */}
            {angles[current] && (
              <button type="button" onClick={() => findSimilar(angles[current])} disabled={!!scanning} aria-label={labels.similar.find} className="pointer-events-auto rounded-full bg-black/50 px-3 py-1 text-sm font-bold">
                <span aria-hidden="true">🔍</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {angles[current] && (soundByKey(soundOf(angles[current].id)?.key) || angles[current].mediaType === "VIDEO") && (
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted ? labels.sounds.unmute : labels.sounds.mute}
                aria-pressed={muted}
                className="pointer-events-auto flex size-11 items-center justify-center rounded-full bg-black/50 text-lg"
              >
                <span aria-hidden="true">{muted ? "🔇" : "🔊"}</span>
              </button>
            )}
            {angles[current]?.isMine && (
              <button
                type="button"
                onClick={() => setEditFor(angles[current].id)}
                className="pointer-events-auto flex min-h-11 items-center gap-1 rounded-full bg-black/55 px-3 text-sm font-bold"
              >
                {labels.edit.open}
              </button>
            )}
            {canReact && angles[current] && !angles[current].isMine && (
              <button
                type="button"
                onClick={() => setReportTarget({ angleId: angles[current].id })}
                aria-label={labels.reportAngle}
                className="pointer-events-auto flex size-11 items-center justify-center rounded-full bg-black/50"
              >
                <svg viewBox="0 0 24 24" className="size-5 stroke-white" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 21V4M5 4h11l-2 4 2 4H5" />
                </svg>
              </button>
            )}
            {angles[current]?.canMove && (
              <button
                type="button"
                onClick={() => setMoveFor(angles[current].id)}
                aria-label="انقلها للحظة تانية"
                className="pointer-events-auto flex size-11 items-center justify-center rounded-full bg-black/50 text-lg"
              >
                <span aria-hidden="true">🔀</span>
              </button>
            )}
            {angles[current]?.canDelete && (
              <button
                type="button"
                onClick={() => remove(angles[current])}
                disabled={deleting}
                aria-label={labels.delete}
                className="pointer-events-auto flex size-11 items-center justify-center rounded-full bg-black/50 disabled:opacity-50"
              >
                <svg viewBox="0 0 24 24" className="size-5 stroke-white" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
                </svg>
              </button>
            )}
            <button
              type="button"
              data-close
              onClick={() => dialogRef.current?.close()}
              aria-label={labels.close}
              className="pointer-events-auto flex size-11 items-center justify-center rounded-full bg-black/50"
            >
              <svg viewBox="0 0 24 24" className="size-6 stroke-white" fill="none" strokeWidth="2.4" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        </div>

        {/* «🔒 مش من تصويرك؟»: the owner of a shot the check took for someone else's (another
            app's watermark, a TV logo, a captured screen) — why only they see it, and a way to ask. */}
        {angles[current]?.isMine && angles[current].repost && (
          <div className="absolute inset-x-3 top-16 z-10 flex flex-col gap-2 rounded-2xl bg-black/70 p-3 text-sm">
            <p>{labels.repost.note}</p>
            <button
              type="button"
              disabled={reviewAsked.has(angles[current].id)}
              onClick={() => askReview(angles[current].id)}
              className="min-h-11 self-start rounded-full bg-white px-4 font-bold text-black disabled:opacity-60"
            >
              {reviewAsked.has(angles[current].id) ? labels.repost.asked : labels.repost.ask}
            </button>
          </div>
        )}

        {/* (No ⬅️ ➡️ arrows since 2/12, his «العارض مزحوم… الغي الاسهم»: the dots, a swipe, the keys
            and the mouse wheel move between angles; the swipe hint shows once.) */}

        {upcoming && (
          // The next moment, out of sight below until a finger (or «⬇️») brings it up.
          <div ref={peekRef} aria-hidden="true" className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-black [transform:translateY(100%)]">
            {/* eslint-disable-next-line @next/next/no-img-element -- its small fixed cover */}
            <img key={upcoming.code} alt="" decoding="async" className="size-full object-contain" />
          </div>
        )}
        {onBack && continueTo && (
          <button
            type="button"
            onClick={goBack}
            className="absolute inset-x-0 top-[4.25rem] mx-auto flex w-fit items-center gap-1.5 rounded-full bg-black/60 px-3 py-1.5 text-xs font-bold backdrop-blur-sm"
          >
            <span aria-hidden="true">⬆️</span>
            {continueTo.labels.back}
          </button>
        )}
        {upcoming && (
          <button
            type="button"
            onClick={goNext}
            className={`absolute inset-x-0 bottom-[max(10.5rem,calc(env(safe-area-inset-bottom)+9.5rem))] mx-auto flex w-fit max-w-[88vw] items-center gap-2 rounded-full bg-black/60 font-bold backdrop-blur-sm ${
              current === angles.length - 1 ? "p-1.5 pe-4 text-sm" : "px-3 py-1.5 text-xs"
            }`}
          >
            {current === angles.length - 1 && (
              // eslint-disable-next-line @next/next/no-img-element -- a small fixed cover
              <img src={upcoming.cover} alt="" className="size-9 shrink-0 rounded-full object-cover" />
            )}
            <span className="truncate">
              {going ? "…" : current === angles.length - 1 ? `${continueTo!.labels.done} · ${upcoming.title}` : continueTo!.labels.next}
            </span>
            <span aria-hidden="true" className="animate-[nudge_1.6s_ease-in-out_infinite]">⬇️</span>
          </button>
        )}
        {/* The first-time hints sit up by the counter, off the picture itself (his 2/12). */}
        {sideHint && (
          <p role="status" className="pointer-events-none absolute inset-x-0 top-[4.25rem] mx-auto w-fit max-w-[90vw] rounded-full bg-black/70 px-4 py-2 text-center text-xs font-bold">
            {labels.swipeHint}
          </p>
        )}
        {hint && !sideHint && (
          <p role="status" className="pointer-events-none absolute inset-x-0 top-[4.25rem] mx-auto w-fit max-w-[90vw] rounded-full bg-black/70 px-4 py-2 text-center text-xs font-bold">
            {continueTo?.labels.hint}
          </p>
        )}

        {toast && (
          <p role="status" className="pointer-events-none absolute inset-x-0 top-20 mx-auto w-fit max-w-[90vw] truncate rounded-full bg-black/75 px-4 py-2 text-sm font-bold">
            {toast}
          </p>
        )}

        {sheetFor && (
          <section
            aria-label={labels.comments.title}
            className="absolute inset-x-0 z-20 bottom-0 flex max-h-[70dvh] flex-col rounded-t-3xl bg-background text-foreground shadow-2xl"
          >
            <header className="flex items-center justify-between border-b border-line px-5 py-3">
              <h2 className="font-extrabold">
                {labels.comments.title} ({commentCounts.get(sheetFor) ?? 0})
              </h2>
              <button type="button" onClick={() => setSheetFor(null)} aria-label={labels.close} className="flex size-11 items-center justify-center rounded-full hover:bg-surface">
                <svg viewBox="0 0 24 24" className="size-5 stroke-current" fill="none" strokeWidth="2.4" strokeLinecap="round">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </header>

            <ul className="flex flex-1 flex-col gap-3 overflow-y-auto px-5 py-4" aria-live="polite">
              {comments === null && !commentError && <li className="text-sm text-muted">{labels.comments.loading}</li>}
              {comments?.length === 0 && <li className="text-sm text-muted">{labels.comments.empty}</li>}
              {comments?.map((c) => (
                <li key={c.id} className={`flex items-start gap-3 ${c.parentId ? "ps-10" : ""} ${c.authorVerified ? "-mx-2 rounded-2xl bg-accent-soft/60 p-2" : ""}`}>
                  {c.authorAvatar ? (
                    // eslint-disable-next-line @next/next/no-img-element -- profile photo
                    <img src={c.authorAvatar} alt="" referrerPolicy="no-referrer" className={`shrink-0 rounded-full object-cover ${c.parentId ? "size-6" : "size-8"}`} />
                  ) : (
                    <span aria-hidden="true" className={`flex shrink-0 items-center justify-center rounded-full bg-accent-soft font-bold text-accent-ink ${c.parentId ? "size-6 text-xs" : "size-8 text-sm"}`}>
                      {c.authorName.charAt(0)}
                    </span>
                  )}
                  <div className="flex min-w-0 flex-1 flex-col">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                      <span className="flex items-center gap-1 font-bold text-foreground">
                        {c.authorName}
                        {c.authorVerified && <VerifiedBadge label={labels.verified.badge} />}
                      </span>
                      {c.authorVerified && <span className="whitespace-nowrap rounded-full bg-gradient-to-r from-[#3aa0ff] to-[#1463e0] px-1.5 py-0.5 text-[10px] font-extrabold text-white">{labels.verified.team}</span>}
                      <span className="whitespace-nowrap">{timeAgo(c.createdAt, locale)}</span>
                    </div>
                    <p className="whitespace-pre-line break-words text-sm leading-relaxed">{c.body}</p>
                    <button
                      type="button"
                      onClick={() => setReplyTo({ id: c.parentId ?? c.id, name: c.authorName })}
                      className="min-h-8 self-start text-xs font-bold text-muted hover:text-foreground"
                    >
                      {labels.comments.reply}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => likeComment(c)}
                    aria-pressed={c.liked}
                    aria-label={labels.comments.like}
                    className="flex min-h-9 w-8 shrink-0 flex-col items-center justify-center text-muted"
                  >
                    <svg viewBox="0 0 24 24" className={`size-4 ${c.liked ? "fill-accent" : "fill-none stroke-current"}`} strokeWidth="2">
                      <path d={HEART} />
                    </svg>
                    <span className="text-[11px] font-bold">{c.likes || ""}</span>
                  </button>
                  {c.canDelete && (
                    <button type="button" onClick={() => removeComment(c.id)} className="min-h-9 shrink-0 rounded-full px-2 text-xs font-bold text-muted hover:text-accent-ink">
                      {labels.comments.delete}
                    </button>
                  )}
                  {!c.mine && (
                    <button type="button" onClick={() => setReportTarget({ commentId: c.id })} className="min-h-9 shrink-0 rounded-full px-2 text-xs font-bold text-muted hover:text-accent-ink">
                      {labels.reportComment}
                    </button>
                  )}
                </li>
              ))}
            </ul>

            {commentError && (
              <p role="alert" className="px-5 pb-1 text-sm font-semibold text-accent-ink">
                {commentError}
              </p>
            )}
            {replyTo && (
              <p className="flex items-center justify-between gap-2 border-t border-line bg-surface px-4 py-1.5 text-xs font-bold text-muted">
                <span className="truncate">{labels.comments.replyingTo.replace("{name}", replyTo.name)}</span>
                <button type="button" onClick={() => setReplyTo(null)} className="min-h-8 shrink-0 px-2 hover:text-foreground">
                  {labels.comments.cancelReply}
                </button>
              </p>
            )}
            <form onSubmit={sendComment} className="flex gap-2 border-t border-line p-3">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                maxLength={300}
                placeholder={labels.comments.placeholder}
                aria-label={labels.comments.placeholder}
                className="min-h-11 min-w-0 flex-1 rounded-full border border-line bg-surface px-4 outline-none focus:border-accent"
              />
              <button type="submit" disabled={sending || !draft.trim()} className="min-h-11 shrink-0 rounded-full bg-accent px-5 font-bold text-white disabled:opacity-50">
                {labels.comments.send}
              </button>
            </form>
          </section>
        )}
        {editFor && (
          <ShotEditor
            imageUrl={(() => {
              const x = angles.find((y) => y.id === editFor);
              return (x?.mediaType === "VIDEO" ? x.thumbUrl : x?.mediaUrl) ?? null;
            })()}
            locale={locale}
            labels={labels.edit}
            initialFilter={lookOf(editFor).filter}
            initialStamp={lookOf(editFor).stamp}
            stampPreview={stampText(new Date(angles.find((y) => y.id === editFor)!.stampAt), locale)}
            soundName={soundByKey(soundOf(editFor).key) ? soundLabel(editFor) : null}
            busy={savingSound}
            onSave={(filter, stamp) => saveLook(editFor, filter, stamp)}
            onSound={() => {
              setSoundFor(editFor);
              setEditFor(null);
            }}
            hasCaption={!!captionOf(editFor)}
            placeName={placeOf(editFor)?.name ?? null}
            moment={momentEdit}
            angleId={angles.find((y) => y.id === editFor)?.isMine ? editFor : undefined}
            onRemovePlace={() => removePlace(editFor)}
            onCaption={() => {
              setCaptionFor(editFor);
              setEditFor(null);
            }}
            onClose={() => setEditFor(null)}
          />
        )}
        {captionFor && (
          <CaptionEditor
            angleId={captionFor}
            imageUrl={(() => {
              const x = angles.find((y) => y.id === captionFor);
              return (x?.mediaType === "VIDEO" ? x.thumbUrl : x?.mediaUrl) ?? null;
            })()}
            filter={filterCss(lookOf(captionFor).filter)}
            initial={captionOf(captionFor)}
            labels={labels.caption}
            onSaved={(caption) => {
              setCaptions((m) => new Map(m).set(captionFor, caption));
              setCaptionFor(null);
            }}
            onClose={() => setCaptionFor(null)}
          />
        )}
        {similar && (
          <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50" onClick={() => setSimilar(null)}>
            <section
              role="dialog"
              aria-modal="true"
              aria-label={labels.similar.title}
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[80dvh] w-full max-w-xl flex-col gap-3 overflow-y-auto rounded-t-3xl bg-background p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-foreground shadow-2xl"
            >
              <header className="flex items-center justify-between">
                <h2 className="text-lg font-extrabold">{labels.similar.title}</h2>
                <button type="button" onClick={() => setSimilar(null)} aria-label={labels.similar.close} className="flex size-10 items-center justify-center rounded-full hover:bg-surface">
                  <svg viewBox="0 0 24 24" className="size-5 stroke-current" fill="none" strokeWidth="2.4" strokeLinecap="round">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </header>
              {similar.shots.length ? (
                <ul className="grid grid-cols-3 gap-1.5">
                  {similar.shots.map((s) => (
                    <li key={s.id} className="relative aspect-[3/4] overflow-hidden rounded-2xl bg-surface">
                      <Link prefetch={false} href={`/m/${s.momentCode}#angle-${s.id}`} className="block size-full">
                        {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URLs */}
                        {s.coverUrl && <img src={s.coverUrl} alt={s.title} loading="lazy" className="size-full object-cover" />}
                        {s.video && (
                          <span aria-hidden="true" className="absolute end-1.5 top-1.5 rounded-full bg-black/55 px-1.5 text-xs text-white">
                            ▶
                          </span>
                        )}
                        <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/75 to-transparent p-1.5 pt-5 text-xs font-bold text-white">{s.title}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-2xl bg-surface p-4 text-sm text-muted">{labels.similar.empty}</p>
              )}
            </section>
          </div>
        )}
        {soundFor && (
          <SoundPicker
            locale={locale}
            labels={labels.sounds}
            initialKey={soundOf(soundFor)?.key ?? null}
            initialMute={soundOf(soundFor)?.mute}
            initialLyrics={soundOf(soundFor)?.lyrics}
            lyricsToggle
            isVideo={angles.find((x) => x.id === soundFor)?.mediaType === "VIDEO"}
            busy={savingSound}
            onSave={(key, mute, lyrics) => saveSound(soundFor, key, mute, lyrics)}
            onClose={() => setSoundFor(null)}
          />
        )}
        {reportTarget && <ReportSheet key={JSON.stringify(reportTarget)} target={reportTarget} labels={labels.report} admin={admin} onClose={() => setReportTarget(null)} />}
        {moveFor && <MoveSheet key={moveFor} angleId={moveFor} onClose={() => setMoveFor(null)} onMoved={moved} />}
      </dialog>
      {/* «⬇️ اللحظة الجاية», carried on to inside the viewer: the next moment's gallery, out of
          sight (only its viewer shows, on top of everything), and so on after it. */}
      {chain && (
        <div className="fixed left-0 top-0 h-0 w-0 overflow-hidden">
          <AngleGallery
            key={chain.code}
            angles={chain.angles}
            locale={locale}
            labels={labels}
            canReact={canReact}
            admin={admin}
            viewerId={viewerId}
            share={{ url: chain.url, title: chain.title }}
            altBase={chain.title}
            continueTo={continueTo ? { code: chain.code, next: chain.next, labels: continueTo.labels } : undefined}
            cardLabel={cardLabel}
            statusLabel={statusLabel}
            saveLabel={saveLabel}
            autoOpen
            arrived={slid}
            onShown={() => shownRef.current()}
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination
            onLeave={() => window.location.assign(`/m/${chain.code}`)}
            onBack={comeBack}
          />
        </div>
      )}
    </>
  );
}
