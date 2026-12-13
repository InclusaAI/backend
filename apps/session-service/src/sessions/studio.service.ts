import { Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../prisma/prisma.service";
import { SessionsService } from "./sessions.service";
import { ParticipantTokenService } from "./participant-token.service";
import { UpdateSessionStatusDto } from "./dto/session-status.dto";
import { UpdateConfigureDto } from "./dto/configure.dto";
import { UpdateDisplayStatusDto } from "./dto/display-status.dto";
import { UpdateNotesDto } from "./dto/notes.dto";
import { UpdateQuestionDto } from "./dto/question.dto";
import { UpdateParticipantDto } from "./dto/participant.dto";
import {
  UpdateCurrentSceneDto,
  UpdateCurrentSlideDto,
  UpdateLowerThirdDto,
} from "./dto/live-state.dto";
import { Prisma, Session } from "../prisma/client";
import { joinLinkFor } from "./public-url";

const PHASES: Record<string, string> = {
  pre_live: "pre-live",
  countdown: "countdown",
  live: "live",
  paused: "break",
  closing: "closing",
};

/**
 * Everything the pre-live studio, the live studio, the control room and the
 * public display do after a draft exists: lifecycle transitions, display
 * configuration, presenter notes, moderation and Q&A.
 *
 * The authoritative timestamps are persisted here and republished over Kafka
 * (session.updated) so fanout can keep every display's timer in step.
 */
@Injectable()
export class StudioService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly participantTokens: ParticipantTokenService,
    private readonly config: ConfigService,
  ) {}

  async updateStatus(userId: string, id: string, dto: UpdateSessionStatusDto) {
    const session = await this.sessions.requireOwned(userId, id);
    const now = new Date();
    const phaseStartedAt = dto.phaseStartedAt
      ? new Date(dto.phaseStartedAt)
      : now;

    const data: Prisma.SessionUpdateInput = {
      status: dto.status,
      phaseStartedAt,
      autoAdvance: dto.autoAdvance ?? session.autoAdvance,
    };

    if (dto.elapsedBaseSeconds !== undefined) {
      data.elapsedBaseSeconds = dto.elapsedBaseSeconds;
    }
    if (dto.overlayTotalSeconds !== undefined) {
      data.overlayTotalSeconds = dto.overlayTotalSeconds;
    }

    if (dto.status === "live") {
      data.startedAt = session.startedAt ?? now;
      data.pausedAt = null;
      if (session.status === "paused" && session.pausedAt) {
        data.elapsedBaseSeconds =
          (dto.elapsedBaseSeconds ?? session.elapsedBaseSeconds ?? 0) +
          Math.max(
            0,
            Math.floor((now.getTime() - session.pausedAt.getTime()) / 1000),
          );
      }
    }

    if (dto.status === "paused") {
      data.pausedAt = now;
    }

    if (dto.status === "closing") {
      const overlay =
        dto.overlayTotalSeconds ?? session.overlayTotalSeconds ?? 0;
      data.closingEndsAt = new Date(now.getTime() + overlay * 1000);
    }

    if (dto.status === "ended" || dto.status === "archived") {
      data.endedAt = session.endedAt ?? now;
    }

    const updated = await this.prisma.session.update({
      where: { id: session.id },
      data,
    });

    this.sessions.announceStatus(updated);
    return updated;
  }

  /** GET /sessions/{id}/display-config: canonical hydration for /display. */
  async displayConfig(id: string, baseUrl: string) {
    const session = await this.prisma.session.findUnique({
      where: { id },
      include: { speakers: { orderBy: { order: "asc" } } },
    });
    if (!session) throw new NotFoundException("Session not found.");

    const url = baseUrl.replace(/\/+$/, "");
    const joinLink = session.joinCode ? joinLinkFor(session.joinCode) : null;

    return {
      sessionId: session.id,
      status: session.status,
      title: session.title,
      subtitle: session.subtitle,
      broadcastType: session.broadcastType,
      communicationMode: session.communicationMode,
      speakers: session.speakers,
      lowerThird: session.lowerThird,
      schedule: {
        scheduleType: session.scheduleType,
        scheduledDate: session.scheduledDate,
        scheduledTime: session.scheduledTime,
        scheduledAt: session.scheduledAt,
        location: session.location,
      },
      broadcastFlowDefaults: session.broadcastFlowDefaults ?? {},
      audienceAccess: {
        joinCode: session.joinCode,
        joinLink,
        qrCodeUrl: `${url}/sessions/${session.id}/access/qr?format=png`,
        qrCodeSvgUrl: `${url}/sessions/${session.id}/access/qr?format=svg`,
      },
      phaseState: {
        phase: PHASES[session.status] ?? "pre-live",
        phaseStartedAt: session.phaseStartedAt,
        elapsedBaseSeconds: session.elapsedBaseSeconds,
        overlayTotalSeconds: session.overlayTotalSeconds,
        autoAdvance: session.autoAdvance,
      },
      displayStatus: session.displayStatus,
    };
  }

  async updateConfigure(userId: string, id: string, dto: UpdateConfigureDto) {
    const session = await this.sessions.requireOwned(userId, id);
    const provided = this.defined(dto);
    const configure = {
      ...((session.configure as Record<string, unknown>) ?? {}),
      ...provided,
    } as Prisma.InputJsonValue;

    const data: Prisma.SessionUpdateInput = { configure };

    if (dto.waitingRoom !== undefined) {
      data.waitingRoomEnabled = dto.waitingRoom;
    }
    if (dto.maxParticipants !== undefined) {
      data.maxParticipants = dto.maxParticipants;
    }
    if (dto.displayConfig) {
      data.displayConfig = {
        ...((session.displayConfig as Record<string, unknown>) ?? {}),
        ...dto.displayConfig,
      } as Prisma.InputJsonValue;
    }

    const updated = await this.prisma.session.update({
      where: { id: session.id },
      data,
    });

    this.sessions.announceStatus(updated);
    return updated;
  }

  async updateDisplayStatus(id: string, dto: UpdateDisplayStatusDto) {
    const session = await this.prisma.session.findUnique({ where: { id } });
    if (!session) throw new NotFoundException("Session not found.");

    const displayStatus = { ...dto, updatedAt: new Date().toISOString() };
    const updated = await this.prisma.session.update({
      where: { id },
      data: { displayStatus },
    });
    this.sessions.announceStatus(updated);
    return updated;
  }

  /** Scoped, read-only token for a remote display machine or Smart TV. */
  async issueDisplayToken(userId: string, id: string) {
    const session = await this.sessions.requireOwned(userId, id);

    const displayToken = await this.participantTokens.issue({
      sub: `display:${session.id}`,
      sid: session.id,
      uid: null,
      captionsEnabled: true,
    });

    return {
      displayToken,
      sfuToken: displayToken,
      livekitUrl: this.config.get<string>(
        "LIVEKIT_URL",
        "wss://livekit.inclusa.ai",
      ),
      fanoutWsUrl: this.config.get<string>(
        "FANOUT_WS_URL",
        "wss://fanout-service.onrender.com",
      ),
      expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
    };
  }

  async updateSlide(userId: string, id: string, dto: UpdateCurrentSlideDto) {
    const session = await this.sessions.requireOwned(userId, id);
    return this.mergeLiveState(session, { slide: dto });
  }

  async updateScene(userId: string, id: string, dto: UpdateCurrentSceneDto) {
    const session = await this.sessions.requireOwned(userId, id);
    return this.mergeLiveState(session, {
      scene: dto.scene,
      cameraEnabled: dto.cameraEnabled,
    });
  }

  async updateLowerThird(userId: string, id: string, dto: UpdateLowerThirdDto) {
    const session = await this.sessions.requireOwned(userId, id);
    const updated = await this.prisma.session.update({
      where: { id: session.id },
      data: { lowerThird: { ...dto } },
    });
    this.sessions.announceStatus(updated);
    return updated;
  }

  async updateNotes(userId: string, id: string, dto: UpdateNotesDto) {
    const session = await this.sessions.requireOwned(userId, id);
    const notes = {
      ...((session.notes as Record<string, unknown>) ?? {}),
      ...this.defined(dto),
    } as Prisma.InputJsonValue;

    return this.prisma.session.update({
      where: { id: session.id },
      data: { notes },
    });
  }

  /**
   * Transcript history is produced by ai-services and streamed through fanout;
   * session-service keeps no copy yet, so this returns the contract's empty
   * shape rather than inventing one.
   */
  async transcripts(userId: string, id: string) {
    await this.sessions.requireOwned(userId, id);
    return {
      sessionId: id,
      segments: [] as unknown[],
      exportUrl: null,
      note: "Live transcript segments are delivered over fanout; no stored copy exists yet.",
    };
  }

  async participants(userId: string, id: string) {
    await this.sessions.requireOwned(userId, id);
    return this.prisma.sessionParticipant.findMany({
      where: { sessionId: id },
      orderBy: { joinedAt: "asc" },
    });
  }

  async updateParticipant(
    userId: string,
    id: string,
    participantId: string,
    dto: UpdateParticipantDto,
  ) {
    await this.sessions.requireOwned(userId, id);
    const participant = await this.prisma.sessionParticipant.findFirst({
      where: { id: participantId, sessionId: id },
    });
    if (!participant) throw new NotFoundException("Participant not found.");

    return this.prisma.sessionParticipant.update({
      where: { id: participant.id },
      data: {
        status: dto.status,
        muted: dto.muted,
        handRaised: dto.handRaised,
      },
    });
  }

  async questions(userId: string, id: string) {
    await this.sessions.requireOwned(userId, id);
    return this.prisma.sessionQuestion.findMany({
      where: { sessionId: id },
      orderBy: [{ pinned: "desc" }, { createdAt: "desc" }],
    });
  }

  async updateQuestion(
    userId: string,
    id: string,
    questionId: string,
    dto: UpdateQuestionDto,
  ) {
    await this.sessions.requireOwned(userId, id);
    const question = await this.prisma.sessionQuestion.findFirst({
      where: { id: questionId, sessionId: id },
    });
    if (!question) throw new NotFoundException("Question not found.");

    return this.prisma.sessionQuestion.update({
      where: { id: question.id },
      data: {
        status: dto.status,
        pinned: dto.pinned,
        answeredAt:
          dto.status === "answered" ? new Date() : question.answeredAt,
      },
    });
  }

  async aiInsights(userId: string, id: string) {
    await this.sessions.requireOwned(userId, id);
    const [participants, questions] = await this.prisma.$transaction([
      this.prisma.sessionParticipant.count({ where: { sessionId: id } }),
      this.prisma.sessionQuestion.count({ where: { sessionId: id } }),
    ]);

    return {
      sessionId: id,
      speakingPaceWpm: null,
      engagementPercent: participants
        ? Math.min(100, Math.round((questions / participants) * 100))
        : 0,
      activeParticipants: participants,
      questionsSubmitted: questions,
      note: "Speaking pace needs transcript metrics from ai-services.",
    };
  }

  private async mergeLiveState(
    session: Session,
    patch: Record<string, unknown>,
  ) {
    const liveState = {
      ...((session.liveState as Record<string, unknown>) ?? {}),
      ...patch,
      updatedAt: new Date().toISOString(),
    };

    const updated = await this.prisma.session.update({
      where: { id: session.id },
      data: { liveState },
    });
    this.sessions.announceStatus(updated);
    return updated;
  }

  private defined<T extends object>(dto: T): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(dto).filter(([, value]) => value !== undefined),
    );
  }
}
