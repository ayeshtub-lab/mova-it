import Link from "next/link";
import { filmLength } from "@/server/films";
import type { VideoCard } from "@/server/videos";

// The videos as covers only — no <video> on these pages: each one plays on its own watch page,
// the one page Google is told it lives on, and this page stays light (images load as they scroll in).

const KIND: Record<VideoCard["kind"], string> = { shot: "▶︎ فيديو", film: "🎬 فيلم", reel: "✨ بكبسة" };
const KIND_EN: Record<VideoCard["kind"], string> = { shot: "▶︎ Video", film: "🎬 Film", reel: "✨ Status" };

export const videosCount = (n: number) => (n === 1 ? "فيديو واحد" : n === 2 ? "فيديوين" : n >= 3 && n <= 10 ? `${n} فيديوهات` : `${n} فيديو`);
// «قصير» or «قصيرة» after it (3–10: «٧ فيديوهات قصيرة»).
export const shortWord = (n: number) => (n >= 3 && n <= 10 ? "قصيرة" : "قصير");

// (2026-12-03) English: «12 short videos».
export const videosCountEn = (n: number) => (n === 1 ? "one short video" : `${n} short videos`);

export function VideoGrid({ videos, locale = "ar" }: { videos: VideoCard[]; locale?: string }) {
  const en = locale === "en";
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {videos.map((v) => (
        <li key={v.key}>
          <Link href={v.href} prefetch={false} className="relative block aspect-[9/16] overflow-hidden rounded-2xl bg-surface">
            {/* eslint-disable-next-line @next/next/no-img-element -- the video's own lasting cover */}
            <img src={v.poster} alt={v.title} loading="lazy" className="size-full object-cover" />
            <span className="absolute start-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-bold text-white">{(en ? KIND_EN : KIND)[v.kind]}</span>
            {v.seconds && <span className="absolute end-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-xs font-bold text-white">{filmLength(v.seconds)}</span>}
            <span className="absolute inset-x-0 bottom-0 flex flex-col gap-0.5 bg-gradient-to-t from-black/85 to-transparent p-2 pt-10 text-white">
              <span className="line-clamp-3 text-sm font-extrabold leading-tight">{v.title}</span>
              {v.by && <span className="text-[11px] opacity-80">{en ? "by" : "بعدسة"} {v.by}</span>}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
