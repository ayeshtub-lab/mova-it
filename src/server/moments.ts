import { staffOver } from "@/lib/staff";
import { randomInt } from "node:crypto";
import { Visibility } from "@/generated/prisma/enums";
import type { User } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { normalize } from "@/lib/arabic";
import { placeViews, resolvePlaceText, validPlaceId } from "@/server/places";
import { hlsUrl } from "@/server/stream";
import { captionView } from "@/server/caption";
import { computeWhyNowScore } from "@/lib/movaEngine";
import { coverOf, publicCover, viewUrl } from "@/server/media";
import { commentCounts } from "@/server/comments";
import { viewCounts } from "@/server/profile";
import { forgetPictures } from "@/server/picture-cache";
import { reactionsFor, savedFor } from "@/server/reactions";
import { screenText } from "@/server/screening";
import { isNew } from "@/lib/site";
import { isPeopleKey } from "@/lib/sounds";

// No 0/O, 1/I/L: codes get read aloud and typed from screenshots.
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_LENGTH = 6;

export class MomentError extends Error {
  constructor(public code: "invalid_title" | "invalid_place" | "not_found" | "code_exhausted" | "official_required" | "forbidden" | "invalid" | "invalid_description" | "description_blocked") {
    super(code);
  }
}

export const DESCRIPTION_MAX = 150;

export const newCode = () =>
  Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");

const clean = (value: unknown, max: number) => {
  if (typeof value !== "string") return null;
  const text = value.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
  return text.length >= 1 && text.length <= max ? text : null;
};

export type CreateMomentInput = {
  title: unknown;
  description?: unknown;
  placeName?: unknown;
  placeId?: unknown; // picked from the suggestions (src/server/places.ts)
  visibility?: unknown;
  // Starting without a name: this placeholder («لحظة جديدة») stands in until the creator names it at «نشر».
  untitled?: string;
  kind?: unknown; // "STORY": «مع الوقت», one thing followed over time; anything else: a moment
};

export async function createMoment(creator: User, input: CreateMomentInput) {
  const typed = clean(input.title, 80);
  const blank = typeof input.title !== "string" || !input.title.trim();
  const title = typed ?? (blank ? clean(input.untitled, 80) : null);
  if (!title) throw new MomentError("invalid_title");
  const placeName = input.placeName == null || input.placeName === "" ? null : clean(input.placeName, 60);
  if (input.placeName && !placeName) throw new MomentError("invalid_place");
  // The standard place: the one picked, else the one the text names («ارطاس» → أرطاس). The
  // text stays only when it says more than the place («برك سليمان»).
  const placeId = (await validPlaceId(input.placeId)) ?? (await resolvePlaceText(placeName));
  const place = placeId ? await db.place.findUnique({ where: { id: placeId }, select: { nameAr: true } }) : null;
  const spot = place && placeName && normalize(placeName) === normalize(place.nameAr) ? null : placeName;
  const description = input.description == null || input.description === "" ? null : clean(input.description, DESCRIPTION_MAX);
  if (input.description && !description) throw new MomentError("invalid_description");
  const visibility = Object.values(Visibility).includes(input.visibility as Visibility)
    ? (input.visibility as Visibility)
    : Visibility.FRIENDS;
  // «للكل» is for official (Google) accounts only.
  if (visibility === Visibility.PUBLIC && creator.isGuest) throw new MomentError("official_required");
  // Everyone reads a public description: it must pass the check first (fail-closed).
  if (visibility === Visibility.PUBLIC && description && (await screenText(description)).result !== "allowed") throw new MomentError("description_blocked");

  // Users create everyday moments and «مع الوقت» stories; BIG and DAILY moments are scheduled by Zawmo.
  const kind = input.kind === "STORY" ? ("STORY" as const) : ("EVERYDAY" as const);
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newCode();
    if (await db.moment.findUnique({ where: { code }, select: { id: true } })) continue;
    return db.moment.create({
      data: {
        code,
        title,
        named: !!typed,
        description,
        placeName: spot,
        placeId,
        visibility,
        creatorId: creator.id,
        kind,
        participants: { create: { userId: creator.id, role: "HOST" } },
      },
    });
  }
  throw new MomentError("code_exhausted");
}

// Holding the code means you were invited, whatever the visibility; visibility only
// decides who can discover the moment in feeds. Hidden moments stay with their creator.
async function findViewable(code: string, viewer: User | null) {
  const moment = await db.moment.findUnique({ where: { code: code.toUpperCase() } });
  if (!moment) return null;
  if (moment.status === "HIDDEN" && moment.creatorId !== viewer?.id) return null;
  // «📸 ضيف صورك»: a holding moment is never a page (its owner is sent to /add — the moment's page).
  if (moment.inbox) return null;
  return moment;
}

export async function joinMoment(code: string, user: User) {
  const moment = await findViewable(code, user);
  if (!moment) throw new MomentError("not_found");
  await db.participant.upsert({
    where: { momentId_userId: { momentId: moment.id, userId: user.id } },
    create: { momentId: moment.id, userId: user.id, role: "VIEWER" },
    update: {},
  });
  return moment;
}

// "Give to get": until a viewer adds an angle of their own, they see only the first
// angle; the rest come back as a count, with no ids or media for the locked ones.
// «📖 سور من القرآن» (src/server/quran-recite.ts): the names of the recitations on these shots — no
// query when none of them has a member's sound («u…»).
async function recitations(keys: (string | null)[]) {
  const people = [...new Set(keys.filter((k): k is string => isPeopleKey(k)))];
  if (!people.length) return new Map<string, string>();
  const rows = await db.userSound.findMany({ where: { key: { in: people }, category: "quran", status: "public" }, select: { key: true, name: true } });
  return new Map(rows.map((r) => [r.key, r.name]));
}

export async function getMomentView(code: string, viewer: User | null) {
  const moment = await findViewable(code, viewer);
  if (!moment) return null;

  const now = new Date();
  const [angles, participantCount, creator] = await Promise.all([
    db.angle.findMany({
      where: {
        momentId: moment.id,
        status: "READY",
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      include: { contributor: { select: { displayName: true, isGuest: true, avatarUrl: true, verified: true } } },
      orderBy: [{ capturedAt: "asc" }, { uploadedAt: "asc" }],
    }),
    db.participant.count({ where: { momentId: moment.id } }),
    db.user.findUnique({ where: { id: moment.creatorId }, select: { displayName: true, isGuest: true } }),
  ]);

  const isCreator = viewer?.id === moment.creatorId;
  const hasContributed = !!viewer && angles.some((a) => a.contributorId === viewer.id);
  // A shot that is clearly someone else's (screening «repost») stays with its owner and the
  // moment's creator when the moment is public: everyone else never sees it.
  const shown = moment.visibility === Visibility.PUBLIC ? angles.filter((a) => (a.screening !== "repost" && a.screening !== "error") || isCreator || a.contributorId === viewer?.id) : angles;
  // Public moments (and «لحظة اليوم» with them, since 2026-10-26) are open to everyone;
  // "give to get" is for friends/link moments only.
  // A «مع الوقت» story is its owner's alone to add to: whoever holds it sees all of it.
  const unlocked = isCreator || hasContributed || moment.kind === "STORY" || moment.visibility === Visibility.PUBLIC;
  const visible = unlocked ? shown : shown.slice(0, 1);
  const visibleIds = visible.map((a) => a.id);
  // Views and likes are shown to everyone.
  const contributorIds = [...new Set(visible.map((a) => a.contributorId))];
  const [reactions, comments, views, saved, follows, places, recited] = await Promise.all([
    reactionsFor(visibleIds, viewer),
    commentCounts(visibleIds),
    viewCounts(visibleIds),
    savedFor(visibleIds, viewer),
    viewer ? db.follow.findMany({ where: { followerId: viewer.id, followingId: { in: contributorIds } }, select: { followingId: true } }) : [],
    placeViews([moment.placeId, ...visible.map((a) => a.placeId)]),
    recitations(visible.map((a) => a.soundKey)),
  ]);
  const following = new Set(follows.map((f) => f.followingId));
  const everyone = moment.visibility === Visibility.PUBLIC && moment.status === "ACTIVE" && moment.kind !== "DAILY" && !moment.demo;

  return {
    id: moment.id,
    code: moment.code,
    title: moment.title,
    titleEn: moment.titleEn,
    named: moment.named,
    description: moment.description,
    kind: moment.kind,
    visibility: moment.visibility,
    demo: moment.demo,
    placeName: moment.placeName,
    place: moment.placeId ? (places.get(moment.placeId) ?? null) : null,
    createdAt: moment.createdAt,
    lastActivityAt: moment.lastActivityAt,
    creatorName: creator?.displayName ?? null,
    creatorId: moment.creatorId,
    // Their profile (/u/ID), when they have one — guests don't.
    creatorProfileId: creator && !creator.isGuest ? moment.creatorId : null,
    participantCount,
    angleCount: shown.length,
    lockedCount: shown.length - visible.length,
    // (manage: the owner, or Zawmo's admin on a public moment — src/lib/staff.ts.)
    viewer: { isCreator, manage: isCreator || staffOver(viewer, moment), hasContributed, canPick: !!viewer?.verified && moment.visibility === Visibility.PUBLIC && moment.kind !== "DAILY" && !moment.demo },
    angles: await Promise.all(
      visible.map(async (a) => ({
        id: a.id,
        mediaType: a.mediaType,
        presence: a.presence,
        soundKey: a.soundKey,
        recitation: (a.soundKey && recited.get(a.soundKey)) ?? null,
        muteOriginal: a.muteOriginal,
        lyrics: a.lyrics,
        filter: a.filter,
        stamp: a.stamp,
        caption: await captionView(a.caption),
        takenAt: a.capturedAt ?? a.uploadedAt,
        // The retro stamp shows when the shot was shared from the phone, not the file's own date
        // (a gallery photo's metadata can be days old, or wrong).
        stampAt: a.uploadedAt,
        contributorName: a.contributor.displayName,
        aiText: a.aiText,
        // «📝 حكايات الصور»: its owner's own words, under it in the viewer (2 lines, «المزيد» for all).
        note: a.note,
        // Its own name («فنجان قهوة بين الأشجار»), shown on it in the viewer (2026-10-17).
        aiTitle: a.aiTitle || null,
        aiTitleEn: a.aiTitleEn || null,
        aiTextEn: a.aiTextEn || null,
        contributorVerified: a.contributor.verified,
        contributorAvatar: a.contributor.avatarUrl,
        // Official accounts have a profile page; guests don't.
        profileId: a.contributor.isGuest ? null : a.contributorId,
        capturedAt: a.capturedAt,
        uploadedAt: a.uploadedAt,
        isNew: isNew(a.uploadedAt, now),
        picked: !!a.pickedAt,
        durationSec: a.durationSec,
        width: a.width,
        height: a.height,
        // A public photo full size: the lasting address too (src/app/i); a video plays from storage.
        // A public video too (src/app/v): never a signed address that expires in Google's index.
        mediaUrl: everyone && a.screening === "allowed" ? (a.mediaType === "PHOTO" ? `/i/${a.id}.jpg` : `/v/${a.id}.mp4`) : await viewUrl(a.mediaPath),
        // Videos: the adaptive stream once Cloudflare has it (the file above stays the fallback).
        hlsUrl: a.mediaType === "VIDEO" ? hlsUrl(a) : null,
        thumbUrl: everyone && a.screening === "allowed" && a.thumbPath ? `/i/${a.id}.jpg` : await viewUrl(a.thumbPath),
        // A public moment's shots: at their lasting address, for search engines (see publicCover).
        gridUrl: everyone && a.screening === "allowed" ? await publicCover(a) : await coverOf(a),
        // Where it was taken («📍 بيت لحم ✓»); its owner may remove or change it.
        place: a.placeId ? (places.get(a.placeId) ?? null) : null,
        placeVerified: a.placeVerified,
        // The weather it was taken in (src/server/weather.ts), when known.
        weather: a.weather,
        weatherTemp: a.weatherTemp,
        likes: reactions.get(a.id)!,
        saved: saved.has(a.id),
        // Follow straight from the viewer (official accounts, not yourself).
        following: following.has(a.contributorId),
        commentCount: comments.get(a.id) ?? 0,
        canDelete: !!viewer && (a.contributorId === viewer.id || isCreator || staffOver(viewer, moment)),
        // 🔀 «انقلها»: Zawmo's accounts move a shot to the moment of its topic (src/server/move-shot.ts).
        canMove: staffOver(viewer, moment) && moment.kind !== "DAILY",
        isMine: !!viewer && a.contributorId === viewer.id,
        // «🔒 مش من تصويرك؟»: shown to its owner (src/server/screening.ts, «repost»).
        repost: a.screening === "repost",
        views: views.get(a.id) ?? 0,
      })),
    ),
  };
}

// "My moments": everything the user created or took part in, most recently active first.
// The cover is the LATEST shot the user added there himself (his call, 2026-10-17 — each person
// sees their own newest addition, not someone else's); a moment they haven't added to yet shows its
// latest shot of all. (Its link preview and search image stay its first angle.)
export async function listMyMoments(user: User, limit = 20) {
  const now = new Date();
  const moments = await db.moment.findMany({
    where: {
      participants: { some: { userId: user.id } },
      OR: [{ status: "ACTIVE" }, { creatorId: user.id }],
      // Only moments with a published shot: one started and never published doesn't show
      // (the hourly clean-up deletes it, src/server/angles.ts).
      angles: { some: { status: "READY" } },
    },
    orderBy: { lastActivityAt: "desc" },
    take: limit,
    include: {
      _count: { select: { participants: true } },
      angles: {
        where: { status: "READY", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        orderBy: { uploadedAt: "desc" },
        select: { mediaType: true, mediaPath: true, thumbPath: true, smallPath: true, contributorId: true },
      },
    },
  });

  const places = await placeViews(moments.map((m) => m.placeId));
  return Promise.all(
    moments.map(async (m) => {
      const cover = m.angles.find((a) => a.contributorId === user.id) ?? m.angles[0];
      return {
        code: m.code,
        title: m.title,
        // Its English name, once written (public moments — src/server/translate.ts): on an English page.
        titleEn: m.titleEn,
        // The standard place's name when there is one («بيت لحم»), else what was typed.
        placeName: (m.placeId && places.get(m.placeId)?.name) || m.placeName,
        placeNameEn: (m.placeId && places.get(m.placeId)?.nameEn) || null,
        lastActivityAt: m.lastActivityAt,
        isCreator: m.creatorId === user.id,
        angleCount: m.angles.length,
        participantCount: m._count.participants,
        coverUrl: cover ? await coverOf(cover) : null,
      };
    }),
  );
}

// Candidates: public moments, moments the viewer is part of, and friends-only moments
// by people the viewer follows. Ranked by "why now" (recent activity × richness).
export async function listFeed(viewer: User | null, limit = 20) {
  const or = [{ visibility: Visibility.PUBLIC, demo: false }] as object[];
  if (viewer) {
    or.push({ participants: { some: { userId: viewer.id } } });
    or.push({ visibility: Visibility.FRIENDS, creator: { followers: { some: { followerId: viewer.id } } } });
  }

  const candidates = await db.moment.findMany({
    where: { status: "ACTIVE", OR: or },
    orderBy: { lastActivityAt: "desc" },
    take: 100,
    include: {
      _count: { select: { participants: true, angles: { where: { status: "READY" } } } },
    },
  });

  const places = await placeViews(candidates.map((m) => m.placeId));
  return candidates
    .map((m) => ({
      code: m.code,
      title: m.title,
      kind: m.kind,
      placeName: (m.placeId && places.get(m.placeId)?.name) || m.placeName,
      lastActivityAt: m.lastActivityAt,
      angleCount: m._count.angles,
      participantCount: m._count.participants,
      score: computeWhyNowScore(m.lastActivityAt, m._count.angles, m._count.participants),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.min(Math.max(limit, 1), 50));
}

// The creator changes who can see their moment. «للكل» needs an official account.
// Returns the moment so the caller can check older angles before they go public.
export async function setMomentVisibility(user: User, code: string, raw: unknown) {
  const visibility = Object.values(Visibility).includes(raw as Visibility) ? (raw as Visibility) : null;
  if (!visibility) throw new MomentError("invalid");
  const moment = await db.moment.findUnique({ where: { code: code.toUpperCase() } });
  if (!moment) throw new MomentError("not_found");
  if (moment.creatorId !== user.id) throw new MomentError("forbidden");
  if (visibility === Visibility.PUBLIC && user.isGuest) throw new MomentError("official_required");
  const updated = await db.moment.update({ where: { id: moment.id }, data: { visibility } });
  if (moment.visibility === Visibility.PUBLIC && visibility !== Visibility.PUBLIC) {
    forgetPictures((await db.angle.findMany({ where: { momentId: moment.id }, select: { id: true } })).map((a) => a.id));
  }
  return updated;
}

// «لحظة اليوم» is started by the Zawmo system account: public, kind DAILY.
export async function createDailyMoment(system: User, title: string) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newCode();
    if (await db.moment.findUnique({ where: { code }, select: { id: true } })) continue;
    return db.moment.create({
      data: {
        code,
        title: title.slice(0, 80),
        kind: "DAILY",
        visibility: Visibility.PUBLIC,
        creatorId: system.id,
        participants: { create: { userId: system.id, role: "HOST" } },
      },
    });
  }
  throw new MomentError("code_exhausted");
}

// «تعديل»: the moment's creator changes its title and description (a public description is
// checked first, like at creation).
export async function updateMomentDetails(user: User, code: string, input: { title?: unknown; description?: unknown }) {
  const moment = await db.moment.findUnique({ where: { code: code.toUpperCase() } });
  if (!moment) throw new MomentError("not_found");
  if ((moment.creatorId !== user.id && !staffOver(user, moment)) || moment.kind === "DAILY") throw new MomentError("forbidden");
  const title = clean(input.title, 80);
  if (!title) throw new MomentError("invalid_title");
  const description = input.description == null || input.description === "" ? null : clean(input.description, DESCRIPTION_MAX);
  if (input.description && !description) throw new MomentError("invalid_description");
  if (moment.visibility === Visibility.PUBLIC && description && description !== moment.description && (await screenText(description)).result !== "allowed") {
    throw new MomentError("description_blocked");
  }
  // Cleared by its creator: kept empty (""), so a new shot's line does not fill it again.
  const kept = description ?? (moment.description !== null ? "" : null);
  // Their own words from now on: Zawmo stops rewriting it from the shots (moment-summary.ts). Only
  // the title changed: the description is still Zawmo's, and goes on growing with the moment.
  const own = kept !== moment.description ? { descriptionAuto: false } : {};
  return db.moment.update({ where: { id: moment.id }, data: { title, named: true, titleEn: null, description: kept, ...own } });
}
