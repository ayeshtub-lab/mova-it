import { unstable_cache } from "next/cache";
import { plain } from "@/lib/clip";
import { videoTestTopic } from "@/lib/video-test";
import {
  topicsOf,
  VIDEO_TOPIC_MIN,
  VIDEO_TOPICS,
  videoTopicPath,
} from "@/lib/video-topics";
import { sitemapParts } from "@/server/montage/parts";
import { sitemapReels } from "@/server/reel";
import { publicVideoShots, shotPath, shotTitle } from "@/server/seo";

// «🎬 فيديوهات زاومو» (his call, 2026-11-29): the three kinds of video — a member's own video, a
// moment's film part and a member's status video («✨ حالة بكبسة») — in one list, each linking to its
// own watch page (where Google indexes a video: 74% of film pages vs 17% of moment pages, 28/11), and
// sorted into topics by their words (src/lib/video-topics.ts) for /videos and /videos/TOPIC.
// The 15 videos of the «فيديو للحالة والمونتاج» test (src/lib/video-test.ts, read ~15/12) stay out,
// so the test is read on its own pages only. Cached 1 h, like the films.

export type VideoCard = {
  key: string;
  kind: "shot" | "film" | "reel";
  href: string;
  poster: string;
  title: string;
  by: string | null;
  seconds: number | null;
  at: string;
  topics: string[];
};

export async function buildVideoCards(): Promise<VideoCard[]> {
  const [shots, parts, reels] = await Promise.all([
    publicVideoShots(),
    sitemapParts(),
    sitemapReels(),
  ]);
  const out: VideoCard[] = [];
  for (const s of shots) {
    if (videoTestTopic(s.id)) continue;
    const title = shotTitle(s, "ar");
    out.push({
      key: `s-${s.id}`,
      kind: "shot",
      href: shotPath(s),
      poster: `/i/${s.id}.jpg`,
      title: plain(title),
      by: s.contributor.displayName,
      seconds: s.durationSec ? Math.round(s.durationSec) : null,
      at: s.uploadedAt.toISOString(),
      topics: topicsOf(title),
    });
  }
  for (const p of parts) {
    out.push({
      key: `f-${p.code}-${p.part}`,
      kind: "film",
      href: `/m/${p.code}/film/${p.part}`,
      poster: `/i/${p.code}-${p.part}.jpg`,
      title: plain(p.title),
      by: null,
      seconds: p.durationSec ? Math.round(p.durationSec) : null,
      at: new Date(p.at).toISOString(),
      // (By the moment's name: a part's title lists what is in its shots, and a crochet film
      // with «قناديل البحر» in it is not a sea video.)
      topics: topicsOf(p.title.split(" — ")[0]),
    });
  }
  for (const r of reels) {
    const title = `${plain(r.line)} — فيديو من «${plain(r.moment.title)}»`;
    out.push({
      key: `r-${r.id}`,
      kind: "reel",
      href: `/r/${r.id}`,
      poster: `/i/r-${r.id}.jpg`,
      title,
      by: r.user.displayName,
      seconds: r.seconds ? Math.round(r.seconds) : null,
      at: r.createdAt.toISOString(),
      topics: topicsOf(`${r.line} ${r.moment.title}`),
    });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}
export const videoCards = unstable_cache(buildVideoCards, ["video-cards-1"], {
  revalidate: 3600,
});

// The topics with enough videos for a page of their own, with their videos. (`cards` given: the
// sitemap, which builds them itself — it runs outside a page's cache, in tests too.)
export async function videoTopics(cards?: VideoCard[]) {
  cards ??= await videoCards();
  return VIDEO_TOPICS.map((t) => ({
    ...t,
    videos: cards.filter((c) => c.topics.includes(t.slug)),
  })).filter((t) => t.videos.length >= VIDEO_TOPIC_MIN);
}

// A video's topic page, for a plain link under it («▶ كل فيديوهات القهوة (84)»): the first of its
// topics (by its title — the words the cards were sorted by) that has a page.
export async function topicLinkFor(title: string) {
  const live = await videoTopics();
  const slug = topicsOf(title).find((s) => live.some((t) => t.slug === s));
  const t = slug ? live.find((x) => x.slug === slug)! : null;
  return t
    ? {
        href: videoTopicPath(t.slug),
        label: `${t.emoji} كل فيديوهات ${t.name} (${t.videos.length})`,
      }
    : null;
}
