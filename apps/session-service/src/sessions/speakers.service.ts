import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { SessionsService } from "./sessions.service";
import {
  AddSpeakerDto,
  ImportSpeakersDto,
  InviteSpeakerDto,
  ReorderSpeakersDto,
  UpdateSpeakerDto,
} from "./dto/speaker.dto";
import { Prisma } from "../prisma/client";

/** Speakers table and Add Speaker modal for a session draft. */
@Injectable()
export class SpeakersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
  ) {}

  /** Searchable speaker directory, built from the presenters' past sessions. */
  async search(userId: string, query: string, organizationId?: string) {
    const speakers = await this.prisma.sessionSpeaker.findMany({
      where: {
        session: {
          userId,
          ...(organizationId ? { organizationId } : {}),
        },
        OR: [
          { name: { contains: query, mode: "insensitive" } },
          { email: { contains: query, mode: "insensitive" } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    return this.dedupe(speakers);
  }

  async recent(userId: string, limit = 10, organizationId?: string) {
    const speakers = await this.prisma.sessionSpeaker.findMany({
      where: {
        session: { userId, ...(organizationId ? { organizationId } : {}) },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    return this.dedupe(speakers).slice(0, limit);
  }

  async add(userId: string, sessionId: string, dto: AddSpeakerDto) {
    const session = await this.sessions.requireOwned(userId, sessionId);

    try {
      return await this.prisma.sessionSpeaker.create({
        data: {
          sessionId: session.id,
          userId: dto.userId ?? null,
          name: dto.name,
          email: dto.email.toLowerCase(),
          role: dto.role ?? "Presenter",
          title: dto.title ?? null,
          company: dto.company ?? null,
          avatar: dto.avatar ?? null,
          order: await this.nextOrder(session.id),
        },
      });
    } catch (error) {
      this.rethrowDuplicate(error);
    }
  }

  async invite(userId: string, sessionId: string, dto: InviteSpeakerDto) {
    const session = await this.sessions.requireOwned(userId, sessionId);

    try {
      return await this.prisma.sessionSpeaker.create({
        data: {
          sessionId: session.id,
          name: dto.name ?? dto.email,
          email: dto.email.toLowerCase(),
          role: dto.role ?? "Presenter",
          title: dto.title ?? null,
          company: dto.company ?? null,
          invitationStatus: "pending",
          order: await this.nextOrder(session.id),
        },
      });
    } catch (error) {
      this.rethrowDuplicate(error);
    }
  }

  async update(
    userId: string,
    sessionId: string,
    speakerId: string,
    dto: UpdateSpeakerDto,
  ) {
    await this.sessions.requireOwned(userId, sessionId);
    const speaker = await this.requireSpeaker(sessionId, speakerId);

    try {
      return await this.prisma.sessionSpeaker.update({
        where: { id: speaker.id },
        data: {
          name: dto.name,
          email: dto.email?.toLowerCase(),
          role: dto.role,
          title: dto.title,
          company: dto.company,
          avatar: dto.avatar,
        },
      });
    } catch (error) {
      this.rethrowDuplicate(error);
    }
  }

  async remove(userId: string, sessionId: string, speakerId: string) {
    await this.sessions.requireOwned(userId, sessionId);
    const speaker = await this.requireSpeaker(sessionId, speakerId);

    if (speaker.role === "Host") {
      throw new ConflictException("The Host speaker cannot be removed.");
    }

    await this.prisma.sessionSpeaker.delete({ where: { id: speaker.id } });
    await this.normaliseOrder(sessionId);
    return { deleted: true };
  }

  async reorder(userId: string, sessionId: string, dto: ReorderSpeakersDto) {
    await this.sessions.requireOwned(userId, sessionId);

    const speakers = await this.prisma.sessionSpeaker.findMany({
      where: { sessionId },
      select: { id: true },
    });
    const known = new Set(speakers.map((speaker) => speaker.id));

    if (
      dto.speakerIds.length !== speakers.length ||
      dto.speakerIds.some((id) => !known.has(id))
    ) {
      throw new ConflictException(
        "speakerIds must contain every speaker of this session exactly once.",
      );
    }

    await this.prisma.$transaction(
      dto.speakerIds.map((id, order) =>
        this.prisma.sessionSpeaker.update({ where: { id }, data: { order } }),
      ),
    );

    return this.prisma.sessionSpeaker.findMany({
      where: { sessionId },
      orderBy: { order: "asc" },
    });
  }

  async import(userId: string, sessionId: string, dto: ImportSpeakersDto) {
    const session = await this.sessions.requireOwned(userId, sessionId);
    const start = await this.nextOrder(session.id);

    // Deduplicate by email within the payload and against existing rows.
    const seen = new Set<string>();
    const rows = dto.speakers
      .map((speaker, index) => ({
        sessionId: session.id,
        name: speaker.name,
        email: speaker.email.toLowerCase(),
        role: speaker.role ?? "Presenter",
        title: speaker.title ?? null,
        company: speaker.company ?? null,
        order: start + index,
      }))
      .filter((speaker) => {
        if (seen.has(speaker.email)) return false;
        seen.add(speaker.email);
        return true;
      });

    const result = await this.prisma.sessionSpeaker.createMany({
      data: rows,
      skipDuplicates: true,
    });

    return { imported: result.count, skipped: rows.length - result.count };
  }

  private dedupe(speakers: Prisma.SessionSpeakerGetPayload<object>[]) {
    const seen = new Set<string>();
    return speakers
      .filter((speaker) => {
        if (seen.has(speaker.email)) return false;
        seen.add(speaker.email);
        return true;
      })
      .map((speaker) => ({
        id: speaker.id,
        userId: speaker.userId,
        name: speaker.name,
        email: speaker.email,
        avatar: speaker.avatar,
        role: speaker.role,
        title: speaker.title,
        company: speaker.company,
      }));
  }

  private async requireSpeaker(sessionId: string, speakerId: string) {
    const speaker = await this.prisma.sessionSpeaker.findFirst({
      where: { id: speakerId, sessionId },
    });
    if (!speaker) throw new NotFoundException("Speaker not found.");
    return speaker;
  }

  private async nextOrder(sessionId: string): Promise<number> {
    const aggregate = await this.prisma.sessionSpeaker.aggregate({
      where: { sessionId },
      _max: { order: true },
    });
    return (aggregate._max.order ?? -1) + 1;
  }

  private async normaliseOrder(sessionId: string): Promise<void> {
    const speakers = await this.prisma.sessionSpeaker.findMany({
      where: { sessionId },
      orderBy: { order: "asc" },
      select: { id: true },
    });

    await this.prisma.$transaction(
      speakers.map((speaker, order) =>
        this.prisma.sessionSpeaker.update({
          where: { id: speaker.id },
          data: { order },
        }),
      ),
    );
  }

  private rethrowDuplicate(error: unknown): never {
    if ((error as { code?: string })?.code === "P2002") {
      throw new ConflictException(
        "A speaker with that email is already on this session.",
      );
    }
    throw error;
  }
}
