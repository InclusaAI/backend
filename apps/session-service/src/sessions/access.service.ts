import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { SessionsService } from "./sessions.service";
import { UpdateAccessDto } from "./dto/access.dto";
import { QrService } from "./qr.service";
import { createWithJoinCode } from "./join-code";
import { joinLinkFor } from "./public-url";

/**
 * Audience access: join code, join link, QR code, and the access-control
 * switches enforced by POST /sessions/join.
 */
@Injectable()
export class AccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly qr: QrService,
  ) {}

  async getAccess(userId: string, id: string, baseUrl: string) {
    const session = await this.sessions.requireOwned(userId, id);
    return this.payload(session, baseUrl);
  }

  async updateAccess(
    userId: string,
    id: string,
    dto: UpdateAccessDto,
    baseUrl: string,
  ) {
    const session = await this.sessions.requireOwned(userId, id);

    const updated = await this.prisma.session.update({
      where: { id: session.id },
      data: {
        allowAudience: dto.allowAudience,
        requireApproval: dto.requireApproval,
        maxParticipants: dto.maxParticipants,
        waitingRoomEnabled: dto.waitingRoomEnabled,
        ...(dto.passcode !== undefined
          ? {
              passcode: dto.passcode || null,
              passcodeEnabled: !!dto.passcode,
            }
          : {}),
      },
    });

    return this.payload(updated, baseUrl);
  }

  /** Invalidates the old join code/link/QR and returns the new set. */
  async regenerate(userId: string, id: string, baseUrl: string) {
    const session = await this.sessions.requireOwned(userId, id);

    const updated = await createWithJoinCode((joinCode) =>
      this.prisma.session.update({
        where: { id: session.id },
        data: { joinCode, qrPayload: JSON.stringify({ joinCode }) },
      }),
    );

    return this.payload(updated, baseUrl);
  }

  async qrForSession(
    id: string,
    format: string,
  ): Promise<{
    body: Buffer | string;
    contentType: string;
    extension: string;
  }> {
    const session = await this.prisma.session.findUnique({ where: { id } });
    if (!session) throw new NotFoundException("Session not found.");
    if (!session.joinCode) {
      throw new NotFoundException("This session has no join code yet.");
    }

    const joinLink = joinLinkFor(session.joinCode);

    switch ((format ?? "png").toLowerCase()) {
      case "svg":
        return {
          body: await this.qr.svg(joinLink),
          contentType: "image/svg+xml",
          extension: "svg",
        };
      case "pdf":
        return {
          body: this.qr.pdf(joinLink),
          contentType: "application/pdf",
          extension: "pdf",
        };
      default:
        return {
          body: await this.qr.png(joinLink),
          contentType: "image/png",
          extension: "png",
        };
    }
  }

  async publicPreview(joinCode: string) {
    return this.sessions.findByJoinCode(joinCode);
  }

  private payload(session: any, baseUrl: string) {
    const url = baseUrl.replace(/\/+$/, "");
    const joinLink = session.joinCode ? joinLinkFor(session.joinCode) : null;

    return {
      sessionId: session.id,
      joinCode: session.joinCode,
      joinLink,
      qrCodeUrl: session.joinCode
        ? `${url}/sessions/${session.id}/access/qr?format=png`
        : null,
      qrCodeSvgUrl: session.joinCode
        ? `${url}/sessions/${session.id}/access/qr?format=svg`
        : null,
      allowAudience: session.allowAudience,
      requireApproval: session.requireApproval,
      maxParticipants: session.maxParticipants,
      passcodeEnabled: session.passcodeEnabled,
      waitingRoomEnabled: session.waitingRoomEnabled,
    };
  }
}
