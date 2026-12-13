-- Profile fields, account role, email verification, 2FA, Google subject,
-- organization subscription/storage, plus refresh tokens and one-time auth
-- tokens (verification codes, password resets). Only hashes of tokens/codes
-- are ever stored.

-- AlterTable: users
ALTER TABLE "users"
    ADD COLUMN "role" TEXT NOT NULL DEFAULT 'presenter',
    ADD COLUMN "title" TEXT,
    ADD COLUMN "company" TEXT,
    ADD COLUMN "avatarUrl" TEXT,
    ADD COLUMN "isEmailVerified" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "emailVerifiedAt" TIMESTAMP(3),
    ADD COLUMN "twoFactorEnabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "totpSecret" TEXT,
    ADD COLUMN "googleSub" TEXT;

-- AlterTable: organizations
ALTER TABLE "organizations"
    ADD COLUMN "subscriptionPlanName" TEXT,
    ADD COLUMN "subscriptionRenewsAt" TIMESTAMP(3),
    ADD COLUMN "storageUsedBytes" BIGINT,
    ADD COLUMN "storageLimitBytes" BIGINT;

-- CreateTable: refresh_tokens
CREATE TABLE "refresh_tokens" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "replacedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable: auth_tokens
CREATE TABLE "auth_tokens" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "email" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "codeHash" TEXT,
    "tokenHash" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_googleSub_key" ON "users"("googleSub");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_tokenHash_key" ON "refresh_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "refresh_tokens_userId_idx" ON "refresh_tokens"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "auth_tokens_tokenHash_key" ON "auth_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "auth_tokens_email_type_idx" ON "auth_tokens"("email", "type");

-- CreateIndex
CREATE INDEX "auth_tokens_userId_idx" ON "auth_tokens"("userId");

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_tokens" ADD CONSTRAINT "auth_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
