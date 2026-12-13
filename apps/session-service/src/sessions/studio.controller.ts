import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "@inclusaai/shared-auth";
import { Request } from "express";
import { StudioService } from "./studio.service";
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
import { publicBaseUrl } from "./public-url";

@ApiTags("Studio & Display")
@Controller()
export class StudioController {
  constructor(private readonly studio: StudioService) {}

  @Get("sessions/:id/display-config")
  @ApiOperation({
    summary: "Canonical display hydration for the public /display window",
  })
  async displayConfig(@Param("id") id: string, @Req() req: Request) {
    return this.studio.displayConfig(id, publicBaseUrl(req));
  }

  @Patch("sessions/:id/status")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary:
      "Lifecycle transition (draft, scheduled, pre_live, countdown, live, paused, closing, ended)",
  })
  async updateStatus(
    @Param("id") id: string,
    @Body() dto: UpdateSessionStatusDto,
    @Req() req: Request,
  ) {
    return this.studio.updateStatus((req.user as any).userId, id, dto);
  }

  @Patch("sessions/:id/configure")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Save advanced broadcast settings" })
  async configure(
    @Param("id") id: string,
    @Body() dto: UpdateConfigureDto,
    @Req() req: Request,
  ) {
    return this.studio.updateConfigure((req.user as any).userId, id, dto);
  }

  @Patch("sessions/:id/display-status")
  @ApiOperation({
    summary: "Report public display fullscreen, device and camera telemetry",
  })
  async displayStatus(
    @Param("id") id: string,
    @Body() dto: UpdateDisplayStatusDto,
  ) {
    return this.studio.updateDisplayStatus(id, dto);
  }

  @Post("sessions/:id/display-token")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Issue a scoped token for a remote display device" })
  async displayToken(@Param("id") id: string, @Req() req: Request) {
    return this.studio.issueDisplayToken((req.user as any).userId, id);
  }

  @Post("sessions/:id/slides/current")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Sync the active slide index" })
  async currentSlide(
    @Param("id") id: string,
    @Body() dto: UpdateCurrentSlideDto,
    @Req() req: Request,
  ) {
    return this.studio.updateSlide((req.user as any).userId, id, dto);
  }

  @Post("sessions/:id/scenes/current")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Sync the active studio scene and camera state" })
  async currentScene(
    @Param("id") id: string,
    @Body() dto: UpdateCurrentSceneDto,
    @Req() req: Request,
  ) {
    return this.studio.updateScene((req.user as any).userId, id, dto);
  }

  @Post("sessions/:id/lower-third")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Sync the lower-third banner" })
  async lowerThird(
    @Param("id") id: string,
    @Body() dto: UpdateLowerThirdDto,
    @Req() req: Request,
  ) {
    return this.studio.updateLowerThird((req.user as any).userId, id, dto);
  }

  @Patch("sessions/:id/notes")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Persist presenter notes and agenda progress" })
  async notes(
    @Param("id") id: string,
    @Body() dto: UpdateNotesDto,
    @Req() req: Request,
  ) {
    return this.studio.updateNotes((req.user as any).userId, id, dto);
  }

  @Get("sessions/:id/transcripts")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Caption history and export" })
  async transcripts(@Param("id") id: string, @Req() req: Request) {
    return this.studio.transcripts((req.user as any).userId, id);
  }

  @Get("sessions/:id/participants")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Live participant roster" })
  async participants(@Param("id") id: string, @Req() req: Request) {
    return this.studio.participants((req.user as any).userId, id);
  }

  @Patch("sessions/:id/participants/:participantId")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Admit, deny, mute or lower a hand" })
  async participant(
    @Param("id") id: string,
    @Param("participantId") participantId: string,
    @Body() dto: UpdateParticipantDto,
    @Req() req: Request,
  ) {
    return this.studio.updateParticipant(
      (req.user as any).userId,
      id,
      participantId,
      dto,
    );
  }

  @Get("sessions/:id/questions")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Audience Q&A items" })
  async questions(@Param("id") id: string, @Req() req: Request) {
    return this.studio.questions((req.user as any).userId, id);
  }

  @Patch("sessions/:id/questions/:questionId")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Answer, dismiss or pin a Q&A item" })
  async question(
    @Param("id") id: string,
    @Param("questionId") questionId: string,
    @Body() dto: UpdateQuestionDto,
    @Req() req: Request,
  ) {
    return this.studio.updateQuestion(
      (req.user as any).userId,
      id,
      questionId,
      dto,
    );
  }

  @Get("sessions/:id/ai-insights")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Presenter speaking pace and engagement metrics" })
  async aiInsights(@Param("id") id: string, @Req() req: Request) {
    return this.studio.aiInsights((req.user as any).userId, id);
  }
}
