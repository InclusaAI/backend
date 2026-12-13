import {
  Controller,
  Post,
  Patch,
  Get,
  Delete,
  Body,
  UseGuards,
  Req,
  Param,
  Query,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { SessionsService } from "./sessions.service";
import { CreateSessionDto } from "./dto/create-session.dto";
import { CreateDraftSessionDto } from "./dto/create-draft-session.dto";
import { UpdateSessionDto } from "./dto/update-session.dto";
import { ListSessionsQuery } from "./dto/list-sessions.query";
import { DashboardQuery } from "./dto/dashboard.query";
import { JoinSessionDto } from "./dto/join-session.dto";
import { UpdateParticipantPreferencesDto } from "./dto/update-participant-preferences.dto";
import {
  ParticipantRequest,
  ParticipantTokenGuard,
} from "./participant-token.guard";
import { JwtAuthGuard, OptionalJwtAuthGuard } from "@inclusaai/shared-auth";
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiConsumes,
} from "@nestjs/swagger";
import { Request } from "express";
import { Session, SessionParticipant } from "../prisma/client";
import { publicBaseUrl } from "./public-url";

const MAX_MEDIA_BYTES = 250 * 1024 * 1024;
const MAX_COVER_BYTES = 5 * 1024 * 1024;

@ApiTags("Sessions")
@Controller()
export class SessionsController {
  constructor(private readonly sessionsService: SessionsService) {}

  /**
   * Deliberately not behind JwtAuthGuard: an audience member scanning the QR
   * code on a projected slide must be able to join without an account.
   */
  @Post("sessions/join")
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({
    summary: "Join a session by code",
    description:
      "Open to anonymous participants. If a bearer token is supplied the participant is linked to their account and their saved accessibility preferences are applied.",
  })
  @ApiResponse({
    status: 201,
    description:
      "Joined. Returns the participant plus `participantToken`: use it to connect to fanout-service and to call PATCH /sessions/participants/me.",
  })
  @ApiResponse({ status: 404, description: "No session for that join code." })
  @ApiResponse({ status: 409, description: "Session is not active." })
  async join(
    @Body() joinSessionDto: JoinSessionDto,
    @Req() req: Request,
  ): Promise<SessionParticipant & { participantToken: string }> {
    const userId = (req.user as { userId?: string } | undefined)?.userId;
    const bearerToken = req.headers.authorization?.replace(/^Bearer\s+/i, "");

    return this.sessionsService.join(joinSessionDto, userId, bearerToken);
  }

  @Patch("sessions/participants/me")
  @ApiBearerAuth("participant")
  @UseGuards(ParticipantTokenGuard)
  @ApiOperation({
    summary: "Change your accessibility settings for this session",
    description:
      "Authenticated with the participantToken from POST /sessions/join, not an account token, so anonymous participants can use it. Applies to this session only; signed-in users change their saved preferences through preference-service.",
  })
  @ApiResponse({ status: 200, description: "Updated participant returned." })
  @ApiResponse({ status: 401, description: "Missing or invalid token." })
  @ApiResponse({ status: 404, description: "Participant not found." })
  @ApiResponse({ status: 409, description: "Session is not active." })
  async updateOwnPreferences(
    @Body() dto: UpdateParticipantPreferencesDto,
    @Req() req: ParticipantRequest,
  ): Promise<SessionParticipant> {
    return this.sessionsService.updateOwnPreferences(req.participant, dto);
  }

  @Post("presentations/:id/sessions")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Start a new session for a presentation" })
  @ApiParam({ name: "id", description: "The ID of the presentation" })
  @ApiResponse({
    status: 201,
    description: "The session has been successfully started.",
  })
  @ApiResponse({ status: 401, description: "Unauthorized." })
  @ApiResponse({ status: 404, description: "Presentation not found." })
  async start(
    @Param("id") presentationId: string,
    @Body() createSessionDto: CreateSessionDto,
    @Req() req: Request,
  ): Promise<Session> {
    const userId = (req.user as any).userId;
    return this.sessionsService.start(presentationId, createSessionDto, userId);
  }

  // ---------------------------------------------------------------------------
  // Presenter dashboard
  // ---------------------------------------------------------------------------

  @Get("dashboard")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Presenter dashboard summary" })
  async dashboard(@Query() query: DashboardQuery, @Req() req: Request) {
    return this.sessionsService.dashboard(
      (req.user as any).userId,
      query.organizationId,
      req.headers.authorization?.replace(/^Bearer\s+/i, ""),
    );
  }

  // ---------------------------------------------------------------------------
  // Draft wizard
  // ---------------------------------------------------------------------------

  @Post("sessions")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: "Create a draft session",
    description:
      "Called as soon as the presenter clicks Create Live Session, so the wizard has a canonical id, join code, join link and QR code from step 1.",
  })
  async createDraft(@Body() dto: CreateDraftSessionDto, @Req() req: Request) {
    return this.sessionsService.createDraft(
      (req.user as any).userId,
      dto,
      req.headers.authorization?.replace(/^Bearer\s+/i, ""),
      publicBaseUrl(req),
    );
  }

  @Get("sessions")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: "List sessions with tab counts, filters and search",
  })
  async list(@Query() query: ListSessionsQuery, @Req() req: Request) {
    return this.sessionsService.list((req.user as any).userId, query);
  }

  @Get("sessions/templates")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Curated live-session templates" })
  templates() {
    return this.sessionsService.templates();
  }

  @Get("sessions/overview")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "This-month overview and sidebar feeds" })
  async overview(@Req() req: Request) {
    return this.sessionsService.overview((req.user as any).userId);
  }

  @Post("sessions/import")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Import a session configuration as a draft" })
  async import(@Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.sessionsService.importSession((req.user as any).userId, body);
  }

  @Get("sessions/:id")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Get the full session state (wizard resume)" })
  async findOne(@Param("id") id: string, @Req() req: Request) {
    return this.sessionsService.findOne(
      (req.user as any).userId,
      id,
      publicBaseUrl(req),
    );
  }

  @Patch("sessions/:id")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Autosave partial session changes" })
  async update(
    @Param("id") id: string,
    @Body() dto: UpdateSessionDto,
    @Req() req: Request,
  ) {
    return this.sessionsService.update((req.user as any).userId, id, dto);
  }

  @Patch("sessions/:id/archive")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Archive or unarchive a session" })
  async archive(
    @Param("id") id: string,
    @Body() body: { archived: boolean },
    @Req() req: Request,
  ) {
    return this.sessionsService.archive(
      (req.user as any).userId,
      id,
      !!body.archived,
    );
  }

  @Post("sessions/:id/duplicate")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Duplicate a session as a new draft" })
  async duplicate(@Param("id") id: string, @Req() req: Request) {
    return this.sessionsService.duplicate((req.user as any).userId, id);
  }

  @Post("sessions/:id/cover-image")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiConsumes("multipart/form-data")
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: MAX_COVER_BYTES } }),
  )
  @ApiOperation({ summary: "Upload a cover image (JPG/PNG/WebP, max 5MB)" })
  async uploadCover(
    @Param("id") id: string,
    @UploadedFile() file: Express.Multer.File,
    @Req() req: Request,
  ) {
    return this.sessionsService.uploadCover(
      (req.user as any).userId,
      id,
      file,
      publicBaseUrl(req),
    );
  }

  @Post("sessions/:id/cover-image/generate")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Generate a branded cover image from the title" })
  async generateCover(
    @Param("id") id: string,
    @Body() body: { title?: string; category?: string; description?: string },
    @Req() req: Request,
  ) {
    return this.sessionsService.generateCover(
      (req.user as any).userId,
      id,
      body,
      publicBaseUrl(req),
    );
  }

  @Delete("sessions/:id/cover-image")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Remove the cover image" })
  async removeCover(@Param("id") id: string, @Req() req: Request) {
    return this.sessionsService.removeCover((req.user as any).userId, id);
  }

  @Post("sessions/:id/media")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiConsumes("multipart/form-data")
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: MAX_MEDIA_BYTES } }),
  )
  @ApiOperation({ summary: "Add a file to the media queue" })
  async addMedia(
    @Param("id") id: string,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { type?: string },
    @Req() req: Request,
  ) {
    return this.sessionsService.addMedia(
      (req.user as any).userId,
      id,
      file,
      body?.type,
      publicBaseUrl(req),
    );
  }

  @Delete("sessions/:id/media/:mediaId")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Remove a file from the media queue" })
  async removeMedia(
    @Param("id") id: string,
    @Param("mediaId") mediaId: string,
    @Req() req: Request,
  ) {
    return this.sessionsService.removeMedia(
      (req.user as any).userId,
      id,
      mediaId,
    );
  }

  @Get("sessions/:id/analytics")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Post-session analytics" })
  async analytics(@Param("id") id: string, @Req() req: Request) {
    return this.sessionsService.analytics((req.user as any).userId, id);
  }

  @Delete("sessions/:id")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "End a session" })
  @ApiParam({ name: "id", description: "The ID of the session" })
  @ApiResponse({
    status: 200,
    description: "The session has been successfully ended.",
  })
  @ApiResponse({ status: 401, description: "Unauthorized." })
  @ApiResponse({ status: 404, description: "Session not found." })
  async end(
    @Param("id") sessionId: string,
    @Req() req: Request,
  ): Promise<Session> {
    const userId = (req.user as any).userId;
    return this.sessionsService.end(sessionId, userId);
  }
}
