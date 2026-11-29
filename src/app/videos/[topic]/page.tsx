import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { JsonLd } from "@/app/JsonLd";
import { SiteHeader } from "@/app/SiteHeader";
import { getDictionary, getLocale } from "@/i18n/server";
import { CANONICAL_HOST } from "@/lib/hosts";
import { videoTopicPath } from "@/lib/video-topics";
import { videoTopics } from "@/server/videos";
import { shortWord, VideoGrid, videosCount } from "../VideoGrid";

// «☕ فيديوهات قهوة»…: one topic's videos (src/server/videos.ts), from VIDEO_TOPIC_MIN of them —
// covers linking to each video's watch page, the words people search («فيديو قهوة») in its title.

async function load(raw: string) {
  const slug = decodeURIComponent(raw);
  const topics = await videoTopics();
  const topic = topics.find((t) => t.slug === slug);
  return topic ? { topic, others: topics.filter((t) => t.slug !== slug) } : null;
}

const META = (name: string, n: number) => ({
  title: `فيديوهات ${name} حقيقية — ${videosCount(n)} ${shortWord(n)} من الناس | زاومو`,
  description: `${videosCount(n)} ${name} ${shortWord(n)} وحقيقي، من صور وفيديوهات أعضاء زاومو، من بيوتهم وبلادهم. كل فيديو بصفحته مع اسم اللي صوّره.`,
});

export async function generateMetadata({ params }: PageProps<"/videos/[topic]">): Promise<Metadata> {
  const found = await load((await params).topic);
  if (!found) return {};
  const { title, description } = META(found.topic.name, found.topic.videos.length);
  const path = videoTopicPath(found.topic.slug);
  return { title, description, alternates: { canonical: path }, openGraph: { title, description, siteName: "زاومو", images: [{ url: found.topic.videos[0].poster }] } };
}

export default async function VideoTopicPage({ params }: PageProps<"/videos/[topic]">) {
  const found = await load((await params).topic);
  if (!found) notFound();
  const { topic, others } = found;
  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const site = `https://${CANONICAL_HOST}`;
  const { title, description } = META(topic.name, topic.videos.length);
  const url = `${site}${videoTopicPath(topic.slug)}`;
  const structured = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        name: title,
        description,
        url,
        inLanguage: "ar",
        // The watch pages only (no VideoObject here: each video's one page is its own).
        mainEntity: { "@type": "ItemList", numberOfItems: topic.videos.length, itemListElement: topic.videos.slice(0, 100).map((v, i) => ({ "@type": "ListItem", position: i + 1, url: `${site}${v.href}`, name: v.title })) },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "زاومو", item: site },
          { "@type": "ListItem", position: 2, name: "فيديوهات زاومو", item: `${site}/videos` },
          { "@type": "ListItem", position: 3, name: `فيديوهات ${topic.name}`, item: url },
        ],
      },
    ],
  };
  return (
    <div className="flex flex-1 flex-col px-4 sm:px-8">
      <JsonLd data={structured} />
      <SiteHeader locale={locale} dict={dict} />
      <main dir="rtl" lang="ar" className="mx-auto flex w-full max-w-2xl flex-col gap-4 pb-16">
        <header className="flex flex-col gap-2">
          <Link href="/videos" className="text-sm font-bold text-secondary">
            ← فيديوهات زاومو
          </Link>
          <h1 className="text-2xl font-extrabold">
            {topic.emoji} فيديوهات {topic.name} حقيقية
          </h1>
          <p className="text-sm leading-relaxed text-muted">
            {videosCount(topic.videos.length)} {topic.name} {shortWord(topic.videos.length)}، من صور وفيديوهات أعضاء زاومو، من بيوتهم وبلادهم. اكبس على أي فيديو لتحضره وتعرف مين صوّره ومن أي لحظة. الأجدد أول.
          </p>
        </header>
        <VideoGrid videos={topic.videos} />
        {others.length > 0 && (
          <nav aria-label="مواضيع تانية" className="flex flex-col gap-2 pt-2">
            <h2 className="text-base font-extrabold">فيديوهات تانية</h2>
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
