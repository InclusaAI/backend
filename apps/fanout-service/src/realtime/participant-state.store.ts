import { Inject, Injectable } from "@nestjs/common";
import { SessionParticipantUpdatedPayload } from "@inclusaai/kafka-contracts";
import { REDIS_CLIENT, RedisClient } from "../redis/redis.module";

export interface ParticipantState {
  captionsEnabled: boolean;
  avatarEnabled: boolean;
  /** Null when the participant gave no name, or nothing is known about them. */
  displayName: string | null;
}

/** Long enough to outlive any session; this state is disposable. */
const TTL_SECONDS = 24 * 60 * 60;

const participantKey = (participantId: string): string =>
  `fanout:participant:${participantId}`;

const endedKey = (sessionId: string): string =>
  `fanout:session:${sessionId}:ended`;

/**
 * Participant settings materialized in Redis from session.participant.updated.
 *
 * Kept in Redis rather than memory so every instance answers the same way, and
 * so a restarted instance doesn't lose what it knows about live sessions.
 */
@Injectable()
export class ParticipantStateStore {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: RedisClient) {}

  /**
   * Stores the participant's settings, ignoring an event older than the one
   * already held. Returns whether it was applied.
   *
   * ISO-8601 UTC timestamps are fixed width, so comparing them as strings
   * orders them correctly.
   */
  async apply(event: SessionParticipantUpdatedPayload): Promise<boolean> {
    const key = participantKey(event.participantId);
    const current = await this.hash(key);

    if (current.updatedAt && current.updatedAt >= event.updatedAt) {
      return false;
    }

    await this.redis.hSet(key, {
      sessionId: event.sessionId,
      captionsEnabled: event.captionsEnabled ? "1" : "0",
      avatarEnabled: event.avatarEnabled ? "1" : "0",
      // Redis hashes hold strings, so an absent name is stored as empty.
      displayName: event.displayName ?? "",
      updatedAt: event.updatedAt,
    });
    await this.redis.expire(key, TTL_SECONDS);

    return true;
  }

  /**
   * node-redis types hGetAll as a union, because the reply shape depends on
   * the protocol version and type mapping. With the defaults used here it is a
   * plain object, so narrow it in one place.
   */
  private async hash(key: string): Promise<Record<string, string>> {
    return (await this.redis.hGetAll(key)) as unknown as Record<string, string>;
  }

  /** Null when nothing is known yet, e.g. the join event hasn't arrived. */
  async get(participantId: string): Promise<ParticipantState | null> {
    const stored = await this.hash(participantKey(participantId));

    if (!stored.updatedAt) {
      return null;
    }

    return {
      captionsEnabled: stored.captionsEnabled === "1",
      avatarEnabled: stored.avatarEnabled === "1",
      displayName: stored.displayName || null,
    };
  }

  async markSessionEnded(sessionId: string): Promise<void> {
    await this.redis.set(endedKey(sessionId), new Date().toISOString(), {
      EX: TTL_SECONDS,
    });
  }

  /** Blocks new connections to a session that has already ended. */
  async isSessionEnded(sessionId: string): Promise<boolean> {
    return (await this.redis.exists(endedKey(sessionId))) === 1;
  }

  // ---------------------------------------------------------------------------
  // Presence counters (presence:update)
  // ---------------------------------------------------------------------------

  /**
   * A socket opened for this session. Presenter/display sockets count as
   * viewers too; the numbers are operational, not a billed roster.
   */
  async connectionOpened(sessionId: string): Promise<void> {
    const key = presenceKey(sessionId);
    const active = Number(await this.redis.hIncrBy(key, "activeViewers", 1));
    const peak = Number((await this.hash(key)).peakViewers ?? 0);
    if (active > peak) {
      await this.redis.hSet(key, { peakViewers: String(active) });
    }
    await this.redis.expire(key, TTL_SECONDS);
  }

  async connectionClosed(sessionId: string): Promise<void> {
    const key = presenceKey(sessionId);
    const current = Number((await this.hash(key)).activeViewers ?? 0);
    if (current > 0) {
      await this.redis.hIncrBy(key, "activeViewers", -1);
      await this.redis.expire(key, TTL_SECONDS);
    }
  }

  /**
   * Records a distinct joined participant. Display-device sockets
   * (`display:{sessionId}`) are not audience members and are excluded.
   */
  async participantJoined(sessionId: string, participantId: string): Promise<void> {
    if (participantId.startsWith("display:")) return;
    const key = participantsKey(sessionId);
    await this.redis.sAdd(key, participantId);
    await this.redis.expire(key, TTL_SECONDS);
  }

  async addReaction(sessionId: string): Promise<void> {
    const key = presenceKey(sessionId);
    await this.redis.hIncrBy(key, "reactionsCount", 1);
    await this.redis.expire(key, TTL_SECONDS);
  }

  async addQuestion(sessionId: string, question: Record<string, unknown>): Promise<void> {
    const key = questionsKey(sessionId);
    await this.redis.lPush(key, JSON.stringify(question));
    await this.redis.lTrim(key, 0, 199);
    await this.redis.expire(key, TTL_SECONDS);
    await this.redis.hIncrBy(presenceKey(sessionId), "questionsCount", 1);
  }

  async setHandRaised(
    sessionId: string,
    participantId: string,
    raised: boolean,
  ): Promise<void> {
    const key = handsKey(sessionId);
    if (raised) {
      await this.redis.sAdd(key, participantId);
    } else {
      await this.redis.sRem(key, participantId);
    }
    await this.redis.expire(key, TTL_SECONDS);
  }

  async getPresence(sessionId: string): Promise<PresenceCounts> {
    const [hash, joinedCount, raisedHandsCount] = await Promise.all([
      this.hash(presenceKey(sessionId)),
      this.redis.sCard(participantsKey(sessionId)),
      this.redis.sCard(handsKey(sessionId)),
    ]);
    const num = (value: string | undefined) => Number(value ?? 0) || 0;

    return {
      activeViewers: num(hash.activeViewers),
      joinedCount: Number(joinedCount),
      peakViewers: Math.max(num(hash.peakViewers), num(hash.activeViewers)),
      raisedHandsCount: Number(raisedHandsCount),
      questionsCount: num(hash.questionsCount),
      reactionsCount: num(hash.reactionsCount),
    };
  }
}

export interface PresenceCounts {
  activeViewers: number;
  joinedCount: number;
  peakViewers: number;
  raisedHandsCount: number;
  questionsCount: number;
  reactionsCount: number;
}

const presenceKey = (sessionId: string): string =>
  `fanout:session:${sessionId}:presence`;

const participantsKey = (sessionId: string): string =>
  `fanout:session:${sessionId}:participants`;

const handsKey = (sessionId: string): string =>
  `fanout:session:${sessionId}:hands`;

const questionsKey = (sessionId: string): string =>
  `fanout:session:${sessionId}:questions`;
