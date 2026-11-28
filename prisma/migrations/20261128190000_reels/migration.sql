-- «✨ حالة بكبسة»: members' status videos (additive only: a new table).
CREATE TABLE "Reel" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "momentId" TEXT NOT NULL,
    "videoPath" TEXT NOT NULL,
    "posterPath" TEXT,
    "line" TEXT NOT NULL,
    "soundKey" TEXT,
    "angleIds" TEXT[],
    "seconds" DOUBLE PRECISION,
    "public" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Reel_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Reel_key_key" ON "Reel"("key");
CREATE INDEX "Reel_userId_createdAt_idx" ON "Reel"("userId", "createdAt");
CREATE INDEX "Reel_public_createdAt_idx" ON "Reel"("public", "createdAt");
ALTER TABLE "Reel" ADD CONSTRAINT "Reel_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Reel" ADD CONSTRAINT "Reel_momentId_fkey" FOREIGN KEY ("momentId") REFERENCES "Moment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
