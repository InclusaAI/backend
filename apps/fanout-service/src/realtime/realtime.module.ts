import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";
import { RedisModule } from "../redis/redis.module";
import { CaptionsGateway } from "./captions.gateway";
import { FanoutEventsController } from "./fanout-events.controller";
import { ParticipantStateStore } from "./participant-state.store";
import { ParticipantTokenService } from "./participant-token.service";
import { AccountTokenService } from "./account-token.service";

@Module({
  imports: [
    RedisModule,
    // Participant tokens are verified with PARTICIPANT_TOKEN_SECRET; presenter
    // account tokens are verified per-call with JWT_SECRET (shared env group).
    // Passport is not involved either way.
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>("PARTICIPANT_TOKEN_SECRET"),
      }),
    }),
  ],
  controllers: [FanoutEventsController],
  providers: [
    CaptionsGateway,
    ParticipantStateStore,
    ParticipantTokenService,
    AccountTokenService,
  ],
})
export class RealtimeModule {}
