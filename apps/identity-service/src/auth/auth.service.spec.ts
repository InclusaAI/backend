import { Test, TestingModule } from "@nestjs/testing";
import { AuthService } from "./auth.service";
import { PrismaService } from "../prisma/prisma.service";
import { JwtService } from "@nestjs/jwt";
import { ConfigService } from "@nestjs/config";
import { MailerService } from "./mailer.service";
import { hashToken } from "./auth-crypto";
import { ConflictException, UnauthorizedException } from "@nestjs/common";
import * as bcrypt from "bcrypt";

jest.setTimeout(30000);

describe("AuthService", () => {
  let service: AuthService;
  let prisma: any;
  let jwtService: any;
  let mailer: any;

  const mockPrismaService = {
    user: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      findMany: jest.fn(),
    },
    organization: { create: jest.fn() },
    orgMembership: { findMany: jest.fn(), findUnique: jest.fn() },
    refreshToken: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    authToken: {
      create: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  };

  const mockJwtService = {
    sign: jest.fn(),
    verify: jest.fn(),
  };

  const mockMailer = {
    sendEmailVerification: jest.fn(),
    sendPasswordReset: jest.fn(),
    frontendUrl: jest.fn(() => "http://localhost:3000"),
  };

  const mockConfig = {
    get: jest.fn((key: string) =>
      key === "JWT_SECRET" ? "unit-test-encryption-material" : undefined,
    ),
  };

  const baseUser = {
    id: "1",
    email: "test@test.com",
    name: "Test User",
    password: "hashedPassword",
    role: "presenter",
    title: null,
    company: null,
    avatarUrl: null,
    isEmailVerified: false,
    twoFactorEnabled: false,
    totpSecret: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.restoreAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: JwtService, useValue: mockJwtService },
        { provide: ConfigService, useValue: mockConfig },
        { provide: MailerService, useValue: mockMailer },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
    prisma = module.get<PrismaService>(PrismaService) as any;
    jwtService = module.get<JwtService>(JwtService) as any;
    mailer = module.get<MailerService>(MailerService) as any;

    mockJwtService.sign.mockReturnValue("accessToken");
    mockPrismaService.refreshToken.create.mockResolvedValue({ id: "refresh-1" });
    mockPrismaService.refreshToken.update.mockResolvedValue({});
    mockPrismaService.refreshToken.updateMany.mockResolvedValue({ count: 1 });
    mockPrismaService.orgMembership.findMany.mockResolvedValue([]);
    mockPrismaService.authToken.create.mockResolvedValue({});
    mockPrismaService.authToken.update.mockResolvedValue({});
    mockPrismaService.authToken.updateMany.mockResolvedValue({ count: 0 });
    mockMailer.sendEmailVerification.mockResolvedValue(true);
    mockMailer.sendPasswordReset.mockResolvedValue(true);
  });

  it("should be defined", () => {
    expect(service).toBeDefined();
  });

  describe("signUp", () => {
    it("should throw a ConflictException if user already exists", async () => {
      mockPrismaService.user.findFirst.mockResolvedValue(baseUser);
      await expect(
        service.signUp({ email: "test@test.com", password: "password" }),
      ).rejects.toThrow(ConflictException);
    });

    it("should create a user, a verification code, and tokens with role/name claims", async () => {
      mockPrismaService.user.findFirst.mockResolvedValue(null);
      mockPrismaService.user.create.mockResolvedValue(baseUser);

      const result: any = await service.signUp({
        email: "Test@Test.com",
        password: "password",
        name: "Test User",
      });

      expect(result.accessToken).toEqual("accessToken");
      expect(typeof result.refreshToken).toBe("string");
      expect(result.refreshToken.length).toBeGreaterThan(20);
      expect(result.user).toMatchObject({
        id: "1",
        email: "test@test.com",
        name: "Test User",
        role: "presenter",
        organization: null,
      });
      expect(mockJwtService.sign).toHaveBeenCalledWith(
        expect.objectContaining({
          sub: "1",
          email: "test@test.com",
          role: "presenter",
          name: "Test User",
          organizationId: null,
        }),
      );
      expect(mockMailer.sendEmailVerification).toHaveBeenCalledWith(
        "test@test.com",
        expect.any(String),
      );
    });

    it("should create an organization and put its id in the claims when workspaceType is organization", async () => {
      mockPrismaService.user.findFirst.mockResolvedValue(null);
      mockPrismaService.user.create.mockResolvedValue(baseUser);
      mockPrismaService.orgMembership.findMany.mockResolvedValue([
        {
          organizationId: "org1",
          role: "ADMIN",
          organization: { id: "org1", name: "Team WS" },
        },
      ]);

      const result: any = await service.signUp({
        email: "test@test.com",
        password: "password",
        name: "Test User",
        workspaceType: "organization",
        workspaceName: "Team WS",
      });

      expect(mockPrismaService.organization.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ name: "Team WS" }),
        }),
      );
      expect(result.user.organization).toMatchObject({ id: "org1", name: "Team WS" });
      expect(mockJwtService.sign).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: "org1" }),
      );
    });
  });

  describe("login", () => {
    it("should throw an UnauthorizedException if user does not exist", async () => {
      mockPrismaService.user.findFirst.mockResolvedValue(null);
      await expect(
        service.login({ email: "test@test.com", password: "password" }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it("should throw an UnauthorizedException if password does not match", async () => {
      mockPrismaService.user.findFirst.mockResolvedValue({ ...baseUser, memberships: [] });
      jest.spyOn(bcrypt, "compare").mockImplementation(() => Promise.resolve(false));
      await expect(
        service.login({ email: "test@test.com", password: "wrongpassword" }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it("should return tokens with profile claims if credentials are valid", async () => {
      mockPrismaService.user.findFirst.mockResolvedValue({ ...baseUser, memberships: [] });
      jest.spyOn(bcrypt, "compare").mockImplementation(() => Promise.resolve(true));

      const result: any = await service.login({
        email: "test@test.com",
        password: "password",
      });
      expect(result.accessToken).toEqual("accessToken");
      expect(typeof result.refreshToken).toBe("string");
      expect(result.user.role).toEqual("presenter");
    });

    it("should return a 2FA challenge instead of tokens when 2FA is enabled", async () => {
      mockPrismaService.user.findFirst.mockResolvedValue({
        ...baseUser,
        memberships: [],
        twoFactorEnabled: true,
        totpSecret: "encrypted-secret",
      });
      jest.spyOn(bcrypt, "compare").mockImplementation(() => Promise.resolve(true));

      const result: any = await service.login({
        email: "test@test.com",
        password: "password",
      });
      expect(result.requiresTwoFactor).toBe(true);
      expect(result.twoFactorToken).toEqual("accessToken");
      expect(result.accessToken).toBeUndefined();
    });
  });

  describe("refresh", () => {
    it("rotates the presented token and revokes the old one", async () => {
      mockPrismaService.refreshToken.findUnique.mockResolvedValue({
        id: "old-refresh",
        userId: "1",
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: null,
        user: { ...baseUser, memberships: [] },
      });
      mockPrismaService.refreshToken.create.mockResolvedValue({ id: "new-refresh" });

      const result: any = await service.refresh("presented-token");
      expect(result.accessToken).toEqual("accessToken");
      expect(mockPrismaService.refreshToken.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "old-refresh" },
          data: expect.objectContaining({ replacedById: "new-refresh" }),
        }),
      );
    });

    it("revokes the whole family when a revoked token is presented again", async () => {
      mockPrismaService.refreshToken.findUnique.mockResolvedValue({
        id: "old-refresh",
        userId: "1",
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: new Date(),
        user: { ...baseUser, memberships: [] },
      });

      await expect(service.refresh("presented-token")).rejects.toThrow(
        UnauthorizedException,
      );
      expect(mockPrismaService.refreshToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { userId: "1", revokedAt: null } }),
      );
    });

    it("rejects a missing refresh token", async () => {
      await expect(service.refresh(undefined)).rejects.toThrow(UnauthorizedException);
    });
  });

  describe("email verification", () => {
    const future = new Date(Date.now() + 60_000);

    it("verifies with the correct code and returns tokens", async () => {
      mockPrismaService.authToken.findFirst.mockResolvedValue({
        id: "tok1",
        userId: "1",
        email: "test@test.com",
        codeHash: hashToken("123456"),
        attempts: 0,
        expiresAt: future,
      });
      mockPrismaService.user.update.mockResolvedValue({
        ...baseUser,
        isEmailVerified: true,
        memberships: [],
      });

      const result: any = await service.verifyEmail({
        email: "test@test.com",
        code: "123456",
      });
      expect(result.verified).toBe(true);
      expect(result.accessToken).toEqual("accessToken");
    });

    it("increments attempts and rejects a wrong code", async () => {
      mockPrismaService.authToken.findFirst.mockResolvedValue({
        id: "tok1",
        userId: "1",
        email: "test@test.com",
        codeHash: hashToken("123456"),
        attempts: 0,
        expiresAt: future,
      });

      await expect(
        service.verifyEmail({ email: "test@test.com", code: "000000" }),
      ).rejects.toThrow(UnauthorizedException);
      expect(mockPrismaService.authToken.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { attempts: 1 } }),
      );
    });
  });

  describe("password recovery", () => {
    it("forgot-password emails a reset token for known users and always replies the same", async () => {
      mockPrismaService.user.findFirst.mockResolvedValue(baseUser);

      const result = await service.forgotPassword({ email: "test@test.com" });
      expect(result).toEqual({ message: "Password reset instructions sent." });
      expect(mockMailer.sendPasswordReset).toHaveBeenCalledWith(
        "test@test.com",
        expect.any(String),
      );
      const createArg = mockPrismaService.authToken.create.mock.calls[0][0];
      expect(createArg.data.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it("reset-password updates the password, consumes the token and revokes sessions", async () => {
      mockPrismaService.authToken.findFirst.mockResolvedValue({
        id: "tok9",
        userId: "1",
        expiresAt: new Date(Date.now() + 60_000),
      });
      mockPrismaService.user.update.mockResolvedValue(baseUser);

      const result = await service.resetPassword({
        token: "raw-reset-token",
        newPassword: "newpassword123",
      });
      expect(result).toEqual({
        message: "Password has been successfully updated.",
      });
      expect(mockPrismaService.refreshToken.updateMany).toHaveBeenCalled();
    });
  });

  describe("profile", () => {
    it("getMe maps memberships, subscription and storage (BigInt -> number)", async () => {
      mockPrismaService.user.findUnique.mockResolvedValue({
        ...baseUser,
        memberships: [
          {
            organizationId: "org1",
            role: "ADMIN",
            organization: {
              id: "org1",
              name: "Ahmed's Workspace",
              subscriptionPlanName: "Pro Plan",
              subscriptionRenewsAt: new Date("2027-06-18T00:00:00.000Z"),
              storageUsedBytes: 41875931136n,
              storageLimitBytes: 53687091200n,
            },
          },
        ],
      });

      const result: any = await service.getMe("1");
      expect(result.organizations[0]).toMatchObject({
        id: "org1",
        name: "Ahmed's Workspace",
        role: "ADMIN",
        subscription: { planName: "Pro Plan" },
        storage: { usedBytes: 41875931136, limitBytes: 53687091200 },
      });
      expect(result.organization).toMatchObject({ id: "org1" });
      expect(result.isEmailVerified).toBe(false);
    });
  });
});
