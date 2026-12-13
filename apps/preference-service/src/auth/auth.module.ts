import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";
import { ParticipantTokenGuard } from "./participant-token.guard";
import { ParticipantTokenService } from "./participant-token.service";
import { AccountTokenService } from "./account-token.service";
import { PreferencesAuthGuard } from "./preferences-auth.guard";

/**
 * Registers token verification for this service.
 *
 * Participant tokens are verified with PARTICIPANT_TOKEN_SECRET and account
 * tokens with JWT_SECRET (per-call in AccountTokenService, since one
 * JwtModule instance serves both). The global ConfigModule from AppModule
 * provides JWT_SECRET; it must be set alongside PARTICIPANT_TOKEN_SECRET.
 */
@Module({
  imports: [
    ConfigModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>("PARTICIPANT_TOKEN_SECRET"),
      }),
    }),
  ],
  providers: [
    ParticipantTokenService,
    AccountTokenService,
    ParticipantTokenGuard,
    PreferencesAuthGuard,
  ],
  exports: [
    ParticipantTokenService,
    AccountTokenService,
    ParticipantTokenGuard,
    PreferencesAuthGuard,
    JwtModule,
  ],
})
export class AuthModule {}
