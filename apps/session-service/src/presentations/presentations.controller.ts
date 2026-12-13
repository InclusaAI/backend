import {
  Controller,
  Post,
  Put,
  Get,
  Body,
  UseGuards,
  Req,
  Param,
  Query,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { PresentationsService } from "./presentations.service";
import { CreatePresentationDto } from "./dto/create-presentation.dto";
import { ListPresentationsQuery } from "./dto/list-presentations.query";
import { JwtAuthGuard } from "@inclusaai/shared-auth";
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiConsumes,
} from "@nestjs/swagger";
import { Request } from "express";
import { Presentation } from "../prisma/client";
import { publicBaseUrl } from "../sessions/public-url";

const MAX_DECK_BYTES = 250 * 1024 * 1024;

@ApiTags("Presentations")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("presentations")
export class PresentationsController {
  constructor(private readonly presentationsService: PresentationsService) {}

  @Get()
  @ApiOperation({ summary: "List saved presentation decks" })
  @ApiResponse({ status: 200, description: "Paginated presentation list." })
  async list(@Query() query: ListPresentationsQuery, @Req() req: Request) {
    return this.presentationsService.list((req.user as any).userId, query);
  }

  @Get("templates")
  @ApiOperation({ summary: "Curated slide deck templates" })
  templates() {
    return this.presentationsService.templates();
  }

  @Post()
  @ApiOperation({ summary: "Create a new presentation" })
  @ApiResponse({
    status: 201,
    description: "The presentation has been successfully created.",
  })
  @ApiResponse({ status: 401, description: "Unauthorized." })
  async create(
    @Body() createPresentationDto: CreatePresentationDto,
    @Req() req: Request,
  ): Promise<Presentation> {
    const userId = (req.user as any).userId;
    return this.presentationsService.create(createPresentationDto, userId);
  }

  @Post("upload")
  @ApiOperation({ summary: "Upload a slide deck (.pptx, .ppt, .pdf)" })
  @ApiConsumes("multipart/form-data")
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: MAX_DECK_BYTES } }),
  )
  async upload(
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { name?: string; organizationId?: string; category?: string },
    @Req() req: Request,
  ) {
    return this.presentationsService.upload(
      (req.user as any).userId,
      file,
      body,
      publicBaseUrl(req),
    );
  }

  @Post("upload/presign")
  @ApiOperation({ summary: "Register a deck and get a direct upload URL" })
  async presign(
    @Body() body: { name?: string; organizationId?: string; category?: string },
    @Req() req: Request,
  ) {
    return this.presentationsService.presign(
      (req.user as any).userId,
      body,
      publicBaseUrl(req),
    );
  }

  @Put(":id/content")
  @ApiOperation({ summary: "Upload the deck file for a pre-registered deck" })
  @ApiConsumes("multipart/form-data")
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: MAX_DECK_BYTES } }),
  )
  async uploadContent(
    @Param("id") id: string,
    @UploadedFile() file: Express.Multer.File,
    @Req() req: Request,
  ) {
    return this.presentationsService.uploadContent(
      (req.user as any).userId,
      id,
      file,
      publicBaseUrl(req),
    );
  }
}
