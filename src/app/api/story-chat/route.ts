import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { limited } from "@/server/rate-limit";
import { ChatError, chatState, closeChat, openChat, pickable, publishStory, reply } from "@/server/story-chat";

// «💬 زاومو AI» (src/server/story-chat.ts). GET: is it on, anything just uploaded to open it for, a
// draft to offer (no Gemini). POST { action }: open | reply | close | publish | pick.
// close also arrives by navigator.sendBeacon when the page goes away (text/plain body).
export const maxDuration = 60;

const failure = (error: unknown) => {
  if (!(error instanceof ChatError)) throw error;
  const status = error.code === "not_found" ? 404 : error.code === "daily_limit" ? 429 : error.code === "failed" || error.code === "note_failed" ? 503 : error.code === "off" ? 403 : 400;
  return NextResponse.json({ error: error.code, ...(error.hint ? { hint: error.hint } : {}) }, { status });
};

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ on: false });
  return NextResponse.json(await chatState(user));
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = (await request
    .text()
    .then((t) => JSON.parse(t))
    .catch(() => null)) as { action?: string; chatId?: unknown; angleId?: unknown; text?: unknown } | null;
  if (!body?.action) return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  const chatId = typeof body.chatId === "string" ? body.chatId : "";
  try {
    switch (body.action) {
      case "pick":
        return NextResponse.json({ shots: await pickable(user) });
      case "close":
        return NextResponse.json(await closeChat(user, chatId));
      case "publish":
        return NextResponse.json(await publishStory(user, chatId, body.text));
    }
    // What makes Gemini talk is limited per hour too (beyond 6 messages a photo and 5 chats a day).
    const slow = await limited("storyChat", request, user.id);
    if (slow) return slow;
    if (body.action === "open") return NextResponse.json(await openChat(user, typeof body.angleId === "string" ? body.angleId : null));
    if (body.action === "reply") return NextResponse.json(await reply(user, chatId, body.text));
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  } catch (error) {
    return failure(error);
  }
}
