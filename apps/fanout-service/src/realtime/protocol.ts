/**
 * Client-facing realtime protocol (gap analysis §3).
 *
 * Channels are session-scoped and named `session:{sessionId}:{kind}`.
 * Server-to-client messages use one envelope:
 * `{ channel, event, timestamp, data }` — except the legacy
 * `transcript.segment` caption event, which stays flat for existing clients
 * and is always sent alongside its `caption:chunk` envelope twin.
 */

export type ChannelKind = "captions" | "pose" | "control" | "interactions" | "presence";

export const CHANNEL_KINDS: ChannelKind[] = [
  "captions",
  "pose",
  "control",
  "interactions",
  "presence",
];

export interface RealtimeEnvelope<T = Record<string, unknown>> {
  channel: string;
  event: string;
  timestamp: number;
  data: T;
}

export function channelFor(sessionId: string, kind: ChannelKind): string {
  return `session:${sessionId}:${kind}`;
}

export function envelope<T>(
  sessionId: string,
  kind: ChannelKind,
  event: string,
  data: T,
): RealtimeEnvelope<T> {
  return {
    channel: channelFor(sessionId, kind),
    event,
    timestamp: Date.now(),
    data,
  };
}

export interface ParsedChannel {
  sessionId: string;
  kind: ChannelKind;
}

/**
 * Parses a subscription request in either documented shape:
 * `{ channel: "session:{id}:{kind}" }`, or `{ sessionId, channel: "{kind}" }`.
 */
export function parseChannel(payload: any): ParsedChannel | null {
  if (!payload || typeof payload !== "object") return null;

  const rawChannel = typeof payload.channel === "string" ? payload.channel : "";
  const kindFromChannel = rawChannel.split(":").pop() ?? "";
  const sessionFromChannel = /^session:([^:]+):(.+)$/.exec(rawChannel)?.[1];
  const sessionId =
    sessionFromChannel ??
    (typeof payload.sessionId === "string" ? payload.sessionId : undefined);
  const kind = (sessionFromChannel ? kindFromChannel : rawChannel) as ChannelKind;

  if (!sessionId || !CHANNEL_KINDS.includes(kind)) return null;
  return { sessionId, kind };
}

export type DisplayPhase = "pre-live" | "countdown" | "live" | "break" | "closing";

export interface PhaseState {
  phase: DisplayPhase | string;
  phaseStartedAt: number | null;
  elapsedBaseSeconds: number;
  overlayTotalSeconds: number | null;
  autoAdvance: boolean;
}

export function normalizePhaseState(input: any, fallbackStatus?: string): PhaseState {
  const phaseMap: Record<string, string> = {
    pre_live: "pre-live",
    paused: "break",
    ended: "closing",
    ENDED: "closing",
  };
  const rawPhase =
    typeof input?.phase === "string" ? input.phase : fallbackStatus ?? "pre-live";

  const phaseStartedAtRaw = input?.phaseStartedAt;
  let phaseStartedAt: number | null = null;
  if (typeof phaseStartedAtRaw === "number") phaseStartedAt = phaseStartedAtRaw;
  else if (typeof phaseStartedAtRaw === "string") {
    const parsed = Date.parse(phaseStartedAtRaw);
    phaseStartedAt = Number.isNaN(parsed) ? null : parsed;
  }

  return {
    phase: phaseMap[rawPhase] ?? rawPhase,
    phaseStartedAt,
    elapsedBaseSeconds:
      typeof input?.elapsedBaseSeconds === "number" ? input.elapsedBaseSeconds : 0,
    overlayTotalSeconds:
      typeof input?.overlayTotalSeconds === "number"
        ? input.overlayTotalSeconds
        : null,
    autoAdvance: input?.autoAdvance !== false,
  };
}

export interface DisplayStatusData {
  open: boolean;
  isFullscreen: boolean;
  location: "external" | "internal" | "closed";
  deviceLabel: string;
  screenLabel: string;
  resolution?: string;
  externalConnected: boolean;
  cameraActive?: boolean;
  sourceType?: "local_webcam" | "webrtc_subscriber" | "paused";
}

/** Accepts the documented flat shape or a `{ data: {...} }` envelope body. */
export function normalizeDisplayStatus(payload: any): DisplayStatusData | null {
  const data = payload?.data && typeof payload.data === "object" ? payload.data : payload;
  if (!data || typeof data !== "object") return null;

  const location =
    data.location === "external" || data.location === "internal" || data.location === "closed"
      ? data.location
      : "internal";

  return {
    open: data.open === true,
    isFullscreen: data.isFullscreen === true,
    location,
    deviceLabel: typeof data.deviceLabel === "string" ? data.deviceLabel : "",
    screenLabel: typeof data.screenLabel === "string" ? data.screenLabel : "",
    ...(typeof data.resolution === "string" ? { resolution: data.resolution } : {}),
    externalConnected: data.externalConnected === true,
    ...(typeof data.cameraActive === "boolean"
      ? { cameraActive: data.cameraActive }
      : {}),
    ...(data.sourceType === "local_webcam" ||
    data.sourceType === "webrtc_subscriber" ||
    data.sourceType === "paused"
      ? { sourceType: data.sourceType }
      : typeof data.cameraSource === "string"
        ? { sourceType: data.cameraSource }
        : {}),
  };
}
