import { Injectable, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "crypto";
import { createReadStream } from "fs";
import { mkdir, unlink, writeFile } from "fs/promises";
import { extname, join } from "path";

export interface StoredFile {
  fileName: string;
  size: number;
  contentType: string;
}

/**
 * Stores uploaded files on local disk.
 *
 * Render's free plan has ephemeral disk, so this is deliberately swappable:
 * UPLOAD_DIR can point at a mounted volume, and the URL the caller builds from
 * the returned file name is the only thing clients persist. Object storage is
 * the production answer; this keeps the API contract identical until then.
 */
@Injectable()
export class FileStorageService implements OnModuleInit {
  private readonly root: string;

  constructor(private readonly config: ConfigService) {
    this.root =
      this.config.get<string>("UPLOAD_DIR") ?? join(process.cwd(), "uploads");
  }

  async onModuleInit(): Promise<void> {
    await mkdir(this.root, { recursive: true });
  }

  async save(
    buffer: Buffer,
    originalName: string,
    contentType = "application/octet-stream",
  ): Promise<StoredFile> {
    const extension = extname(originalName).toLowerCase();
    const fileName = `${randomUUID()}${extension}`;
    await writeFile(join(this.root, fileName), buffer);

    return { fileName, size: buffer.length, contentType };
  }

  /** Absolute path for a stored file, or null if the name escapes the root. */
  resolve(fileName: string): string | null {
    if (!fileName || fileName !== fileName.replace(/[\\/]/g, "")) {
      return null;
    }
    if (fileName === "." || fileName === "..") {
      return null;
    }
    return join(this.root, fileName);
  }

  stream(fileName: string) {
    const path = this.resolve(fileName);
    return path ? createReadStream(path) : null;
  }

  async remove(fileName: string): Promise<void> {
    const path = this.resolve(fileName);
    if (!path) return;
    await unlink(path).catch(() => undefined);
  }
}
