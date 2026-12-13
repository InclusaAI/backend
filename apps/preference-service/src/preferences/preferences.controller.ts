import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import {
  PreferenceCaller,
  PreferencesService,
} from "./preferences.service";
import { CreatePreferenceDto } from "./dto/create-preference.dto";
import { UpdatePreferencesDto } from "./dto/update-preferences.dto";
import { SessionPreferenceDto } from "./dto/session-preference.dto";
import {
  PreferencesAuthGuard,
  PreferencesRequest,
} from "../auth/preferences-auth.guard";

/**
 * Accessibility preferences, in two scopes:
 *
 * - participant token (issued by POST /sessions/join): the historical
 *   session-scoped contract — ids come from the token, responses keep the
 *   `{ status, data }` envelope, and writes publish
 *   `accessibility.preference.updated` for ai-services.
 * - account token (identity-service JWT): the caller's durable global
 *   profile and session overrides/defaults. Responses are flat objects with
 *   derived `captionsEnabled` / `avatarEnabled`, the shape session-service's
 *   join-time lookup and the audience app's toggles already expect.
 *
 * Routes are declared so the literal `sessions` / `summary` segments are
 * matched before any parameterised route could shadow them.
 */
@ApiTags("Preferences")
@ApiBearerAuth()
@UseGuards(PreferencesAuthGuard)
@Controller("preferences")
export class PreferencesController {
  constructor(private readonly preferencesService: PreferencesService) {}

  private caller(req: PreferencesRequest): PreferenceCaller {
    if (req.authType === "participant" && req.participant) {
      return {
        authType: "participant",
        participantId: req.participant.sub,
        sessionId: req.participant.sid,
        userId: req.participant.uid ?? undefined,
      };
    }
    return {
      authType: "account",
      userId: req.account!.sub,
      role: req.account!.role,
    };
  }

  @Post()
  @ApiOperation({
    summary: "Set preferences (session-scoped with a participant token, global with an account token)",
    description:
      "Publishes accessibility.preference.updated to Kafka for ai-services preference-aware gating (participant-token writes).",
  })
  @ApiResponse({ status: 201, description: "Preferences created/updated." })
  @ApiResponse({ status: 401, description: "Missing or invalid token." })
  async upsertPreference(
    @Body() dto: CreatePreferenceDto,
    @Req() req: PreferencesRequest,
  ) {
    const caller = this.caller(req);
    if (caller.authType === "participant") {
      return this.preferencesService.upsertPreference(
        caller.sessionId!,
        caller.participantId!,
        dto,
      );
    }
    return this.preferencesService.upsertUserPreference(caller.userId!, dto);
  }

  @Patch()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Partially update preferences" })
  async patchPreference(
    @Body() dto: UpdatePreferencesDto,
    @Req() req: PreferencesRequest,
  ) {
    const caller = this.caller(req);
    if (caller.authType === "participant") {
      return this.preferencesService.patchPreference(
        caller.sessionId!,
        caller.participantId!,
        dto,
      );
    }
    return this.preferencesService.upsertUserPreference(caller.userId!, dto, {
      partial: true,
    });
  }

  @Get()
  @ApiOperation({
    summary:
      "Get preferences (effective session preference for a participant token, global profile for an account token)",
  })
  @ApiResponse({ status: 200, description: "Preferences, or the defaults." })
  @ApiResponse({ status: 401, description: "Missing or invalid token." })
  async getPreference(@Req() req: PreferencesRequest) {
    const caller = this.caller(req);
    if (caller.authType === "participant") {
      return this.preferencesService.getPreference(
        caller.sessionId!,
        caller.participantId!,
        caller.userId,
      );
    }
    return this.preferencesService.getUserPreference(caller.userId!);
  }

  @Delete()
  @ApiOperation({ summary: "Remove preferences (session-scoped or global, per token)" })
  @ApiResponse({ status: 200, description: "Preferences deleted." })
  @ApiResponse({ status: 401, description: "Missing or invalid token." })
  async deletePreference(@Req() req: PreferencesRequest) {
    const caller = this.caller(req);
    if (caller.authType === "participant") {
      return this.preferencesService.deletePreference(
        caller.sessionId!,
        caller.participantId!,
      );
    }
    return this.preferencesService.deleteUserPreference(caller.userId!);
  }

  @Put("sessions/:sessionId")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Set your preference override for one session, or seed the session defaults (account token with scope='defaults')",
  })
  async putSessionPreference(
    @Param("sessionId") sessionId: string,
    @Body() dto: SessionPreferenceDto,
    @Req() req: PreferencesRequest,
  ) {
    return this.preferencesService.putSessionPreference(
      sessionId,
      this.caller(req),
      dto,
    );
  }

  @Get("sessions/:sessionId")
  @ApiOperation({
    summary:
      "Effective preference for a session: defaults < global profile < session override",
  })
  async getSessionPreference(
    @Param("sessionId") sessionId: string,
    @Req() req: PreferencesRequest,
  ) {
    return this.preferencesService.getSessionPreference(
      sessionId,
      this.caller(req),
    );
  }

  @Get("summary/:sessionId")
  @ApiOperation({
    summary:
      "Aggregate audience accessibility needs for the presenter (counts only, no identities)",
  })
  async summary(
    @Param("sessionId") sessionId: string,
    @Req() req: PreferencesRequest,
  ) {
    return this.preferencesService.summary(sessionId, this.caller(req));
  }
}
