import { Logger } from "@nestjs/common";
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import { Server, Socket } from "socket.io";
import { randomUUID } from "crypto";
import { ParticipantTokenService } from "./participant-token.service";
import { AccountTokenService } from "./account-token.service";
import { ParticipantStateStore } from "./participant-state.store";
import {
  captionsRoom,
  controlRoom,
  interactionsRoom,
  participantRoom,
  poseRoom,
  presenceRoom,
  roomForChannel,
  sessionRoom,
} from "./rooms";
import {
  DisplayStatusData,
  envelope,
  normalizeDisplayStatus,
  normalizePhaseState,
  parseChannel,
} from "./protocol";

/** The legacy event existing clients listen for; `caption:chunk` is its envelope twin. */
export const CAPTION_SEGMENT_EVENT = "transcript.segment";
export const CAPTION_CHUNK_EVENT = "caption:chunk";

/**
 * What a client receives: a subset of the Kafka payload, never the raw
 * message, and camelCase like the rest of the client-facing API.
 */
export interface CaptionSegmentMessage {
  segmentId: string;
  /** Absent when asr-service omitted it; order by `startMs` then. */
  sequence?: number;
  text: string;
  isFinal: boolean;
  language?: string;
  confidence?: number;
  startMs: number;
  endMs: number;
  /** Participant id of the speaker, when ai-services named one. */
  speakerId?: string;
  /**
   * Who was speaking. ai-services identifies a speaker by participant id, so
   * the name is attached here from what session.participant.updated told us.
   * Absent when the speaker is unknown or gave no name.
   */
  speakerName?: string;
}

interface ParticipantSocketData {
  participantId: string;
  sessionId: string | null;
  userId: string | null;
  captionsEnabled: boolean;
  avatarEnabled: boolean;
  authType: "participant" | "account";
  role?: string;
  isDisplay: boolean;
  displayName?: string;
}

/**
 * Realtime fanout gateway.
 *
 * A connection is authenticated by a participant token (audience, issued by
 * POST /sessions/join) or by a presenter account token (identity-service
 * JWT with a presenter/admin role, for studio/control-room/display) or by a
 * session-service display token (a participant token whose subject is
 * `display:{sessionId}`). Participant/display sockets are bound to one
 * session by their token; account sockets bind on their first subscription.
 *
 * Channels are `session:{sessionId}:{captions|pose|control|interactions|presence}`.
 * Captions and pose rooms are preference-filtered: membership follows the
 * participant's saved settings, including changes pushed over Kafka.
 *
 * CORS, the Redis adapter and connection state recovery are configured on the
 * server in RedisIoAdapter.
 */
@WebSocketGateway()
export class CaptionsGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(CaptionsGateway.name);

  @WebSocketServer()
  private server: Server;

  constructor(
    private readonly tokens: ParticipantTokenService,
    private readonly accountTokens: AccountTokenService,
    private readonly state: ParticipantStateStore,
  ) {}

  afterInit(server: Server): void {
    server.use(async (socket: Socket, next: (err?: Error) => void) => {
      const token =
        (socket.handshake.auth?.token as string | undefined) ??
        socket.handshake.headers.authorization?.replace(/^Bearer\s+/i, "");

      if (!token) {
        return next(new Error("A participant token is required."));
      }

      try {
        const claims = await this.tokens.verify(token);

        if (await this.state.isSessionEnded(claims.sid)) {
          return next(new Error("That session has ended."));
        }

        const data: ParticipantSocketData = {
          participantId: claims.sub,
          sessionId: claims.sid,
          userId: claims.uid,
          captionsEnabled: claims.captionsEnabled,
          avatarEnabled: true,
          authType: "participant",
          isDisplay: claims.sub.startsWith("display:"),
        };
        socket.data = data;
        return next();
      } catch {
        // Not a participant token; try a presenter account token.
      }

      try {
        const claims = await this.accountTokens.verify(token);
        const role = claims.role?.toLowerCase();
        if (role !== "presenter" && role !== "admin") {
          throw new Error("Account token is not a presenter token.");
        }

        const requestedSession =
          (typeof socket.handshake.auth?.sessionId === "string" &&
            socket.handshake.auth.sessionId) ||
          (typeof socket.handshake.query?.sessionId === "string" &&
            socket.handshake.query.sessionId) ||
          null;

        if (
          requestedSession &&
          (await this.state.isSessionEnded(requestedSession))
        ) {
          return next(new Error("That session has ended."));
        }

        const data: ParticipantSocketData = {
          participantId: `account:${claims.sub}`,
          sessionId: requestedSession,
          userId: claims.sub,
          captionsEnabled: true,
          avatarEnabled: true,
          authType: "account",
          role,
          isDisplay: false,
          displayName: claims.name,
        };
        socket.data = data;
        return next();
      } catch {
        return next(new Error("Invalid or expired participant token."));
      }
    });
  }

  async handleConnection(socket: Socket): Promise<void> {
    // A recovered connection already has its rooms and data back, and skipped
    // the middleware above; re-joining would be wrong as well as redundant.
    if (socket.recovered) {
      this.logger.debug(`Socket ${socket.id} recovered its session`);
      return;
    }

    const data = socket.data as ParticipantSocketData;
    if (!data.sessionId) {
      this.logger.debug(
        `Presenter socket ${socket.id} connected, awaiting its first subscription to bind a session`,
      );
      return;
    }

    await this.joinSessionRooms(socket);

    if (data.authType === "participant" && !data.isDisplay) {
      await this.state.participantJoined(data.sessionId, data.participantId);
    }
    await this.state.connectionOpened(data.sessionId);
    await this.broadcastPresence(data.sessionId);

    this.logger.debug(
      `Participant ${data.participantId} connected to session ${data.sessionId} (captions: ${data.captionsEnabled})`,
    );
  }

  async handleDisconnect(socket: Socket): Promise<void> {
    const data = socket.data as ParticipantSocketData | undefined;
    if (!data?.sessionId) return;

    await this.state.connectionClosed(data.sessionId);
    await this.broadcastPresence(data.sessionId);
  }

  private async joinSessionRooms(socket: Socket): Promise<void> {
    const data = socket.data as ParticipantSocketData;
    const sessionId = data.sessionId!;

    await socket.join([
      sessionRoom(sessionId),
      participantRoom(data.participantId),
      presenceRoom(sessionId),
      controlRoom(sessionId),
      interactionsRoom(sessionId),
    ]);

    // Prefer what we have been told over the token's snapshot, which was taken
    // when the participant joined and may since have changed.
    const known =
      data.authType === "participant"
        ? await this.state.get(data.participantId)
        : null;
    data.captionsEnabled = known?.captionsEnabled ?? data.captionsEnabled;
    data.avatarEnabled = known?.avatarEnabled ?? data.avatarEnabled;
    if (known?.displayName) data.displayName = known.displayName;

    if (data.captionsEnabled) await socket.join(captionsRoom(sessionId));
    if (data.avatarEnabled) await socket.join(poseRoom(sessionId));
  }

  /** Binds an unbound (account) socket to a session on first use. */
  private async ensureBound(socket: Socket, sessionId: string): Promise<boolean> {
    const data = socket.data as ParticipantSocketData;
    if (data.sessionId) return data.sessionId === sessionId;

    data.sessionId = sessionId;
    await this.joinSessionRooms(socket);
    await this.state.connectionOpened(sessionId);
    await this.broadcastPresence(sessionId);
    return true;
  }

  private sessionFor(socket: Socket, requested?: unknown): string | null {
    const data = socket.data as ParticipantSocketData;
    const wanted = typeof requested === "string" && requested ? requested : undefined;
    if (data.sessionId && wanted && data.sessionId !== wanted) return null;
    return data.sessionId ?? wanted ?? null;
  }

  private isPrivileged(socket: Socket): boolean {
    const data = socket.data as ParticipantSocketData;
    return data.authType === "account" || data.isDisplay;
  }

  private async displayNameFor(socket: Socket): Promise<string | undefined> {
    const data = socket.data as ParticipantSocketData;
    if (data.displayName) return data.displayName;
    const known = await this.state.get(data.participantId);
    return known?.displayName ?? undefined;
  }

  // ---------------------------------------------------------------------------
  // Client -> server: subscriptions
  // ---------------------------------------------------------------------------

  @SubscribeMessage("subscribe")
  async onSubscribe(socket: Socket, payload: any) {
    const parsed = parseChannel(payload);
    if (!parsed) {
      return { subscribed: false, error: "Invalid channel. Expected session:{sessionId}:{kind}." };
    }

    const data = socket.data as ParticipantSocketData;
    if (data.sessionId && data.sessionId !== parsed.sessionId) {
      return { subscribed: false, error: "Socket is bound to a different session." };
    }
    if (!data.sessionId) {
      await this.ensureBound(socket, parsed.sessionId);
    }

    if (parsed.kind === "captions" || parsed.kind === "pose") {
      const known =
        data.authType === "participant"
          ? await this.state.get(data.participantId)
          : null;
      const enabled =
        parsed.kind === "captions"
          ? (known?.captionsEnabled ?? data.captionsEnabled)
          : (known?.avatarEnabled ?? data.avatarEnabled);
      if (!enabled) {
        return {
          subscribed: false,
          channel: roomForChannel(parsed.sessionId, parsed.kind),
          error:
            parsed.kind === "captions"
              ? "Captions are disabled for this participant."
              : "The signing avatar is disabled for this participant.",
        };
      }
    }

    await socket.join(roomForChannel(parsed.sessionId, parsed.kind));
    return {
      subscribed: true,
      channel: roomForChannel(parsed.sessionId, parsed.kind),
      sessionId: parsed.sessionId,
      kind: parsed.kind,
    };
  }

  @SubscribeMessage("unsubscribe")
  async onUnsubscribe(socket: Socket, payload: any) {
    const parsed = parseChannel(payload);
    if (!parsed) return { subscribed: false, error: "Invalid channel." };

    const sessionId = this.sessionFor(socket, parsed.sessionId);
    if (!sessionId) {
      return { subscribed: false, error: "Socket is bound to a different session." };
    }

    await socket.leave(roomForChannel(parsed.sessionId, parsed.kind));
    return { subscribed: false, channel: roomForChannel(parsed.sessionId, parsed.kind) };
  }

  // ---------------------------------------------------------------------------
  // Client -> server: audience interactions
  // ---------------------------------------------------------------------------

  @SubscribeMessage("reaction:send")
  async onReaction(socket: Socket, payload: any) {
    const sessionId = this.sessionFor(socket, payload?.sessionId);
    const emoji = typeof payload?.emoji === "string" ? payload.emoji.trim() : "";
    const data = socket.data as ParticipantSocketData;
    if (!sessionId || !emoji || emoji.length > 32 || data.isDisplay) {
      return { accepted: false, error: "Invalid reaction." };
    }
    if (!data.sessionId) await this.ensureBound(socket, sessionId);

    await this.state.addReaction(sessionId);
    this.server
      .to(interactionsRoom(sessionId))
      .except(socket.id)
      .emit(
        "reaction:received",
        envelope(sessionId, "interactions", "reaction:received", {
          emoji,
          participantId: data.participantId,
          authorName: await this.displayNameFor(socket),
          timestamp: typeof payload?.timestamp === "number" ? payload.timestamp : Date.now(),
        }),
      );
    await this.broadcastPresence(sessionId);
    return { accepted: true, sessionId, emoji };
  }

  @SubscribeMessage("qa:submit")
  async onQuestion(socket: Socket, payload: any) {
    const sessionId = this.sessionFor(socket, payload?.sessionId);
    const text = typeof payload?.text === "string" ? payload.text.trim() : "";
    const data = socket.data as ParticipantSocketData;
    if (!sessionId || !text || text.length > 1000 || data.isDisplay) {
      return { accepted: false, error: "Invalid question." };
    }
    if (!data.sessionId) await this.ensureBound(socket, sessionId);

    const authorName =
      (typeof payload?.authorName === "string" && payload.authorName.trim()
        ? payload.authorName.trim().slice(0, 80)
        : undefined) ?? (await this.displayNameFor(socket));

    const question = {
      id: randomUUID(),
      sessionId,
      participantId: data.participantId,
      text,
      authorName: authorName ?? null,
      timestamp: Date.now(),
    };
    await this.state.addQuestion(sessionId, question);

    this.server
      .to(interactionsRoom(sessionId))
      .except(socket.id)
      .emit(
        "qa:received",
        envelope(sessionId, "interactions", "qa:received", question),
      );
    await this.broadcastPresence(sessionId);
    return { accepted: true, question };
  }

  @SubscribeMessage("hand:raise")
  async onHandRaise(socket: Socket, payload: any) {
    return this.handleHandRaise(socket, payload);
  }

  @SubscribeMessage("raise-hand")
  async onRaiseHandAlias(socket: Socket, payload: any) {
    return this.handleHandRaise(socket, payload);
  }

  private async handleHandRaise(socket: Socket, payload: any) {
    const sessionId = this.sessionFor(socket, payload?.sessionId);
    const data = socket.data as ParticipantSocketData;
    if (!sessionId || data.isDisplay) {
      return { accepted: false, error: "Invalid raised-hand update." };
    }
    if (!data.sessionId) await this.ensureBound(socket, sessionId);

    const raised = payload?.raised !== false && payload?.handRaised !== false;
    await this.state.setHandRaised(sessionId, data.participantId, raised);

    this.server
      .to(interactionsRoom(sessionId))
      .except(socket.id)
      .emit(
        "hand:raised",
        envelope(sessionId, "interactions", "hand:raised", {
          participantId: data.participantId,
          authorName: await this.displayNameFor(socket),
          raised,
          timestamp: Date.now(),
        }),
      );
    await this.broadcastPresence(sessionId);
    return { accepted: true, raised };
  }

  // ---------------------------------------------------------------------------
  // Client -> server: privileged publishing (presenter / display sockets)
  // ---------------------------------------------------------------------------

  @SubscribeMessage("pose:frame")
  async onPoseFrame(socket: Socket, payload: any) {
    if (!this.isPrivileged(socket)) {
      return { relayed: false, error: "Only the presenter display can publish pose frames." };
    }
    const frame = payload?.data && typeof payload.data === "object" ? payload.data : payload;
    const sessionId = this.sessionFor(socket, frame?.sessionId ?? payload?.sessionId);
    if (!sessionId || !Array.isArray(frame?.keypoints)) {
      return { relayed: false, error: "Invalid pose frame." };
    }
    if (!(socket.data as ParticipantSocketData).sessionId) {
      await this.ensureBound(socket, sessionId);
    }

    const { sessionId: _ignored, ...data } = frame;
    this.broadcastPose(sessionId, data, socket.id);
    return { relayed: true, sessionId };
  }

  @SubscribeMessage("caption:chunk")
  async onCaptionChunk(socket: Socket, payload: any) {
    return this.handleClientCaption(socket, payload);
  }

  @SubscribeMessage(CAPTION_SEGMENT_EVENT)
  async onTranscriptSegmentPublish(socket: Socket, payload: any) {
    return this.handleClientCaption(socket, payload);
  }

  private async handleClientCaption(socket: Socket, payload: any) {
    if (!this.isPrivileged(socket)) {
      return { relayed: false, error: "Only the presenter display can publish captions." };
    }
    const data = payload?.data && typeof payload.data === "object" ? payload.data : payload;
    const sessionId = this.sessionFor(socket, data?.sessionId ?? payload?.sessionId);
    const text = typeof data?.text === "string" ? data.text : "";
    if (!sessionId || !text) {
      return { relayed: false, error: "Invalid caption." };
    }
    if (!(socket.data as ParticipantSocketData).sessionId) {
      await this.ensureBound(socket, sessionId);
    }

    const socketData = socket.data as ParticipantSocketData;
    this.broadcastSegment(
      sessionId,
      {
        segmentId: typeof data.segmentId === "string" ? data.segmentId : randomUUID(),
        sequence: typeof data.sequence === "number" ? data.sequence : undefined,
        text,
        isFinal: data.isFinal !== false,
        language: typeof data.language === "string" ? data.language : undefined,
        confidence: typeof data.confidence === "number" ? data.confidence : undefined,
        startMs: typeof data.startMs === "number" ? data.startMs : Date.now(),
        endMs: typeof data.endMs === "number" ? data.endMs : Date.now(),
        speakerId:
          typeof data.speakerId === "string"
            ? data.speakerId
            : (socketData.userId ?? socketData.participantId),
        speakerName:
          typeof data.speakerName === "string"
            ? data.speakerName
            : await this.displayNameFor(socket),
      },
      socket.id,
    );
    return { relayed: true, sessionId };
  }

  @SubscribeMessage("broadcast:status")
  async onBroadcastStatus(socket: Socket, payload: any) {
    if (!this.isPrivileged(socket)) {
      return { relayed: false, error: "Only the presenter display can publish broadcast status." };
    }
    const data = payload?.data && typeof payload.data === "object" ? payload.data : payload;
    const sessionId = this.sessionFor(socket, data?.sessionId ?? payload?.sessionId);
    if (!sessionId || typeof data?.status !== "string") {
      return { relayed: false, error: "Invalid broadcast status." };
    }
    if (!(socket.data as ParticipantSocketData).sessionId) {
      await this.ensureBound(socket, sessionId);
    }

    this.broadcastSessionStatus(sessionId, {
      status: data.status,
      activeScene: typeof data.activeScene === "string" ? data.activeScene : undefined,
      phaseState: data.phaseState,
    }, socket.id);
    return { relayed: true, sessionId };
  }

  @SubscribeMessage("display:command")
  async onDisplayCommand(socket: Socket, payload: any) {
    return this.handleDisplayCommand(socket, payload);
  }

  @SubscribeMessage("studio:sync")
  async onStudioSync(socket: Socket, payload: any) {
    return this.handleDisplayCommand(socket, payload);
  }

  private async handleDisplayCommand(socket: Socket, payload: any) {
    if (!this.isPrivileged(socket)) {
      return { relayed: false, error: "Only the presenter display can publish display commands." };
    }
    const data = payload?.data && typeof payload.data === "object" ? payload.data : payload;
    const sessionId = this.sessionFor(socket, data?.sessionId ?? payload?.sessionId);
    if (!sessionId || typeof data !== "object" || data === null) {
      return { relayed: false, error: "Invalid display command." };
    }
    if (!(socket.data as ParticipantSocketData).sessionId) {
      await this.ensureBound(socket, sessionId);
    }

    const command: Record<string, unknown> = {
      action: typeof data.action === "string" ? data.action : "studio-sync",
    };
    for (const key of ["broadcastMode", "cameraEnabled", "cameraResolution", "frameRate"] as const) {
      if (data[key] !== undefined) command[key] = data[key];
    }
    if (data.phaseState) {
      command.phaseState = normalizePhaseState(data.phaseState, data.status);
    }
    this.broadcastDisplayCommand(sessionId, command, socket.id);
    return { relayed: true, sessionId };
  }

  @SubscribeMessage("display:status")
  async onDisplayStatus(socket: Socket, payload: any) {
    if (!this.isPrivileged(socket)) {
      return { relayed: false, error: "Only the public display can publish display status." };
    }
    const sessionId = this.sessionFor(
      socket,
      payload?.sessionId ?? payload?.data?.sessionId,
    );
    const status = normalizeDisplayStatus(payload);
    if (!sessionId || !status) {
      return { relayed: false, error: "Invalid display status." };
    }
    if (!(socket.data as ParticipantSocketData).sessionId) {
      await this.ensureBound(socket, sessionId);
    }

    this.broadcastDisplayStatus(sessionId, status, socket.id);
    return { relayed: true, sessionId };
  }

  @SubscribeMessage("slide:changed")
  async onSlideChanged(socket: Socket, payload: any) {
    if (!this.isPrivileged(socket)) {
      return { relayed: false, error: "Only the presenter display can publish slide changes." };
    }
    const data = payload?.data && typeof payload.data === "object" ? payload.data : payload;
    const sessionId = this.sessionFor(socket, data?.sessionId ?? payload?.sessionId);
    if (!sessionId || typeof data?.slideIndex !== "number" || data.slideIndex < 0) {
      return { relayed: false, error: "Invalid slide change." };
    }
    if (!(socket.data as ParticipantSocketData).sessionId) {
      await this.ensureBound(socket, sessionId);
    }

    this.broadcastSlide(sessionId, {
      slideIndex: Math.floor(data.slideIndex),
      ...(typeof data.totalSlides === "number" ? { totalSlides: data.totalSlides } : {}),
      ...(typeof data.slideUrl === "string" ? { slideUrl: data.slideUrl } : {}),
    }, socket.id);
    return { relayed: true, sessionId };
  }

  @SubscribeMessage("lowerThird:updated")
  async onLowerThirdUpdated(socket: Socket, payload: any) {
    if (!this.isPrivileged(socket)) {
      return { relayed: false, error: "Only the presenter display can publish lower-thirds." };
    }
    const data = payload?.data && typeof payload.data === "object" ? payload.data : payload;
    const sessionId = this.sessionFor(socket, data?.sessionId ?? payload?.sessionId);
    if (!sessionId || typeof data !== "object" || data === null) {
      return { relayed: false, error: "Invalid lower-third update." };
    }
    if (!(socket.data as ParticipantSocketData).sessionId) {
      await this.ensureBound(socket, sessionId);
    }

    this.broadcastLowerThird(sessionId, {
      enabled: data.enabled === true,
      ...(typeof data.speakerName === "string" ? { speakerName: data.speakerName } : {}),
      ...(typeof data.speakerRole === "string" ? { speakerRole: data.speakerRole } : {}),
      ...(typeof data.organization === "string" ? { organization: data.organization } : {}),
    }, socket.id);
    return { relayed: true, sessionId };
  }

  // ---------------------------------------------------------------------------
  // Server -> clients broadcast API (Kafka consumers and handlers above)
  // ---------------------------------------------------------------------------

  broadcastSegment(sessionId: string, segment: CaptionSegmentMessage, exceptSocketId?: string): void {
    const room = this.server.to(captionsRoom(sessionId));
    const operator = exceptSocketId ? room.except(exceptSocketId) : room;

    operator.emit(CAPTION_SEGMENT_EVENT, segment);
    operator.emit(
      CAPTION_CHUNK_EVENT,
      envelope(sessionId, "captions", CAPTION_CHUNK_EVENT, {
        segmentId: segment.segmentId,
        ...(segment.sequence !== undefined ? { sequence: segment.sequence } : {}),
        speakerId: segment.speakerId,
        ...(segment.speakerName ? { speakerName: segment.speakerName } : {}),
        text: segment.text,
        isFinal: segment.isFinal,
        ...(segment.confidence !== undefined ? { confidence: segment.confidence } : {}),
        language: segment.language,
        startMs: segment.startMs,
        endMs: segment.endMs,
      }),
    );
  }

  broadcastPose(sessionId: string, frame: Record<string, unknown>, exceptSocketId?: string): void {
    const room = this.server.to(poseRoom(sessionId));
    const operator = exceptSocketId ? room.except(exceptSocketId) : room;
    operator.emit("pose:frame", envelope(sessionId, "pose", "pose:frame", frame));
  }

  async broadcastPresence(sessionId: string): Promise<void> {
    const counts = await this.state.getPresence(sessionId);
    this.server
      .to(presenceRoom(sessionId))
      .emit("presence:update", envelope(sessionId, "presence", "presence:update", counts));
  }

  broadcastSessionStatus(
    sessionId: string,
    data: { status: string; activeScene?: string | null; phaseState?: unknown },
    exceptSocketId?: string,
  ): void {
    const room = this.server.to(controlRoom(sessionId));
    const operator = exceptSocketId ? room.except(exceptSocketId) : room;
    operator.emit(
      "broadcast:status",
      envelope(sessionId, "control", "broadcast:status", {
        status: data.status,
        activeScene: data.activeScene ?? null,
        phaseState: normalizePhaseState(data.phaseState, data.status),
      }),
    );
  }

  broadcastSlide(
    sessionId: string,
    slide: { slideIndex: number; totalSlides?: number; slideUrl?: string },
    exceptSocketId?: string,
  ): void {
    const room = this.server.to(controlRoom(sessionId));
    const operator = exceptSocketId ? room.except(exceptSocketId) : room;
    operator.emit(
      "slide:changed",
      envelope(sessionId, "control", "slide:changed", slide),
    );
  }

  broadcastLowerThird(
    sessionId: string,
    lowerThird: Record<string, unknown>,
    exceptSocketId?: string,
  ): void {
    const room = this.server.to(controlRoom(sessionId));
    const operator = exceptSocketId ? room.except(exceptSocketId) : room;
    operator.emit(
      "lowerThird:updated",
      envelope(sessionId, "control", "lowerThird:updated", lowerThird),
    );
  }

  broadcastDisplayStatus(
    sessionId: string,
    status: DisplayStatusData | Record<string, unknown>,
    exceptSocketId?: string,
  ): void {
    const room = this.server.to(controlRoom(sessionId));
    const operator = exceptSocketId ? room.except(exceptSocketId) : room;
    operator.emit(
      "display:status",
      envelope(
        sessionId,
        "control",
        "display:status",
        normalizeDisplayStatus(status) ?? status,
      ),
    );
  }

  broadcastDisplayCommand(
    sessionId: string,
    command: Record<string, unknown>,
    exceptSocketId?: string,
  ): void {
    const room = this.server.to(controlRoom(sessionId));
    const operator = exceptSocketId ? room.except(exceptSocketId) : room;
    operator.emit(
      "display:command",
      envelope(sessionId, "control", "display:command", command),
    );
  }

  /**
   * Starts or stops captions for every socket this participant has, including
   * those held by other instances.
   */
  async setCaptions(
    sessionId: string,
    participantId: string,
    enabled: boolean,
  ): Promise<void> {
    const sockets = this.server.in(participantRoom(participantId));
    const room = captionsRoom(sessionId);

    if (enabled) {
      await sockets.socketsJoin(room);
    } else {
      await sockets.socketsLeave(room);
    }
  }

  /** Applies both accessibility gates to every socket this participant has. */
  async applyParticipantPreferences(
    sessionId: string,
    participantId: string,
    captionsEnabled: boolean,
    avatarEnabled: boolean,
  ): Promise<void> {
    const sockets = this.server.in(participantRoom(participantId));

    if (captionsEnabled) {
      await sockets.socketsJoin(captionsRoom(sessionId));
    } else {
      await sockets.socketsLeave(captionsRoom(sessionId));
    }

    if (avatarEnabled) {
      await sockets.socketsJoin(poseRoom(sessionId));
    } else {
      await sockets.socketsLeave(poseRoom(sessionId));
    }
  }

  /** Closes every connection for a session that has ended. */
  async endSession(sessionId: string): Promise<void> {
    await this.server.in(sessionRoom(sessionId)).disconnectSockets(true);
  }
}
