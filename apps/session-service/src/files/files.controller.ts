import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Res,
  StreamableFile,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Response } from "express";
import { existsSync } from "fs";
import { extname } from "path";
import { FileStorageService } from "../sessions/file-storage.service";

const CONTENT_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".pdf": "application/pdf",
  ".pptx":
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".ppt": "application/vnd.ms-powerpoint",
};

/** Serves files written by FileStorageService. */
@ApiTags("Files")
@Controller("files")
export class FilesController {
  constructor(private readonly files: FileStorageService) {}

  @Get(":fileName")
  @ApiOperation({
    summary: "Read an uploaded file (cover images, media, decks)",
  })
  get(
    @Param("fileName") fileName: string,
    @Res({ passthrough: true }) res: Response,
  ): StreamableFile {
    const path = this.files.resolve(fileName);
    if (!path || !existsSync(path)) {
      throw new NotFoundException("File not found.");
    }

    res.setHeader(
      "Content-Type",
      CONTENT_TYPES[extname(fileName).toLowerCase()] ??
        "application/octet-stream",
    );
    res.setHeader("Cache-Control", "public, max-age=86400");

    return new StreamableFile(this.files.stream(fileName)!);
  }
}
