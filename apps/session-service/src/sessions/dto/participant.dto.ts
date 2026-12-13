import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsOptional } from "class-validator";

/** Body of PATCH /sessions/{id}/participants/{participantId}. */
export class UpdateParticipantDto {
  @ApiPropertyOptional({ enum: ["admitted", "waiting_approval", "denied"] })
  @IsOptional()
  @IsIn(["admitted", "waiting_approval", "denied"])
  status?: "admitted" | "waiting_approval" | "denied";

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  muted?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  handRaised?: boolean;
}
