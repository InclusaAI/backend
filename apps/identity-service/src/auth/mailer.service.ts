import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import * as nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";

/**
 * Delivers account emails (verification codes, password resets).
 *
 * With SMTP configured this sends real mail. Without it, development logs the
 * code/token so the onboarding flows are testable locally; in production a
 * missing SMTP configuration is a loud error and nothing is logged, rather
 * than leaking live credentials into the logs.
 */
@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);
  private transporter: Transporter | null = null;

  constructor(private readonly config: ConfigService) {}

  frontendUrl(): string {
    return (this.config.get<string>("FRONTEND_URL") ?? "http://localhost:3000").replace(/\/+$/, "");
  }

  private getTransporter(): Transporter | null {
    if (this.transporter) return this.transporter;

    const host = this.config.get<string>("SMTP_HOST");
    if (!host) return null;

    const port = Number(this.config.get<string>("SMTP_PORT", "587"));
    const user = this.config.get<string>("SMTP_USER");
    const pass = this.config.get<string>("SMTP_PASS");

    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: user ? { user, pass } : undefined,
    });
    return this.transporter;
  }

  async sendEmailVerification(email: string, code: string): Promise<boolean> {
    return this.deliver(
      email,
      "Verify your InclusaAI email",
      `Your InclusaAI verification code is ${code}. It expires in 15 minutes.`,
      `verification code for ${email}: ${code}`,
    );
  }

  async sendPasswordReset(email: string, token: string): Promise<boolean> {
    const link = `${this.frontendUrl()}/reset-password?token=${encodeURIComponent(token)}`;
    return this.deliver(
      email,
      "Reset your InclusaAI password",
      `Reset your password using this link (expires in 1 hour): ${link}`,
      `password reset link for ${email}: ${link}`,
    );
  }

  private async deliver(
    to: string,
    subject: string,
    text: string,
    devFallback: string,
  ): Promise<boolean> {
    const transporter = this.getTransporter();

    if (!transporter) {
      if (this.config.get<string>("NODE_ENV") === "production") {
        this.logger.error(
          `SMTP_HOST is not configured; email to ${to} ("${subject}") was NOT delivered.`,
        );
      } else {
        this.logger.warn(`[dev mailer] ${devFallback}`);
      }
      return false;
    }

    try {
      await transporter.sendMail({
        from: this.config.get<string>("SMTP_FROM", "InclusaAI <no-reply@inclusa.ai>"),
        to,
        subject,
        text,
      });
      return true;
    } catch (error) {
      // A mail failure must not fail signup/reset-account creation.
      this.logger.error(`Failed to send "${subject}" to ${to}`, (error as Error).stack);
      return false;
    }
  }
}
