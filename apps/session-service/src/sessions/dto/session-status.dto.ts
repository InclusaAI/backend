import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsInt, IsOptional, Min } from "class-validator";

export const LIFECYCLE_STATUSES = [
  "draft",
  "scheduled",
  "pre_live",
  "countdown",
  "live",
  "paused",
  "closing",
  "ended",
  "archived",
] as const;

/** Body of PATCH /sessions/{id}/status (lifecycle state machine). */
export class UpdateSessionStatusDto {
  @ApiProperty({ enum: LIFECYCLE_STATUSES })
  @IsIn(LIFECYCLE_STATUSES)
  status: (typeof LIFECYCLE_STATUSES)[number];

  @ApiPropertyOptional({ description: "Epoch milliseconds." })
  @IsOptional()
  @IsInt()
  @Min(0)
  phaseStartedAt?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  elapsedBaseSeconds?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  overlayTotalSeconds?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoAdvance?: boolean;
}
