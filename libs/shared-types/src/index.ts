/** Account type carried in the identity-service access token. */
export type UserRole = "presenter" | "audience" | "admin";

export interface User {
  id: string;
  email: string;
  name?: string;
  role?: UserRole | string;
  title?: string;
  company?: string;
  avatarUrl?: string;
  organizationId?: string | null;
  isEmailVerified?: boolean;
  twoFactorEnabled?: boolean;
}

/** Shape of `req.user` after JwtStrategy.validate. */
export interface JwtUser {
  userId: string;
  email: string;
  role?: string;
  name?: string;
  organizationId?: string | null;
  isEmailVerified?: boolean;
  twoFactorEnabled?: boolean;
}

export * from "./participant-token";
