import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../prisma/prisma.service";
import { JwtService } from "@nestjs/jwt";
import { SignUpDto } from "./dto/signup.dto";
import {
  ForgotPasswordDto,
  ResetPasswordDto,
  TwoFactorDisableDto,
  TwoFactorLoginDto,
  TwoFactorVerifyDto,
  UpdateMeDto,
  VerifyEmailDto,
} from "./dto/recovery.dto";
import { MailerService } from "./mailer.service";
import {
  base32Encode,
  decryptSecret,
  encryptSecret,
  generateNumericCode,
  generateOpaqueToken,
  hashToken,
  hashesEqual,
  otpauthUrl,
  verifyTotp,
} from "./auth-crypto";
import * as bcrypt from "bcrypt";
import { randomBytes } from "crypto";
import * as QRCode from "qrcode";

const REFRESH_TOKEN_TTL_DAYS = 30;
const VERIFICATION_CODE_TTL_MINUTES = 15;
const PASSWORD_RESET_TTL_HOURS = 1;
const MAX_CODE_ATTEMPTS = 5;

type MembershipWithOrg = {
  organizationId: string;
  role: string;
  organization: {
    id: string;
    name: string;
    subscriptionPlanName?: string | null;
    subscriptionRenewsAt?: Date | null;
    storageUsedBytes?: bigint | null;
    storageLimitBytes?: bigint | null;
  };
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly mailer: MailerService,
  ) {}

  // ---------------------------------------------------------------------------
  // Signup / login / refresh
  // ---------------------------------------------------------------------------

  async signUp(signUpDto: SignUpDto) {
    const email = this.normalizeEmail(signUpDto.email);
    const role = signUpDto.role ?? "presenter";

    const existingUser = await this.findUserByEmail(email);
    if (existingUser) {
      throw new ConflictException("User with this email already exists");
    }

    const hashedPassword = await bcrypt.hash(signUpDto.password, 10);

    const user = await this.prisma.user.create({
      data: {
        email,
        password: hashedPassword,
        name: signUpDto.name ?? null,
        role,
      },
    });

    if (signUpDto.workspaceType === "organization") {
      const workspaceName =
        signUpDto.workspaceName ??
        (signUpDto.name ? `${signUpDto.name}'s Workspace` : "My Workspace");
      await this.prisma.organization.create({
        data: {
          name: workspaceName,
          memberships: { create: { userId: user.id, role: "ADMIN" } },
        },
      });
    }

    const memberships = await this.membershipsFor(user.id);
    const tokens = await this.issueTokens(
      { ...user, role: (user as any).role ?? role },
      memberships,
    );

    // Onboarding step 3 (Verify Email) collects this code; mail delivery
    // failures are logged by the mailer and must not fail signup.
    await this.issueVerificationCode({ id: user.id, email: user.email });

    return tokens;
  }

  async login(loginDto: { email: string; password: string }) {
    const email = this.normalizeEmail(loginDto.email);
    const user = await this.prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      include: { memberships: { include: { organization: true } } },
    });

    if (!user) {
      throw new UnauthorizedException("Invalid credentials");
    }

    const isPasswordValid = await bcrypt.compare(loginDto.password, user.password);
    if (!isPasswordValid) {
      throw new UnauthorizedException("Invalid credentials");
    }

    if (user.twoFactorEnabled && user.totpSecret) {
      const twoFactorToken = this.jwtService.sign(
        { sub: user.id, email: user.email, tokenType: "2fa_challenge" },
        { expiresIn: "5m" } as any,
      );
      return {
        requiresTwoFactor: true,
        twoFactorToken,
        user: { id: user.id, email: user.email },
      } as any;
    }

    return this.issueTokens(user, (user as any).memberships ?? []);
  }

  /**
   * Rotates a refresh token: the presented token is revoked and a new pair is
   * issued. Presenting an already-revoked token revokes the whole family.
   */
  async refresh(refreshToken?: string | null) {
    if (!refreshToken) {
      throw new UnauthorizedException("A refresh token is required.");
    }

    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
      include: {
        user: {
          include: { memberships: { include: { organization: true } } },
        },
      },
    });

    if (!row || row.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException("Invalid or expired refresh token.");
    }

    if (row.revokedAt) {
      this.logger.warn(`Refresh-token reuse detected for user ${row.userId}; revoking all sessions.`);
      await this.prisma.refreshToken.updateMany({
        where: { userId: row.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException("Invalid or expired refresh token.");
    }

    const user: any = (row as any).user;
    if (!user) {
      throw new UnauthorizedException("Invalid or expired refresh token.");
    }

    const memberships: MembershipWithOrg[] = user.memberships ?? [];
    const rotated = await this.createRefreshToken(user.id);

    await this.prisma.refreshToken.update({
      where: { id: row.id },
      data: { revokedAt: new Date(), replacedById: rotated.id },
    });

    return this.issueTokens(user, memberships, rotated);
  }

  async logout(refreshToken?: string | null) {
    if (refreshToken) {
      const row = await this.prisma.refreshToken.findUnique({
        where: { tokenHash: hashToken(refreshToken) },
      });
      if (row && !row.revokedAt) {
        await this.prisma.refreshToken.update({
          where: { id: row.id },
          data: { revokedAt: new Date() },
        });
      }
    }
    return { message: "Logged out." };
  }

  // ---------------------------------------------------------------------------
  // Profile (`/auth/me`) and directory search
  // ---------------------------------------------------------------------------

  async getMe(userId: string) {
    const user: any = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { memberships: { include: { organization: true } } },
    });
    if (!user) throw new NotFoundException("User not found.");

    return this.profileShape(user, user.memberships ?? []);
  }

  async updateMe(userId: string, dto: UpdateMeDto) {
    const data: Record<string, unknown> = {};
    for (const key of ["name", "avatarUrl", "title", "company"] as const) {
      if (dto[key] !== undefined) data[key] = dto[key];
    }
    if (Object.keys(data).length > 0) {
      await this.prisma.user.update({ where: { id: userId }, data: data as any });
    }
    return this.getMe(userId);
  }

  /**
   * Searchable user directory for the Add Speaker modal. When an
   * organization is given the requester must belong to it.
   */
  async searchUsers(requesterId: string, query = "", organizationId?: string) {
    if (organizationId) {
      const membership = await this.prisma.orgMembership.findUnique({
        where: {
          organizationId_userId: { organizationId, userId: requesterId },
        },
      });
      if (!membership) {
        throw new ForbiddenException("You are not a member of this organization.");
      }
    }

    const where: any = {};
    if (query) {
      where.OR = [
        { name: { contains: query, mode: "insensitive" } },
        { email: { contains: query, mode: "insensitive" } },
      ];
    }
    if (organizationId) {
      where.memberships = { some: { organizationId } };
    }

    const users: any[] = await this.prisma.user.findMany({
      where,
      orderBy: { name: "asc" },
      take: 50,
      select: {
        id: true,
        name: true,
        email: true,
        avatarUrl: true,
        title: true,
        company: true,
        role: true,
      },
    } as any);

    return users.map((user) => ({
      id: user.id,
      name: user.name,
      email: user.email,
      avatarUrl: user.avatarUrl ?? null,
      title: user.title ?? null,
      company: user.company ?? null,
    }));
  }

  // ---------------------------------------------------------------------------
  // Email verification and password recovery
  // ---------------------------------------------------------------------------

  async verifyEmail(dto: VerifyEmailDto) {
    const email = this.normalizeEmail(dto.email);
    const row: any = await this.prisma.authToken.findFirst({
      where: { email, type: "email_verification", consumedAt: null },
      orderBy: { createdAt: "desc" },
    });

    if (!row || row.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException("Invalid or expired verification code.");
    }

    if (!row.codeHash || !hashesEqual(row.codeHash, hashToken(dto.code))) {
      const attempts = (row.attempts ?? 0) + 1;
      await this.prisma.authToken.update({
        where: { id: row.id },
        data: {
          attempts,
          ...(attempts >= MAX_CODE_ATTEMPTS ? { consumedAt: new Date() } : {}),
        },
      });
      throw new UnauthorizedException("Invalid or expired verification code.");
    }

    const userId = row.userId ?? (await this.findUserByEmail(email))?.id;
    if (!userId) {
      throw new UnauthorizedException("Invalid or expired verification code.");
    }

    await this.prisma.authToken.update({
      where: { id: row.id },
      data: { consumedAt: new Date() },
    });
    const user: any = await this.prisma.user.update({
      where: { id: userId },
      data: { isEmailVerified: true, emailVerifiedAt: new Date() },
      include: { memberships: { include: { organization: true } } },
    });

    const tokens = await this.issueTokens(user, user.memberships ?? []);
    return { verified: true, ...tokens };
  }

  async resendVerification(emailInput: string) {
    const email = this.normalizeEmail(emailInput);
    const user: any = await this.findUserByEmail(email);

    if (user && !user.isEmailVerified) {
      await this.issueVerificationCode({ id: user.id, email: user.email });
    }

    // Same message whether or not the account exists.
    return { message: "New verification code sent." };
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const email = this.normalizeEmail(dto.email);
    const user: any = await this.findUserByEmail(email);

    if (user) {
      await this.prisma.authToken.updateMany({
        where: { userId: user.id, type: "password_reset", consumedAt: null },
        data: { consumedAt: new Date() },
      });

      const token = generateOpaqueToken();
      await this.prisma.authToken.create({
        data: {
          userId: user.id,
          email: user.email,
          type: "password_reset",
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_HOURS * 60 * 60 * 1000),
        },
      });
      await this.mailer.sendPasswordReset(user.email, token);
    }

    return { message: "Password reset instructions sent." };
  }

  async resetPassword(dto: ResetPasswordDto) {
    const row: any = await this.prisma.authToken.findFirst({
      where: {
        tokenHash: hashToken(dto.token),
        type: "password_reset",
        consumedAt: null,
      },
    });

    if (!row || !row.userId || row.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException("Invalid or expired reset token.");
    }

    const hashedPassword = await bcrypt.hash(dto.newPassword, 10);
    await this.prisma.user.update({
      where: { id: row.userId },
      data: { password: hashedPassword },
    });
    await this.prisma.authToken.update({
      where: { id: row.id },
      data: { consumedAt: new Date() },
    });
    await this.prisma.refreshToken.updateMany({
      where: { userId: row.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    return { message: "Password has been successfully updated." };
  }

  // ---------------------------------------------------------------------------
  // Two-factor authentication (TOTP)
  // ---------------------------------------------------------------------------

  async setupTwoFactor(userId: string) {
    const user: any = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException("User not found.");

    const secret = base32Encode(randomBytes(20));
    await this.prisma.user.update({
      where: { id: userId },
      data: { totpSecret: encryptSecret(secret, this.encryptionMaterial()) },
    });

    const url = otpauthUrl(secret, user.email);
    let qrCodeDataUrl: string | null = null;
    try {
      qrCodeDataUrl = await QRCode.toDataURL(url);
    } catch (error) {
      this.logger.warn(`Could not render 2FA QR code: ${(error as Error).message}`);
    }

    return { secret, otpauthUrl: url, qrCodeDataUrl };
  }

  async verifyTwoFactor(userId: string, dto: TwoFactorVerifyDto) {
    const user: any = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException("User not found.");
    if (!user.totpSecret) {
      throw new BadRequestException("Start two-factor setup first.");
    }

    const secret = decryptSecret(user.totpSecret, this.encryptionMaterial());
    if (!verifyTotp(secret, dto.code)) {
      throw new UnauthorizedException("Invalid two-factor code.");
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorEnabled: true },
    });
    return { enabled: true, twoFactorEnabled: true };
  }

  async disableTwoFactor(userId: string, dto: TwoFactorDisableDto) {
    const user: any = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException("User not found.");

    const valid = await bcrypt.compare(dto.password, user.password);
    if (!valid) {
      throw new UnauthorizedException("Invalid credentials");
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorEnabled: false, totpSecret: null },
    });
    return { enabled: false, twoFactorEnabled: false };
  }

  async completeTwoFactorLogin(dto: TwoFactorLoginDto) {
    let payload: any;
    try {
      payload = await this.jwtService.verify(dto.twoFactorToken);
    } catch {
      throw new UnauthorizedException("Invalid or expired two-factor challenge.");
    }

    if (!payload?.sub || payload.tokenType !== "2fa_challenge") {
      throw new UnauthorizedException("Invalid or expired two-factor challenge.");
    }

    const user: any = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { memberships: { include: { organization: true } } },
    });
    if (!user?.twoFactorEnabled || !user.totpSecret) {
      throw new UnauthorizedException("Invalid or expired two-factor challenge.");
    }

    const secret = decryptSecret(user.totpSecret, this.encryptionMaterial());
    if (!verifyTotp(secret, dto.code)) {
      throw new UnauthorizedException("Invalid two-factor code.");
    }

    return this.issueTokens(user, user.memberships ?? []);
  }

  // ---------------------------------------------------------------------------
  // Google OAuth 2.0 (manual code exchange; userinfo verifies the profile)
  // ---------------------------------------------------------------------------

  googleClientId(): string | null {
    return this.config.get<string>("GOOGLE_CLIENT_ID") ?? null;
  }

  googleLoginUrl(role: "presenter" | "audience" | undefined, redirectUri: string): string {
    const clientId = this.googleClientId();
    const clientSecret = this.config.get<string>("GOOGLE_CLIENT_SECRET");
    if (!clientId || !clientSecret) {
      throw new ServiceUnavailableException(
        "Google sign-in is not configured (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).",
      );
    }

    const state = Buffer.from(JSON.stringify({ role: role ?? "presenter" })).toString("base64url");
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid email profile",
      access_type: "offline",
      prompt: "consent",
      state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  async completeGoogleLogin(code: string, state: string | undefined, redirectUri: string) {
    const clientId = this.googleClientId();
    const clientSecret = this.config.get<string>("GOOGLE_CLIENT_SECRET");
    if (!clientId || !clientSecret) {
      throw new ServiceUnavailableException(
        "Google sign-in is not configured (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).",
      );
    }

    const fetchFn = (globalThis as any).fetch as typeof fetch;
    const tokenResponse = await fetchFn("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });
    if (!tokenResponse.ok) {
      throw new UnauthorizedException("Google sign-in failed.");
    }
    const tokenBody: any = await tokenResponse.json();

    const profileResponse = await fetchFn("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokenBody.access_token}` },
    });
    if (!profileResponse.ok) {
      throw new UnauthorizedException("Google sign-in failed.");
    }
    const profile: any = await profileResponse.json();
    if (!profile.sub || !profile.email) {
      throw new UnauthorizedException("Google account did not return an email.");
    }

    let role: "presenter" | "audience" = "presenter";
    try {
      const parsed = JSON.parse(Buffer.from(state ?? "", "base64url").toString("utf8"));
      if (parsed.role === "audience") role = "audience";
    } catch {
      role = "presenter";
    }

    const email = this.normalizeEmail(String(profile.email));
    let user: any = await this.prisma.user.findFirst({
      where: { googleSub: String(profile.sub) },
      include: { memberships: { include: { organization: true } } },
    });
    user ??= await this.prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      include: { memberships: { include: { organization: true } } },
    });

    if (!user) {
      const unusablePassword = await bcrypt.hash(generateOpaqueToken(), 10);
      user = await this.prisma.user.create({
        data: {
          email,
          password: unusablePassword,
          name: profile.name ?? null,
          avatarUrl: profile.picture ?? null,
          role,
          googleSub: String(profile.sub),
          isEmailVerified: !!profile.email_verified,
          emailVerifiedAt: profile.email_verified ? new Date() : null,
        },
        include: { memberships: { include: { organization: true } } },
      });
    } else if (!user.googleSub || (profile.email_verified && !user.isEmailVerified)) {
      user = await this.prisma.user.update({
        where: { id: user.id },
        data: {
          googleSub: user.googleSub ?? String(profile.sub),
          ...(profile.email_verified && !user.isEmailVerified
            ? { isEmailVerified: true, emailVerifiedAt: new Date() }
            : {}),
          ...(!user.avatarUrl && profile.picture ? { avatarUrl: profile.picture } : {}),
        },
        include: { memberships: { include: { organization: true } } },
      });
    }

    return this.issueTokens(user, user.memberships ?? []);
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  private async findUserByEmail(email: string): Promise<any | null> {
    return (this.prisma.user as any).findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
    });
  }

  private async membershipsFor(userId: string): Promise<MembershipWithOrg[]> {
    return (this.prisma.orgMembership as any).findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      include: { organization: true },
    });
  }

  private profileShape(user: any, memberships: MembershipWithOrg[]) {
    const primary = memberships[0];

    return {
      id: user.id,
      email: user.email,
      name: user.name ?? null,
      title: user.title ?? null,
      company: user.company ?? null,
      role: user.role ?? "presenter",
      avatarUrl: user.avatarUrl ?? null,
      organizations: memberships.map((membership) => ({
        id: membership.organization.id,
        name: membership.organization.name,
        role: membership.role,
        subscription: membership.organization.subscriptionPlanName
          ? {
              planName: membership.organization.subscriptionPlanName,
              renewsAt: membership.organization.subscriptionRenewsAt ?? null,
            }
          : null,
        storage:
          membership.organization.storageLimitBytes != null
            ? {
                usedBytes: Number(membership.organization.storageUsedBytes ?? 0n),
                limitBytes: Number(membership.organization.storageLimitBytes),
              }
            : null,
      })),
      organization: primary
        ? {
            id: primary.organization.id,
            name: primary.organization.name,
            role: primary.role,
          }
        : null,
      isEmailVerified: !!user.isEmailVerified,
      twoFactorEnabled: !!user.twoFactorEnabled,
      createdAt: user.createdAt ?? null,
    };
  }

  private accessTokenFor(user: any, memberships: MembershipWithOrg[]): string {
    const primary = memberships[0];
    const payload: Record<string, unknown> = {
      sub: user.id,
      email: user.email,
      role: user.role ?? "presenter",
      organizationId: primary?.organization.id ?? null,
      isEmailVerified: !!user.isEmailVerified,
      twoFactorEnabled: !!user.twoFactorEnabled,
    };
    if (user.name) payload.name = user.name;
    return this.jwtService.sign(payload as any);
  }

  private async createRefreshToken(userId: string) {
    const raw = generateOpaqueToken();
    const row: any = await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: hashToken(raw),
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000),
      },
    });
    return { id: row.id as string, raw };
  }

  private async issueTokens(
    user: any,
    memberships: MembershipWithOrg[],
    refresh?: { id: string; raw: string },
  ) {
    const accessToken = this.accessTokenFor(user, memberships);
    const rotated = refresh ?? (await this.createRefreshToken(user.id));
    return {
      accessToken,
      refreshToken: rotated.raw,
      user: this.profileShape(user, memberships),
    };
  }

  private async issueVerificationCode(user: { id: string; email: string }): Promise<void> {
    await this.prisma.authToken.updateMany({
      where: { userId: user.id, type: "email_verification", consumedAt: null },
      data: { consumedAt: new Date() },
    });

    const code = generateNumericCode();
    await this.prisma.authToken.create({
      data: {
        userId: user.id,
        email: user.email,
        type: "email_verification",
        codeHash: hashToken(code),
        expiresAt: new Date(Date.now() + VERIFICATION_CODE_TTL_MINUTES * 60 * 1000),
      },
    });
    await this.mailer.sendEmailVerification(user.email, code);
  }

  private encryptionMaterial(): string {
    return (
      this.config.get<string>("TOTP_ENCRYPTION_KEY") ??
      this.config.get<string>("JWT_SECRET") ??
      "inclusaai-dev-totp-key-change-me"
    );
  }
}
