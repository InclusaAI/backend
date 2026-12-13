import { Test, TestingModule } from "@nestjs/testing";
import { PreferencesController } from "./preferences.controller";
import { PreferencesService } from "./preferences.service";
import { PreferencesAuthGuard, PreferencesRequest } from "../auth/preferences-auth.guard";
import { AccessibilityChannel } from "./dto/create-preference.dto";

jest.setTimeout(30000);

describe("PreferencesController", () => {
  let controller: PreferencesController;
  let service: any;

  const preference = {
    sessionId: "clx-session",
    participantId: "clx-participant",
    channels: ["captions"],
    captionLanguage: null,
    translationTargetLanguage: null,
    signLanguage: "ASL",
    customProfile: null,
    captionsEnabled: true,
    avatarEnabled: false,
  };

  const participantRequest = {
    authType: "participant",
    participant: {
      sub: "clx-participant",
      sid: "clx-session",
      uid: "user-1",
      captionsEnabled: false,
    },
  } as PreferencesRequest;

  const accountRequest = {
    authType: "account",
    account: { sub: "user-9", email: "audience@test.com", role: "audience" },
  } as unknown as PreferencesRequest;

  beforeEach(async () => {
    service = {
      upsertPreference: jest.fn().mockResolvedValue({ status: "success", data: preference }),
      patchPreference: jest.fn().mockResolvedValue({ status: "success", data: preference }),
      getPreference: jest.fn().mockResolvedValue({ status: "success", data: preference }),
      deletePreference: jest.fn().mockResolvedValue({ status: "success" }),
      getUserPreference: jest.fn().mockResolvedValue({ userId: "user-9", channels: [] }),
      upsertUserPreference: jest.fn().mockResolvedValue({ userId: "user-9", channels: [] }),
      deleteUserPreference: jest.fn().mockResolvedValue({ userId: "user-9", deleted: true }),
      putSessionPreference: jest.fn().mockResolvedValue({ scope: "participant" }),
      getSessionPreference: jest.fn().mockResolvedValue({ scope: "global" }),
      summary: jest.fn().mockResolvedValue({ totalParticipants: 0 }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PreferencesController],
      providers: [{ provide: PreferencesService, useValue: service }],
    })
      .overrideGuard(PreferencesAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<PreferencesController>(PreferencesController);
  });

  it("should be defined", () => {
    expect(controller).toBeDefined();
  });

  it("reads preferences for the participant in the token, not a client-supplied id", async () => {
    await controller.getPreference(participantRequest);

    expect(service.getPreference).toHaveBeenCalledWith(
      "clx-session",
      "clx-participant",
      "user-1",
    );
  });

  it("writes preferences for the participant in the token", async () => {
    const dto = { channels: [AccessibilityChannel.CAPTIONS] };

    await controller.upsertPreference(dto, participantRequest);

    expect(service.upsertPreference).toHaveBeenCalledWith(
      "clx-session",
      "clx-participant",
      dto,
    );
  });

  it("deletes only the participant's own preferences", async () => {
    await controller.deletePreference(participantRequest);

    expect(service.deletePreference).toHaveBeenCalledWith(
      "clx-session",
      "clx-participant",
    );
  });

  it("uses the global profile for an account token", async () => {
    await controller.getPreference(accountRequest);
    expect(service.getUserPreference).toHaveBeenCalledWith("user-9");

    await controller.upsertPreference(
      { channels: [AccessibilityChannel.AVATAR] },
      accountRequest,
    );
    expect(service.upsertUserPreference).toHaveBeenCalledWith("user-9", {
      channels: [AccessibilityChannel.AVATAR],
    });
  });

  it("passes the session id and caller to the session endpoints", async () => {
    await controller.putSessionPreference("sess-1", { scope: "defaults" }, accountRequest);

    expect(service.putSessionPreference).toHaveBeenCalledWith(
      "sess-1",
      expect.objectContaining({ authType: "account", userId: "user-9" }),
      { scope: "defaults" },
    );

    await controller.summary("sess-1", participantRequest);
    expect(service.summary).toHaveBeenCalledWith(
      "sess-1",
      expect.objectContaining({ authType: "participant", sessionId: "clx-session" }),
    );
  });
});
