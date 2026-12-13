-- Extended styling profiles (customProfile), a durable per-account global
-- profile, and presenter-seeded per-session defaults.
--
-- Resolution order for a participant in a session:
--   session defaults < account global profile < session-scoped override.

-- AlterTable: accessibility_preferences
ALTER TABLE "accessibility_preferences"
    ADD COLUMN "customProfile" JSONB;

-- CreateTable: user_preferences
CREATE TABLE "user_preferences" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channels" "AccessibilityChannel"[],
    "captionLanguage" TEXT,
    "translationTargetLanguage" TEXT,
    "signLanguage" TEXT NOT NULL DEFAULT 'ASL',
    "customProfile" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable: session_preference_defaults
CREATE TABLE "session_preference_defaults" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "channels" "AccessibilityChannel"[],
    "captionLanguage" TEXT,
    "translationTargetLanguage" TEXT,
    "signLanguage" TEXT NOT NULL DEFAULT 'ASL',
    "customProfile" JSONB,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "session_preference_defaults_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "accessibility_preferences_sessionId_idx" ON "accessibility_preferences"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "user_preferences_userId_key" ON "user_preferences"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "session_preference_defaults_sessionId_key" ON "session_preference_defaults"("sessionId");
