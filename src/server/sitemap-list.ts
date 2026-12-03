import { sitemapParts } from "@/server/montage/parts";
import { sitemapReels } from "@/server/reel";
import { buildVideoCards, videoTopics } from "@/server/videos";
import { videoTopicPath } from "@/lib/video-topics";
import { CARDS_PUBLIC, cardImage } from "@/lib/card-styles";
import { sitemapCards } from "@/server/cards";
import { sitemapSeasons } from "@/server/seasons";
import { sitemapToday } from "@/server/today";
import type { MetadataRoute } from "next";
import { CANONICAL_HOST } from "@/lib/hosts";
import { EN_INDEXED, enIndexable, inLocale } from "@/i18n/config";
import { SOUNDS } from "@/lib/sounds";
import { eventPath, findEvents } from "@/server/events";
import { topicIndex, topicPath } from "@/server/topics";
import { twinFamilies } from "@/lib/tag-twins";
import { sitemapAuthors, sitemapEntries, sitemapShots, sitemapSoundKeys, sitemapTags, shotOrdinals, shotPath, shotTitle } from "@/server/seo";

// The pages Google should know about: the home page, public moments (with all their shots'
// pictures, for Google Images) and places with shots; each public VIDEO on its own page (Google
// Video needs a page per video) and each public photo on its own page too (since 2026-10-14, the
// owner's call: found from the map, not only through its moment — lower priority than the
// moment); the members who shot them (/u/ID, with a public shot); #hashtag pages with a few
// moments, and the sound pages people used.
// Focused (2026-10-18): Google gives a young site few visits a day, and spent them on thin pages —
// 166 pages found but never fetched, while the strong ones waited. So the map lists tags of 5
// moments or more (one spelling of each: «الارض» and «الأرض» are one), sounds on 3 shots or more,
// places of 3 shots or more. The other pages stay open to people and links; just not pushed.
// Written out by src/app/sitemap.xml/route.ts (in the order Google's schema asks — 2026-10-19).
// Focused again (2026-10-29): 2159 addresses, 280 indexed and 759 «found but not indexed» — a site a
// month old pushing more pages than Google will trust it with. Out of the map for now (the pages stay
// open, linked and indexable): the English copies (923 — the Arabic first; each page still points to
// its English twin with hreflang) and a photo's own page (one picture and a line — its picture is
// still listed under its moment, for Google Images).
const EN_IN_SITEMAP = false;
const PHOTO_PAGES_IN_SITEMAP = false;
// …back for 200 of them, a test (his OK 3/12 «رجعهم»): every photo has its own title (Gemini's
// aiTitle — «فنجان قهوة مع شوكولاتة»), and those exact titles won our rare-search clicks at #1, but
// out of the map Google only saw them under their moment's broad title. Trust has grown since 29/10
// (1,110 pages indexed, was 280). Titles in the searcher's own words: they start with «صور/صورة» (his
// catch 3/12: «ثمار تين طازجة في وعاء وردي» describes a picture, nobody searches it — the longest titles
// were the most descriptive), 5–8 words, no other photo sharing the title; uploaded before the test
// began, oldest first — a fixed set, so it can be measured (indexed count, long-tail clicks).
const PHOTO_TEST_SIZE = 200;
const PHOTO_TEST_BEFORE = new Date("2026-12-04T00:00:00+02:00");
function photoTestIds(shots: { id: string; mediaType: string; note: string | null; aiTitle: string | null; uploadedAt: Date }[]) {
  const words = (t: string) => t.trim().split(/\s+/).length;
  const seen = new Map<string, number>();
  for (const s of shots) if (s.aiTitle) seen.set(s.aiTitle.trim(), (seen.get(s.aiTitle.trim()) ?? 0) + 1);
  return new Set(
    shots
      .filter((s) => s.mediaType === "PHOTO" && !s.note?.trim() && s.aiTitle && s.uploadedAt < PHOTO_TEST_BEFORE)
      .filter((s) => /^صور(ة)?\s/.test(s.aiTitle!.trim()) && seen.get(s.aiTitle!.trim()) === 1 && words(s.aiTitle!) >= 5 && words(s.aiTitle!) <= 8)
      .sort((a, b) => a.uploadedAt.getTime() - b.uploadedAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, PHOTO_TEST_SIZE)
      .map((s) => s.id),
  );
}
// The English map of its own (2026-11-20, his OK): its 200 strongest pages, measured apart.
const EN_SITEMAP_SIZE = 200;

// One page per family (src/lib/tag-twins.ts): «خيرات_الارض» and «خيرات_الأرض», or #قهوة and
// #صور_قهوة_حقيقية («صور قهوة حقيقية» both) — the main one, the one the others point to, listed
// when the family has 5 moments (it shows them all), with the newest of them as its date.
function oneSpelling<T extends { tag: string; count: number; updatedAt: Date }>(tags: T[]) {
  const fams = twinFamilies(tags);
  return tags
    .filter((t) => fams.get(t.tag)!.main === t.tag && fams.get(t.tag)!.count >= 5)
    .map((t) => ({ ...t, updatedAt: new Date(Math.max(...fams.get(t.tag)!.members.map((m) => tags.find((x) => x.tag === m)!.updatedAt.getTime()))) }));
}

// lang "en": only the English pages, the strongest EN_SITEMAP_SIZE (src/app/sitemap-en.xml).
export async function sitemapList(lang: "ar" | "en" = "ar"): Promise<MetadataRoute.Sitemap> {
  const base = `https://${CANONICAL_HOST}`;
  const [{ moments, places }, shots, tags, sounds, events, topics, authors, parts, cards, seasons, today, reels, vTopics] = await Promise.all([
    sitemapEntries(),
    sitemapShots(),
    sitemapTags(undefined, 1),
    sitemapSoundKeys(undefined, 3),
    findEvents({ since: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000) }),
    topicIndex(),
    sitemapAuthors(),
    sitemapParts(),
    CARDS_PUBLIC ? sitemapCards() : [],
    sitemapSeasons(),
    sitemapToday(),
    lang === "ar" ? sitemapReels() : [],
    lang === "ar" ? buildVideoCards().then((cards) => videoTopics(cards)) : [],
  ]);
  const ordinals = shotOrdinals(shots);
  const photoTest = photoTestIds(shots);
  // A moment lists its shots' pictures too (newest first; Google reads up to 1000 a page).
  const pictures = new Map<string, string[]>();
  for (const s of shots) {
    const list = pictures.get(s.moment.code) ?? [];
    if (list.length < 100) list.push(`${base}/i/${s.id}.jpg`);
    pictures.set(s.moment.code, list);
  }
  const list: MetadataRoute.Sitemap = [
    { url: base, changeFrequency: "daily", priority: 1 },
    { url: `${base}/album`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${base}/films`, changeFrequency: "daily", priority: 0.8 },
    // «🎬 فيديوهات زاومو» (src/server/videos.ts): every video by topic, each linking to its watch page.
    ...(lang === "ar" ? [{ url: `${base}/videos`, changeFrequency: "daily" as const, priority: 0.8 }] : []),
    ...vTopics.map((t) => ({ url: `${base}${videoTopicPath(t.slug)}`, lastModified: new Date(t.videos[0].at), changeFrequency: "daily" as const, priority: 0.7 })),
    // «زاوية الموسم» (src/server/seasons.ts): a season's lasting page, from 3 moments.
    ...seasons.map((s) => ({ url: `${base}/season/${s.slug}`, lastModified: s.updatedAt, changeFrequency: "daily" as const, priority: 0.8 })),
    // «صور غروب اليوم»… (src/server/today.ts): today's real shots of a sky phenomenon, from 3 in the week.
    ...today.map((d) => ({ url: `${base}/today/${d.scene}`, lastModified: new Date(), changeFrequency: "daily" as const, priority: 0.8 })),
    { url: `${base}/guide/house`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${base}/guide/plant`, changeFrequency: "monthly", priority: 0.8 },
    ...places.filter((p) => p.shots >= 3).map((p) => ({ url: `${base}/p/${encodeURIComponent(p.slug)}`, lastModified: p.updatedAt, changeFrequency: "daily" as const, priority: 0.8 })),
    // «خيار في الخضر»: a place's topic pages (real ones only — src/server/topics.ts).
    ...topics.map((x) => ({ url: `${base}${topicPath(x.slug, x.topic)}`, lastModified: x.updatedAt, changeFrequency: "weekly" as const, priority: 0.7 })),
    // A moment: its pictures.
    ...moments.map((m) => ({ url: `${base}/m/${m.code}`, lastModified: m.updatedAt, changeFrequency: "weekly" as const, priority: 0.6, images: pictures.get(m.code) })),
    // Its film in parts of up to 40 seconds (src/server/montage/parts.ts), each on its own watch page.
    ...parts.map((p) => ({
      url: `${base}/m/${p.code}/film/${p.part}`,
      lastModified: p.at,
      changeFrequency: "monthly" as const,
      priority: 0.6,
      videos: [{ title: p.title, description: `${p.title} — فيديو حقيقي من لقطات الناس على زاومو`, thumbnail_loc: `${base}/i/${p.code}-${p.part}.jpg`, content_loc: `${base}/v/${p.code}-${p.part}.mp4`, publication_date: p.at.toISOString(), ...(p.durationSec ? { duration: Math.max(1, Math.round(p.durationSec)) } : {}) }],
    })),
    // «✨ حالة بكبسة» (src/server/reel.ts): a member's status video, on its own watch page (Arabic).
    ...reels.map((r) => {
      const title = `${r.line} — فيديو من «${r.moment.title}»`;
      return {
        url: `${base}/r/${r.id}`,
        lastModified: r.createdAt,
        changeFrequency: "monthly" as const,
        priority: 0.5,
        videos: [{ title, description: `${title} — صوّره ${r.user.displayName} على زاومو`, thumbnail_loc: `${base}/i/r-${r.id}.jpg`, content_loc: `${base}/v/r-${r.id}.mp4`, publication_date: r.createdAt.toISOString(), ...(r.seconds ? { duration: Math.max(1, Math.round(r.seconds)) } : {}) }],
      };
    }),
    // Its film (every angle in one video), on its own watch page.
    // (Not once the moment has parts — they replace it — nor an old film past 40 seconds.)
    ...moments
      .filter((m) => m.film && !parts.some((p) => p.code === m.code) && (m.film.durationSec ?? 0) <= 40.5)
      .map((m) => ({
        url: `${base}/m/${m.code}/film`,
        lastModified: m.film!.at,
        changeFrequency: "weekly" as const,
        priority: 0.5,
        videos: [{ title: `فيديو «${m.title}» من كل الزوايا`, description: `${m.title} — فيديو اللحظة من كل الزوايا على زاومو`, thumbnail_loc: `${base}/m/${m.code}/opengraph-image`, content_loc: `${base}/v/${m.code}.mp4`, publication_date: m.film!.at.toISOString(), ...(m.film!.durationSec ? { duration: Math.max(1, Math.round(m.film!.durationSec)) } : {}) }],
      })),
    ...shots.filter((s) => s.mediaType === "VIDEO").map((s) => {
      const title = shotTitle(s, "ar", ordinals.get(s.id));
      const image = `${base}/i/${s.id}.jpg`;
      return {
        url: `${base}${shotPath(s)}`,
        lastModified: s.uploadedAt,
        changeFrequency: "monthly" as const,
        priority: 0.5,
        images: [image],
        videos: [{ title, description: `${title} — ${s.contributor.displayName}`, thumbnail_loc: image, content_loc: `${base}/v/${s.id}.mp4`, publication_date: s.uploadedAt.toISOString(), ...(s.durationSec ? { duration: Math.max(1, Math.round(s.durationSec)) } : {}) }],
      };
    }),
    // A photo's own page too (its picture, who shot it, where): found from the map, not only
    // through its moment. Back for a photo with its owner's story («📝 حكايات الصور», his OK
    // 20/11): not «one picture and a line» but words of its own — and out of the map, Google
    // knew none of 12–19/11's photo pages a week on (the moment's page re-read every few weeks).
    ...shots
      .filter((s) => s.mediaType === "PHOTO" && (PHOTO_PAGES_IN_SITEMAP || !!s.note?.trim() || photoTest.has(s.id)))
      .map((s) => ({ url: `${base}${shotPath(s)}`, lastModified: s.uploadedAt, changeFrequency: "monthly" as const, priority: 0.4, images: [`${base}/i/${s.id}.jpg`] })),
    // Who shot them: a member's page with their public shots (E-E-A-T).
    ...authors.map((a) => ({ url: `${base}/u/${a.id}`, lastModified: a.updatedAt, changeFrequency: "weekly" as const, priority: 0.5 })),
    // A day's rain, snow, sunset… in one area (src/server/events.ts): 3 shots by 2 people at least.
    ...events.map((e) => ({ url: `${base}${eventPath(e)}`, lastModified: e.updatedAt, changeFrequency: "daily" as const, priority: 0.7 })),
    ...oneSpelling(tags).map((t) => ({ url: `${base}/tag/${encodeURIComponent(t.tag)}`, lastModified: t.updatedAt, changeFrequency: "daily" as const, priority: 0.6 })),
    ...SOUNDS.filter((s) => sounds.has(s.key)).map((s) => ({ url: `${base}/sound/${s.key}`, lastModified: sounds.get(s.key), changeFrequency: "weekly" as const, priority: 0.4 })),
    // «💌 بطاقات» (src/server/cards.ts sitemapCards): the page and the cards sent on, from 12 cards.
    ...(cards.length ? [{ url: `${base}/cards`, changeFrequency: "daily" as const, priority: 0.6 }] : []),
    ...cards.map((c) => ({ url: `${base}/c/${c.id}`, lastModified: c.createdAt, changeFrequency: "monthly" as const, priority: 0.4, images: [`${base}${cardImage(c)}`] })),
    { url: `${base}/privacy`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${base}/terms`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${base}/child-safety`, changeFrequency: "yearly", priority: 0.2 },
  ];
  // Zawmo in English (2026-10-21): once the English pages are open to Google (EN_INDEXED), each of
  // phase 1's pages that has its English words gets its /en address too, both tied together
  // (hreflang), its videos under their English names.
  if (!EN_INDEXED || (lang === "ar" && !EN_IN_SITEMAP)) return lang === "en" ? [] : list;
  const englishTitle = new Map<string, string | null>([
    [base, "Zawmo"],
    ...moments.map((m) => [`${base}/m/${m.code}`, m.titleEn] as const),
    ...parts.map((p) => [`${base}/m/${p.code}/film/${p.part}`, p.titleEn] as const),
    ...shots.map((s) => [`${base}${shotPath(s)}`, s.aiTitleEn] as const),
  ]);
  const english: MetadataRoute.Sitemap = [];
  for (const entry of list) {
    const path = entry.url.slice(base.length) || "/";
    const title = englishTitle.get(entry.url);
    if (!enIndexable(path) || !title) continue;
    const enUrl = `${base}${inLocale(path, "en")}`;
    entry.alternates = { languages: { ar: entry.url, en: enUrl, "x-default": entry.url } };
    english.push({
      ...entry,
      url: enUrl,
      videos: entry.videos?.map((v) => ({ ...v, title, description: `${title} — a real video from people on Zawmo` })),
    });
  }
  if (lang === "en") {
    // The English cards (2026-11-24, src/server/auto-cards.ts): their gallery and each card's page.
    // (2026-11-26) Added on top of the 200 strongest pages, not inside them: the first day they were
    // all cut off by the limit.
    const enCards = CARDS_PUBLIC ? await sitemapCards("en") : [];
    // «🎬 Zawmo Videos» (2026-12-03): the English videos pages, each tied to its Arabic one, on top too.
    const enTopics = await videoTopics(await buildVideoCards(), "en");
    const tied = (path: string) => ({ url: `${base}${inLocale(path, "en")}`, alternates: { languages: { ar: `${base}${path}`, en: `${base}${inLocale(path, "en")}`, "x-default": `${base}${path}` } } });
    const videos: MetadataRoute.Sitemap = [
      { ...tied("/videos"), changeFrequency: "daily", priority: 0.8 },
      ...enTopics.map((t) => ({ ...tied(videoTopicPath(t.slug)), lastModified: new Date(t.videos[0].at), changeFrequency: "daily" as const, priority: 0.7 })),
    ];
    const cards: MetadataRoute.Sitemap = enCards.length ? [{ url: `${base}/en/cards`, changeFrequency: "daily", priority: 0.6 }, ...enCards.map((c) => ({ url: `${base}/en/c/${c.id}`, lastModified: c.createdAt, changeFrequency: "monthly" as const, priority: 0.5, images: [`${base}${cardImage(c)}`] }))] : [];
    const time = (e: MetadataRoute.Sitemap[number]) => (e.lastModified ? new Date(e.lastModified).getTime() : 0);
    return [...english.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || time(b) - time(a)).slice(0, EN_SITEMAP_SIZE), ...videos, ...cards];
  }
  return [...list, ...english];
}
