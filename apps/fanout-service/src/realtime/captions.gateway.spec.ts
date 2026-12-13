import { CaptionsGateway } from "./captions.gateway";

jest.setTimeout(30000);

function fakeServer() {
  const operators: any[] = [];
  const server: any = {
    to: jest.fn((room: string) => {
      const operator: any = {
        room,
        emit: jest.fn(),
        except: jest.fn().mockReturnThis(),
      };
      operators.push(operator);
      return operator;
    }),
    in: jest.fn(() => ({
      socketsJoin: jest.fn().mockResolvedValue(undefined),
      socketsLeave: jest.fn().mockResolvedValue(undefined),
      disconnectSockets: jest.fn().mockResolvedValue(undefined),
    })),
  };
  return { server, operators };
}

function fakeSocket(data: any) {
  return {
    id: "sock-1",
    recovered: false,
    data,
    join: jest.fn().mockResolvedValue(undefined),
    leave: jest.fn().mockResolvedValue(undefined),
  } as any;
}

const participantData = (overrides: any = {}) => ({
  participantId: "part-1",
  sessionId: "sess-1",
  userId: "user-1",
  captionsEnabled: true,
  avatarEnabled: true,
  authType: "participant",
  isDisplay: false,
  ...overrides,
});

describe("CaptionsGateway protocol", () => {
  let gateway: CaptionsGateway;
  let server: any;
  let operators: any[];
  let state: any;

  beforeEach(() => {
    state = {
      get: jest.fn().mockResolvedValue(null),
      isSessionEnded: jest.fn().mockResolvedValue(false),
      connectionOpened: jest.fn().mockResolvedValue(undefined),
      connectionClosed: jest.fn().mockResolvedValue(undefined),
      participantJoined: jest.fn().mockResolvedValue(undefined),
      addReaction: jest.fn().mockResolvedValue(undefined),
      addQuestion: jest.fn().mockResolvedValue(undefined),
      setHandRaised: jest.fn().mockResolvedValue(undefined),
      getPresence: jest.fn().mockResolvedValue({
        activeViewers: 1,
        joinedCount: 1,
        peakViewers: 1,
        raisedHandsCount: 0,
        questionsCount: 0,
        reactionsCount: 0,
      }),
    };

    gateway = new CaptionsGateway(
      { verify: jest.fn() } as any,
      { verify: jest.fn() } as any,
      state,
    );
    const fake = fakeServer();
    server = fake.server;
    operators = fake.operators;
    (gateway as any).server = server;
  });

  it("broadcastSegment emits the legacy flat event and the caption:chunk envelope", () => {
    gateway.broadcastSegment("sess-1", {
      segmentId: "seg-1",
      text: "Hello",
      isFinal: true,
      language: "en",
      startMs: 0,
      endMs: 100,
      speakerId: "part-9",
      speakerName: "Sam",
    });

    const [legacy, chunk] = operators[0].emit.mock.calls;
    expect(legacy[0]).toBe("transcript.segment");
    expect(legacy[1].text).toBe("Hello");
    expect(chunk[0]).toBe("caption:chunk");
    expect(chunk[1]).toMatchObject({
      channel: "session:sess-1:captions",
      event: "caption:chunk",
      data: { text: "Hello", speakerId: "part-9", speakerName: "Sam" },
    });
  });

  it("subscribe rejects a channel for a different session than the token's", async () => {
    const socket = fakeSocket(participantData());
    const result: any = await gateway.onSubscribe(socket, {
      channel: "session:other:captions",
    });

    expect(result.subscribed).toBe(false);
    expect(socket.join).not.toHaveBeenCalledWith("session:other:captions");
  });

  it("subscribe to captions is refused when the participant disabled captions", async () => {
    state.get.mockResolvedValue({
      captionsEnabled: false,
      avatarEnabled: true,
      displayName: null,
    });
    const socket = fakeSocket(participantData({ captionsEnabled: false }));

    const result: any = await gateway.onSubscribe(socket, {
      channel: "session:sess-1:captions",
    });

    expect(result.subscribed).toBe(false);
    expect(socket.join).not.toHaveBeenCalledWith("session:sess-1:captions");
  });

  it("subscribe to pose joins the pose room when the avatar is enabled", async () => {
    const socket = fakeSocket(participantData());
    const result: any = await gateway.onSubscribe(socket, {
      channel: "session:sess-1:pose",
    });

    expect(result).toMatchObject({ subscribed: true, kind: "pose" });
    expect(socket.join).toHaveBeenCalledWith("session:sess-1:pose");
  });

  it("an unbound presenter socket binds to the session of its first subscription", async () => {
    const socket = fakeSocket(
      participantData({
        participantId: "account:presenter-1",
        sessionId: null,
        userId: "presenter-1",
        authType: "account",
        role: "presenter",
      }),
    );

    const result: any = await gateway.onSubscribe(socket, {
      channel: "session:sess-9:control",
    });

    expect(result.subscribed).toBe(true);
    expect(socket.data.sessionId).toBe("sess-9");
    expect(socket.join).toHaveBeenCalledWith("session:sess-9:control");
    expect(state.connectionOpened).toHaveBeenCalledWith("sess-9");
  });

  it("reaction:send counts and relays to the interactions room except the sender", async () => {
    const socket = fakeSocket(participantData());
    const result: any = await gateway.onReaction(socket, {
      sessionId: "sess-1",
      emoji: "👏",
      timestamp: 123,
    });

    expect(result.accepted).toBe(true);
    expect(state.addReaction).toHaveBeenCalledWith("sess-1");
    const operator = operators.find((op) => op.room === "session:sess-1:interactions");
    expect(operator.except).toHaveBeenCalledWith("sock-1");
    expect(operator.emit).toHaveBeenCalledWith(
      "reaction:received",
      expect.objectContaining({
        channel: "session:sess-1:interactions",
        data: expect.objectContaining({ emoji: "👏", timestamp: 123 }),
      }),
    );
  });

  it("qa:submit stores the question and relays it", async () => {
    const socket = fakeSocket(participantData());
    const result: any = await gateway.onQuestion(socket, {
      sessionId: "sess-1",
      text: "How does this work?",
      authorName: "Sarah",
    });

    expect(result.accepted).toBe(true);
    expect(result.question.text).toBe("How does this work?");
    expect(state.addQuestion).toHaveBeenCalledWith(
      "sess-1",
      expect.objectContaining({ text: "How does this work?", authorName: "Sarah" }),
    );
  });

  it("pose:frame from an audience participant is refused; from a display socket it relays", async () => {
    const audience = fakeSocket(participantData());
    const refused: any = await gateway.onPoseFrame(audience, {
      keypoints: [{ x: 0.5, y: 0.5 }],
    });
    expect(refused.relayed).toBe(false);

    const display = fakeSocket(
      participantData({ participantId: "display:sess-1", isDisplay: true, userId: null }),
    );
    const relayed: any = await gateway.onPoseFrame(display, {
      frameIndex: 42,
      fps: 30,
      keypoints: [{ x: 0.52, y: 0.31 }],
    });
    expect(relayed.relayed).toBe(true);
    const operator = operators.find((op) => op.room === "session:sess-1:pose");
    expect(operator.emit).toHaveBeenCalledWith(
      "pose:frame",
      expect.objectContaining({
        channel: "session:sess-1:pose",
        data: expect.objectContaining({ frameIndex: 42 }),
      }),
    );
  });

  it("slide:changed from an audience socket is refused; from a presenter it relays", async () => {
    const audience = fakeSocket(participantData());
    expect(
      (await gateway.onSlideChanged(audience, { slideIndex: 2 })).relayed,
    ).toBe(false);

    const presenter = fakeSocket(
      participantData({
        participantId: "account:presenter-1",
        userId: "presenter-1",
        authType: "account",
        role: "presenter",
      }),
    );
    const result: any = await gateway.onSlideChanged(presenter, {
      slideIndex: 2,
      totalSlides: 24,
    });
    expect(result.relayed).toBe(true);
    const operator = operators.find((op) => op.room === "session:sess-1:control");
    expect(operator.emit).toHaveBeenCalledWith(
      "slide:changed",
      expect.objectContaining({ data: { slideIndex: 2, totalSlides: 24 } }),
    );
  });

  it("handleConnection joins the standard rooms and broadcasts presence", async () => {
    const socket = fakeSocket(participantData());
    await gateway.handleConnection(socket);

    expect(socket.join).toHaveBeenCalledWith(
      expect.arrayContaining([
        "session:sess-1",
        "session:sess-1:presence",
        "session:sess-1:control",
        "session:sess-1:interactions",
      ]),
    );
    expect(socket.join).toHaveBeenCalledWith("session:sess-1:captions");
    expect(socket.join).toHaveBeenCalledWith("session:sess-1:pose");
    expect(state.participantJoined).toHaveBeenCalledWith("sess-1", "part-1");
    expect(state.connectionOpened).toHaveBeenCalledWith("sess-1");

    const presenceOperator = operators.find(
      (op) => op.room === "session:sess-1:presence",
    );
    expect(presenceOperator.emit).toHaveBeenCalledWith(
      "presence:update",
      expect.objectContaining({
        channel: "session:sess-1:presence",
        data: expect.objectContaining({ joinedCount: 1 }),
      }),
    );
  });
});
