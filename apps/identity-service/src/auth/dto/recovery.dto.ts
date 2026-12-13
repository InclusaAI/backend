import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, MinLength } from "class-validator";

/** Body of POST /auth/forgot-password. */
export class ForgotPasswordDto {
  @ApiProperty({ example: "user@example.com" })
  @IsEmail()
  @IsNotEmpty()
  email!: string;
}

/** Body of POST /auth/reset-password. */
export class ResetPasswordDto {
  @ApiProperty({ description: "The token from the reset email link." })
  @IsString()
  @IsNotEmpty()
  token!: string;

  @ApiProperty({ example: "newPassword123!" })
  @IsString()
  @IsNotEmpty()
  @MinLength(8)
  newPassword!: string;
}

/** Body of POST /auth/verify-email. */
export class VerifyEmailDto {
  @ApiProperty({ example: "user@example.com" })
  @IsEmail()
  @IsNotEmpty()
  email!: string;

  @ApiProperty({ example: "482913", description: "The 6-digit code sent by email." })
  @IsString()
  @IsNotEmpty()
  code!: string;
}

/** Body of POST /auth/resend-verification. */
export class ResendVerificationDto {
  @ApiProperty({ example: "user@example.com" })
  @IsEmail()
  @IsNotEmpty()
  email!: string;
}

/** Body of POST /auth/refresh. The token may also arrive as an httpOnly cookie. */
export class RefreshDto {
  @ApiPropertyOptional({ description: "The refreshToken from login/signup. Falls back to the refreshToken cookie." })
  @IsOptional()
  @IsString()
  refreshToken?: string;
}

/** Body of POST /auth/logout. */
export class LogoutDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  refreshToken?: string;
}

/** Body of PATCH /auth/me. */
export class UpdateMeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  avatarUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  company?: string;
}

/** Body of POST /auth/2fa/verify. */
export class TwoFactorVerifyDto {
  @ApiProperty({ example: "123456" })
  @IsString()
  @IsNotEmpty()
  code!: string;
}

/** Body of POST /auth/2fa/disable (current-password confirmation). */
export class TwoFactorDisableDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  password!: string;
}

/** Body of POST /auth/2fa/login (completes a login that requires 2FA). */
export class TwoFactorLoginDto {
  @ApiProperty({ description: "The twoFactorToken returned by POST /auth/login." })
  @IsString()
  @IsNotEmpty()
  twoFactorToken!: string;

  @ApiProperty({ example: "123456" })
  @IsString()
  @IsNotEmpty()
  code!: string;
}

/** Query accepted on GET /auth/google (and honoured again on the callback). */
export class GoogleStartQuery {
  @ApiPropertyOptional({ enum: ["presenter", "audience"], description: "Account type for a first-time Google user." })
  @IsOptional()
  @IsIn(["presenter", "audience"])
  role?: "presenter" | "audience";
}
