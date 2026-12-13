import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { HttpService } from "@nestjs/axios";
import { firstValueFrom } from "rxjs";

export interface IdentityProfile {
  name?: string;
  email?: string;
  title?: string;
  company?: string;
  avatarUrl?: string;
}

/**
 * Reads presenter profile details from identity-service when seeding the Host
 * speaker of a new draft.
 *
 * The caller's own bearer token is forwarded, exactly like
 * PreferenceClientService does, so no service-to-service trust path is
 * introduced. A failure is never fatal: the draft is still created and the
 * Host row can be completed later in the Speakers step.
 */
@Injectable()
export class IdentityClientService {
  private readonly logger = new Logger(IdentityClientService.name);

  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  private baseUrl(): string {
    const url = this.config.get<string>("IDENTITY_SERVICE_URL");
    if (url) return url;

    const host = this.config.get<string>("IDENTITY_SERVICE_HOST");
    if (host) {
      return host.startsWith("http://") || host.startsWith("https://")
        ? host
        : `http://${host}`;
    }

    return "http://localhost:3001";
  }

  async profile(bearerToken?: string): Promise<IdentityProfile | null> {
    if (!bearerToken) return null;

    try {
      const response = await firstValueFrom(
        this.http.get<IdentityProfile>(`${this.baseUrl()}/auth/me`, {
          headers: { Authorization: `Bearer ${bearerToken}` },
          timeout: 3000,
        }),
      );

      return response.data;
    } catch (error) {
      this.logger.warn(
        `Could not load presenter profile, seeding a placeholder Host: ${
          (error as Error).message
        }`,
      );
      return null;
    }
  }
}
