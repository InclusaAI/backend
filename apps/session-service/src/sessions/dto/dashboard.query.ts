import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsString } from "class-validator";

/** Query of GET /dashboard. */
export class DashboardQuery {
  @ApiPropertyOptional({ description: "Defaults to the active workspace." })
  @IsOptional()
  @IsString()
  organizationId?: string;
}
