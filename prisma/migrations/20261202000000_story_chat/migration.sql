-- «💬 زاومو AI» (2/12): the chat that turns a member's answers into their shot's story.
CREATE TABLE "StoryChat" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "angleId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "messages" JSONB NOT NULL DEFAULT '[]',
    "turns" INTEGER NOT NULL DEFAULT 0,
    "aiCalls" INTEGER NOT NULL DEFAULT 0,
    "draft" TEXT,
    "shownAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoryChat_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StoryChat_angleId_key" ON "StoryChat"("angleId");
CREATE INDEX "StoryChat_userId_createdAt_idx" ON "StoryChat"("userId", "createdAt");
CREATE INDEX "StoryChat_status_updatedAt_idx" ON "StoryChat"("status", "updatedAt");

ALTER TABLE "StoryChat" ADD CONSTRAINT "StoryChat_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StoryChat" ADD CONSTRAINT "StoryChat_angleId_fkey" FOREIGN KEY ("angleId") REFERENCES "Angle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
