import { Request } from "express";

/** Base URL of this service as the caller reached it. */
export function publicBaseUrl(req: Request): string {
  const configured = process.env.PUBLIC_API_URL?.replace(/\/+$/, "");
  if (configured) return configured;
  return `${req.protocol}://${req.get("host")}`;
}

/** Canonical audience join link encoded in the QR code. */
export function joinLinkFor(joinCode: string): string {
  const base = (
    process.env.AUDIENCE_APP_URL ?? "https://audience.inclusa.ai"
  ).replace(/\/+$/, "");
  return `${base}/join/${joinCode}`;
}

/** Absolute URL of the backend-rendered QR image. */
export function qrCodeUrlFor(
  req: Request,
  sessionId: string,
  format: "png" | "svg" = "png",
): string {
  return `${publicBaseUrl(
    req,
  )}/sessions/${sessionId}/access/qr?format=${format}`;
}
