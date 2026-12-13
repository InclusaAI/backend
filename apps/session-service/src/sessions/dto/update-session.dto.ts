import { ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Min,
} from "class-validator";

/**
 * Body of PATCH /sessions/{id}. Partial by design: the wizard autosaves one
 * step at a time, so every field is optional and only the supplied ones are
 * written. Nested configuration objects are persisted verbatim as JSON; their
 * individual keys are owned by the client that renders them.
 */
export class UpdateSessionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  broadcastType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  subtitle?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isVirtual?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  coverImageUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  durationMin?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  durationSec?: number;

  @ApiPropertyOptional({ enum: ["now", "later"] })
  @IsOptional()
  @IsString()
  scheduleType?: string;

  @ApiPropertyOptional({ example: "2026-12-01" })
  @IsOptional()
  @IsString()
  scheduledDate?: string;

  @ApiPropertyOptional({ example: "14:00" })
  @IsOptional()
  @IsString()
  scheduledTime?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  selectedPresentationId?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  additionalSources?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  virtualBackground?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  lowerThird?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  broadcastFlowDefaults?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  accessibility?: Record<string, unknown>;

  @ApiPropertyOptional({ example: "hybrid" })
  @IsOptional()
  @IsString()
  communicationMode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  aiEngine?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  primaryLanguage?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoDetectLanguage?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  displayBranding?: Record<string, unknown>;
}
