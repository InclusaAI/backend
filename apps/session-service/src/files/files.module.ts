import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { FileStorageService } from "../sessions/file-storage.service";
import { FilesController } from "./files.controller";

/** Local upload storage and the public /files/:name reader. */
@Module({
  imports: [ConfigModule],
  controllers: [FilesController],
  providers: [FileStorageService],
  exports: [FileStorageService],
})
export class FilesModule {}
