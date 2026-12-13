import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from "class-validator";

export const SESSION_STATUS_FILTERS = [
  "all",
  "upcoming",
  "live",
  "draft",
  "completed",
  "archived",
] as const;

export const SESSION_SORTS = [
  "recently_edited",
  "scheduled_asc",
  "newest",
  "viewers_desc",
] as const;

/** Query of GET /sessions (live-sessions browser). */
export class ListSessionsQuery {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  organizationId?: string;

  @ApiPropertyOptional({ enum: SESSION_STATUS_FILTERS })
  @IsOptional()
  @IsIn(SESSION_STATUS_FILTERS)
  status?: (typeof SESSION_STATUS_FILTERS)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  broadcastType?: string;

  @ApiPropertyOptional({ enum: SESSION_SORTS })
  @IsOptional()
  @IsIn(SESSION_SORTS)
  sort?: (typeof SESSION_SORTS)[number];

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
