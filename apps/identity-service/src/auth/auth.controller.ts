import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AuthService } from "./auth.service";
import { SignUpDto } from "./dto/signup.dto";
import { LoginDto } from "./dto/login.dto";
import {
  ForgotPasswordDto,
  GoogleStartQuery,
  LogoutDto,
  RefreshDto,
  ResendVerificationDto,
  ResetPasswordDto,
  TwoFactorDisableDto,
  TwoFactorLoginDto,
  TwoFactorVerifyDto,
  UpdateMeDto,
  VerifyEmailDto,
} from "./dto/recovery.dto";
import { JwtAuthGuard } from "@inclusaai/shared-auth";
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiQuery,
} from "@nestjs/swagger";
import { Request, Response } from "express";

const REFRESH_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

@ApiTags("Authentication")
@Controller("auth")
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly config: ConfigService,
  ) {}

  private cookieValue(req: Request, name: string): string | undefined {
    // Express does not parse cookies without cookie-parser; the raw header
    // is enough for the single refreshToken cookie this service reads.
    const header = req.headers.cookie;
    if (!header) return undefined;
    for (const part of header.split(";")) {
      const [key, ...rest] = part.trim().split("=");
      if (key === name) return decodeURIComponent(rest.join("="));
    }
    return undefined;
  }

  private setRefreshCookie(res: Response, refreshToken: string): void {
    res.cookie("refreshToken", refreshToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/auth",
      maxAge: REFRESH_COOKIE_MAX_AGE_MS,
    });
  }

  private frontendBase(): string {
    return (
      this.config.get<string>("FRONTEND_URL") ?? "http://localhost:3000"
    ).replace(/\/+$/, "");
  }

  private googleRedirectUri(req: Request): string {
    return (
      this.config.get<string>("GOOGLE_REDIRECT_URI") ??
      `${req.protocol}://${req.get("host")}/auth/google/callback`
    );
  }

  @Post("signup")
  @ApiOperation({ summary: "Register a new user" })
  @ApiResponse({ status: 201, description: "User registered successfully." })
  @ApiResponse({
    status: 409,
    description: "User with this email already exists.",
  })
  async signUp(
    @Body() signUpDto: SignUpDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens: any = await this.authService.signUp(signUpDto);
    if (tokens?.refreshToken) this.setRefreshCookie(res, tokens.refreshToken);
    return tokens;
  }

  @Post("login")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Log in a user" })
  @ApiResponse({ status: 200, description: "User logged in successfully." })
  @ApiResponse({ status: 401, description: "Invalid credentials." })
  async login(
    @Body() loginDto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result: any = await this.authService.login(loginDto);
    if (result?.refreshToken) this.setRefreshCookie(res, result.refreshToken);
    return result;
  }

  @Post("refresh")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Rotate a refresh token for a new token pair" })
  async refresh(
    @Body() dto: RefreshDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const presented = dto?.refreshToken ?? this.cookieValue(req, "refreshToken");
    const tokens: any = await this.authService.refresh(presented);
    this.setRefreshCookie(res, tokens.refreshToken);
    return tokens;
  }

  @Post("logout")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Revoke the presented refresh token" })
  async logout(
    @Body() dto: LogoutDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const presented = dto?.refreshToken ?? this.cookieValue(req, "refreshToken");
    const result = await this.authService.logout(presented);
    res.clearCookie("refreshToken", { path: "/auth" });
    return result;
  }

  @Get("me")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Authenticated user profile and workspace context" })
  async me(@Req() req: Request) {
    return this.authService.getMe((req.user as any).userId);
  }

  @Patch("me")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Update profile fields" })
  async updateMe(@Body() dto: UpdateMeDto, @Req() req: Request) {
    return this.authService.updateMe((req.user as any).userId, dto);
  }

  @Post("forgot-password")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Email a password-reset link" })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @Post("reset-password")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Set a new password from a reset token" })
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @Post("verify-email")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Verify an email with its 6-digit code" })
  async verifyEmail(
    @Body() dto: VerifyEmailDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens: any = await this.authService.verifyEmail(dto);
    if (tokens?.refreshToken) this.setRefreshCookie(res, tokens.refreshToken);
    return tokens;
  }

  @Post("resend-verification")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Send a new verification code" })
  async resendVerification(@Body() dto: ResendVerificationDto) {
    return this.authService.resendVerification(dto.email);
  }

  // --- Two-factor authentication ---------------------------------------------

  @Post("2fa/setup")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Start TOTP setup: secret, otpauth URL and QR data URL" })
  async setupTwoFactor(@Req() req: Request) {
    return this.authService.setupTwoFactor((req.user as any).userId);
  }

  @Post("2fa/verify")
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Confirm TOTP setup with a 6-digit code" })
  async verifyTwoFactor(@Body() dto: TwoFactorVerifyDto, @Req() req: Request) {
    return this.authService.verifyTwoFactor((req.user as any).userId, dto);
  }

  @Post("2fa/disable")
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Disable TOTP (current password confirmation)" })
  async disableTwoFactor(
    @Body() dto: TwoFactorDisableDto,
    @Req() req: Request,
  ) {
    return this.authService.disableTwoFactor((req.user as any).userId, dto);
  }

  @Post("2fa/login")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Complete a login that requires two-factor authentication" })
  async twoFactorLogin(
    @Body() dto: TwoFactorLoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens: any = await this.authService.completeTwoFactorLogin(dto);
    if (tokens?.refreshToken) this.setRefreshCookie(res, tokens.refreshToken);
    return tokens;
  }

  // --- Google OAuth 2.0 ---------------------------------------------------------

  @Get("google")
  @ApiOperation({ summary: "Redirect to Google's consent screen" })
  google(@Query() query: GoogleStartQuery, @Req() req: Request, @Res() res: Response) {
    res.redirect(
      this.authService.googleLoginUrl(query.role, this.googleRedirectUri(req)),
    );
  }

  @Get("google/callback")
  @ApiOperation({
    summary:
      "Google callback: provisions/links the account, then redirects to the frontend (or returns JSON with ?format=json)",
  })
  @ApiQuery({ name: "code", required: false })
  @ApiQuery({ name: "state", required: false })
  @ApiQuery({ name: "format", required: false })
  async googleCallback(
    @Query("code") code: string,
    @Query("state") state: string,
    @Query("format") format: string,
    @Query("error") error: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const wantsJson = format === "json";
    const frontendCallback = `${this.frontendBase()}/auth/callback`;

    if (error || !code) {
      if (wantsJson) {
        throw new UnauthorizedException("Google sign-in failed.");
      }
      return res.redirect(`${frontendCallback}?error=google_failed`);
    }

    try {
      const tokens: any = await this.authService.completeGoogleLogin(
        code,
        state,
        this.googleRedirectUri(req),
      );
      this.setRefreshCookie(res, tokens.refreshToken);

      if (wantsJson) {
        return res.status(HttpStatus.OK).json(tokens);
      }

      const params = new URLSearchParams({
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      });
      return res.redirect(`${frontendCallback}?${params.toString()}`);
    } catch (exception) {
      if (wantsJson) throw exception;
      return res.redirect(`${frontendCallback}?error=google_failed`);
    }
  }
}
