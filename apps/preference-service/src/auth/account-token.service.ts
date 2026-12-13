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
 * Verifies identity-service account tokens (JWT_SECRET).
 *
 * The JwtModule behind ParticipantTokenService is registered with
 * PARTICIPANT_TOKEN_SECRET, so the account secret is passed per-call here.
 * The two secrets differ by design, which is what makes trying participant
 * verification first and account verification second unambiguous.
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
