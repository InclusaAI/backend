import {
  channelFor,
  envelope,
  normalizeDisplayStatus,
  normalizePhaseState,
  parseChannel,
} from "./protocol";

jest.setTimeout(30000);

describe("parseChannel", () => {
  it("parses the documented session:{id}:{kind} shape", () => {
    expect(parseChannel({ channel: "session:sess-1:captions" })).toEqual({
      sessionId: "sess-1",
      kind: "captions",
    });
  });

  it("parses the { sessionId, channel: kind } shape", () => {
    expect(parseChannel({ sessionId: "sess-2", channel: "pose" })).toEqual({
      sessionId: "sess-2",
      kind: "pose",
    });
  });

  it("rejects unknown kinds and malformed payloads", () => {
    expect(parseChannel({ channel: "session:sess-1:unknown" })).toBeNull();
    expect(parseChannel({ channel: "captions" })).toBeNull();
    expect(parseChannel(null)).toBeNull();
    expect(parseChannel({})).toBeNull();
  });
});

describe("envelope", () => {
  it("builds the documented channel/event/timestamp/data shape", () => {
    const message = envelope("s1", "control", "broadcast:status", { status: "live" });
    expect(message.channel).toEqual("session:s1:control");
    expect(message.event).toEqual("broadcast:status");
    expect(typeof message.timestamp).toBe("number");
    expect(message.data).toEqual({ status: "live" });
    expect(channelFor("s1", "presence")).toEqual("session:s1:presence");
  });
});

describe("normalizePhaseState", () => {
  it("maps session statuses onto display phases", () => {
    expect(normalizePhaseState(undefined, "pre_live").phase).toEqual("pre-live");
    expect(normalizePhaseState(undefined, "paused").phase).toEqual("break");
    expect(normalizePhaseState(undefined, "ENDED").phase).toEqual("closing");
    expect(normalizePhaseState({ phase: "countdown" }, "live").phase).toEqual("countdown");
  });

  it("parses ISO phaseStartedAt and applies defaults", () => {
    const state = normalizePhaseState({
      phase: "live",
      phaseStartedAt: "2026-12-13T07:00:00.000Z",
    });
    expect(state.phaseStartedAt).toEqual(Date.parse("2026-12-13T07:00:00.000Z"));
    expect(state.elapsedBaseSeconds).toEqual(0);
    expect(state.overlayTotalSeconds).toBeNull();
    expect(state.autoAdvance).toBe(true);
  });
});

describe("normalizeDisplayStatus", () => {
  it("normalizes the flat documented shape", () => {
    const status = normalizeDisplayStatus({
      open: true,
      isFullscreen: true,
      location: "external",
      deviceLabel: "Win32 (2560x1440)",
      screenLabel: "DELL U2723QE (External)",
      resolution: "2560x1440",
      externalConnected: true,
      cameraActive: true,
      sourceType: "local_webcam",
    });
    expect(status).toMatchObject({
      open: true,
      isFullscreen: true,
      location: "external",
      externalConnected: true,
      cameraActive: true,
      sourceType: "local_webcam",
    });
  });

  it("accepts a { data } envelope and maps cameraSource to sourceType", () => {
    const status = normalizeDisplayStatus({
      data: {
        open: true,
        isFullscreen: false,
        location: "internal",
        externalConnected: false,
        cameraSource: "webrtc_subscriber",
      },
    });
    expect(status?.sourceType).toEqual("webrtc_subscriber");
    expect(status?.location).toEqual("internal");
  });
});
