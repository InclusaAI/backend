import {
  Injectable,
  Inject,
  Logger,
  OnModuleDestroy,
  NotFoundException,
  UnauthorizedException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import { lastValueFrom } from "rxjs";
import { PrismaService } from "../prisma/prisma.service";
import { CreateSessionDto } from "./dto/create-session.dto";
import { CreateDraftSessionDto } from "./dto/create-draft-session.dto";
import { UpdateSessionDto } from "./dto/update-session.dto";
import { ListSessionsQuery } from "./dto/list-sessions.query";
import { JoinSessionDto } from "./dto/join-session.dto";
import { UpdateParticipantPreferencesDto } from "./dto/update-participant-preferences.dto";
import { PreferenceClientService } from "./preference-client.service";
import { ParticipantTokenService } from "./participant-token.service";
import { IdentityClientService } from "./identity-client.service";
import { FileStorageService } from "./file-storage.service";
import { createWithJoinCode } from "./join-code";
import { joinLinkFor } from "./public-url";
import { ParticipantTokenClaims } from "@inclusaai/shared-types";
import {
  CommunicationMode,
  Prisma,
  Session,
  SessionParticipant,
} from "../prisma/client";
import { ClientProxy } from "@nestjs/microservices";
import {
  SESSION_CREATED_EVENT,
  SESSION_ENDED_EVENT,
  SESSION_PARTICIPANT_UPDATED_EVENT,
  SESSION_PARTICIPANT_UPDATED_SCHEMA_VERSION,
  SESSION_UPDATED_EVENT,
  SessionCreatedPayload,
  SessionEndedPayload,
  SessionParticipantUpdatedPayload,
  SessionUpdatedPayload,
} from "@inclusaai/kafka-contracts";
import { KAFKA_SERVICE } from "../kafka/kafka.module";
import { randomBytes } from "crypto";

const SESSION_INCLUDE = {
  speakers: { orderBy: { order: "asc" as const } },
  media: { orderBy: { createdAt: "desc" as const } },
  _count: { select: { participants: true, questions: true } },
};

/** Statuses an audience member may join. Legacy rows use ACTIVE. */
const JOINABLE_STATUSES = new Set(["ACTIVE", "live", "countdown", "pre_live"]);

const LIVE_STATUSES = ["pre_live", "countdown", "live", "paused", "closing"];

@Injectable()
export class SessionsService implements OnModuleDestroy {
  private readonly logger = new Logger(SessionsService.name);

  // Events handed to Kafka but not yet acknowledged. emit() is fire-and-forget,
  // so a response can go out before its event is sent; shutdown drains these
  // rather than disconnecting the producer underneath them and losing them.
  private readonly pendingEvents = new Set<Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly preferenceClient: PreferenceClientService,
    private readonly identityClient: IdentityClientService,
    private readonly participantTokens: ParticipantTokenService,
    private readonly files: FileStorageService,
    @Inject(KAFKA_SERVICE) private readonly kafkaClient: ClientProxy,
  ) {}

  async onModuleDestroy() {
    await Promise.allSettled(this.pendingEvents);
    await this.kafkaClient.close();
  }

  // ---------------------------------------------------------------------------
  // Presenter dashboard
  // ---------------------------------------------------------------------------

  /**
   * GET /dashboard. Session-derived numbers are real; identity-owned data
   * (workspace plan, storage, service health) is returned as null unless
   * identity-service exposes it, rather than being invented here.
   */
  async dashboard(
    userId: string,
    organizationId?: string,
    bearerToken?: string,
  ) {
    const profile = await this.identityClient.profile(bearerToken);

    const sessions = await this.prisma.session.findMany({
      where: {
        userId,
        archived: false,
        ...(organizationId ? { organizationId } : {}),
      },
      include: {
        speakers: { orderBy: { order: "asc" } },
        _count: { select: { participants: true, questions: true } },
      },
      orderBy: { updatedAt: "desc" },
    });

    const now = new Date();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const endOfToday = new Date(startOfToday);
    endOfToday.setDate(endOfToday.getDate() + 1);

    const isToday = (date?: Date | null) =>
      !!date && date >= startOfToday && date < endOfToday;

    const todays = sessions.filter(
      (session) =>
        isToday(session.scheduledAt) || isToday(session.startedAt),
    );
    const upcoming = sessions
      .filter(
        (session) =>
          session.status === "scheduled" &&
          session.scheduledAt &&
          session.scheduledAt >= now,
      )
      .sort(
        (a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime(),
      );

    const presentations = await this.prisma.presentation.findMany({
      where: { ownerId: userId },
      orderBy: { updatedAt: "desc" },
    });

    const audienceReached = sessions.reduce(
      (sum, session) => sum + session._count.participants,
      0,
    );
    const recordings = sessions.filter((session) =>
      ["ended", "ENDED"].includes(session.status),
    );
    const trends = this.monthlyTrends(sessions);

    return {
      user: {
        id: userId,
        name: profile?.name ?? "Presenter",
        workspaceName: organizationId ?? profile?.company ?? "Workspace",
        todayPresentationsCount: todays.length,
      },
      todaysSchedule: {
        presentationsCount: todays.filter((session) =>
          ["live", "pre_live", "countdown", "ACTIVE"].includes(session.status),
        ).length,
        meetingsCount: todays.filter(
          (session) => session.status === "scheduled",
        ).length,
        totalDurationMinutes: todays.reduce(
          (sum, session) =>
            sum + session.durationMin + session.durationSec / 60,
          0,
        ),
      },
      kpis: {
        totalPresentations: {
          value: presentations.length,
          changeText: "",
          trend: trends.sessions,
        },
        upcomingMeetings: {
          value: upcoming.length,
          changeText: upcoming.length ? `Today: ${todays.length}` : "",
          trend: trends.upcoming,
        },
        recordings: {
          value: recordings.length,
          changeText: "",
          trend: trends.recordings,
        },
        audienceReached: {
          value: audienceReached,
          changeText: "",
          trend: trends.audience,
        },
      },
      upcomingPresentations: upcoming.slice(0, 5).map((session) => ({
        id: session.id,
        title: session.title || "Untitled session",
        thumbnailUrl: session.coverImageUrl,
        scheduledAt: session.scheduledAt,
        durationMinutes: session.durationMin,
        tags: session.tags,
        status: session.status,
        canStart: true,
      })),
      recentPresentations: sessions
        .filter((session) => session.status === "draft")
        .slice(0, 5)
        .map((session) => ({
          id: session.id,
          title: session.title || "Untitled session",
          thumbnailUrl: session.coverImageUrl,
          updatedAt: session.updatedAt,
          status: "Draft",
        })),
      recentRecordings: recordings.slice(0, 5).map((session) => ({
        id: session.id,
        sessionId: session.id,
        title: session.title || "Untitled session",
        durationMinutes: Math.round(this.durationSeconds(session) / 60),
        resolution: null,
        status: "Processing",
        processingProgress: null,
        playbackUrl: null,
      })),
      recentActivity: sessions.slice(0, 5).map((session) => ({
        id: session.id,
        type: this.activityType(session),
        title: session.title || "Untitled session",
        detail: session.status,
        entityId: session.id,
        createdAt: session.updatedAt,
      })),
      workspaceStatus: {
        storage: null,
        aiServicesStatus: "unknown",
        accessibilityServicesStatus: "unknown",
        subscription: null,
      },
    };
  }

  /** Six monthly buckets, oldest first, for the dashboard sparklines. */
  private monthlyTrends(
    sessions: {
      createdAt: Date;
      elapsedBaseSeconds: number;
      startedAt: Date | null;
      endedAt: Date | null;
      _count: { participants: number };
    }[],
  ) {
    const buckets = (value: (session: (typeof sessions)[number]) => number) => {
      const months = Array.from({ length: 6 }, () => 0);
      const anchor = new Date();
      anchor.setDate(1);
      anchor.setHours(0, 0, 0, 0);

      for (const session of sessions) {
        const monthDiff =
          (anchor.getFullYear() - session.createdAt.getFullYear()) * 12 +
          (anchor.getMonth() - session.createdAt.getMonth());
        if (monthDiff >= 0 && monthDiff < 6) {
          months[5 - monthDiff] += value(session);
        }
      }
      return months;
    };

    return {
      sessions: buckets(() => 1),
      upcoming: buckets(() => 1),
      recordings: buckets(() => 1),
      audience: buckets((session) => session._count.participants),
    };
  }

  // ---------------------------------------------------------------------------
  // Presenter drafts and session browser
  // ---------------------------------------------------------------------------

  /**
   * POST /sessions. Creates the draft immediately so the wizard has a canonical
   * id from step 1, seeds the presenter as the first Host speaker, and allocates
   * the join code / QR payload the audience-access step displays.
   */
  async createDraft(
    userId: string,
    dto: CreateDraftSessionDto,
    bearerToken?: string,
    baseUrl?: string,
  ) {
    const profile = await this.identityClient.profile(bearerToken);

    const session = await createWithJoinCode((joinCode) =>
      this.prisma.session.create({
        data: {
          userId,
          organizationId: dto.organizationId ?? null,
          broadcastType: dto.broadcastType ?? "camera-broadcast",
          communicationMode: dto.communicationMode ?? CommunicationMode.SPEECH,
          joinCode,
          qrPayload: JSON.stringify({ joinCode }),
          status: "draft",
          speakers: {
            create: {
              userId,
              name: profile?.name ?? "Host",
              email: profile?.email ?? `host+${userId}@inclusa.local`,
              role: "Host",
              title: profile?.title ?? null,
              company: profile?.company ?? null,
              avatar: profile?.avatarUrl ?? null,
              order: 0,
            },
          },
        },
        include: SESSION_INCLUDE,
      }),
    );

    return this.present(session, baseUrl);
  }

  /** GET /sessions with status tabs, search, filters, sorting and pagination. */
  async list(userId: string, query: ListSessionsQuery) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const counts = await this.counts(userId);
    const where = this.listWhere(userId, query);

    const orderBy = this.listOrder(query.sort);
    const [total, items] = await this.prisma.$transaction([
      this.prisma.session.count({ where }),
      this.prisma.session.findMany({
        where,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
        include: SESSION_INCLUDE,
      }),
    ]);

    return {
      counts,
      items: items.map((session) => this.listItem(session)),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  /** GET /sessions/overview: this-month numbers and the sidebar feeds. */
  async overview(userId: string) {
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const sessions = await this.prisma.session.findMany({
      where: { userId, createdAt: { gte: monthStart } },
      include: {
        participants: {
          select: { captionsEnabled: true, avatarEnabled: true },
        },
        _count: { select: { participants: true, questions: true } },
      },
    });

    const totalViewers = sessions.reduce(
      (sum, session) => sum + session._count.participants,
      0,
    );
    const peakViewers = sessions.reduce(
      (peak, session) => Math.max(peak, session._count.participants),
      0,
    );
    const totalWatchTimeMinutes = Math.round(
      sessions.reduce(
        (sum, session) => sum + this.durationSeconds(session) / 60,
        0,
      ),
    );
    const participants = sessions.flatMap((session) => session.participants);
    const accessibilityEnabled = participants.filter(
      (participant) => participant.captionsEnabled || participant.avatarEnabled,
    ).length;
    const questions = sessions.reduce(
      (sum, session) => sum + session._count.questions,
      0,
    );

    const upcoming = await this.prisma.session.findMany({
      where: {
        userId,
        archived: false,
        status: { in: ["scheduled", "pre_live", "countdown", "live"] },
      },
      orderBy: [{ scheduledAt: "asc" }, { createdAt: "desc" }],
      take: 5,
      include: SESSION_INCLUDE,
    });

    const recent = await this.prisma.session.findMany({
      where: { userId },
      orderBy: { updatedAt: "desc" },
      take: 5,
    });

    const next = upcoming.find(
      (session) =>
        session.scheduledAt && session.scheduledAt.getTime() > Date.now(),
    );

    return {
      thisMonth: {
        totalSessions: sessions.length,
        totalViewers,
        peakViewers,
        totalWatchTimeMinutes,
        avgEngagementPercent: participants.length
          ? Math.round((questions / participants.length) * 100)
          : 0,
        accessibilityEnabledPercent: participants.length
          ? Math.round((accessibilityEnabled / participants.length) * 100)
          : 0,
      },
      upcomingBroadcasts: upcoming.map((session) => ({
        id: session.id,
        title: session.title || "Untitled session",
        scheduledAt: session.scheduledAt,
        isLive: JOINABLE_STATUSES.has(session.status),
      })),
      recentActivity: recent.map((session) => ({
        id: session.id,
        type: this.activityType(session),
        text: `${session.title || "Untitled session"} ${
          session.status === "live" ? "is live now" : session.status
        }`,
        sessionId: session.id,
        createdAt: session.updatedAt,
      })),
      nextPreBroadcastReminder: next
        ? {
            sessionId: next.id,
            title: next.title || "Untitled session",
            startsInMinutes: Math.max(
              0,
              Math.round((next.scheduledAt.getTime() - Date.now()) / 60000),
            ),
          }
        : null,
    };
  }

  /** GET /sessions/{id}: fully hydrated wizard / studio state. */
  async findOne(userId: string, id: string, baseUrl?: string) {
    const session = await this.prisma.session.findUnique({
      where: { id },
      include: {
        ...SESSION_INCLUDE,
        questions: { orderBy: { createdAt: "desc" } },
      },
    });

    if (!session) throw new NotFoundException("Session not found.");
    this.assertOwner(session, userId);

    return this.present(session, baseUrl);
  }

  /** PATCH /sessions/{id}: continuous autosave from the wizard. */
  async update(userId: string, id: string, dto: UpdateSessionDto) {
    const session = await this.requireOwned(userId, id);
    const data = this.updateData(dto);

    const updated = await this.prisma.session.update({
      where: { id: session.id },
      data,
    });

    this.publishSessionUpdated(updated);
    return {
      id: updated.id,
      status: updated.status,
      updatedAt: updated.updatedAt,
    };
  }

  /** PATCH /sessions/{id}/archive */
  async archive(userId: string, id: string, archived: boolean) {
    const session = await this.requireOwned(userId, id);

    return this.prisma.session.update({
      where: { id: session.id },
      data: { archived },
    });
  }

  /** POST /sessions/import: creates a draft from an exported config. */
  async importSession(userId: string, body: Record<string, unknown>) {
    const dto = body as UpdateSessionDto;
    const data = this.updateData(dto);

    const session = await createWithJoinCode((joinCode) =>
      this.prisma.session.create({
        data: {
          ...(data as Record<string, unknown>),
          userId,
          joinCode,
          qrPayload: JSON.stringify({ joinCode }),
          status: "draft",
          title: dto.title ?? "Imported session",
        } as Prisma.SessionUncheckedCreateInput,
      }),
    );

    return {
      id: session.id,
      joinCode: session.joinCode,
      status: session.status,
    };
  }

  /** POST /sessions/{id}/duplicate */
  async duplicate(userId: string, id: string) {
    const session = await this.requireOwned(userId, id);
    const {
      id: _id,
      joinCode: _joinCode,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      startedAt: _startedAt,
      endedAt: _endedAt,
      ...copyable
    } = session;

    const copy = await createWithJoinCode((joinCode) =>
      this.prisma.session.create({
        data: {
          ...copyable,
          userId,
          joinCode,
          qrPayload: JSON.stringify({ joinCode }),
          status: "draft",
          archived: false,
          title: `${session.title || "Untitled session"} (copy)`,
          scheduledAt: null,
          phaseStartedAt: null,
          pausedAt: null,
          closingEndsAt: null,
          elapsedBaseSeconds: 0,
        },
      }),
    );

    // Speakers are part of a session's identity, so copy them too.
    const speakers = await this.prisma.sessionSpeaker.findMany({
      where: { sessionId: session.id },
      orderBy: { order: "asc" },
    });
    if (speakers.length) {
      await this.prisma.sessionSpeaker.createMany({
        data: speakers.map((speaker) => ({
          sessionId: copy.id,
          userId: speaker.userId,
          name: speaker.name,
          email: speaker.email,
          role: speaker.role,
          title: speaker.title,
          company: speaker.company,
          avatar: speaker.avatar,
          invitationStatus: speaker.invitationStatus,
          order: speaker.order,
        })),
      });
    }

    return { id: copy.id, joinCode: copy.joinCode, status: copy.status };
  }

  /** GET /sessions/templates: curated presets, no database row needed. */
  templates() {
    return [
      {
        id: "webinar",
        name: "Webinar",
        broadcastType: "slides-presentation",
        category: "Webinar",
        durationMin: 60,
        defaults: { allowAudience: true, requireApproval: false },
      },
      {
        id: "conference",
        name: "Conference",
        broadcastType: "hybrid-studio",
        category: "Conference",
        durationMin: 45,
        defaults: { allowAudience: true, requireApproval: true },
      },
      {
        id: "training",
        name: "Training",
        broadcastType: "camera-broadcast",
        category: "Training",
        durationMin: 90,
        defaults: { allowAudience: true, requireApproval: false },
      },
      {
        id: "town-hall",
        name: "Town Hall",
        broadcastType: "camera-broadcast",
        category: "Town Hall",
        durationMin: 60,
        defaults: { allowAudience: true, requireApproval: false },
      },
    ];
  }

  // ---------------------------------------------------------------------------
  // Cover image and media queue
  // ---------------------------------------------------------------------------

  async uploadCover(
    userId: string,
    id: string,
    file: Express.Multer.File,
    baseUrl: string,
  ) {
    const session = await this.requireOwned(userId, id);
    if (!file) throw new ConflictException("A file is required.");

    const stored = await this.files.save(
      file.buffer,
      file.originalname,
      file.mimetype,
    );
    await this.removeStoredCover(session.coverImageUrl);

    const coverImageUrl = `${baseUrl}/files/${stored.fileName}`;
    await this.prisma.session.update({
      where: { id: session.id },
      data: { coverImageUrl },
    });

    return { coverImageUrl };
  }

  /**
   * "AI Generate": a deterministic branded gradient with the session title.
   * It is an SVG so it needs no image model to be useful, and the same title
   * always produces the same cover.
   */
  async generateCover(
    userId: string,
    id: string,
    body: { title?: string; category?: string; description?: string },
    baseUrl: string,
  ) {
    const session = await this.requireOwned(userId, id);
    const title = body.title ?? session.title ?? "Live session";
    const [from, to] = this.coverPalette(title);
    const safeTitle = this.escapeXml(title).slice(0, 60);

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0%" stop-color="${from}"/><stop offset="100%" stop-color="${to}"/>
  </linearGradient></defs>
  <rect width="1280" height="720" fill="url(#g)"/>
  <circle cx="1080" cy="120" r="220" fill="#ffffff" opacity="0.08"/>
  <circle cx="180" cy="640" r="180" fill="#ffffff" opacity="0.06"/>
  <text x="80" y="560" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="64" font-weight="700" fill="#ffffff">${safeTitle}</text>
  <text x="82" y="620" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="30" fill="#ffffff" opacity="0.85">InclusaAI · ${this.escapeXml(
    body.category ?? session.category ?? "Live session",
  )}</text>
</svg>`;

    const stored = await this.files.save(
      Buffer.from(svg),
      "cover.svg",
      "image/svg+xml",
    );
    await this.removeStoredCover(session.coverImageUrl);

    const coverImageUrl = `${baseUrl}/files/${stored.fileName}`;
    await this.prisma.session.update({
      where: { id: session.id },
      data: { coverImageUrl },
    });

    return { coverImageUrl };
  }

  async removeCover(userId: string, id: string) {
    const session = await this.requireOwned(userId, id);
    await this.removeStoredCover(session.coverImageUrl);
    await this.prisma.session.update({
      where: { id: session.id },
      data: { coverImageUrl: null },
    });
    return { coverImageUrl: null };
  }

  async addMedia(
    userId: string,
    id: string,
    file: Express.Multer.File,
    type: string,
    baseUrl: string,
  ) {
    const session = await this.requireOwned(userId, id);
    if (!file) throw new ConflictException("A file is required.");

    const stored = await this.files.save(
      file.buffer,
      file.originalname,
      file.mimetype,
    );

    return this.prisma.sessionMedia.create({
      data: {
        sessionId: session.id,
        name: file.originalname,
        type: type ?? this.mediaType(file.mimetype),
        size: stored.size,
        url: `${baseUrl}/files/${stored.fileName}`,
      },
    });
  }

  async removeMedia(userId: string, id: string, mediaId: string) {
    const session = await this.requireOwned(userId, id);
    const media = await this.prisma.sessionMedia.findFirst({
      where: { id: mediaId, sessionId: session.id },
    });
    if (!media) throw new NotFoundException("Media not found.");

    await this.prisma.sessionMedia.delete({ where: { id: media.id } });
    await this.removeStoredCover(media.url);
    return { deleted: true };
  }

  // ---------------------------------------------------------------------------
  // Public audience preview
  // ---------------------------------------------------------------------------

  /** GET /sessions/code/{joinCode}: unauthenticated preview for /join/{code}. */
  async findByJoinCode(joinCode: string) {
    const session = await this.prisma.session.findUnique({
      where: { joinCode: joinCode.trim().toUpperCase() },
      include: { speakers: { orderBy: { order: "asc" } } },
    });

    if (!session)
      throw new NotFoundException("No session found for that code.");

    return {
      sessionId: session.id,
      title: session.title,
      subtitle: session.subtitle,
      presenterName: session.speakers[0]?.name ?? null,
      presenterAvatar: session.speakers[0]?.avatar ?? null,
      coverImageUrl: session.coverImageUrl,
      scheduledAt: session.scheduledAt,
      status: session.status,
      communicationMode: session.communicationMode,
      allowAudience: session.allowAudience,
      requireApproval: session.requireApproval,
      hasPasscode: session.passcodeEnabled && !!session.passcode,
      waitingRoomEnabled: session.waitingRoomEnabled,
      accessibilityDefaults: session.accessibility ?? {},
    };
  }

  // ---------------------------------------------------------------------------
  // Analytics
  // ---------------------------------------------------------------------------

  async analytics(userId: string, id: string) {
    const session = await this.requireOwned(userId, id);
    const [participants, questions] = await this.prisma.$transaction([
      this.prisma.sessionParticipant.count({ where: { sessionId: id } }),
      this.prisma.sessionQuestion.count({ where: { sessionId: id } }),
    ]);

    return {
      sessionId: id,
      status: session.status,
      durationSeconds: this.durationSeconds(session),
      totalParticipants: participants,
      peakViewers: participants,
      questionsSubmitted: questions,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
    };
  }

  // ---------------------------------------------------------------------------
  // Legacy presentation -> session start, end and audience join
  // ---------------------------------------------------------------------------

  async start(
    presentationId: string,
    createSessionDto: CreateSessionDto,
    userId: string,
  ): Promise<Session> {
    const presentation = await this.prisma.presentation.findUnique({
      where: { id: presentationId },
    });

    if (!presentation) {
      throw new NotFoundException("Presentation not found.");
    }

    if (presentation.ownerId !== userId) {
      throw new UnauthorizedException("You do not own this presentation.");
    }

    const session = await createWithJoinCode((joinCode) =>
      this.prisma.session.create({
        data: {
          presentationId,
          userId,
          organizationId: presentation.organizationId,
          communicationMode: createSessionDto.communicationMode,
          joinCode,
          qrPayload: JSON.stringify({ presentationId, joinCode }),
          status: "ACTIVE",
          startedAt: new Date(),
        },
      }),
    );

    // Create a long-lived join token for the presenter
    await this.createJoinToken(session.id, 24 * 60 * 60); // 24 hours

    const payload: SessionCreatedPayload = {
      sessionId: session.id,
      presentationId: presentation.id,
      organizationId: presentation.organizationId,
      joinCode: session.joinCode,
    };
    this.publish(SESSION_CREATED_EVENT, payload);

    return session;
  }

  async end(sessionId: string, userId: string): Promise<Session> {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
    });

    if (!session) {
      throw new NotFoundException("Session not found.");
    }

    if (session.userId !== userId) {
      throw new UnauthorizedException("You do not own this session.");
    }

    const updatedSession = await this.prisma.session.update({
      where: { id: sessionId },
      data: {
        status: "ENDED",
        endedAt: new Date(),
      },
    });

    const payload: SessionEndedPayload = {
      sessionId: updatedSession.id,
      endedAt: updatedSession.endedAt.toISOString(),
    };
    this.publish(SESSION_ENDED_EVENT, payload);

    return updatedSession;
  }

  /**
   * Admits a participant to a joinable session via its join code.
   *
   * Works for both signed-in and anonymous participants: `userId` is null for
   * anonymous joins, and Postgres treats NULLs as distinct, so the
   * (sessionId, userId) unique constraint still permits many anonymous
   * attendees while keeping signed-in attendance idempotent.
   */
  async join(
    joinSessionDto: JoinSessionDto,
    userId?: string,
    bearerToken?: string,
  ): Promise<SessionParticipant & { participantToken: string }> {
    const session = await this.prisma.session.findUnique({
      where: { joinCode: joinSessionDto.joinCode },
    });

    if (!session) {
      throw new NotFoundException("No session found for that join code.");
    }

    if (!JOINABLE_STATUSES.has(session.status)) {
      throw new ConflictException("That session is not currently active.");
    }

    if (!session.allowAudience) {
      throw new ForbiddenException("The presenter has closed this session.");
    }

    if (session.passcodeEnabled && session.passcode) {
      if (joinSessionDto.passcode !== session.passcode) {
        throw new UnauthorizedException("That passcode is not correct.");
      }
    }

    if (session.maxParticipants) {
      const current = await this.prisma.sessionParticipant.count({
        where: { sessionId: session.id, leftAt: null },
      });
      if (current >= session.maxParticipants) {
        throw new ConflictException("This session is full.");
      }
    }

    let preferences = await this.preferenceClient.resolveFor(
      bearerToken,
      session.id,
    );

    if (!bearerToken && session.accessibility && typeof session.accessibility === "object") {
      // Anonymous joiners have no global profile to resolve; the presenter's
      // Accessibility-step configuration is the only preference signal.
      const accessibility = session.accessibility as Record<string, unknown>;
      preferences = {
        captionsEnabled:
          typeof accessibility.liveCaptions === "boolean"
            ? accessibility.liveCaptions
            : preferences.captionsEnabled,
        avatarEnabled:
          typeof accessibility.signLanguageAvatar === "boolean"
            ? accessibility.signLanguageAvatar
            : preferences.avatarEnabled,
      };
    }
    const status =
      session.requireApproval || session.waitingRoomEnabled
        ? "waiting_approval"
        : "admitted";

    const participant = userId
      ? // Signed in: re-joining (a dropped connection, a second device)
        // updates the existing row rather than creating a duplicate attendee.
        await this.prisma.sessionParticipant.upsert({
          where: {
            sessionId_userId: { sessionId: session.id, userId },
          },
          create: {
            sessionId: session.id,
            userId,
            displayName: joinSessionDto.displayName ?? null,
            status,
            ...preferences,
          },
          update: {
            leftAt: null,
            status,
            ...preferences,
          },
        })
      : // Anonymous: always a new attendee row, since there is no identity to
        // reconcile against an existing one.
        await this.prisma.sessionParticipant.create({
          data: {
            sessionId: session.id,
            displayName: joinSessionDto.displayName ?? null,
            status,
            ...preferences,
          },
        });

    this.publishParticipant(participant);

    // The credential for this participant's realtime connection (fanout) and
    // for changing their own settings in this session.
    const participantToken = await this.participantTokens.issue({
      sub: participant.id,
      sid: participant.sessionId,
      uid: participant.userId,
      captionsEnabled: participant.captionsEnabled,
    });

    return { ...participant, participantToken };
  }

  /**
   * Changes the calling participant's settings for this session only. Works
   * for anonymous participants, who have no durable preferences to change.
   */
  async updateOwnPreferences(
    caller: ParticipantTokenClaims,
    dto: UpdateParticipantPreferencesDto,
  ): Promise<SessionParticipant> {
    const participant = await this.prisma.sessionParticipant.findUnique({
      where: { id: caller.sub },
      include: { session: true },
    });

    // The token names both ids; refuse a mismatch rather than trust either.
    if (!participant || participant.sessionId !== caller.sid) {
      throw new NotFoundException("Participant not found.");
    }

    if (!JOINABLE_STATUSES.has(participant.session.status)) {
      throw new ConflictException("That session is not currently active.");
    }

    const updated = await this.prisma.sessionParticipant.update({
      where: { id: participant.id },
      data: {
        captionsEnabled: dto.captionsEnabled,
        avatarEnabled: dto.avatarEnabled,
      },
    });

    this.publishParticipant(updated);
    return updated;
  }

  /**
   * Applies a participant's stored accessibility preference to their row in
   * the one session it was stored for.
   */
  async updateAccessibilityPreferences(
    sessionId: string,
    participantId: string,
    channels: string[],
  ): Promise<SessionParticipant | null> {
    const participant = await this.prisma.sessionParticipant.findUnique({
      where: { id: participantId },
    });

    if (!participant || participant.sessionId !== sessionId) {
      return null;
    }

    const updated = await this.prisma.sessionParticipant.update({
      where: { id: participant.id },
      data: {
        captionsEnabled: channels.includes("captions"),
        avatarEnabled: channels.includes("avatar"),
      },
    });

    this.publishParticipant(updated);
    return updated;
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  async requireOwned(userId: string, id: string): Promise<Session> {
    const session = await this.prisma.session.findUnique({ where: { id } });
    if (!session) throw new NotFoundException("Session not found.");
    this.assertOwner(session, userId);
    return session;
  }

  private assertOwner(session: Session, userId: string): void {
    if (session.userId !== userId) {
      throw new UnauthorizedException("You do not own this session.");
    }
  }

  /** Adds the derived audience-access block and QR URLs to a session row. */
  private present(session: any, baseUrl?: string) {
    const url = baseUrl?.replace(/\/+$/, "");
    const joinLink = session.joinCode ? joinLinkFor(session.joinCode) : null;

    return {
      ...session,
      joinLink,
      qrCodeUrl: url ? qrCodeUrlForBase(url, session.id, "png") : undefined,
      qrCodeSvgUrl: url ? qrCodeUrlForBase(url, session.id, "svg") : undefined,
      audienceAccess: {
        joinCode: session.joinCode,
        joinLink,
        qrCodeUrl: url ? qrCodeUrlForBase(url, session.id, "png") : undefined,
        qrCodeSvgUrl: url
          ? qrCodeUrlForBase(url, session.id, "svg")
          : undefined,
        allowAudience: session.allowAudience,
        requireApproval: session.requireApproval,
        maxParticipants: session.maxParticipants,
        passcodeEnabled: session.passcodeEnabled,
        waitingRoomEnabled: session.waitingRoomEnabled,
      },
    };
  }

  private listItem(session: any) {
    const host = session.speakers?.find((speaker) => speaker.role === "Host");
    const participants = session._count?.participants ?? 0;

    return {
      id: session.id,
      title: session.title || "Untitled session",
      subtitle: session.subtitle,
      status: session.status,
      broadcastType: session.broadcastType,
      communicationMode: session.communicationMode,
      category: session.category,
      tags: session.tags,
      coverImageUrl: session.coverImageUrl,
      joinCode: session.joinCode,
      joinLink: session.joinCode ? joinLinkFor(session.joinCode) : null,
      presenter: {
        id: session.userId,
        name: host?.name ?? "Presenter",
        avatar: host?.avatar ?? null,
        verified: true,
      },
      scheduledAt: session.scheduledAt,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      updatedAt: session.updatedAt,
      durationSeconds: this.durationSeconds(session),
      watchingCount: participants,
      registeredCount: participants,
      viewersCount: participants,
      totalViews: participants,
    };
  }

  private counts(userId: string) {
    return this.prisma.session
      .findMany({
        where: { userId },
        select: { status: true, archived: true },
      })
      .then((sessions) => {
        const count = (
          predicate: (session: {
            status: string;
            archived: boolean;
          }) => boolean,
        ) => sessions.filter(predicate).length;

        return {
          all: count((session) => !session.archived),
          upcoming: count(
            (session) => !session.archived && session.status === "scheduled",
          ),
          liveNow: count(
            (session) =>
              !session.archived &&
              (LIVE_STATUSES.includes(session.status) ||
                session.status === "ACTIVE"),
          ),
          drafts: count(
            (session) =>
              !session.archived &&
              (session.status === "draft" || session.status === "PENDING"),
          ),
          completed: count(
            (session) =>
              !session.archived &&
              (session.status === "ended" || session.status === "ENDED"),
          ),
          archived: count(
            (session) => session.archived || session.status === "archived",
          ),
        };
      });
  }

  private listWhere(
    userId: string,
    query: ListSessionsQuery,
  ): Prisma.SessionWhereInput {
    const where: Prisma.SessionWhereInput = { userId };

    switch (query.status ?? "all") {
      case "upcoming":
        where.status = "scheduled";
        break;
      case "live":
        where.OR = [{ status: { in: LIVE_STATUSES } }, { status: "ACTIVE" }];
        break;
      case "draft":
        where.status = { in: ["draft", "PENDING"] };
        break;
      case "completed":
        where.status = { in: ["ended", "ENDED"] };
        break;
      case "archived":
        where.archived = true;
        break;
      default:
        where.archived = false;
    }

    if (query.organizationId) where.organizationId = query.organizationId;
    if (query.category) where.category = query.category;
    if (query.broadcastType) where.broadcastType = query.broadcastType;

    if (query.search) {
      const search = query.search;
      where.AND = [
        ...(Array.isArray(where.AND)
          ? where.AND
          : where.AND
          ? [where.AND]
          : []),
        {
          OR: [
            { title: { contains: search, mode: "insensitive" } },
            { subtitle: { contains: search, mode: "insensitive" } },
            { description: { contains: search, mode: "insensitive" } },
            { joinCode: { contains: search.toUpperCase() } },
            {
              speakers: {
                some: { name: { contains: search, mode: "insensitive" } },
              },
            },
          ],
        },
      ];
    }

    return where;
  }

  private listOrder(sort?: string): Prisma.SessionOrderByWithRelationInput[] {
    switch (sort) {
      case "scheduled_asc":
        return [{ scheduledAt: "asc" }, { updatedAt: "desc" }];
      case "newest":
        return [{ createdAt: "desc" }];
      case "viewers_desc":
        return [{ participants: { _count: "desc" } }, { updatedAt: "desc" }];
      default:
        return [{ updatedAt: "desc" }];
    }
  }

  private updateData(dto: UpdateSessionDto): Prisma.SessionUpdateInput {
    const data: Prisma.SessionUpdateInput = {};
    const keys: (keyof UpdateSessionDto)[] = [
      "broadcastType",
      "title",
      "subtitle",
      "description",
      "category",
      "location",
      "isVirtual",
      "tags",
      "coverImageUrl",
      "durationMin",
      "durationSec",
      "scheduleType",
      "scheduledDate",
      "scheduledTime",
      "selectedPresentationId",
      "additionalSources",
      "virtualBackground",
      "lowerThird",
      "broadcastFlowDefaults",
      "accessibility",
      "aiEngine",
      "primaryLanguage",
      "autoDetectLanguage",
      "displayBranding",
    ];

    for (const key of keys) {
      const value = dto[key];
      if (value !== undefined) {
        (data as Record<string, unknown>)[key] = value as unknown;
      }
    }

    if (dto.communicationMode) {
      data.communicationMode = this.communicationMode(dto.communicationMode);
      data.communicationModeLabel = dto.communicationMode;
    }

    if (dto.scheduledDate && dto.scheduledTime) {
      const scheduledAt = new Date(`${dto.scheduledDate}T${dto.scheduledTime}`);
      if (!Number.isNaN(scheduledAt.getTime())) {
        data.scheduledAt = scheduledAt;
      }
    }

    return data;
  }

  private communicationMode(value: string): CommunicationMode {
    switch (value.toLowerCase().replace(/_/g, "-")) {
      case "sign-language":
        return CommunicationMode.SIGN_LANGUAGE;
      case "hybrid":
        return CommunicationMode.HYBRID;
      default:
        return CommunicationMode.SPEECH;
    }
  }

  private durationSeconds(session: {
    startedAt?: Date | null;
    endedAt?: Date | null;
    elapsedBaseSeconds?: number;
  }): number {
    const base = session.elapsedBaseSeconds ?? 0;
    if (!session.startedAt) return base;

    const end = session.endedAt ?? new Date();
    return (
      Math.max(
        0,
        Math.floor((end.getTime() - session.startedAt.getTime()) / 1000),
      ) + base
    );
  }

  private activityType(session: Session): string {
    switch (session.status) {
      case "live":
        return "session_live";
      case "scheduled":
        return "session_scheduled";
      case "ended":
        return "recording_saved";
      default:
        return "draft_updated";
    }
  }

  private mediaType(mimeType: string): string {
    if (mimeType.startsWith("audio/")) return "audio";
    if (mimeType.startsWith("video/")) return "video";
    return "image";
  }

  private coverPalette(title: string): [string, string] {
    const palettes: [string, string][] = [
      ["#4F46E5", "#0EA5E9"],
      ["#0F766E", "#22C55E"],
      ["#7C3AED", "#EC4899"],
      ["#B45309", "#F59E0B"],
    ];
    const hash = [...title].reduce(
      (sum, character) => sum + character.charCodeAt(0),
      0,
    );
    return palettes[hash % palettes.length];
  }

  private escapeXml(value: string): string {
    return value.replace(
      /[<>&"']/g,
      (character) =>
        ({
          "<": "&lt;",
          ">": "&gt;",
          "&": "&amp;",
          '"': "&quot;",
          "'": "&apos;",
        })[character] as string,
    );
  }

  private async removeStoredCover(url?: string | null): Promise<void> {
    if (!url) return;
    const marker = "/files/";
    const index = url.indexOf(marker);
    if (index === -1) return;
    await this.files.remove(url.slice(index + marker.length));
  }

  /** Publishes a participant's current settings for their session. */
  private publishParticipant(participant: SessionParticipant): void {
    const payload: SessionParticipantUpdatedPayload = {
      schemaVersion: SESSION_PARTICIPANT_UPDATED_SCHEMA_VERSION,
      sessionId: participant.sessionId,
      participantId: participant.id,
      userId: participant.userId,
      displayName: participant.displayName,
      captionsEnabled: participant.captionsEnabled,
      avatarEnabled: participant.avatarEnabled,
      updatedAt: new Date().toISOString(),
    };
    this.publish(
      SESSION_PARTICIPANT_UPDATED_EVENT,
      payload,
      participant.sessionId,
    );
  }

  /** Public hook for StudioService after a lifecycle/configure change. */
  announceStatus(session: Session): void {
    this.publishSessionUpdated(session);
  }

  private publishSessionUpdated(session: Session): void {
    const liveState = this.asRecord(session.liveState);
    const slideRaw = this.asRecord(liveState?.slide);
    const slide =
      slideRaw && typeof slideRaw.slideIndex === "number"
        ? {
            slideIndex: slideRaw.slideIndex,
            ...(typeof slideRaw.totalSlides === "number"
              ? { totalSlides: slideRaw.totalSlides }
              : {}),
            ...(typeof slideRaw.slideUrl === "string"
              ? { slideUrl: slideRaw.slideUrl }
              : {}),
          }
        : null;

    const phaseByStatus: Record<string, string> = {
      pre_live: "pre-live",
      paused: "break",
      ended: "closing",
      ENDED: "closing",
    };

    const payload: SessionUpdatedPayload = {
      sessionId: session.id,
      status: session.status,
      activeScene:
        typeof liveState?.scene === "string" ? liveState.scene : null,
      phaseState: {
        phase: phaseByStatus[session.status] ?? session.status,
        phaseStartedAt: session.phaseStartedAt?.getTime() ?? null,
        elapsedBaseSeconds: session.elapsedBaseSeconds ?? 0,
        overlayTotalSeconds: session.overlayTotalSeconds ?? null,
        autoAdvance: session.autoAdvance ?? true,
      },
      slide,
      lowerThird: this.asRecord(session.lowerThird),
      displayStatus: this.asRecord(session.displayStatus),
      updatedAt: session.updatedAt.toISOString(),
    };
    this.publish(SESSION_UPDATED_EVENT, payload, session.id);
  }

  private asRecord(value: unknown): Record<string, unknown> | null {
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  }

  /**
   * Publishes an event without making the caller wait for Kafka, while keeping
   * it tracked until acknowledged so shutdown can drain it. A failed send is
   * logged: previously it was dropped with no trace at all.
   */
  private publish(topic: string, payload: unknown, key?: string): void {
    // A key keeps related events (e.g. one session's) on one partition, and
    // therefore in order.
    const message = key === undefined ? payload : { key, value: payload };
    const sent: Promise<unknown> = lastValueFrom(
      this.kafkaClient.emit(topic, message),
      { defaultValue: undefined },
    )
      .catch((error: Error) =>
        this.logger.error(`Failed to publish ${topic}`, error?.stack),
      )
      .finally(() => this.pendingEvents.delete(sent));
    this.pendingEvents.add(sent);
  }

  private async createJoinToken(
    sessionId: string,
    expiresInSeconds: number,
  ): Promise<string> {
    const token = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + expiresInSeconds * 1000);

    await this.prisma.joinToken.create({
      data: {
        sessionId,
        token,
        expiresAt,
      },
    });

    return token;
  }
}

/** QR URL from an already-normalised base URL (no Express request here). */
function qrCodeUrlForBase(
  baseUrl: string,
  sessionId: string,
  format: "png" | "svg",
): string {
  return `${baseUrl}/sessions/${sessionId}/access/qr?format=${format}`;
}
