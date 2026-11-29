import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/app/JsonLd";
import { SiteHeader } from "@/app/SiteHeader";
import { getDictionary, getLocale } from "@/i18n/server";
import { CANONICAL_HOST } from "@/lib/hosts";
import { videoTopicPath } from "@/lib/video-topics";
import { videoCards, videoTopics } from "@/server/videos";
import { shortWord, VideoGrid, videosCount } from "./VideoGrid";

// «🎬 فيديوهات زاومو» (his call, 2026-11-29): every public video — members' own, the moments' films
// and the one-tap status videos — on pages of their own, by topic (src/server/videos.ts). Arabic:
// the English copy is shown with noindex like every page outside the English set (src/proxy.ts).

const META = (n: number) => ({
  title: `فيديوهات زاومو — ${videosCount(n)} ${shortWord(n)} وحقيقي من الناس`,
  description: `${videosCount(n)} ${shortWord(n)} صوّرها ناس من بيوتهم وبلادهم: قهوة الصبح، المطر على الشباك، الغروب، الورد، الأكل البيتي والطبيعة. كل فيديو بصفحته، مع مين صوّره ووين.`,
});

export async function generateMetadata(): Promise<Metadata> {
  const cards = await videoCards();
  const { title, description } = META(cards.length);
  return { title, description, alternates: { canonical: "/videos" }, openGraph: { title, description, siteName: "زاومو" } };
}

export default async function VideosPage() {
  const locale = await getLocale();
  const [dict, cards, topics] = await Promise.all([getDictionary(locale), videoCards(), videoTopics()]);
  const site = `https://${CANONICAL_HOST}`;
  const { title, description } = META(cards.length);
  const structured = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: title,
    description,
    url: `${site}/videos`,
    inLanguage: "ar",
    hasPart: topics.map((t) => ({ "@type": "CollectionPage", name: `فيديوهات ${t.name}`, url: `${site}${videoTopicPath(t.slug)}` })),
  };
  return (
    <div className="flex flex-1 flex-col px-4 sm:px-8">
      <JsonLd data={structured} />
      <SiteHeader locale={locale} dict={dict} />
      <main dir="rtl" lang="ar" className="mx-auto flex w-full max-w-2xl flex-col gap-6 pb-16">
        <header className="flex flex-col gap-2">
          <h1 className="text-2xl font-extrabold">🎬 فيديوهات زاومو</h1>
          <p className="text-sm leading-relaxed text-muted">
            {videosCount(cards.length)} {shortWord(cards.length)} وحقيقي، صوّرها ناس من بيوتهم وبلادهم، أو انعملت من صورهم. اختار الموضوع اللي بدك ياه، وكل فيديو إله صفحته: بتحضره وبتعرف مين صوّره ومن أي لحظة.
          </p>
          <nav aria-label="مواضيع الفيديوهات" className="flex flex-wrap gap-2 pt-1">
            {topics.map((t) => (
              <Link key={t.slug} href={videoTopicPath(t.slug)} className="rounded-full bg-surface px-3 py-1.5 text-sm font-bold">
                {t.emoji} {t.name} <span className="text-muted">({t.videos.length})</span>
              </Link>
            ))}
          </nav>
        </header>
        {topics.map((t) => (
          <section key={t.slug} aria-label={`فيديوهات ${t.name}`} className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-lg font-extrabold">
                {t.emoji} فيديوهات {t.name}
              </h2>
              <Link href={videoTopicPath(t.slug)} className="text-sm font-bold text-accent-ink">
                كلها ({t.videos.length}) ←
              </Link>
            </div>
            <VideoGrid videos={t.videos.slice(0, 6)} />
          </section>
        ))}
        <section aria-label="أحدث الفيديوهات" className="flex flex-col gap-2">
          <h2 className="text-lg font-extrabold">🆕 أحدث الفيديوهات</h2>
          <VideoGrid videos={cards.slice(0, 24)} />
          <Link href="/films" className="self-center text-sm font-bold text-secondary underline-offset-4 hover:underline">
            🎬 كل أفلام اللحظات ←
          </Link>
        </section>
      </main>
    </div>
  );
}
