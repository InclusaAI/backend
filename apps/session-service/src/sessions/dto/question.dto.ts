import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsOptional } from "class-validator";

export class UpdateQuestionDto {
  @ApiPropertyOptional({ enum: ["open", "answered", "dismissed"] })
  @IsOptional()
  @IsIn(["open", "answered", "dismissed"])
  status?: "open" | "answered" | "dismissed";

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  pinned?: boolean;
}
