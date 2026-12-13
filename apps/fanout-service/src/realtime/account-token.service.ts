import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";

export interface AccountTokenClaims {
  sub: string;
  email?: string;
  role?: string;
  name?: string;
  organizationId?: string | null;
}

/**
 * Verifies identity-service account tokens (JWT_SECRET) for presenter
 * connections (studio / control-room / display opened with a presenter JWT
 * instead of a session-issued display token).
 *
 * The JwtModule behind ParticipantTokenService uses
 * PARTICIPANT_TOKEN_SECRET, so the account secret is passed per-call. The
 * caller (gateway) additionally requires a presenter/admin role claim, so an
 * audience account token cannot open a socket here.
 */
@Injectable()
export class AccountTokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async verify(token: string): Promise<AccountTokenClaims> {
    const payload = await this.jwt.verifyAsync<AccountTokenClaims>(token, {
      secret: this.config.getOrThrow<string>("JWT_SECRET"),
    });
    if (!payload?.sub) {
      throw new Error("Account token has no subject.");
    }
    return payload;
  }
}
