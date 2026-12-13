import { Injectable } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { ExtractJwt, Strategy } from "passport-jwt";
import { ConfigService } from "@nestjs/config";

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(configService: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      // getOrThrow so a service with no JWT_SECRET fails at boot rather than
      // starting and rejecting every request at runtime.
      secretOrKey: configService.getOrThrow<string>("JWT_SECRET"),
    });
  }

  async validate(payload: any) {
    // The payload is the decoded JWT. The properties will be attached to the
    // request object as req.user. Identity-service tokens carry role, name
    // and the user's primary organization; older tokens have only sub/email,
    // so every extra claim stays optional.
    return {
      userId: payload.sub,
      email: payload.email,
      role: payload.role,
      name: payload.name,
      organizationId: payload.organizationId ?? null,
      isEmailVerified: payload.isEmailVerified,
      twoFactorEnabled: payload.twoFactorEnabled,
    };
  }
}
