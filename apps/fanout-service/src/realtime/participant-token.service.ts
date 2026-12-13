import { Injectable } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import {
  PARTICIPANT_TOKEN_AUDIENCE,
  ParticipantTokenClaims,
} from "@inclusaai/shared-types";

/**
 * Verifies the participant tokens session-service issues on join (and its
 * display tokens, whose subject is `display:{sessionId}`).
 *
 * Signed with PARTICIPANT_TOKEN_SECRET, never JWT_SECRET, and audience-checked:
 * presenter account tokens are verified separately by AccountTokenService.
 */
@Injectable()
export class ParticipantTokenService {
  constructor(private readonly jwt: JwtService) {}

  verify(token: string): Promise<ParticipantTokenClaims> {
    return this.jwt.verifyAsync<ParticipantTokenClaims>(token, {
      audience: PARTICIPANT_TOKEN_AUDIENCE,
    });
  }
}
