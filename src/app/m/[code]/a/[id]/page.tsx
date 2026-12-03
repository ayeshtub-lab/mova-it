import { localizeShot } from "@/server/localize";
import { SpotAside } from "@/app/SpotAside";
import { CARDS_PUBLIC } from "@/lib/card-styles";
import { isStatusPilot } from "@/lib/status-pilot";
import { videoTestText, videoTestTitle, videoTestTopic } from "@/lib/video-test";
import { alternatesFor } from "@/i18n/alternates";
import { SendToFriend } from "@/app/SendToFriend";
import { StaffShotEdit } from "@/app/StaffEdit";
import { getCurrentUser } from "@/lib/session";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { Description } from "@/app/Description";
import { JsonLd } from "@/app/JsonLd";
import { SiteHeader } from "@/app/SiteHeader";
import { getDictionary, getLocale, type Dictionary } from "@/i18n/server";
import { imageRights, plain } from "@/lib/clip";
import { hashtagsIn } from "@/lib/hashtags";
import { isHubTag } from "@/lib/tag-hub";
import { tagFamily } from "@/server/tag-hub";
import { TODAY_LINK, todaySceneOf } from "@/server/today";
import { tagPhrase } from "@/lib/tag-phrase";
import { soundSearch } from "@/lib/sound-search";
import { filterCss } from "@/lib/filters";
import { CANONICAL_HOST } from "@/lib/hosts";
import { WEATHER_CREDIT, weatherLine } from "@/lib/weather";
import { publicShot, shotLabel, shotOrdinal, shotPath, shotTitle, siblingShots, type PublicShot } from "@/server/seo";
import { SaveFile } from "@/app/SaveFile";
import { topicLinkFor } from "@/server/videos";
import { readyBranded } from "@/server/branded";
import { PartShare } from "@/app/m/[code]/PartShare";

// One public shot on its own page: what Google Images and Google Video list (a moment's page
// holds many shots; a search result needs one). Friends-only shots have no such page.

// In the page's language (src/server/localize.ts): on /en its English words where written.
const loadShot = cache(async (id: string) => {
  const shot = await publicShot(id);
  return shot ? localizeShot(shot, await getLocale()) : null;
});

const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (_, key) => values[key] ?? "");
const placeName = (p: { nameAr: string; kind: string }) => (p.kind === "GOVERNORATE" ? `محافظة ${p.nameAr}` : p.nameAr);

function describe(shot: PublicShot, dict: Dictionary, locale: string) {
  const t = dict.shotPage;
  // The line written for the shot first (Arabic), then where it is from — as plain words.
  // (Its library sound's words too — «مع تلاوة …»: what it is heard with, for search.)
  const heard = locale === "ar" ? soundSearch(shot.soundKey) : null;
  // The owner's own words first («✍️ احكي عن صورتك»), on the Arabic page (they write in their language).
  // (Trimmed: a story may run to 1000 characters; the full text is on the page itself.)
  const own = locale === "ar" && shot.note ? `${[...shot.note].length > 220 ? `${[...shot.note].slice(0, 217).join("").trim()}…` : shot.note} — ` : "";
  if (shot.aiText) return plain(`${own}${shot.aiText}${heard ? ` — ${heard.phrase}` : ""} — ${fill(t.from, { title: shot.moment.title })}`);
  return plain(own + fill(t.description, {
    label: shotLabel(shot, locale),
    kind: shot.mediaType === "VIDEO" ? t.video : t.photo,
    name: shot.contributor.displayName,
    title: shot.moment.title,
  }));
}

// «🎬 فيديو للحالة والمونتاج» (the 2026-11-24 test, src/lib/video-test.ts): a title, a text and a
// download button for 15 videos, on the Arabic page.
function videoTest(shot: PublicShot, locale: string) {
  const topic = locale === "ar" && shot.mediaType === "VIDEO" ? videoTestTopic(shot.id) : null;
  if (!topic) return null;
  return { title: videoTestTitle(topic), text: videoTestText({ topic, what: plain(shot.aiTitle || shot.moment.title), seconds: shot.durationSec, by: shot.contributor.displayName }) };
}

export async function generateMetadata({ params }: PageProps<"/m/[code]/a/[id]">): Promise<Metadata> {
  const shot = await loadShot((await params).id);
  if (!shot) return {};
  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const test = videoTest(shot, locale);
  const title = test?.title ?? shotTitle(shot, locale, await shotOrdinal(shot));
  const description = test?.text ?? describe(shot, dict, locale);
  const image = `/i/${shot.id}.jpg`;
  return {
    title: title.endsWith(dict.meta.brand) ? title : `${title} · ${dict.meta.brand}`,
    description,
    alternates: await alternatesFor(shotPath(shot)),
    openGraph: { title, description, type: "website", siteName: dict.meta.brand, images: [{ url: image, alt: title }] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export default async function ShotPage({ params }: PageProps<"/m/[code]/a/[id]">) {
  const { code, id } = await params;
  const shot = await loadShot(id);
  if (!shot) notFound();
  if (shot.moment.code !== code) redirect(shotPath(shot));
  const [locale, viewer] = await Promise.all([getLocale(), getCurrentUser()]);
  const dict = await getDictionary(locale);
  const t = dict.shotPage;
  // Its own title, the same in the page's heading, the video's name and the tab — what the video
  // shows, never a place (his call, 2026-10-21).
  const test = videoTest(shot, locale);
  const title = test?.title ?? shotTitle(shot, locale, await shotOrdinal(shot));
  const isVideo = shot.mediaType === "VIDEO";
  const where = shot.place ? placeName(shot.place) : null;
  const at = shot.capturedAt ?? shot.uploadedAt;
  // The weather it was taken in («🌧️ مطر · 12°»), when known (src/server/weather.ts).
  const weather = weatherLine(shot.weather, shot.weatherTemp, locale);
  const sound = soundSearch(shot.soundKey, locale);
  // Its first hashtag that has a collection page (Arabic pages: the tags are Arabic words).
  // (By its family's main page — src/lib/tag-twins.ts — the one Google is told to show.)
  const firstHub = locale === "ar" ? (hashtagsIn(shot.aiText).find(isHubTag) ?? null) : null;
  const hubTag = firstHub ? (await tagFamily(firstHub)).main : null;
  // A sunset, the moon, rain…: the page of today's such shots from everyone (src/server/today.ts).
  const today = locale === "ar" ? todaySceneOf(shot) : null;
  // A video's page is its watch page: the video the one thing on it (Google, «Is on a watch page?
  // No — the video is supplementary content», 2026-10-22, after 16/10 put 12 covers under it). So
  // under a video, a few plain links; under a photo, the covers as before.
  const siblings = await siblingShots(shot, isVideo ? 4 : 12);
  // «🎬 فيديوهات زاومو» (2026-11-29): a video's topic page, as a plain link (not for the 15 test videos).
  // (2026-12-03) On its English page too, to the English topic page — by its card's topics (the
  // shot here is in the page's language; it was sorted by its Arabic words).
  const videoTopic = isVideo && !test ? await topicLinkFor({ key: `s-${shot.id}` }, locale) : null;
  // A video with a library sound plays its stamped copy (/v/ID.mp4 — src/app/v): its look is in it
  // already, so not laid on again here.
  const sounded = isVideo ? !!(await readyBranded(shot.id))?.sounded : false;
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Riyadh" }).format(at);

  const site = `https://${CANONICAL_HOST}`;
  const url = `${site}${shotPath(shot)}`;
  const momentUrl = `${site}/m/${shot.moment.code}`;
  const image = `${site}/i/${shot.id}.jpg`;
  const common = {
    "@id": `${url}#media`,
    url,
    name: title,
    description: test?.text ?? describe(shot, dict, locale),
    inLanguage: locale,
    ...(shot.aiText || sound ? { keywords: [...new Set([...hashtagsIn(shot.aiText), ...(sound?.tags ?? [])])].map((k) => k.replace(/_/g, " ")).join(", ") } : {}),
    // Who shot it, and their page (a guest has none).
    author: { "@type": "Person", name: shot.contributor.displayName, ...(shot.contributor.isGuest ? {} : { url: `${site}/u/${shot.contributorId}` }) },
    // (Google Images reads the picture's maker from «creator».)
    creator: { "@type": "Person", name: shot.contributor.displayName, ...(shot.contributor.isGuest ? {} : { url: `${site}/u/${shot.contributorId}` }) },
    ...(where ? { contentLocation: { "@type": "Place", name: where } } : {}),
    isPartOf: { "@id": `${momentUrl}#post` },
    publisher: { "@id": `${site}/#org` },
  };
  const media = isVideo
    ? {
        "@type": "VideoObject",
        ...common,
        thumbnailUrl: [image],
        // The words heard on it, when its sound is from the library (a verse, a duaa, a nasheed).
        ...(sound?.words ? { transcript: sound.words } : {}),
        uploadDate: shot.uploadedAt.toISOString(),
        dateModified: shot.uploadedAt.toISOString(), // (not updatedAt: shares and background jobs touch it — 2026-10-19)
        contentUrl: `${site}/v/${shot.id}.mp4`,
        ...(shot.durationSec ? { duration: `PT${Math.max(1, Math.round(shot.durationSec))}S` } : {}),
      }
    : {
        "@type": "ImageObject",
        ...common,
        contentUrl: image,
        caption: plain(shot.aiText ?? title),
        ...imageRights(shot.contributor.displayName, site),
        datePublished: shot.uploadedAt.toISOString(),
        dateModified: shot.uploadedAt.toISOString(),
        ...(shot.width && shot.height ? { width: shot.width, height: shot.height } : {}),
      };
  const crumbs = [
    { name: dict.meta.brand, item: site },
    ...(shot.place ? [{ name: placeName(shot.place), item: `${site}/p/${encodeURIComponent(shot.place.slug)}` }] : []),
    { name: plain(shot.moment.title), item: momentUrl },
    { name: title, item: url },
  ];
  const structured = {
    "@context": "https://schema.org",
    "@graph": [media, { "@type": "BreadcrumbList", itemListElement: crumbs.map((c, i) => ({ "@type": "ListItem", position: i + 1, ...c })) }],
  };

  return (
    <div className="flex flex-1 flex-col px-4 sm:px-8">
      <JsonLd data={structured} />
      <SiteHeader locale={locale} dict={dict} />
      <main className="mx-auto flex w-full max-w-xl flex-col gap-4 pb-16">
        <div className="overflow-hidden rounded-3xl bg-black">
          {isVideo ? (
            // A plain video at its fixed address (the same as in the sitemap and the structured
            // data), so a search engine sees one stable file as the page's main content.
            <video
              src={`/v/${shot.id}.mp4`}
              poster={`/i/${shot.id}.jpg`}
              controls
              playsInline
              preload="metadata"
              aria-label={title}
              // Its size from the start, so the page doesn't jump when the video's first frame arrives (CLS).
              width={sounded ? 720 : (shot.width ?? undefined)}
              height={sounded ? 1280 : (shot.height ?? undefined)}
              className="h-auto max-h-[75vh] w-full"
              style={sounded ? undefined : { filter: filterCss(shot.filter) }}
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- the fixed address is what search engines index
            <img
              src={`/i/${shot.id}.jpg`}
              alt={shot.aiText ? `${title} — ${shot.aiText.replace(/#\S+/g, "").trim()}` : title}
              width={shot.width ?? undefined}
              height={shot.height ?? undefined}
              fetchPriority="high"
              className="mx-auto max-h-[75vh] w-auto object-contain"
              style={{ filter: filterCss(shot.filter) }}
            />
          )}
        </div>
        {/* «⬇️ نزّل الصورة» (2026-11-08): what an image-search visitor came for — the marked copy,
            so the saved picture leads back here (src/app/SaveFile.tsx). This page is public shots only.
            Right under the picture since 2026-11-18 (the experts' read: it was the 9th thing on the
            page, after the hashtags — the one thing such a visitor wants, buried). */}
        {/* «📤 شارك» under a video (his 29/11: a video people pass on is a video seen — a sky film
            with a verse went past 7,000 views in a day): the file itself, then its page's link. */}
        {isVideo && (
          <PartShare
            code={shot.moment.code}
            part={0}
            url={`/v/${shot.id}.mp4?mark=1`}
            page={shotPath(shot)}
            name={`zawmo-${shot.moment.code}.mp4`}
            title={title}
            lasting
            member={!!viewer && !viewer.isGuest}
            labels={dict.filmParts}
            className="min-h-12 w-full rounded-full bg-accent px-6 font-extrabold text-white shadow-sm"
          />
        )}
        {!isVideo && (
          <SaveFile
            kind="shot"
            id={shot.id}
            name={`zawmo-${shot.moment.code}`}
            labels={{ save: t.save, saving: t.saving, failed: t.saveFailed, bridge: fill(dict.card.bridge, { name: shot.contributor.displayName }), bridgeButton: dict.card.bridgeButton }}
          />
        )}
        {test && (
          <>
            <SaveFile
              kind="video"
              id={shot.id}
              name={`zawmo-${shot.moment.code}`}
              labels={{ save: "⬇️ حمّل الفيديو للحالة والمونتاج", saving: "⏳ عم نجهّز الفيديو بختم زاومو…", failed: t.saveFailed, bridge: fill(dict.card.bridge, { name: shot.contributor.displayName }), bridgeButton: dict.card.bridgeButton }}
            />
            <p className="-mt-2 text-center text-xs text-muted">
              ✅ مسموح تحطه حالة أو ستوري أو بمونتاج إلك، والنسخة عليها علامة زاومو ·{" "}
              <Link href="/terms" prefetch={false} className="underline underline-offset-2">
                الشروط
              </Link>
            </p>
          </>
        )}
        {/* What a visitor may do with it (the terms since 2026-11-18: personal use, with Zawmo's mark) —
            the answer to «بدون حقوق» people search for. */}
        {!isVideo && locale === "ar" && (
          <p className="-mt-2 text-center text-xs text-muted">
            ✅ مسموح تحطها حالة أو ستوري، والنسخة عليها علامة زاومو ·{" "}
            <Link href="/terms" className="underline underline-offset-2">
              الشروط
            </Link>
          </p>
        )}
        <header className="flex flex-col gap-1">
          <h1 className="text-2xl font-extrabold leading-snug">{title}</h1>
          {test && <p className="text-sm leading-relaxed">{test.text}</p>}
          <p className="text-sm text-muted">
            {fill(t.by, { name: shot.contributor.displayName })}
            {where && shot.place && (
              <>
                {" · 📍 "}
                <Link href={`/p/${encodeURIComponent(shot.place.slug)}`} className="underline underline-offset-2">
                  {where}
                </Link>
              </>
            )}
            {" · "}
            <time dateTime={at.toISOString()}>{date}</time>
          </p>
          {weather && (
            <p className="text-sm text-muted">
              {weather}{" "}
              <a href={WEATHER_CREDIT.url} rel="noopener" target="_blank" className="text-xs underline underline-offset-2">
                {WEATHER_CREDIT.name}
              </a>
            </p>
          )}
          {/* «✍️ احكي عن صورتك»: what its owner wrote about it, in their words (src/lib/shot-note.ts). */}
          {shot.note && (
            <blockquote className="mt-1 flex flex-col gap-1 rounded-2xl border-s-4 border-secondary/50 bg-surface px-4 py-3">
              <span className="text-xs font-bold text-muted">{fill(t.byOwner, { name: shot.contributor.displayName })}</span>
              <p className="text-base leading-relaxed">{shot.note}</p>
            </blockquote>
          )}
          {shot.aiText && <Description text={shot.aiText} className="mt-1 text-base" />}
          {/* What it's heard with, in words — the verse, the duaa, the birds (src/lib/sound-search.ts). */}
          {sound && (
            <p className="text-sm text-muted">
              🎵 {sound.phrase}
              {sound.words && sound.words !== sound.phrase && <span className="mt-1 block leading-relaxed">{sound.words}</span>}
            </p>
          )}
          <p className="text-sm text-muted">{fill(t.from, { title: shot.moment.title })}</p>
        </header>
        {/* Its topic's collection page, when it has one (src/lib/tag-hub.ts): one clear way on from
            this picture to all the others like it — for a visitor, and for a search engine. */}
        {hubTag && (
          <Link href={`/tag/${encodeURIComponent(hubTag)}`} className="flex min-h-12 items-center justify-center rounded-full border-2 border-secondary/40 px-6 text-center font-bold text-secondary">
            {fill(t.allOfTag, { phrase: tagPhrase(hubTag, locale) })}
          </Link>
        )}
        {today && (
          <Link href={`/today/${today}`} className="flex min-h-12 items-center justify-center rounded-full border-2 border-secondary/40 px-6 text-center font-bold text-secondary">
            {TODAY_LINK[today]}
          </Link>
        )}
        {/* «▶︎ شوفها كلها»: the moment's viewer, on this shot — sideways its other angles, down the
            next moment (src/app/m/[code]/AngleGallery.tsx). */}
        <Link
          href={`/m/${shot.moment.code}#angle-${shot.id}`}
          className="flex min-h-12 items-center justify-center rounded-full bg-accent px-6 font-extrabold text-white shadow-sm"
        >
          {t.watchAll}
        </Link>
        {/* «📲 اعملها حالة» (the 2026-11-23 pilot, src/lib/status-pilot.ts): this photo upright for
            a status or story, with a small zawmo.com mark. Only on the pilot accounts' photos. */}
        {!isVideo && isStatusPilot(shot.contributorId) && (
          <Link
            prefetch={false}
            href={`/card/new?shot=${shot.id}&story=1`}
            rel="nofollow"
            data-nosnippet
            className="flex min-h-12 items-center justify-center rounded-full border-2 border-accent px-6 font-extrabold text-accent"
          >
            {dict.card.storyButton}
          </Link>
        )}
        {/* «💌 اعملها بطاقة» (2026-10-23): words on this picture, to send. Under a video only a small
            link — its page stays a page for the video. */}
        {CARDS_PUBLIC && (
          <Link
            prefetch={false}
            href={`/card/new?shot=${shot.id}`}
            className={isVideo ? "self-center text-sm font-bold text-secondary underline-offset-4 hover:underline" : "flex min-h-12 items-center justify-center rounded-full bg-surface px-6 font-extrabold"}
          >
            {dict.card.button}
          </Link>
        )}
        {videoTopic && (
          <Link href={videoTopic.href} className="self-center text-sm font-bold text-secondary underline-offset-4 hover:underline">
            {videoTopic.label} {locale === "en" ? "→" : "←"}
          </Link>
        )}
        {siblings.length > 0 && isVideo && (
          <nav aria-label={t.more} className="flex flex-col gap-1 text-sm">
            <h2 className="font-bold text-muted">{t.more}</h2>
            <ul className="flex flex-col gap-1">
              {siblings.map((s) => (
                <li key={s.id}>
                  <Link href={s.href} className="text-secondary underline-offset-4 hover:underline">
                    {s.video ? "▶ " : ""}
                    {s.title ?? plain(shot.moment.title)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {siblings.length > 0 && !isVideo && (
          <section aria-label={t.more} className="flex flex-col gap-2">
            <h2 className="text-base font-extrabold">{t.more}</h2>
            <ul className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
              {siblings.map((s) => (
                <li key={s.id} className="w-28 shrink-0 snap-start">
                  <Link href={s.href} className="relative block aspect-[3/4] overflow-hidden rounded-2xl bg-surface">
                    {/* eslint-disable-next-line @next/next/no-img-element -- the fixed small copy */}
                    <img src={s.cover} alt={s.title ?? ""} loading="lazy" className="size-full object-cover" />
                    {s.video && (
                      <span aria-hidden="true" className="absolute bottom-1.5 end-1.5 flex size-6 items-center justify-center rounded-full bg-black/55 text-[10px] text-white">
                        ▶
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        <Link href={`/m/${shot.moment.code}`} className="self-center text-sm font-bold text-secondary underline-offset-4 hover:underline">
          {t.open}
        </Link>
        {/* «⭐ تحت أضواء زاومو»: another shot in the spotlight, for people only (src/app/SpotAside.tsx). */}
        <SpotAside tags={hashtagsIn(shot.aiText)} notAngle={shot.id} notCode={shot.moment.code} labels={dict.homePin} />
        {/* Zawmo's own accounts fix the title and line search engines show (src/lib/staff.ts). */}
        {viewer?.isAdmin && <StaffShotEdit id={shot.id} title={shot.arabic.title || title} text={shot.arabic.text} />}
        {/* «الدردشة»: this shot to a friend, as a card. */}
        {viewer && !viewer.isGuest && <SendToFriend code={shot.moment.code} angleId={shot.id} label="💬 ابعت اللقطة لصاحب" />}
      </main>
    </div>
  );
}
