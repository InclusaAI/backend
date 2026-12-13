import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { HttpService } from "@nestjs/axios";
import { firstValueFrom } from "rxjs";

export interface ResolvedPreferences {
  captionsEnabled: boolean;
  avatarEnabled: boolean;
}

/**
 * Reads a joining participant's durable accessibility preferences from
 * preference-service, which owns them (ADR-0003: no cross-service DB reads).
 *
 * The joiner's own account token is forwarded. With a session id it asks for
 * the effective per-session preference (session defaults < global profile <
 * session override, resolved preference-side); without one it asks for the
 * global profile. Both preference-service response shapes are understood:
 * the flat account shape and the legacy `{ status, data }` envelope.
 */
@Injectable()
export class PreferenceClientService {
  private readonly logger = new Logger(PreferenceClientService.name);

  /** Applied when the participant is anonymous or the lookup fails. */
  static readonly DEFAULTS: ResolvedPreferences = {
    captionsEnabled: false,
    avatarEnabled: true,
  };

  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  /**
   * `PREFERENCE_SERVICE_URL` is the local setting. Platforms that give each
   * service a deploy-time private-network hostname cannot know it in advance,
   * so they inject `PREFERENCE_SERVICE_HOST` instead (Render: something like
   * `preference-service-abc1:10000`). Either form works with or without a
   * scheme; localhost is the last resort so development keeps working.
   */
  private preferenceBaseUrl(): string {
    const url = this.config.get<string>("PREFERENCE_SERVICE_URL");
    if (url) return url;

    const host = this.config.get<string>("PREFERENCE_SERVICE_HOST");
    if (host) {
      return host.startsWith("http://") || host.startsWith("https://")
        ? host
        : `http://${host}`;
    }

    return "http://localhost:3003";
  }

  async resolveFor(
    bearerToken?: string,
    sessionId?: string,
  ): Promise<ResolvedPreferences> {
    if (!bearerToken) {
      return PreferenceClientService.DEFAULTS;
    }

    const baseUrl = this.preferenceBaseUrl();
    const paths = sessionId
      ? [`/preferences/sessions/${sessionId}`, "/preferences"]
      : ["/preferences"];

    for (const path of paths) {
      try {
        const response = await firstValueFrom(
          this.http.get<any>(`${baseUrl}${path}`, {
            headers: { Authorization: `Bearer ${bearerToken}` },
            timeout: 3000,
          }),
        );

        const resolved = this.parse(response.data);
        if (resolved) return resolved;
      } catch (error) {
        this.logger.warn(
          `Could not resolve preferences via ${path}, trying next/defaults: ${
            (error as Error).message
          }`,
        );
      }
    }

    return PreferenceClientService.DEFAULTS;
  }

  private parse(body: any): ResolvedPreferences | null {
    if (!body || typeof body !== "object") return null;
    const data = body.data ?? body;
    if (!data || typeof data !== "object") return null;

    const channels: string[] = Array.isArray(data.channels)
      ? data.channels.map((channel: string) => String(channel).toLowerCase())
      : [];

    if (
      typeof data.captionsEnabled !== "boolean" &&
      typeof data.avatarEnabled !== "boolean" &&
      channels.length === 0 &&
      !data.userId &&
      !data.sessionId &&
      data.scope === undefined
    ) {
      return null;
    }

    return {
      captionsEnabled:
        typeof data.captionsEnabled === "boolean"
          ? data.captionsEnabled
          : channels.includes("captions"),
      avatarEnabled:
        typeof data.avatarEnabled === "boolean"
          ? data.avatarEnabled
          : channels.includes("avatar"),
    };
  }
}
