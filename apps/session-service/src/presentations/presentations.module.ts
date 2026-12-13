import { Module } from "@nestjs/common";
import { PresentationsService } from "./presentations.service";
import { PresentationsController } from "./presentations.controller";
import { PrismaModule } from "../prisma/prisma.module";
import { FilesModule } from "../files/files.module";

@Module({
  imports: [PrismaModule, FilesModule],
  controllers: [PresentationsController],
  providers: [PresentationsService],
})
export class PresentationsModule {}
