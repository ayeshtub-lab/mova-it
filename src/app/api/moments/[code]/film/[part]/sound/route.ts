import { after, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { limited } from "@/server/rate-limit";
import { PartSoundError, rechoosePartSound } from "@/server/montage/parts";
import { renderMontage } from "@/server/montage/render";

// «🎵 غيّر الصوت» for one part of a moment's film (src/server/montage/parts.ts rechoosePartSound): its
// owner's pick instead of Gemini's. Answers at once; the part is made again in the background.
export const maxDuration = 300;

export async function POST(request: Request, { params }: { params: Promise<{ code: string; part: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.isGuest) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const slow = await limited("reel", request, user.id);
  if (slow) return slow;
  const { code, part } = await params;
  const body = (await request.json().catch(() => ({}))) as { soundKey?: unknown };
  const soundKey = typeof body.soundKey === "string" && /^[a-z0-9]{2,20}$/i.test(body.soundKey) ? body.soundKey : null;
  if (!soundKey || !/^\d{1,3}$/.test(part)) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  try {
    const job = await rechoosePartSound(user, code, Number(part), soundKey);
    const host = request.headers.get("x-forwarded-host") ?? new URL(request.url).host;
    after(() => renderMontage(job.montageId, host, { plan: job.plan, fill: true, cards: job.cards }).catch((error) => console.error("part sound failed", code, part, error)));
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (!(error instanceof PartSoundError)) throw error;
    return NextResponse.json({ error: error.code }, { status: error.code === "forbidden" ? 403 : error.code === "not_found" ? 404 : 409 });
  }
}
