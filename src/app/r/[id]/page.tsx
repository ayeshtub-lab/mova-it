import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { JsonLd } from "@/app/JsonLd";
import { SiteHeader } from "@/app/SiteHeader";
import { getDictionary, getLocale } from "@/i18n/server";
import { plain } from "@/lib/clip";
import { videoWords } from "@/server/montage/parts";
import { CANONICAL_HOST } from "@/lib/hosts";
import { publicReel } from "@/server/reel";
import { topicLinkFor } from "@/server/videos";
import { PartShare } from "@/app/m/[code]/PartShare";
import { getCurrentUser } from "@/lib/session";

// «✨ حالة بكبسة» (2026-11-28): a member's public status video, on a watch page of its own — the
// video first and alone at the top (what Google needs to index it as a video), then its line, who
// made it and from which moment, and the stories its shots' owner wrote (their own words: what helps
// a page be found — his idea). The title keeps away from the «للحالة والمونتاج» wording of the 15
// test pages (src/lib/video-test.ts), and lives under /r/, so the test is read apart.

const load = cache((id: string) => publicReel(id));

const titleOf = (r: NonNullable<Awaited<ReturnType<typeof load>>>) => `${plain(r.line)} — فيديو من «${plain(r.moment.title)}»`;
const textOf = (r: NonNullable<Awaited<ReturnType<typeof load>>>) => {
  const stories = r.shots.map((s) => plain(s.note ?? "")).filter(Boolean).join(" ");
  // (the photo titles' leading «صور» dropped: «فيديو قصير من صور حقيقية: صور قهوة…» said it twice — 6/12)
  const what = r.shots.map((s) => videoWords(plain(s.aiTitle ?? ""))).filter(Boolean).slice(0, 3).join("، ");
  return (stories || `فيديو قصير من صور حقيقية: ${what}.`).slice(0, 300) + ` صوّره ${r.user.displayName} على زاومو.`;
};

export async function generateMetadata({ params }: PageProps<"/r/[id]">): Promise<Metadata> {
  const reel = await load((await params).id);
  if (!reel) return {};
  const dict = await getDictionary(await getLocale());
  const title = titleOf(reel);
  const description = textOf(reel);
  const image = `/i/r-${reel.id}.jpg`;
  return {
    title: `${title} · ${dict.meta.brand}`,
    description,
    alternates: { canonical: `/r/${reel.id}` },
    openGraph: { title, description, type: "video.other", siteName: dict.meta.brand, images: [{ url: image, alt: title }], videos: [{ url: `/v/r-${reel.id}.mp4`, type: "video/mp4", width: 720, height: 1280 }] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export default async function ReelPage({ params }: PageProps<"/r/[id]">) {
  const reel = await load((await params).id);
  if (!reel) notFound();
  const [locale, viewer] = await Promise.all([getLocale(), getCurrentUser()]);
  const dict = await getDictionary(locale);
  const title = titleOf(reel);
  const site = `https://${CANONICAL_HOST}`;
  const url = `${site}/r/${reel.id}`;
  const momentUrl = `${site}/m/${reel.moment.code}`;
  const by = { "@type": "Person", name: reel.user.displayName, url: `${site}/u/${reel.user.id}` };
  const structured = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "VideoObject",
        "@id": `${url}#media`,
        url,
        name: title,
        description: textOf(reel),
        inLanguage: "ar",
        author: by,
        creator: by,
        publisher: { "@id": `${site}/#org` },
        isPartOf: { "@id": `${momentUrl}#post` },
        thumbnailUrl: [`${site}/i/r-${reel.id}.jpg`],
        uploadDate: reel.createdAt.toISOString(),
        dateModified: reel.createdAt.toISOString(),
        contentUrl: `${site}/v/r-${reel.id}.mp4`,
        ...(reel.seconds ? { duration: `PT${Math.max(1, Math.round(reel.seconds))}S` } : {}),
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: dict.meta.brand, item: site },
          { "@type": "ListItem", position: 2, name: plain(reel.moment.title), item: momentUrl },
          { "@type": "ListItem", position: 3, name: title, item: url },
        ],
      },
    ],
  };
  const stories = reel.shots.filter((s) => s.note?.trim());
  const videoTopic = await topicLinkFor(`${plain(reel.line)} ${plain(reel.moment.title)}`);

  return (
    <div className="flex flex-1 flex-col px-4 sm:px-8" dir="rtl" lang="ar">
      <JsonLd data={structured} />
      <SiteHeader locale={locale} dict={dict} />
      <main className="mx-auto flex w-full max-w-xl flex-col gap-4 pb-16">
        <div className="overflow-hidden rounded-3xl bg-black">
          {/* The video at its fixed address (the same as in the sitemap and the structured data). */}
          <video src={`/v/r-${reel.id}.mp4`} poster={`/i/r-${reel.id}.jpg`} controls playsInline preload="metadata" aria-label={title} width={720} height={1280} className="mx-auto h-auto max-h-[75vh] w-auto" />
        </div>
        {/* «📤 شارك»: the status video itself (it carries Zawmo's mark), then this page's link. */}
        <PartShare
          code={reel.moment.code}
          part={0}
          url={`/v/r-${reel.id}.mp4`}
          page={`/r/${reel.id}`}
          name={`zawmo-${reel.moment.code}.mp4`}
          title={title}
          lasting
          member={!!viewer && !viewer.isGuest}
          labels={dict.filmParts}
          className="min-h-12 w-full rounded-full bg-accent px-6 font-extrabold text-white shadow-sm"
        />
        <h1 className="text-2xl font-extrabold leading-snug">{title}</h1>
        <p className="text-sm text-muted">
          ✨ حالة عملها{" "}
          <Link href={`/u/${reel.user.id}`} className="font-bold text-secondary">
            {reel.user.displayName}
          </Link>{" "}
          من صوره بلحظة{" "}
          <Link href={`/m/${reel.moment.code}`} className="font-bold text-secondary">
            {plain(reel.moment.title)}
          </Link>
          {reel.seconds ? ` · ${Math.round(reel.seconds)} ثانية` : ""}
        </p>
        {stories.length > 0 && (
          <section className="flex flex-col gap-3 rounded-2xl bg-surface p-4">
            <h2 className="font-extrabold">✍️ حكاية الصور</h2>
            {stories.map((s) => (
              <p key={s.id} className="leading-relaxed">
                {s.note}
              </p>
            ))}
          </section>
        )}
        <nav className="flex flex-col gap-1 text-sm">
          <span className="font-bold">الصور اللي فيه</span>
          {reel.shots.map((s) => (
            <Link key={s.id} href={`/m/${reel.moment.code}/a/${s.id}`} className="text-secondary">
              {(s.mediaType === "VIDEO" ? "🎬 " : "📷 ") + (plain(s.aiTitle ?? "") || plain(reel.moment.title))}
            </Link>
          ))}
        </nav>
        {videoTopic && (
          <Link href={videoTopic.href} className="self-center text-sm font-bold text-secondary underline-offset-4 hover:underline">
            {videoTopic.label} ←
          </Link>
        )}
      </main>
    </div>
  );
}
