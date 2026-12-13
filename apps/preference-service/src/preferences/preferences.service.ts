import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { ClientProxy } from "@nestjs/microservices";
import { lastValueFrom } from "rxjs";
import { PrismaService } from "../prisma/prisma.service";
import {
  AccessibilityChannel,
  CreatePreferenceDto,
} from "./dto/create-preference.dto";
import { UpdatePreferencesDto } from "./dto/update-preferences.dto";
import { SessionPreferenceDto } from "./dto/session-preference.dto";
import {
  ACCESSIBILITY_PREFERENCE_UPDATED_EVENT,
  AccessibilityPreferenceUpdatedPayload,
} from "@inclusaai/kafka-contracts";

const CANONICAL_CHANNEL_ORDER: AccessibilityChannel[] = [
  AccessibilityChannel.CAPTIONS,
  AccessibilityChannel.AVATAR,
  AccessibilityChannel.GESTURES,
  AccessibilityChannel.TRANSLATION,
  AccessibilityChannel.TTS,
];

export interface StoredPreference {
  channels: string[];
  captionLanguage?: string | null;
  translationTargetLanguage?: string | null;
  signLanguage?: string | null;
  customProfile?: any;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface PreferenceCaller {
  authType: "participant" | "account";
  participantId?: string;
  sessionId?: string;
  userId?: string;
  role?: string;
}

/** Shallow per-section merge; undefined values in the override never erase. */
export function mergeCustomProfiles(
  base: Record<string, any> | null | undefined,
  override: Record<string, any> | null | undefined,
): Record<string, any> | null {
  if (!base && !override) return null;
  if (!override) return base ?? null;
  if (!base) return pruneUndefined(override);

  const merged: Record<string, any> = { ...base };
  for (const [section, value] of Object.entries(override)) {
    if (value === undefined) continue;
    if (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      merged[section] !== null &&
      typeof merged[section] === "object"
    ) {
      const sectionMerged: Record<string, any> = { ...(merged[section] as Record<string, any>) };
      for (const [key, entry] of Object.entries(value as Record<string, any>)) {
        if (entry !== undefined) sectionMerged[key] = entry;
      }
      merged[section] = pruneUndefined(sectionMerged);
    } else {
      merged[section] = value;
    }
  }
  return pruneUndefined(merged);
}

function pruneUndefined(value: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = { ...value };
  for (const [key, entry] of Object.entries(result)) {
    if (entry === undefined) {
      delete result[key];
    } else if (entry !== null && typeof entry === "object" && !Array.isArray(entry)) {
      result[key] = pruneUndefined(entry);
    }
  }
  return result;
}

/**
 * Channels for a write: explicit channels (or the existing row's on a partial
 * update) unioned with what `customProfile` implies, then the boolean toggles
 * applied last so `captionsEnabled: false` always wins.
 */
export function deriveChannels(
  dto: CreatePreferenceDto | UpdatePreferencesDto,
  existing?: StoredPreference | null,
  seedDefaultAvatarChannel = false,
): AccessibilityChannel[] {
  const wanted = new Set<string>();

  const base =
    dto.channels ?? existing?.channels.map((channel) => channel.toLowerCase());
  for (const channel of base ?? []) wanted.add(channel);

  const profile: any = dto.customProfile;
  if (profile?.captionStyling) wanted.add("captions");
  if (profile?.avatarStyling) wanted.add("avatar");
  if (
    profile?.translationConfig?.enabled ||
    (profile?.translationConfig?.targetLanguages?.length ?? 0) > 0 ||
    dto.translationTargetLanguage
  ) {
    wanted.add("translation");
  }

  if (dto.captionsEnabled === true) wanted.add("captions");
  if (dto.captionsEnabled === false) wanted.delete("captions");
  if (dto.avatarEnabled === true) wanted.add("avatar");
  if (dto.avatarEnabled === false) wanted.delete("avatar");

  // A first-time partial update that says nothing about the avatar keeps the
  // historical default (avatar on, as in the no-row defaults) instead of
  // turning it off as a side effect of toggling something else.
  if (
    seedDefaultAvatarChannel &&
    !existing &&
    dto.channels === undefined &&
    dto.avatarEnabled === undefined &&
    !profile?.avatarStyling
  ) {
    wanted.add("avatar");
  }

  return CANONICAL_CHANNEL_ORDER.filter((channel) => wanted.has(channel));
}

/** Field resolution for one write against the row it replaces. */
export function resolvePreferenceFields(
  dto: CreatePreferenceDto | UpdatePreferencesDto,
  existing?: StoredPreference | null,
  seedDefaultAvatarChannel = false,
) {
  const profile: any = dto.customProfile;
  return {
    channels: deriveChannels(dto, existing, seedDefaultAvatarChannel),
    captionLanguage: dto.captionLanguage ?? existing?.captionLanguage ?? null,
    translationTargetLanguage:
      dto.translationTargetLanguage ??
      profile?.translationConfig?.targetLanguages?.[0] ??
      existing?.translationTargetLanguage ??
      null,
    signLanguage:
      dto.signLanguage ??
      (profile?.avatarStyling?.signLanguage
        ? String(profile.avatarStyling.signLanguage).toUpperCase()
        : undefined) ??
      existing?.signLanguage ??
      "ASL",
    customProfile: mergeCustomProfiles(existing?.customProfile ?? null, profile ?? null),
  };
}

/** Effective preference across defaults -> global -> session override. */
export function mergeStoredPreferences(
  rowsLowToHigh: (StoredPreference | null | undefined)[],
) {
  const rows = rowsLowToHigh.filter(Boolean) as StoredPreference[];
  const pick = <K extends keyof StoredPreference>(key: K) => {
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i][key] !== undefined && rows[i][key] !== null) return rows[i][key];
    }
    return undefined;
  };

  const channelsRow = [...rows]
    .reverse()
    .find((row) => Array.isArray(row.channels));
  return {
    channels: (channelsRow?.channels ?? []).map((channel) =>
      channel.toLowerCase(),
    ) as AccessibilityChannel[],
    captionLanguage: pick("captionLanguage") ?? null,
    translationTargetLanguage: pick("translationTargetLanguage") ?? null,
    signLanguage: rows.length ? (pick("signLanguage") ?? "ASL") : "ASL",
    customProfile: rows.reduce<Record<string, any> | null>(
      (merged, row) => mergeCustomProfiles(merged, row.customProfile ?? null),
      null,
    ),
  };
}

@Injectable()
export class PreferencesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PreferencesService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject("KAFKA_SERVICE") private readonly kafkaClient: ClientProxy,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.kafkaClient.connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.kafkaClient.close();
  }

  // ---------------------------------------------------------------------------
  // Session-scoped rows (participant token) — the historical contract
  // ---------------------------------------------------------------------------

  /**
   * Create or update this participant's preferences for this session and tell
   * ai-services about the new state. Ids come from the verified participant
   * token, so a caller can only ever write their own record.
   */
  async upsertPreference(
    sessionId: string,
    participantId: string,
    dto: CreatePreferenceDto,
    partial = false,
  ) {
    const existing = await this.prisma.accessibilityPreference.findUnique({
      where: { sessionId_participantId: { sessionId, participantId } },
    });
    const fields = resolvePreferenceFields(dto, existing, partial);

    const preference = await this.prisma.accessibilityPreference.upsert({
      where: { sessionId_participantId: { sessionId, participantId } },
      create: {
        sessionId,
        participantId,
        ...this.toPrismaFields(fields),
      },
      update: this.toPrismaFields(fields),
    });

    this.publish(sessionId, participantId, fields, preference.updatedAt);

    return { status: "success", data: this.toResponse(preference) };
  }

  /** Partial update of this participant's session row (PATCH semantics). */
  async patchPreference(
    sessionId: string,
    participantId: string,
    dto: UpdatePreferencesDto,
  ) {
    return this.upsertPreference(sessionId, participantId, dto, true);
  }

  /**
   * This participant's effective preference in this session:
   * session defaults < account global profile (via the token's uid) <
   * session-scoped override, or the defaults when nothing is stored.
   */
  async getPreference(sessionId: string, participantId: string, accountUserId?: string | null) {
    const [sessionRow, globalRow, defaultsRow] = await Promise.all([
      this.prisma.accessibilityPreference.findUnique({
        where: { sessionId_participantId: { sessionId, participantId } },
      }),
      accountUserId
        ? (this.prisma as any).userPreference.findUnique({
            where: { userId: accountUserId },
          })
        : Promise.resolve(null),
      (this.prisma as any).sessionPreferenceDefault.findUnique({
        where: { sessionId },
      }),
    ]);

    if (!sessionRow && !globalRow && !defaultsRow) {
      return {
        status: "success",
        data: {
          sessionId,
          participantId,
          channels: [] as AccessibilityChannel[],
          captionLanguage: null,
          translationTargetLanguage: null,
          signLanguage: "ASL",
          customProfile: null,
          captionsEnabled: false,
          avatarEnabled: true,
        },
      };
    }

    const merged = mergeStoredPreferences([defaultsRow, globalRow, sessionRow]);
    return {
      status: "success",
      data: {
        sessionId,
        participantId,
        ...merged,
        captionsEnabled: merged.channels.includes(AccessibilityChannel.CAPTIONS),
        avatarEnabled: merged.channels.includes(AccessibilityChannel.AVATAR),
        createdAt: sessionRow?.createdAt,
        updatedAt: sessionRow?.updatedAt,
      },
    };
  }

  async deletePreference(sessionId: string, participantId: string) {
    await this.prisma.accessibilityPreference.deleteMany({
      where: { sessionId, participantId },
    });

    return {
      status: "success",
      message: `Preferences deleted for participant ${participantId} in session ${sessionId}`,
    };
  }

  // ---------------------------------------------------------------------------
  // Global account profile (account token)
  // ---------------------------------------------------------------------------

  async getUserPreference(userId: string) {
    const row = await (this.prisma as any).userPreference.findUnique({
      where: { userId },
    });
    return this.toUserResponse(row, userId);
  }

  async upsertUserPreference(
    userId: string,
    dto: CreatePreferenceDto | UpdatePreferencesDto,
    options?: { partial?: boolean },
  ) {
    const existing = await (this.prisma as any).userPreference.findUnique({
      where: { userId },
    });
    const fields = resolvePreferenceFields(dto, existing, options?.partial ?? false);

    const row = await (this.prisma as any).userPreference.upsert({
      where: { userId },
      create: { userId, ...this.toPrismaFields(fields) },
      update: this.toPrismaFields(fields),
    });

    return this.toUserResponse(row, userId);
  }

  async deleteUserPreference(userId: string) {
    await (this.prisma as any).userPreference.deleteMany({ where: { userId } });
    return { userId, deleted: true };
  }

  // ---------------------------------------------------------------------------
  // Session endpoints: PUT/GET /preferences/sessions/{sessionId}
  // ---------------------------------------------------------------------------

  async putSessionPreference(sessionId: string, caller: PreferenceCaller, dto: SessionPreferenceDto) {
    if (caller.authType === "participant") {
      this.assertParticipantSession(caller, sessionId);
      return this.upsertPreference(sessionId, caller.participantId!, dto);
    }

    if (dto.scope === "defaults") {
      const existing = await (this.prisma as any).sessionPreferenceDefault.findUnique({
        where: { sessionId },
      });
      const fields = resolvePreferenceFields(dto, existing);
      const row = await (this.prisma as any).sessionPreferenceDefault.upsert({
        where: { sessionId },
        create: {
          sessionId,
          createdBy: caller.userId ?? null,
          ...this.toPrismaFields(fields),
        },
        update: this.toPrismaFields(fields),
      });
      return { sessionId, scope: "defaults" as const, ...this.toFlat(row) };
    }

    const existing = await this.prisma.accessibilityPreference.findUnique({
      where: {
        sessionId_participantId: {
          sessionId,
          participantId: caller.userId!,
        },
      },
    });
    const fields = resolvePreferenceFields(dto, existing);
    const row = await this.prisma.accessibilityPreference.upsert({
      where: {
        sessionId_participantId: {
          sessionId,
          participantId: caller.userId!,
        },
      },
      create: {
        sessionId,
        participantId: caller.userId!,
        ...this.toPrismaFields(fields),
      },
      update: this.toPrismaFields(fields),
    });

    // No Kafka event: ai-services keys this event by SessionParticipant id,
    // and an account-token override row is keyed by identity user id. The
    // participant learns the effective preference from GET, and writes made
    // with a participant token still publish.
    return {
      sessionId,
      userId: caller.userId,
      scope: "participant" as const,
      ...this.toFlat(row),
    };
  }

  async getSessionPreference(sessionId: string, caller: PreferenceCaller) {
    if (caller.authType === "participant") {
      this.assertParticipantSession(caller, sessionId);
      return this.getPreference(sessionId, caller.participantId!, caller.userId);
    }

    const [overrideRow, globalRow, defaultsRow] = await Promise.all([
      this.prisma.accessibilityPreference.findUnique({
        where: {
          sessionId_participantId: {
            sessionId,
            participantId: caller.userId!,
          },
        },
      }),
      (this.prisma as any).userPreference.findUnique({
        where: { userId: caller.userId },
      }),
      (this.prisma as any).sessionPreferenceDefault.findUnique({
        where: { sessionId },
      }),
    ]);

    const merged = mergeStoredPreferences([defaultsRow, globalRow, overrideRow]);
    const scope = overrideRow
      ? ("participant" as const)
      : globalRow
        ? ("global" as const)
        : defaultsRow
          ? ("defaults" as const)
          : ("none" as const);

    return {
      sessionId,
      userId: caller.userId,
      scope,
      ...merged,
      captionsEnabled: merged.channels.includes(AccessibilityChannel.CAPTIONS),
      avatarEnabled: overrideRow || globalRow || defaultsRow
        ? merged.channels.includes(AccessibilityChannel.AVATAR)
        : true,
    };
  }

  // ---------------------------------------------------------------------------
  // Aggregate audience metrics for the presenter (gap §3.3)
  // ---------------------------------------------------------------------------

  async summary(sessionId: string, caller: PreferenceCaller) {
    if (caller.authType === "participant") {
      this.assertParticipantSession(caller, sessionId);
    } else if (
      caller.role &&
      !["presenter", "admin"].includes(caller.role.toLowerCase())
    ) {
      throw new ForbiddenException(
        "Audience summaries are available to the presenter.",
      );
    }

    const rows: any[] = await this.prisma.accessibilityPreference.findMany({
      where: { sessionId },
    });

    const features = {
      captions: 0,
      avatar: 0,
      translation: 0,
      highContrast: 0,
    };
    const languages: Record<string, number> = {};
    const complexity = { standard: 0, simplified: 0 };
    const bump = (key: string) => {
      languages[key] = (languages[key] ?? 0) + 1;
    };
    const signCode = (value: string) => {
      const lower = value.toLowerCase();
      if (lower === "asl") return "ase";
      return lower;
    };

    for (const row of rows) {
      const channels: string[] = (row.channels ?? []).map((c: string) =>
        c.toLowerCase(),
      );
      if (channels.includes("captions")) features.captions++;
      if (channels.includes("avatar")) features.avatar++;
      if (channels.includes("translation")) features.translation++;

      const profile: any = row.customProfile ?? {};
      const reading = profile.readingAndVisualAssistance ?? {};
      if (reading.highContrast === true) features.highContrast++;

      if (row.captionLanguage) bump(row.captionLanguage.toLowerCase());
      if (channels.includes("avatar") && row.signLanguage) {
        bump(signCode(row.signLanguage));
      }
      if (channels.includes("translation") && row.translationTargetLanguage) {
        bump(row.translationTargetLanguage.toLowerCase());
      }

      if (reading.simplifiedCaptions === true) complexity.simplified++;
      else complexity.standard++;
    }

    return {
      totalParticipants: rows.length,
      features,
      languages,
      complexity,
    };
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private assertParticipantSession(caller: PreferenceCaller, sessionId: string) {
    if (caller.sessionId !== sessionId) {
      throw new ForbiddenException(
        "This token belongs to a different session.",
      );
    }
  }

  private toPrismaFields(fields: ReturnType<typeof resolvePreferenceFields>) {
    return {
      channels: fields.channels.map((channel) =>
        channel.toUpperCase(),
      ) as unknown as any,
      captionLanguage: fields.captionLanguage,
      translationTargetLanguage: fields.translationTargetLanguage,
      signLanguage: fields.signLanguage,
      customProfile: (fields.customProfile ?? undefined) as any,
    };
  }

  private toFlat(row: any) {
    const channels = ((row?.channels ?? []) as string[]).map((channel) =>
      channel.toLowerCase(),
    ) as AccessibilityChannel[];
    return {
      channels,
      captionLanguage: row?.captionLanguage ?? null,
      translationTargetLanguage: row?.translationTargetLanguage ?? null,
      signLanguage: row?.signLanguage ?? "ASL",
      customProfile: row?.customProfile ?? null,
      captionsEnabled: channels.includes(AccessibilityChannel.CAPTIONS),
      avatarEnabled: channels.includes(AccessibilityChannel.AVATAR),
    };
  }

  private toUserResponse(row: any, userId: string) {
    if (!row) {
      return {
        userId,
        channels: [] as AccessibilityChannel[],
        captionLanguage: null,
        translationTargetLanguage: null,
        signLanguage: "ASL",
        customProfile: null,
        captionsEnabled: false,
        avatarEnabled: true,
      };
    }
    return { userId, ...this.toFlat(row), createdAt: row.createdAt, updatedAt: row.updatedAt };
  }

  private toResponse(preference: any) {
    return {
      sessionId: preference.sessionId,
      participantId: preference.participantId,
      ...this.toFlat(preference),
      createdAt: preference.createdAt,
      updatedAt: preference.updatedAt,
    };
  }

  /**
   * Publishes a preference change without making the caller wait for Kafka,
   * while keeping the send tracked so a failure is logged rather than lost.
   *
   * Keyed by participant so one participant's updates stay on one partition,
   * and therefore in order.
   */
  private publish(
    sessionId: string,
    participantId: string,
    fields: ReturnType<typeof resolvePreferenceFields>,
    preferenceUpdatedAt?: Date,
  ): void {
    const payload: AccessibilityPreferenceUpdatedPayload = {
      session_id: sessionId,
      participant_id: participantId,
      channels: fields.channels,
      caption_language: fields.captionLanguage ?? null,
      translation_target_language: fields.translationTargetLanguage ?? null,
      sign_language: fields.signLanguage,
      updated_at_ms: (preferenceUpdatedAt ?? new Date()).getTime(),
    };

    this.logger.log(
      `Preference updated: session=${sessionId} participant=${participantId} channels=[${fields.channels}]`,
    );

    const sent: Promise<unknown> = lastValueFrom(
      this.kafkaClient.emit(ACCESSIBILITY_PREFERENCE_UPDATED_EVENT, {
        key: participantId,
        value: payload,
      }),
      { defaultValue: undefined },
    ).catch((error: Error) =>
      this.logger.error(
        `Failed to publish ${ACCESSIBILITY_PREFERENCE_UPDATED_EVENT}`,
        error?.stack,
      ),
    );
    void sent;
  }
}
