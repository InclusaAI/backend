import { ParticipantStateStore } from "./participant-state.store";

jest.setTimeout(30000);

/** Minimal in-memory stand-in for the node-redis subset the store uses. */
class FakeRedis {
  hashes = new Map<string, Record<string, string>>();
  sets = new Map<string, Set<string>>();
  lists = new Map<string, string[]>();
  strings = new Map<string, string>();

  async hSet(key: string, fields: Record<string, string>) {
    const hash = this.hashes.get(key) ?? {};
    Object.assign(hash, fields);
    this.hashes.set(key, hash);
    return 1;
  }
  async hGetAll(key: string) {
    return { ...(this.hashes.get(key) ?? {}) };
  }
  async hIncrBy(key: string, field: string, delta: number) {
    const hash = this.hashes.get(key) ?? {};
    const next = Number(hash[field] ?? 0) + delta;
    hash[field] = String(next);
    this.hashes.set(key, hash);
    return next;
  }
  async expire() {
    return 1;
  }
  async set(key: string, value: string) {
    this.strings.set(key, value);
    return "OK";
  }
  async exists(key: string) {
    return this.strings.has(key) || this.hashes.has(key) ? 1 : 0;
  }
  async sAdd(key: string, ...members: string[]) {
    const set = this.sets.get(key) ?? new Set<string>();
    let added = 0;
    for (const member of members.flat()) {
      if (!set.has(member)) {
        set.add(member);
        added++;
      }
    }
    this.sets.set(key, set);
    return added;
  }
  async sRem(key: string, ...members: string[]) {
    const set = this.sets.get(key);
    if (!set) return 0;
    let removed = 0;
    for (const member of members.flat()) {
      if (set.delete(member)) removed++;
    }
    return removed;
  }
  async sCard(key: string) {
    return this.sets.get(key)?.size ?? 0;
  }
  async lPush(key: string, value: string) {
    const list = this.lists.get(key) ?? [];
    list.unshift(value);
    this.lists.set(key, list);
    return list.length;
  }
  async lTrim(key: string, start: number, stop: number) {
    const list = this.lists.get(key) ?? [];
    this.lists.set(key, list.slice(start, stop + 1));
    return "OK";
  }
}

describe("ParticipantStateStore presence", () => {
  let store: ParticipantStateStore;

  beforeEach(() => {
    store = new ParticipantStateStore(new FakeRedis() as any);
  });

  it("counts distinct joined participants, excluding display sockets", async () => {
    await store.participantJoined("s1", "p1");
    await store.participantJoined("s1", "p1");
    await store.participantJoined("s1", "p2");
    await store.participantJoined("s1", "display:s1");

    expect((await store.getPresence("s1")).joinedCount).toBe(2);
  });

  it("tracks active viewers and peak, clamped at zero", async () => {
    await store.connectionOpened("s1");
    await store.connectionOpened("s1");
    await store.connectionClosed("s1");

    let presence = await store.getPresence("s1");
    expect(presence.activeViewers).toBe(1);
    expect(presence.peakViewers).toBe(2);

    await store.connectionClosed("s1");
    await store.connectionClosed("s1");
    presence = await store.getPresence("s1");
    expect(presence.activeViewers).toBe(0);
    expect(presence.peakViewers).toBe(2);
  });

  it("counts reactions, questions and raised hands", async () => {
    await store.addReaction("s1");
    await store.addReaction("s1");
    await store.addQuestion("s1", { id: "q1", text: "Why?" });
    await store.setHandRaised("s1", "p1", true);
    await store.setHandRaised("s1", "p2", true);
    await store.setHandRaised("s1", "p1", false);

    const presence = await store.getPresence("s1");
    expect(presence.reactionsCount).toBe(2);
    expect(presence.questionsCount).toBe(1);
    expect(presence.raisedHandsCount).toBe(1);
  });

  it("still applies and reads participant settings, ignoring stale events", async () => {
    const applied = await store.apply({
      schemaVersion: 1,
      sessionId: "s1",
      participantId: "p1",
      userId: null,
      displayName: "Sam",
      captionsEnabled: true,
      avatarEnabled: false,
      updatedAt: "2026-12-13T07:00:00.000Z",
    });
    expect(applied).toBe(true);
    expect(await store.get("p1")).toEqual({
      captionsEnabled: true,
      avatarEnabled: false,
      displayName: "Sam",
    });

    const stale = await store.apply({
      schemaVersion: 1,
      sessionId: "s1",
      participantId: "p1",
      userId: null,
      displayName: "Old",
      captionsEnabled: false,
      avatarEnabled: true,
      updatedAt: "2026-12-13T06:00:00.000Z",
    });
    expect(stale).toBe(false);
    expect((await store.get("p1"))?.displayName).toBe("Sam");
  });
});
