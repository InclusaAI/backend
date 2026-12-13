import { FanoutEventsController } from "./fanout-events.controller";

jest.setTimeout(30000);

describe("FanoutEventsController", () => {
  let controller: FanoutEventsController;
  let gateway: any;
  let state: any;

  beforeEach(() => {
    gateway = {
      broadcastSegment: jest.fn(),
      broadcastSessionStatus: jest.fn(),
      broadcastSlide: jest.fn(),
      broadcastLowerThird: jest.fn(),
      broadcastDisplayStatus: jest.fn(),
      applyParticipantPreferences: jest.fn().mockResolvedValue(undefined),
      broadcastPresence: jest.fn().mockResolvedValue(undefined),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    state = {
      get: jest.fn().mockResolvedValue(null),
      apply: jest.fn().mockResolvedValue(true),
      participantJoined: jest.fn().mockResolvedValue(undefined),
      markSessionEnded: jest.fn().mockResolvedValue(undefined),
    };
    controller = new FanoutEventsController(gateway, state);
  });

  it("session.updated fans out status, slide, lower-third and display status", async () => {
    await controller.handleSessionUpdated({
      sessionId: "sess-1",
      status: "live",
      activeScene: "camera-full",
      phaseState: {
        phase: "live",
        phaseStartedAt: 1000,
        elapsedBaseSeconds: 0,
        overlayTotalSeconds: null,
        autoAdvance: true,
      },
      slide: { slideIndex: 4, totalSlides: 24 },
      lowerThird: { enabled: true, speakerName: "Ahmed" },
      displayStatus: { open: true, isFullscreen: true },
      updatedAt: "2026-12-13T07:00:00.000Z",
    } as any);

    expect(gateway.broadcastSessionStatus).toHaveBeenCalledWith("sess-1", {
      status: "live",
      activeScene: "camera-full",
      phaseState: expect.objectContaining({ phase: "live" }),
    });
    expect(gateway.broadcastSlide).toHaveBeenCalledWith("sess-1", {
      slideIndex: 4,
      totalSlides: 24,
    });
    expect(gateway.broadcastLowerThird).toHaveBeenCalledWith(
      "sess-1",
      expect.objectContaining({ speakerName: "Ahmed" }),
    );
    expect(gateway.broadcastDisplayStatus).toHaveBeenCalledWith(
      "sess-1",
      expect.objectContaining({ open: true }),
    );
    expect(state.markSessionEnded).not.toHaveBeenCalled();
  });

  it("session.updated with ended status closes the session after broadcasting", async () => {
    await controller.handleSessionUpdated({
      sessionId: "sess-1",
      status: "ended",
    } as any);

    expect(gateway.broadcastSessionStatus).toHaveBeenCalled();
    expect(state.markSessionEnded).toHaveBeenCalledWith("sess-1");
    expect(gateway.endSession).toHaveBeenCalledWith("sess-1");
  });

  it("participant.updated applies both preference gates and broadcasts presence", async () => {
    await controller.handleParticipantUpdated({
      schemaVersion: 1,
      sessionId: "sess-1",
      participantId: "part-1",
      userId: null,
      displayName: "Sam",
      captionsEnabled: true,
      avatarEnabled: false,
      updatedAt: "2026-12-13T07:00:00.000Z",
    });

    expect(gateway.applyParticipantPreferences).toHaveBeenCalledWith(
      "sess-1",
      "part-1",
      true,
      false,
    );
    expect(state.participantJoined).toHaveBeenCalledWith("sess-1", "part-1");
    expect(gateway.broadcastPresence).toHaveBeenCalledWith("sess-1");
  });
});
