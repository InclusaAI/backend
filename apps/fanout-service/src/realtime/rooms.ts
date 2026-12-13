/**
 * socket.io room names, which double as the client-facing channel names
 * (`session:{sessionId}:{kind}`).
 *
 * Captions are broadcast to the captions room rather than the session room, so
 * preference filtering is a property of room membership: a participant who
 * turns captions off is removed from it and simply stops receiving them. The
 * pose room works the same way for the signing avatar.
 */

import { ChannelKind, channelFor } from "./protocol";

/** Everyone in the session, whatever their settings. */
export const sessionRoom = (sessionId: string): string =>
  `session:${sessionId}`;

/** Only those receiving captions. */
export const captionsRoom = (sessionId: string): string =>
  channelFor(sessionId, "captions");

/** Only those receiving sign-language avatar pose frames. */
export const poseRoom = (sessionId: string): string =>
  channelFor(sessionId, "pose");

/** Session control: broadcast status, slides, lower-thirds, display sync. */
export const controlRoom = (sessionId: string): string =>
  channelFor(sessionId, "control");

/** Audience interactions: questions, reactions, raised hands. */
export const interactionsRoom = (sessionId: string): string =>
  channelFor(sessionId, "interactions");

/** Presence counters (see presence:update). */
export const presenceRoom = (sessionId: string): string =>
  channelFor(sessionId, "presence");

export const roomForChannel = (sessionId: string, kind: ChannelKind): string =>
  channelFor(sessionId, kind);

/**
 * One participant's sockets, possibly on several instances or devices.
 * Lets a preference change move all of them at once.
 */
export const participantRoom = (participantId: string): string =>
  `participant:${participantId}`;
