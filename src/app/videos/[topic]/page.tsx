import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { JsonLd } from "@/app/JsonLd";
import { SiteHeader } from "@/app/SiteHeader";
import { alternatesFor } from "@/i18n/alternates";
import { dirOf } from "@/i18n/config";
import { getDictionary, getLocale } from "@/i18n/server";
import { CANONICAL_HOST } from "@/lib/hosts";
import { videoTopicPath } from "@/lib/video-topics";
import { videoTopics } from "@/server/videos";
import { shortWord, VideoGrid, videosCount, videosCountEn } from "../VideoGrid";

// «☕ فيديوهات قهوة»…: one topic's videos (src/server/videos.ts), from VIDEO_TOPIC_MIN of them —
// covers linking to each video's watch page, the words people search («فيديو قهوة») in its title.
// (2026-12-03) In English at /en/videos/SLUG: its English videos only, from VIDEO_TOPIC_MIN of them.

async function load(raw: string, locale: string) {
  const slug = decodeURIComponent(raw);
  const topics = await videoTopics(undefined, locale);
  const topic = topics.find((t) => t.slug === slug);
  return topic ? { topic, others: topics.filter((t) => t.slug !== slug) } : null;
}

const META_EN = (name: string, n: number) => ({
  title: `Real ${name} Videos — ${videosCountEn(n)} from people | Zawmo`,
  description: `${videosCountEn(n)} of ${name.toLowerCase()}, all real, from the photos and videos of Zawmo's members, at home and across their lands. Each video on its own page, with the name of who filmed it.`,
});

const META_AR = (name: string, n: number) => ({
  title: `فيديوهات ${name} حقيقية — ${videosCount(n)} ${shortWord(n)} من الناس | زاومو`,
  description: `${videosCount(n)} ${name} ${shortWord(n)} وحقيقي، من صور وفيديوهات أعضاء زاومو، من بيوتهم وبلادهم. كل فيديو بصفحته مع اسم اللي صوّره.`,
});

const META = (name: string, n: number, locale: string) => (locale === "en" ? META_EN(name, n) : META_AR(name, n));

export async function generateMetadata({ params }: PageProps<"/videos/[topic]">): Promise<Metadata> {
  const locale = await getLocale();
  const found = await load((await params).topic, locale);
  if (!found) return {};
  const { title, description } = META(found.topic.name, found.topic.videos.length, locale);
  const path = videoTopicPath(found.topic.slug);
  return { title, description, alternates: await alternatesFor(path), openGraph: { title, description, siteName: locale === "en" ? "Zawmo" : "زاومو", images: [{ url: found.topic.videos[0].poster }] } };
}

export default async function VideoTopicPage({ params }: PageProps<"/videos/[topic]">) {
  const locale = await getLocale();
  const en = locale === "en";
  const found = await load((await params).topic, locale);
  if (!found) notFound();
  const { topic, others } = found;
  const dict = await getDictionary(locale);
  const site = `https://${CANONICAL_HOST}`;
  const at = en ? `${site}/en` : site;
  const { title, description } = META(topic.name, topic.videos.length, locale);
  const url = `${at}${videoTopicPath(topic.slug)}`;
  const structured = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        name: title,
        description,
        url,
        inLanguage: locale,
        // The watch pages only (no VideoObject here: each video's one page is its own).
        mainEntity: { "@type": "ItemList", numberOfItems: topic.videos.length, itemListElement: topic.videos.slice(0, 100).map((v, i) => ({ "@type": "ListItem", position: i + 1, url: `${at}${v.href}`, name: v.title })) },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: en ? "Zawmo" : "زاومو", item: en ? `${site}/en` : site },
          { "@type": "ListItem", position: 2, name: en ? "Zawmo Videos" : "فيديوهات زاومو", item: `${at}/videos` },
          { "@type": "ListItem", position: 3, name: en ? `${topic.name} videos` : `فيديوهات ${topic.name}`, item: url },
        ],
      },
    ],
  };
  return (
    <div className="flex flex-1 flex-col px-4 sm:px-8">
      <JsonLd data={structured} />
      <SiteHeader locale={locale} dict={dict} />
      <main dir={dirOf(locale)} lang={locale} className="mx-auto flex w-full max-w-2xl flex-col gap-4 pb-16">
        <header className="flex flex-col gap-2">
          <Link href="/videos" className="text-sm font-bold text-secondary">
            {en ? "← Zawmo Videos" : "← فيديوهات زاومو"}
          </Link>
          <h1 className="text-2xl font-extrabold">
            {topic.emoji} {en ? `Real ${topic.name} Videos` : `فيديوهات ${topic.name} حقيقية`}
          </h1>
          <p className="text-sm leading-relaxed text-muted">
            {en
              ? `${videosCountEn(topic.videos.length)} of ${topic.name.toLowerCase()}, from the photos and videos of Zawmo's members, at home and across their lands. Tap any video to watch it and see who filmed it and in which moment. Newest first.`
              : `${videosCount(topic.videos.length)} ${topic.name} ${shortWord(topic.videos.length)}، من صور وفيديوهات أعضاء زاومو، من بيوتهم وبلادهم. اكبس على أي فيديو لتحضره وتعرف مين صوّره ومن أي لحظة. الأجدد أول.`}
          </p>
        </header>
        <VideoGrid videos={topic.videos} locale={locale} />
        {others.length > 0 && (
          <nav aria-label={en ? "Other topics" : "مواضيع تانية"} className="flex flex-col gap-2 pt-2">
            <h2 className="text-base font-extrabold">{en ? "More videos" : "فيديوهات تانية"}</h2>
            <div className="flex flex-wrap gap-2">
              {others.map((t) => (
                <Link key={t.slug} href={videoTopicPath(t.slug)} className="rounded-full bg-surface px-3 py-1.5 text-sm font-bold">
                  {t.emoji} {t.name} <span className="text-muted">({t.videos.length})</span>
                </Link>
              ))}
            </div>
          </nav>
        )}
      </main>
    </div>
  );
}
