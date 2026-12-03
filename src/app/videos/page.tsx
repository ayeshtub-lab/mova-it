import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/app/JsonLd";
import { SiteHeader } from "@/app/SiteHeader";
import { alternatesFor } from "@/i18n/alternates";
import { dirOf } from "@/i18n/config";
import { getDictionary, getLocale } from "@/i18n/server";
import { CANONICAL_HOST } from "@/lib/hosts";
import { videoTopicPath } from "@/lib/video-topics";
import { inLanguage, videoCards, videoTopics } from "@/server/videos";
import { shortWord, VideoGrid, videosCount, videosCountEn } from "./VideoGrid";

// «🎬 فيديوهات زاومو» (his call, 2026-11-29): every public video — members' own, the moments' films
// and the one-tap status videos — on pages of their own, by topic (src/server/videos.ts). Arabic:
// (2026-12-03, his «ترجمها») /en/videos is the English page: its words, the videos' English names
// (those without one left out — src/server/videos.ts inLanguage), open to Google (src/i18n/config.ts).

const META_EN = (n: number) => ({
  title: `Zawmo Videos — ${videosCountEn(n)}, real, from people`,
  description: `${videosCountEn(n)} filmed by people at home and across their lands: morning coffee, rain on the window, sunsets, flowers, home cooking and nature. Each video on its own page, with who filmed it and where.`,
});

const META_AR = (n: number) => ({
  title: `فيديوهات زاومو — ${videosCount(n)} ${shortWord(n)} وحقيقي من الناس`,
  description: `${videosCount(n)} ${shortWord(n)} صوّرها ناس من بيوتهم وبلادهم: قهوة الصبح، المطر على الشباك، الغروب، الورد، الأكل البيتي والطبيعة. كل فيديو بصفحته، مع مين صوّره ووين.`,
});

const META = (n: number, locale: string) => (locale === "en" ? META_EN(n) : META_AR(n));

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const cards = inLanguage(await videoCards(), locale);
  const { title, description } = META(cards.length, locale);
  return { title, description, alternates: await alternatesFor("/videos"), openGraph: { title, description, siteName: locale === "en" ? "Zawmo" : "زاومو" } };
}

export default async function VideosPage() {
  const locale = await getLocale();
  const en = locale === "en";
  const [dict, all, topics] = await Promise.all([getDictionary(locale), videoCards(), videoTopics(undefined, locale)]);
  const cards = inLanguage(all, locale);
  const site = `https://${CANONICAL_HOST}`;
  const at = en ? `${site}/en` : site;
  const { title, description } = META(cards.length, locale);
  const structured = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: title,
    description,
    url: `${at}/videos`,
    inLanguage: locale,
    hasPart: topics.map((t) => ({ "@type": "CollectionPage", name: en ? `${t.name} videos` : `فيديوهات ${t.name}`, url: `${at}${videoTopicPath(t.slug)}` })),
  };
  return (
    <div className="flex flex-1 flex-col px-4 sm:px-8">
      <JsonLd data={structured} />
      <SiteHeader locale={locale} dict={dict} />
      <main dir={dirOf(locale)} lang={locale} className="mx-auto flex w-full max-w-2xl flex-col gap-6 pb-16">
        <header className="flex flex-col gap-2">
          <h1 className="text-2xl font-extrabold">{en ? "🎬 Zawmo Videos" : "🎬 فيديوهات زاومو"}</h1>
          <p className="text-sm leading-relaxed text-muted">
            {en
              ? `${videosCountEn(cards.length)}, all real, filmed by people at home and across their lands, or made from their photos. Pick a topic: every video has its own page, where you watch it and see who filmed it and in which moment.`
              : `${videosCount(cards.length)} ${shortWord(cards.length)} وحقيقي، صوّرها ناس من بيوتهم وبلادهم، أو انعملت من صورهم. اختار الموضوع اللي بدك ياه، وكل فيديو إله صفحته: بتحضره وبتعرف مين صوّره ومن أي لحظة.`}
          </p>
          <nav aria-label={en ? "Video topics" : "مواضيع الفيديوهات"} className="flex flex-wrap gap-2 pt-1">
            {topics.map((t) => (
              <Link key={t.slug} href={videoTopicPath(t.slug)} className="rounded-full bg-surface px-3 py-1.5 text-sm font-bold">
                {t.emoji} {t.name} <span className="text-muted">({t.videos.length})</span>
              </Link>
            ))}
          </nav>
        </header>
        {topics.map((t) => (
          <section key={t.slug} aria-label={en ? `${t.name} videos` : `فيديوهات ${t.name}`} className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-lg font-extrabold">
                {t.emoji} {en ? `${t.name} videos` : `فيديوهات ${t.name}`}
              </h2>
              <Link href={videoTopicPath(t.slug)} className="text-sm font-bold text-accent-ink">
                {en ? `All (${t.videos.length}) →` : `كلها (${t.videos.length}) ←`}
              </Link>
            </div>
            <VideoGrid videos={t.videos.slice(0, 6)} locale={locale} />
          </section>
        ))}
        <section aria-label={en ? "Latest videos" : "أحدث الفيديوهات"} className="flex flex-col gap-2">
          <h2 className="text-lg font-extrabold">{en ? "🆕 Latest videos" : "🆕 أحدث الفيديوهات"}</h2>
          <VideoGrid videos={cards.slice(0, 24)} locale={locale} />
          <Link href="/films" className="self-center text-sm font-bold text-secondary underline-offset-4 hover:underline">
            {en ? "🎬 All moment films →" : "🎬 كل أفلام اللحظات ←"}
          </Link>
        </section>
      </main>
    </div>
  );
}
