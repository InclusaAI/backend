import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Request } from "express";
import { ParticipantTokenClaims } from "@inclusaai/shared-types";
import { ParticipantTokenService } from "./participant-token.service";
import { AccountTokenClaims, AccountTokenService } from "./account-token.service";

/**
 * A request that has passed PreferencesAuthGuard. Exactly one of
 * `participant` / `account` is set, matching `authType`.
 */
export type PreferencesRequest = Request & {
  participant?: ParticipantTokenClaims;
  account?: AccountTokenClaims;
  authType?: "participant" | "account";
};

/**
 * Admits either credential this service understands:
 *
 * - a participant token (session-scoped, issued on join) — the historical
 *   contract, kept first because it is the most specific;
 * - an account token (identity-service JWT) — for the durable global profile
 *   and for session-service resolving a joiner's saved preferences, which
 *   previously forwarded the account token here and always failed into
 *   defaults.
 */
@Injectable()
export class PreferencesAuthGuard implements CanActivate {
  constructor(
    private readonly participantTokens: ParticipantTokenService,
    private readonly accountTokens: AccountTokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<PreferencesRequest>();
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, "");

    if (!token) {
      throw new UnauthorizedException(
        "A participant or account token is required.",
      );
    }

    try {
      request.participant = await this.participantTokens.verify(token);
      request.authType = "participant";
      return true;
    } catch {
      // Not a participant token; fall through to the account token.
    }

    try {
      request.account = await this.accountTokens.verify(token);
      request.authType = "account";
      return true;
    } catch {
      throw new UnauthorizedException(
        "Invalid or expired participant or account token.",
      );
    }
  }
}
