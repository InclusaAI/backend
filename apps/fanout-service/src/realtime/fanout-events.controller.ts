import { Controller, Logger } from "@nestjs/common";
import { EventPattern, Payload } from "@nestjs/microservices";
import {
  AI_TRANSCRIPT_SEGMENT_EVENT,
  SESSION_ENDED_EVENT,
  SESSION_PARTICIPANT_UPDATED_EVENT,
  SESSION_UPDATED_EVENT,
  SessionEndedPayload,
  SessionParticipantUpdatedPayload,
  SessionUpdatedPayload,
  TranscriptSegmentPayload,
} from "@inclusaai/kafka-contracts";
import { CaptionsGateway } from "./captions.gateway";
import { ParticipantStateStore } from "./participant-state.store";

/**
 * Kafka consumers.
 *
 * `@EventPattern`, not `@MessagePattern`: these are fire-and-forget events, and
 * on the Kafka transport `@MessagePattern` implies request/reply.
 *
 * Every instance shares one consumer group, so each event is handled once; the
 * Redis adapter then delivers the broadcast to sockets on every instance.
 */
@Controller()
export class FanoutEventsController {
  private readonly logger = new Logger(FanoutEventsController.name);

  constructor(
    private readonly gateway: CaptionsGateway,
    private readonly state: ParticipantStateStore,
  ) {}

  @EventPattern(AI_TRANSCRIPT_SEGMENT_EVENT)
  async handleTranscriptSegment(
    @Payload() segment: TranscriptSegmentPayload,
  ): Promise<void> {
    if (!segment?.session_id || typeof segment.text !== "string") {
      // Translation results share this topic (the Aiven topic cap means
      // ai.translation.result cannot be created). They carry
      // `translated_text`, not `text`, and are not captions — ignore them
      // quietly instead of logging a warning for every translated segment.
      return;
    }

    // ai-services names a speaker by participant id; the display name lives in
    // session-service and reached us on session.participant.updated. Only look
    // it up when there is a speaker to name. asr-service sends `speaker_id`;
    // `speaker_participant_id` is what this repo's proposal called it, so both
    // are accepted rather than one silently dropping speaker names.
    const speakerId =
      segment.speaker_participant_id ?? segment.speaker_id ?? undefined;
    const speaker = speakerId ? await this.state.get(speakerId) : null;

    this.gateway.broadcastSegment(segment.session_id, {
      segmentId: segment.segment_id,
      ...(typeof segment.sequence === "number"
        ? { sequence: segment.sequence }
        : {}),
      text: segment.text,
      isFinal: segment.is_final,
      language: segment.language,
      startMs: segment.start_ms,
      endMs: segment.end_ms,
      ...(speakerId ? { speakerId } : {}),
      ...(speaker?.displayName ? { speakerName: speaker.displayName } : {}),
    });
  }

  @EventPattern(SESSION_PARTICIPANT_UPDATED_EVENT)
  async handleParticipantUpdated(
    @Payload() event: SessionParticipantUpdatedPayload,
  ): Promise<void> {
    if (!event?.participantId || !event.sessionId) {
      this.logger.warn("Discarded a participant event with no participant");
      return;
    }

    // apply() reports false for an event older than what we hold, which would
    // otherwise undo a newer change.
    const applied = await this.state.apply(event);
    if (!applied) {
      return;
    }

    await this.gateway.applyParticipantPreferences(
      event.sessionId,
      event.participantId,
      event.captionsEnabled,
      event.avatarEnabled,
    );
    await this.state.participantJoined(event.sessionId, event.participantId);
    await this.gateway.broadcastPresence(event.sessionId);
  }

  /**
   * Authoritative session state from session-service: lifecycle status/phase
   * timers, the active slide, lower-third and public-display telemetry.
   * session-service publishes this on every wizard autosave, lifecycle
   * transition, slide/scene/lower-third sync and display-status report, so
   * every display and audience client converges on the same state.
   */
  @EventPattern(SESSION_UPDATED_EVENT)
  async handleSessionUpdated(
    @Payload() event: SessionUpdatedPayload,
  ): Promise<void> {
    if (!event?.sessionId || typeof event.status !== "string") {
      this.logger.warn("Discarded a session.updated event with no session or status");
      return;
    }

    this.gateway.broadcastSessionStatus(event.sessionId, {
      status: event.status,
      activeScene: event.activeScene ?? null,
      phaseState: event.phaseState,
    });

    if (
      event.slide &&
      typeof event.slide === "object" &&
      typeof (event.slide as any).slideIndex === "number"
    ) {
      this.gateway.broadcastSlide(event.sessionId, event.slide as any);
    }

    if (event.lowerThird && typeof event.lowerThird === "object") {
      this.gateway.broadcastLowerThird(
        event.sessionId,
        event.lowerThird as Record<string, unknown>,
      );
    }

    if (event.displayStatus && typeof event.displayStatus === "object") {
      this.gateway.broadcastDisplayStatus(
        event.sessionId,
        event.displayStatus as Record<string, unknown>,
      );
    }

    if (event.status === "ended" || event.status === "ENDED") {
      await this.state.markSessionEnded(event.sessionId);
      await this.gateway.endSession(event.sessionId);
      this.logger.log(`Closed connections for ended session ${event.sessionId}`);
    }
  }

  @EventPattern(SESSION_ENDED_EVENT)
  async handleSessionEnded(
    @Payload() event: SessionEndedPayload,
  ): Promise<void> {
    if (!event?.sessionId) {
      return;
    }

    await this.state.markSessionEnded(event.sessionId);
    await this.gateway.endSession(event.sessionId);
    this.logger.log(`Closed connections for ended session ${event.sessionId}`);
  }
}
