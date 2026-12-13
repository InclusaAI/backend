import { Controller, Get, Query, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "@inclusaai/shared-auth";
import { Request } from "express";
import { AuthService } from "./auth.service";

@ApiTags("Users")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class UsersController {
  constructor(private readonly authService: AuthService) {}

  @Get("users/me")
  @ApiOperation({ summary: "Authenticated user profile (alias of GET /auth/me)" })
  async me(@Req() req: Request) {
    return this.authService.getMe((req.user as any).userId);
  }

  @Get("users/search")
  @ApiOperation({
    summary: "Search users by name or email (optionally within an organization)",
  })
  async search(
    @Query("q") query = "",
    @Query("organizationId") organizationId: string,
    @Req() req: Request,
  ) {
    return this.authService.searchUsers(
      (req.user as any).userId,
      query,
      organizationId,
    );
  }
}
