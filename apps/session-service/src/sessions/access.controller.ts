import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "@inclusaai/shared-auth";
import { Request, Response } from "express";
import { AccessService } from "./access.service";
import { UpdateAccessDto } from "./dto/access.dto";
import { publicBaseUrl } from "./public-url";

@ApiTags("Audience Access")
@Controller()
export class AccessController {
  constructor(private readonly access: AccessService) {}

  @Get("sessions/code/:joinCode")
  @ApiOperation({
    summary: "Public session preview for /join/{code} (no account needed)",
  })
  async preview(@Param("joinCode") joinCode: string) {
    return this.access.publicPreview(joinCode);
  }

  @Get("sessions/:id/access")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Join code, join link, QR and access rules" })
  async getAccess(@Param("id") id: string, @Req() req: Request) {
    return this.access.getAccess(
      (req.user as any).userId,
      id,
      publicBaseUrl(req),
    );
  }

  @Patch("sessions/:id/access")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "Update audience access rules" })
  async updateAccess(
    @Param("id") id: string,
    @Body() dto: UpdateAccessDto,
    @Req() req: Request,
  ) {
    return this.access.updateAccess(
      (req.user as any).userId,
      id,
      dto,
      publicBaseUrl(req),
    );
  }

  @Post("sessions/:id/access/regenerate")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: "Rotate the join code, link and QR (invalidates the old ones)",
  })
  async regenerate(@Param("id") id: string, @Req() req: Request) {
    return this.access.regenerate(
      (req.user as any).userId,
      id,
      publicBaseUrl(req),
    );
  }

  @Get("sessions/:id/access/qr")
  @ApiOperation({
    summary: "Download the session QR code as PNG, SVG or PDF",
  })
  async qr(
    @Param("id") id: string,
    @Query("format") format: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const qr = await this.access.qrForSession(id, format);

    res.setHeader("Content-Type", qr.contentType);
    res.setHeader(
      "Content-Disposition",
      `inline; filename="session-${id}-qr.${qr.extension}"`,
    );

    return typeof qr.body === "string" ? qr.body : new StreamableFile(qr.body);
  }
}
