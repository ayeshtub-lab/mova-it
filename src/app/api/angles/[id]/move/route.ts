import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { MoveError, moveShot, moveTargets } from "@/server/move-shot";

// 🔀 «انقلها» (src/server/move-shot.ts). GET: where Zawmo's accounts can move this shot. POST { code }:
// move it (Zawmo's accounts, or its owner before «نشر» to the moment the uploader suggested).
const failed = (error: unknown) => {
  if (error instanceof MoveError) return NextResponse.json({ error: error.code }, { status: error.code === "not_found" ? 404 : error.code === "same" ? 400 : 403 });
  throw error;
};

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  try {
    return NextResponse.json({ moments: await moveTargets(user, id) });
  } catch (error) {
    return failed(error);
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as { code?: unknown } | null;
  try {
    return NextResponse.json(await moveShot(user, id, body?.code));
  } catch (error) {
    return failed(error);
  }
}
