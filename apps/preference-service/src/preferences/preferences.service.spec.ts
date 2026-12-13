import { Test, TestingModule } from "@nestjs/testing";
import { ForbiddenException } from "@nestjs/common";
import { of } from "rxjs";
import {
  PreferencesService,
  deriveChannels,
  mergeCustomProfiles,
  mergeStoredPreferences,
  resolvePreferenceFields,
} from "./preferences.service";
import { PrismaService } from "../prisma/prisma.service";
import { AccessibilityChannel } from "./dto/create-preference.dto";

jest.setTimeout(30000);

describe("preference channel derivation", () => {
  it("unions explicit channels with customProfile signals in canonical order", () => {
    const channels = deriveChannels({
      channels: [AccessibilityChannel.TTS],
      customProfile: {
        captionStyling: { fontSize: "large" },
        avatarStyling: { signLanguage: "bsl" },
        translationConfig: { enabled: true, targetLanguages: ["French"] },
      } as any,
    });
    expect(channels).toEqual([
      AccessibilityChannel.CAPTIONS,
      AccessibilityChannel.AVATAR,
      AccessibilityChannel.TRANSLATION,
      AccessibilityChannel.TTS,
    ]);
  });

  it("boolean toggles win last, including removal", () => {
    const channels = deriveChannels({
      channels: [AccessibilityChannel.CAPTIONS, AccessibilityChannel.AVATAR],
      captionsEnabled: false,
    } as any);
    expect(channels).toEqual([AccessibilityChannel.AVATAR]);
  });

  it("preserves existing channels on a partial update with no channels", () => {
    const channels = deriveChannels(
      { captionsEnabled: true } as any,
      { channels: ["AVATAR"] },
    );
    expect(channels).toEqual([
      AccessibilityChannel.CAPTIONS,
      AccessibilityChannel.AVATAR,
    ]);
  });
});

describe("customProfile merging and field resolution", () => {
  it("merges per section and never erases with undefined", () => {
    const merged = mergeCustomProfiles(
      {
        captionStyling: { fontSize: "large", position: "bottom-center" },
        avatarStyling: { size: "medium" },
      },
      { captionStyling: { fontSize: undefined, textColor: "#fff" } },
    );
    expect(merged).toEqual({
      captionStyling: { fontSize: "large", position: "bottom-center", textColor: "#fff" },
      avatarStyling: { size: "medium" },
    });
  });

  it("derives translation target and sign language from customProfile", () => {
    const fields = resolvePreferenceFields({
      customProfile: {
        translationConfig: { targetLanguages: ["Hausa", "French"] },
        avatarStyling: { signLanguage: "bsl" },
      },
    } as any);
    expect(fields.translationTargetLanguage).toEqual("Hausa");
    expect(fields.signLanguage).toEqual("BSL");
    expect(fields.channels).toContain(AccessibilityChannel.TRANSLATION);
  });

  it("mergeStoredPreferences layers defaults < global < session", () => {
    const merged = mergeStoredPreferences([
      {
        channels: ["CAPTIONS"],
        captionLanguage: "en",
        signLanguage: "ASL",
        customProfile: { captionStyling: { fontSize: "small" } },
      },
      {
        channels: ["CAPTIONS", "AVATAR"],
        captionLanguage: null,
        signLanguage: "ASL",
        customProfile: { avatarStyling: { size: "large" } },
      },
      {
        channels: ["TRANSLATION"],
        captionLanguage: "fr",
        signLanguage: "BSL",
        customProfile: null,
      },
    ]);
    expect(merged.channels).toEqual([AccessibilityChannel.TRANSLATION]);
    expect(merged.captionLanguage).toEqual("fr");
    expect(merged.signLanguage).toEqual("BSL");
    expect(merged.customProfile).toEqual({
      captionStyling: { fontSize: "small" },
      avatarStyling: { size: "large" },
    });
  });
});

describe("PreferencesService", () => {
  let service: PreferencesService;
  let prisma: any;
  let kafka: any;

  const storedRow = (overrides: any = {}) => ({
    id: "row1",
    sessionId: "sess-1",
    participantId: "part-1",
    channels: ["CAPTIONS", "AVATAR"],
    captionLanguage: "en",
    translationTargetLanguage: null,
    signLanguage: "ASL",
    customProfile: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });

  beforeEach(async () => {
    jest.clearAllMocks();

    const mockPrisma = {
      accessibilityPreference: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        upsert: jest.fn(),
        deleteMany: jest.fn(),
      },
      userPreference: {
        findUnique: jest.fn(),
        upsert: jest.fn(),
        deleteMany: jest.fn(),
      },
      sessionPreferenceDefault: {
        findUnique: jest.fn(),
        upsert: jest.fn(),
      },
    };
    kafka = {
      connect: jest.fn().mockResolvedValue(undefined),
      close: jest.fn().mockResolvedValue(undefined),
      emit: jest.fn(() => of(undefined)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PreferencesService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: "KAFKA_SERVICE", useValue: kafka },
      ],
    }).compile();

    service = module.get<PreferencesService>(PreferencesService);
    prisma = module.get<PrismaService>(PrismaService) as any;

    prisma.accessibilityPreference.findUnique.mockResolvedValue(null);
    prisma.accessibilityPreference.upsert.mockImplementation(({ create }: any) =>
      Promise.resolve(storedRow({ ...create, customProfile: create.customProfile ?? null })),
    );
    prisma.userPreference.findUnique.mockResolvedValue(null);
    prisma.userPreference.upsert.mockImplementation(({ create }: any) =>
      Promise.resolve({
        userId: create.userId,
        channels: create.channels,
        captionLanguage: create.captionLanguage,
        translationTargetLanguage: create.translationTargetLanguage,
        signLanguage: create.signLanguage,
        customProfile: create.customProfile ?? null,
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    );
    prisma.sessionPreferenceDefault.findUnique.mockResolvedValue(null);
    prisma.sessionPreferenceDefault.upsert.mockImplementation(({ create }: any) =>
      Promise.resolve(storedRow({ sessionId: create.sessionId, channels: create.channels })),
    );
  });

  it("upsertPreference persists customProfile + derived booleans and publishes the snake_case event", async () => {
    const result: any = await service.upsertPreference("sess-1", "part-1", {
      channels: [AccessibilityChannel.CAPTIONS],
      captionLanguage: "en",
      customProfile: {
        captionStyling: { fontSize: "large" },
        avatarStyling: { signLanguage: "asl" },
      },
    } as any);

    expect(result.data.channels).toEqual(["captions", "avatar"]);
    expect(result.data.captionsEnabled).toBe(true);
    expect(result.data.avatarEnabled).toBe(true);
    expect(result.data.customProfile).toEqual({
      captionStyling: { fontSize: "large" },
      avatarStyling: { signLanguage: "asl" },
    });

    expect(kafka.emit).toHaveBeenCalledWith(
      "accessibility.preference.updated",
      expect.objectContaining({
        key: "part-1",
        value: expect.objectContaining({
          session_id: "sess-1",
          participant_id: "part-1",
          channels: ["captions", "avatar"],
          caption_language: "en",
          sign_language: "ASL",
        }),
      }),
    );
  });

  it("getUserPreference returns flat defaults for a first-time account user", async () => {
    const result: any = await service.getUserPreference("user-new");
    expect(result).toMatchObject({
      userId: "user-new",
      channels: [],
      captionsEnabled: false,
      avatarEnabled: true,
      signLanguage: "ASL",
    });
  });

  it("PATCH-style account update toggles channels without dropping the others", async () => {
    prisma.userPreference.findUnique.mockResolvedValue(
      storedRow({ userId: "user-1", channels: ["AVATAR"] }),
    );

    const result: any = await service.upsertUserPreference("user-1", {
      captionsEnabled: true,
    } as any);

    expect(result.channels).toEqual(["captions", "avatar"]);
    expect(result.captionsEnabled).toBe(true);
  });

  it("first-time partial PATCH keeps the avatar default channel", async () => {
    prisma.userPreference.findUnique.mockResolvedValue(null);

    const result: any = await service.upsertUserPreference(
      "user-new",
      { captionsEnabled: true } as any,
      { partial: true },
    );

    expect(result.channels).toEqual(["captions", "avatar"]);
    expect(result.avatarEnabled).toBe(true);
  });

  it("putSessionPreference with scope=defaults writes session defaults and does not publish", async () => {
    const result: any = await service.putSessionPreference(
      "sess-1",
      { authType: "account", userId: "presenter-1", role: "presenter" },
      { scope: "defaults", channels: [AccessibilityChannel.CAPTIONS] } as any,
    );

    expect(result.scope).toEqual("defaults");
    expect(prisma.sessionPreferenceDefault.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ sessionId: "sess-1", createdBy: "presenter-1" }),
      }),
    );
    expect(kafka.emit).not.toHaveBeenCalled();
  });

  it("putSessionPreference rejects a participant token for another session", async () => {
    await expect(
      service.putSessionPreference(
        "sess-2",
        { authType: "participant", participantId: "part-1", sessionId: "sess-1" },
        { channels: [] } as any,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it("summary aggregates channels, languages and complexity from stored rows", async () => {
    prisma.accessibilityPreference.findMany.mockResolvedValue([
      storedRow({
        participantId: "p1",
        channels: ["CAPTIONS", "AVATAR"],
        captionLanguage: "en",
        signLanguage: "ASL",
        customProfile: { readingAndVisualAssistance: { highContrast: true } },
      }),
      storedRow({
        participantId: "p2",
        channels: ["CAPTIONS", "TRANSLATION"],
        captionLanguage: "es",
        translationTargetLanguage: "es",
        signLanguage: "ASL",
        customProfile: { readingAndVisualAssistance: { simplifiedCaptions: true } },
      }),
      storedRow({
        participantId: "p3",
        channels: ["AVATAR"],
        captionLanguage: null,
        signLanguage: "BSL",
        customProfile: {
          readingAndVisualAssistance: { highContrast: true, simplifiedCaptions: true },
        },
      }),
    ]);

    const result = await service.summary("sess-1", {
      authType: "account",
      userId: "presenter-1",
      role: "presenter",
    });

    expect(result.totalParticipants).toBe(3);
    expect(result.features).toEqual({
      captions: 2,
      avatar: 2,
      translation: 1,
      highContrast: 2,
    });
    expect(result.languages).toEqual({ en: 1, ase: 1, es: 2, bsl: 1 });
    expect(result.complexity).toEqual({ standard: 1, simplified: 2 });
  });

  it("summary rejects an audience account token", async () => {
    await expect(
      service.summary("sess-1", {
        authType: "account",
        userId: "aud-1",
        role: "audience",
      }),
    ).rejects.toThrow(ForbiddenException);
  });
});
