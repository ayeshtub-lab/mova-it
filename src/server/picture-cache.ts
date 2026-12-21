import { revalidateTag } from "next/cache";

// A public shot's picture (/i/ID.jpg, /i/ID-small.jpg) is kept by Vercel's CDN for a week
// (2026-12-21, his «اقلل مصروفه»: /i was a third of the server's work, 9 of 10 asks missing a
// one-day cache). So a shot that is deleted, hidden, made private or given another cover is taken
// out of it at once, by its tag.
export const pictureTag = (angleId: string) => `shot-${angleId}`;

// Never in the way of what the person asked for: a purge that fails is logged, and the picture
// leaves the CDN by itself within the week. (Outside a request — the tests, scripts — Next has no
// cache to purge and throws.)
export function forgetPictures(angleIds: string[]) {
  for (const id of new Set(angleIds)) {
    try {
      revalidateTag(pictureTag(id), { expire: 0 });
    } catch (error) {
      if (process.env.VERCEL) console.error("picture purge failed", id, error);
      return;
    }
  }
}
