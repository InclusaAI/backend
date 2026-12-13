-- Session drafts, wizard persistence, speakers, media, access control and live
-- lifecycle state. `presentationId` becomes nullable because the wizard creates
-- a draft session before a presentation deck is chosen.

-- AlterTable: sessions
ALTER TABLE "sessions" ALTER COLUMN "presentationId" DROP NOT NULL;
ALTER TABLE "sessions" ALTER COLUMN "communicationMode" SET DEFAULT 'SPEECH';
ALTER TABLE "sessions" ALTER COLUMN "status" SET DEFAULT 'draft';

ALTER TABLE "sessions"
    ADD COLUMN "organizationId" TEXT,
    ADD COLUMN "title" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "subtitle" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "description" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "category" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "location" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "isVirtual" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "coverImageUrl" TEXT,
    ADD COLUMN "broadcastType" TEXT NOT NULL DEFAULT 'camera-broadcast',
    ADD COLUMN "scheduleType" TEXT NOT NULL DEFAULT 'now',
    ADD COLUMN "scheduledDate" TEXT,
    ADD COLUMN "scheduledTime" TEXT,
    ADD COLUMN "scheduledAt" TIMESTAMP(3),
    ADD COLUMN "durationMin" INTEGER NOT NULL DEFAULT 60,
    ADD COLUMN "durationSec" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "selectedPresentationId" TEXT,
    ADD COLUMN "additionalSources" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "virtualBackground" JSONB,
    ADD COLUMN "lowerThird" JSONB,
    ADD COLUMN "broadcastFlowDefaults" JSONB,
    ADD COLUMN "accessibility" JSONB,
    ADD COLUMN "communicationModeLabel" TEXT,
    ADD COLUMN "aiEngine" TEXT,
    ADD COLUMN "primaryLanguage" TEXT,
    ADD COLUMN "autoDetectLanguage" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "displayBranding" JSONB,
    ADD COLUMN "allowAudience" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "requireApproval" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "maxParticipants" INTEGER,
    ADD COLUMN "passcodeEnabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "passcode" TEXT,
    ADD COLUMN "waitingRoomEnabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "archived" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "phaseStartedAt" TIMESTAMP(3),
    ADD COLUMN "pausedAt" TIMESTAMP(3),
    ADD COLUMN "closingEndsAt" TIMESTAMP(3),
    ADD COLUMN "elapsedBaseSeconds" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "overlayTotalSeconds" INTEGER,
    ADD COLUMN "autoAdvance" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "displayStatus" JSONB,
    ADD COLUMN "liveState" JSONB,
    ADD COLUMN "notes" JSONB,
    ADD COLUMN "configure" JSONB,
    ADD COLUMN "displayConfig" JSONB,
    ADD COLUMN "analytics" JSONB;

-- AlterTable: presentations
ALTER TABLE "presentations"
    ADD COLUMN "category" TEXT,
    ADD COLUMN "sourceFileUrl" TEXT;

-- AlterTable: session_participants
ALTER TABLE "session_participants"
    ADD COLUMN "status" TEXT NOT NULL DEFAULT 'admitted',
    ADD COLUMN "handRaised" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "muted" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable: session_speakers
CREATE TABLE "session_speakers" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "userId" TEXT,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'Presenter',
    "title" TEXT,
    "company" TEXT,
    "avatar" TEXT,
    "invitationStatus" TEXT NOT NULL DEFAULT 'accepted',
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "session_speakers_pkey" PRIMARY KEY ("id")
);

-- CreateTable: session_media
CREATE TABLE "session_media" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "thumbnailUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_media_pkey" PRIMARY KEY ("id")
);

-- CreateTable: session_questions
CREATE TABLE "session_questions" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "authorName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answeredAt" TIMESTAMP(3),

    CONSTRAINT "session_questions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sessions_archived_idx" ON "sessions"("archived");

-- CreateIndex
CREATE INDEX "session_speakers_sessionId_order_idx" ON "session_speakers"("sessionId", "order");

-- CreateIndex
CREATE UNIQUE INDEX "session_speakers_sessionId_email_key" ON "session_speakers"("sessionId", "email");

-- CreateIndex
CREATE INDEX "session_media_sessionId_idx" ON "session_media"("sessionId");

-- CreateIndex
CREATE INDEX "session_questions_sessionId_createdAt_idx" ON "session_questions"("sessionId", "createdAt");

-- AddForeignKey
ALTER TABLE "session_speakers" ADD CONSTRAINT "session_speakers_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_media" ADD CONSTRAINT "session_media_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_questions" ADD CONSTRAINT "session_questions_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
