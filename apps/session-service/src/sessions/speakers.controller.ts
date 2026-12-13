import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "@inclusaai/shared-auth";
import { Request } from "express";
import { SpeakersService } from "./speakers.service";
import {
  AddSpeakerDto,
  ImportSpeakersDto,
  InviteSpeakerDto,
  ReorderSpeakersDto,
  UpdateSpeakerDto,
} from "./dto/speaker.dto";

@ApiTags("Speakers")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class SpeakersController {
  constructor(private readonly speakers: SpeakersService) {}

  @Get("speakers/search")
  @ApiOperation({ summary: "Search workspace members and past speakers" })
  async search(
    @Query("q") query = "",
    @Query("organizationId") organizationId: string,
    @Req() req: Request,
  ) {
    return this.speakers.search(
      (req.user as any).userId,
      query,
      organizationId,
    );
  }

  @Get("speakers/recent")
  @ApiOperation({ summary: "Recently invited speakers" })
  async recent(
    @Query("limit") limit: string,
    @Query("organizationId") organizationId: string,
    @Req() req: Request,
  ) {
    return this.speakers.recent(
      (req.user as any).userId,
      limit ? Number(limit) : 10,
      organizationId,
    );
  }

  @Post("sessions/:id/speakers")
  @ApiOperation({ summary: "Add a speaker to a session" })
  async add(
    @Param("id") id: string,
    @Body() dto: AddSpeakerDto,
    @Req() req: Request,
  ) {
    return this.speakers.add((req.user as any).userId, id, dto);
  }

  @Post("sessions/:id/speakers/invite")
  @ApiOperation({ summary: "Invite an external speaker by email" })
  async invite(
    @Param("id") id: string,
    @Body() dto: InviteSpeakerDto,
    @Req() req: Request,
  ) {
    return this.speakers.invite((req.user as any).userId, id, dto);
  }

  @Post("sessions/:id/speakers/import")
  @ApiOperation({ summary: "Bulk import speakers, deduplicated by email" })
  async import(
    @Param("id") id: string,
    @Body() dto: ImportSpeakersDto,
    @Req() req: Request,
  ) {
    return this.speakers.import((req.user as any).userId, id, dto);
  }

  @Patch("sessions/:id/speakers/reorder")
  @ApiOperation({ summary: "Persist drag-to-reorder speaker order" })
  async reorder(
    @Param("id") id: string,
    @Body() dto: ReorderSpeakersDto,
    @Req() req: Request,
  ) {
    return this.speakers.reorder((req.user as any).userId, id, dto);
  }

  @Patch("sessions/:id/speakers/:speakerId")
  @ApiOperation({ summary: "Edit a speaker" })
  async update(
    @Param("id") id: string,
    @Param("speakerId") speakerId: string,
    @Body() dto: UpdateSpeakerDto,
    @Req() req: Request,
  ) {
    return this.speakers.update((req.user as any).userId, id, speakerId, dto);
  }

  @Delete("sessions/:id/speakers/:speakerId")
  @ApiOperation({ summary: "Remove a speaker (the Host cannot be removed)" })
  async remove(
    @Param("id") id: string,
    @Param("speakerId") speakerId: string,
    @Req() req: Request,
  ) {
    return this.speakers.remove((req.user as any).userId, id, speakerId);
  }
}
