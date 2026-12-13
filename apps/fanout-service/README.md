# fanout-service

Delivers live captions, sign-language avatar poses, session control state and
audience interactions over WebSocket.

```
ai-services -> ai.transcript.segment (Kafka) -> fanout-service -> socket.io -> clients
session-service -> session.updated / session.participant.updated (Kafka) -------^
presenter/display sockets -> pose, captions, control relays -------------------^
```

It holds no database. Participant state lives in Redis, and socket.io runs over
Redis streams so several instances behave as one.

## Client protocol

### 1. Join the session first

`POST /sessions/join` on session-service returns the participant, including a
`participantToken`. That token is the credential for this connection: it names
one participant in one session. There is no "join a session" message on the
socket, so a client cannot listen to a session it was not admitted to.

### 2. Connect

```js
import { io } from "socket.io-client";

const socket = io("http://localhost:3004", {
  transports: ["websocket"],
  auth: { token: participantToken },
});
```

A connection with no token, an expired or wrongly-signed one, or a token for a
session that has ended is refused with `connect_error`.

Presenter sockets (studio, control-room, public display) may instead present:

- a **display token** from `POST /sessions/{id}/display-token` on
  session-service — a participant token scoped to that one session; or
- a **presenter account token** (identity-service JWT with a
  `presenter`/`admin` role). Include `auth: { token, sessionId }` to bind the
  session immediately, or bind it with the first `subscribe` message. Audience
  account tokens are refused on this socket.

### 3. Channels and the envelope protocol

Every session-scoped stream is a channel `session:{sessionId}:{kind}`:

| Kind | Carries |
|---|---|
| `captions` | `caption:chunk` envelopes (and the legacy flat `transcript.segment`) |
| `pose` | `pose:frame` avatar keypoints at ~30fps |
| `control` | `broadcast:status`, `slide:changed`, `lowerThird:updated`, `display:status`, `display:command` |
| `interactions` | `qa:received`, `reaction:received`, `hand:raised` |
| `presence` | `presence:update` counters |

Participant and display sockets join `presence`/`control`/`interactions`
automatically, plus `captions`/`pose` when those accessibility features are on
for the participant. Explicit subscription is always available and is how a
presenter account socket binds its session:

```js
socket.emit("subscribe", { channel: `session:${sessionId}:control` }, (ack) => {
  // { subscribed: true, channel, sessionId, kind }
});
```

Subscribing to another session than the socket's bound session is refused in
the ack. Subscribing to `captions`/`pose` while that feature is disabled for
the participant is also refused in the ack; turning it on later (via
session-service) joins the room automatically. `unsubscribe` mirrors this.

Server-to-client messages (except the legacy caption event) use one envelope:

```json
{ "channel": "session:{sessionId}:control", "event": "broadcast:status",
  "timestamp": 1796220005000,
  "data": { "status": "live", "activeScene": "camera-full",
            "phaseState": { "phase": "live", "phaseStartedAt": 1796220005000,
                            "elapsedBaseSeconds": 0, "overlayTotalSeconds": 300,
                            "autoAdvance": true } } }
```

`presence:update` data is `{ activeViewers, joinedCount, peakViewers,
raisedHandsCount, questionsCount, reactionsCount }`, rebroadcast whenever a
socket connects/disconnects or a counter changes. `joinedCount` counts
distinct participants seen via `session.participant.updated` (display devices
excluded).

Client-to-server messages:

| Event | Who | Payload | Effect |
|---|---|---|---|
| `reaction:send` | audience | `{ sessionId, emoji, timestamp? }` | counted; `reaction:received` to interactions room (except sender) |
| `qa:submit` | audience | `{ sessionId, text, authorName? }` | stored (last 200/session in Redis), counted; `qa:received` except sender; ack carries the stored question |
| `hand:raise` / `raise-hand` | audience | `{ sessionId, raised? }` | raised-hands set; `hand:raised` + presence |
| `pose:frame` | presenter/display only | `{ frameIndex, fps, keypoints[] }` | relayed to the pose room except sender |
| `caption:chunk` | presenter/display only | `{ text, isFinal?, language?, speakerId?, … }` | relayed as both caption events, except sender |
| `broadcast:status` | presenter/display only | `{ status, activeScene?, phaseState? }` | relayed on control |
| `display:command`, `studio:sync` | presenter/display only | `{ action?, broadcastMode?, cameraEnabled?, cameraResolution?, frameRate?, phaseState? }` | relayed as `display:command` on control |
| `display:status` | display/presenter only | `{ open, isFullscreen, location, deviceLabel, screenLabel, resolution?, externalConnected, cameraActive?, sourceType? }` (`cameraSource` accepted) | relayed on control |
| `slide:changed` | presenter/display only | `{ slideIndex, totalSlides?, slideUrl? }` | relayed on control |
| `lowerThird:updated` | presenter/display only | `{ enabled, speakerName?, speakerRole?, organization? }` | relayed on control |

The same control state also arrives authoritatively from Kafka:
session-service publishes `session.updated` (status, phase state, slide,
lower-third, display status) on lifecycle changes, slide/scene/lower-third
sync and display-status reports, and fanout re-emits it to the control room.
Clients should treat either path as a state replace, not an append, so a
client that both emits and receives an update converges.

### 4. Receive captions

```js
socket.on("transcript.segment", (segment) => {
  // { segmentId, sequence, text, isFinal, language?, startMs, endMs, speakerName? }
});
```

Segments arrive only while the participant has captions enabled. `segmentId` is
stable across interim and final versions of the same utterance, so replace a
segment you already hold rather than appending it; `sequence` gives the order.

`speakerName` is the speaker's display name, present when ai-services said who
was speaking and that person gave a name. ai-services identifies a speaker by
participant id; this service attaches the name.

### 5. Turning captions on and off

Call `PATCH /sessions/participants/me` on session-service with the
`participantToken`:

```js
await fetch("http://localhost:3002/sessions/participants/me", {
  method: "PATCH",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${participantToken}`,
  },
  body: JSON.stringify({ captionsEnabled: true }),
});
```

This works for anonymous participants and applies to this session only. Delivery
starts or stops on the open socket, with no reconnection. Signed-in users who
want the change remembered for future sessions should set it through
preference-service instead, which also feeds through to the open socket.

### 6. Reconnecting

Let socket.io reconnect by itself and **do not create a new socket**. The
connection is restored with the captions missed while it was gone:

```js
socket.on("connect", () => {
  if (socket.recovered) return;      // nothing was missed
  // Gone too long: the socket is fresh. Clear the transcript you hold, or
  // fetch it from your own store, then carry on.
});
```

Recovery covers about two minutes of absence, bounded also by
`FANOUT_STREAM_MAXLEN` worth of traffic. A page reload always starts fresh, so
keep the transcript in the page if the user should still see it afterwards.

When a session ends, the server disconnects everyone and refuses further
connections for that session.

## Running it

```bash
docker compose -f docker-compose.dev.yml up -d   # Kafka and Redis
cp .env.example .env                             # general env, if not done yet
cp apps/fanout-service/.env.example apps/fanout-service/.env
# PARTICIPANT_TOKEN_SECRET comes from the general env, so it already matches
# session-service's
pnpm --filter fanout-service start:dev
```

| Check | Command |
|---|---|
| e2e (needs Kafka and Redis) | `pnpm --filter fanout-service test:e2e` |
| Load test: 50 sockets, 50 captions | `pnpm --filter fanout-service test:load` |
| Load test with a p95 gate (idle machine only) | `LOAD_MAX_P95_MS=150 pnpm --filter fanout-service test:load` |
| Health | `curl http://localhost:3004/healthz` |

## How it works

- **Filtering is room membership.** Captions go to `session:{id}:captions`, and
  only sockets whose participant enabled captions are in it. Nothing is sent to
  a client that then has to discard it.
- **Participant state is materialized in Redis** from `session.participant.updated`,
  so every instance filters the same way and a restarted instance doesn't forget
  live sessions. A change moves that participant's sockets between rooms, on
  whichever instance holds them.
- **One Kafka consumer group across all instances.** Each caption is consumed
  once; the Redis adapter delivers the broadcast to sockets everywhere.
- **Reconnection** uses socket.io connection state recovery, which needs the
  Redis *streams* adapter; the classic Redis adapter does not support it.
- **Speaker names are attached here.** `ai.transcript.segment` carries a
  participant id, because display names live in session-service and never reach
  ai-services. The name comes from `session.participant.updated`, which is
  already in Redis for filtering.

The load test gates on full delivery and p50, and prints p95 without enforcing
it: on a developer machine the tail measures host contention rather than this
service (measured p50 held at ~30ms while p95 ranged from 75ms to 900ms, and
was just as wide with 10 sockets as with 50). Enforce p95 on a quiet runner
with `LOAD_MAX_P95_MS`.

## Limits

- Recovery covers ~2 minutes, and no more than `FANOUT_STREAM_MAXLEN` entries of
  broadcast history shared across all sessions. Beyond that a client reconnects
  fresh and those captions are lost.
- Delivery is at-most-once: there is no replay for a client that was never
  connected.
- Pose frames are relayed from presenter/display sockets; there is no Kafka
  pose contract yet, so an ai-services pose pipeline would publish through a
  socket (or a future `ai.pose.frame` topic consumed like captions).
- Presence counters are operational counts kept in Redis (active sockets,
  distinct joined participants, cumulative reactions/questions), not a
  billing roster: session-service owns the authoritative participant list.
- The `ai.transcript.segment` schema in `libs/kafka-contracts` is the backend's
  proposal until ai-services confirms it.
