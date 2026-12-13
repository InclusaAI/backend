import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsEnum, IsOptional, IsString } from "class-validator";
import { CommunicationMode } from "../../prisma/client";

/**
 * Body of POST /sessions. Every field is optional: the wizard creates the
 * draft as soon as the presenter clicks "Create Live Session", then autosaves
 * the rest through PATCH /sessions/{id}.
 */
export class CreateDraftSessionDto {
  @ApiPropertyOptional({ example: "org_12345" })
  @IsOptional()
  @IsString()
  organizationId?: string;

  @ApiPropertyOptional({
    example: "camera-broadcast",
    enum: [
      "slides-presentation",
      "camera-broadcast",
      "whiteboard-session",
      "hybrid-studio",
    ],
  })
  @IsOptional()
  @IsString()
  broadcastType?: string;

  @ApiPropertyOptional({
    enum: CommunicationMode,
    example: CommunicationMode.SPEECH,
  })
  @IsOptional()
  @IsEnum(CommunicationMode)
  communicationMode?: CommunicationMode;
}
