import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsInt, IsObject, IsOptional, Min } from "class-validator";

/**
 * Body of PATCH /sessions/{id}/configure. The advanced settings are a mixed
 * bag owned by the configure page; booleans that the backend itself enforces
 * (waiting room, password, participant cap) are typed, the rest are stored as
 * JSON for the clients that render them.
 */
export class UpdateConfigureDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  waitingRoom?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  passwordProtection?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  maxParticipants?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  recordingEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  cloudRecording?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  localBackup?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoTranscription?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoHighlightClips?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  branding?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  moderation?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  streaming?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  notifications?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  integrations?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  displayConfig?: Record<string, unknown>;
}
