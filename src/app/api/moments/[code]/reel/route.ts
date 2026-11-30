import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { limited } from "@/server/rate-limit";
import { makeReel, ReelError } from "@/server/reel";

// «✨ حالة بكبسة»: the member's status video from their own shots in this moment (src/server/reel.ts).
// Made while they wait (a minute or so): a few shots, one sound, ffmpeg.
export const maxDuration = 300;

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.isGuest) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const slow = await limited("reel", request, user.id);
  if (slow) return slow;
  try {
    const host = request.headers.get("x-forwarded-host") ?? new URL(request.url).host;
    // (A sound the member chose instead of Gemini's: { soundKey }.)
    const body = (await request.json().catch(() => ({}))) as { soundKey?: unknown };
    const chosen = typeof body.soundKey === "string" && /^[a-z0-9]{2,20}$/i.test(body.soundKey) ? body.soundKey : undefined;
    return NextResponse.json(await makeReel(user, (await params).code, host, chosen));
  } catch (error) {
    if (!(error instanceof ReelError)) throw error;
    return NextResponse.json({ error: error.code }, { status: error.code === "not_found" ? 404 : error.code === "too_short" || error.code === "sound_length" ? 400 : 503 });
  }
}
