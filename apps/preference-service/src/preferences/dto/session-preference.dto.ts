import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsOptional } from "class-validator";
import { CreatePreferenceDto } from "./create-preference.dto";

/**
 * Body of PUT /preferences/sessions/{sessionId}.
 *
 * With a participant token the row is that participant's session override.
 * With an account token, `scope: "defaults"` writes the presenter-seeded
 * session defaults instead of the caller's own override row.
 */
export class SessionPreferenceDto extends CreatePreferenceDto {
  @ApiPropertyOptional({
    enum: ["participant", "defaults"],
    default: "participant",
    description:
      "Account-token callers only: 'defaults' seeds the session-wide accessibility defaults applied under every participant's own profile.",
  })
  @IsOptional()
  @IsIn(["participant", "defaults"])
  scope?: "participant" | "defaults";
}
