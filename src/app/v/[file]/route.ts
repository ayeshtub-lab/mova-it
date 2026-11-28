import { viewUrl } from "@/server/media";
import { publicMontage, publicShot } from "@/server/seo";
import { publicPart } from "@/server/montage/parts";
import { publicReel } from "@/server/reel";

// zawmo.com/v/ID.mp4: a public shot's video at an address that stays the same, for search
// engines — and zawmo.com/v/CODE.mp4 (a moment's code, upper case) its film. It forwards to the
// file's short-lived link (never cached: that link expires).
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const file = (await params).file;
  // «✨ حالة بكبسة»: a public reel, /v/r-ID.mp4 (src/server/reel.ts).
  const reelOf = /^r-([a-z0-9]{20,40})\.mp4$/.exec(file);
  if (reelOf) {
    const reel = await publicReel(reelOf[1]);
    const reelUrl = reel ? await viewUrl(reel.videoPath) : null;
    if (!reelUrl) return new Response("Not found", { status: 404 });
    return new Response(null, { status: 302, headers: { location: reelUrl, "cache-control": "private, no-store" } });
  }
  // A part of a moment's film (src/server/montage/parts.ts): /v/CODE-2.mp4.
  const partOf = /^([2-9A-HJKMNP-Z]{6})-(\d{1,3})\.mp4$/.exec(file);
  if (partOf) {
    const part = await publicPart(partOf[1], Number(partOf[2]));
    const partUrl = part ? await viewUrl(part.path) : null;
    if (!partUrl) return new Response("Not found", { status: 404 });
    return new Response(null, { status: 302, headers: { location: partUrl, "cache-control": "private, no-store" } });
  }
  const code = /^([2-9A-HJKMNP-Z]{6})\.mp4$/.exec(file)?.[1];
  if (code) {
    const film = await publicMontage(code);
    const filmUrl = film ? await viewUrl(film.path) : null;
    if (!filmUrl) return new Response("Not found", { status: 404 });
    return new Response(null, { status: 302, headers: { location: filmUrl, "cache-control": "private, no-store" } });
  }
  const id = /^([a-z0-9]+)\.mp4$/.exec(file)?.[1];
  const shot = id ? await publicShot(id) : null;
  const url = shot?.mediaType === "VIDEO" ? await viewUrl(shot.mediaPath) : null;
  if (!url) return new Response("Not found", { status: 404 });
  return new Response(null, { status: 302, headers: { location: url, "cache-control": "private, no-store" } });
}
