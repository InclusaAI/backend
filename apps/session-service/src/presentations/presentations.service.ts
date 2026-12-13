import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { FileStorageService } from "../sessions/file-storage.service";
import { CreatePresentationDto } from "./dto/create-presentation.dto";
import { ListPresentationsQuery } from "./dto/list-presentations.query";
import { Presentation, Prisma } from "../prisma/client";

@Injectable()
export class PresentationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FileStorageService,
  ) {}

  async create(
    createPresentationDto: CreatePresentationDto,
    userId: string,
  ): Promise<Presentation> {
    const { name, slideMetadata, organizationId } = createPresentationDto;

    // Note: In a real application, we would validate that the user (ownerId)
    // is a member of the organization (organizationId). This would require
    // a call to the identity-service or access to a shared user/org database.
    // For now, we trust the ID provided by the authenticated token.

    return this.prisma.presentation.create({
      data: {
        name,
        slideMetadata: slideMetadata as any, // Prisma expects a JsonValue
        organizationId,
        ownerId: userId,
      },
    });
  }

  async list(userId: string, query: ListPresentationsQuery) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const where: Prisma.PresentationWhereInput = { ownerId: userId };
    if (query.organizationId) where.organizationId = query.organizationId;
    if (query.category) where.category = query.category;
    if (query.search) {
      where.name = { contains: query.search, mode: "insensitive" };
    }

    const [total, items] = await this.prisma.$transaction([
      this.prisma.presentation.count({ where }),
      this.prisma.presentation.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return {
      items: items.map((presentation) => this.summary(presentation)),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  templates() {
    return [
      {
        id: "keynote",
        name: "Keynote",
        category: "Conference",
        slideCount: 12,
        thumbnailUrl: null,
      },
      {
        id: "webinar",
        name: "Webinar Deck",
        category: "Webinar",
        slideCount: 8,
        thumbnailUrl: null,
      },
      {
        id: "training",
        name: "Training Module",
        category: "Training",
        slideCount: 16,
        thumbnailUrl: null,
      },
    ];
  }

  async upload(
    userId: string,
    file: Express.Multer.File,
    body: { name?: string; organizationId?: string; category?: string },
    baseUrl: string,
  ) {
    const stored = await this.files.save(
      file.buffer,
      file.originalname,
      file.mimetype,
    );

    return this.prisma.presentation.create({
      data: {
        name: body.name ?? file.originalname.replace(/\.[^.]+$/, ""),
        category: body.category ?? null,
        organizationId: body.organizationId ?? "",
        ownerId: userId,
        slideMetadata: [],
        sourceFileUrl: `${baseUrl}/files/${stored.fileName}`,
      },
    });
  }

  /**
   * Registers the deck first so a large upload can go straight to storage.
   * `uploadUrl` points at PUT /presentations/{id}/content.
   */
  async presign(
    userId: string,
    body: { name?: string; organizationId?: string; category?: string },
    baseUrl: string,
  ) {
    const presentation = await this.prisma.presentation.create({
      data: {
        name: body.name ?? "Untitled presentation",
        category: body.category ?? null,
        organizationId: body.organizationId ?? "",
        ownerId: userId,
        slideMetadata: [],
      },
    });

    return {
      presentationId: presentation.id,
      uploadUrl: `${baseUrl}/presentations/${presentation.id}/content`,
      fields: {},
    };
  }

  async uploadContent(
    userId: string,
    id: string,
    file: Express.Multer.File,
    baseUrl: string,
  ) {
    const presentation = await this.prisma.presentation.findUnique({
      where: { id },
    });
    if (!presentation || presentation.ownerId !== userId) {
      throw new NotFoundException("Presentation not found.");
    }

    const stored = await this.files.save(
      file.buffer,
      file.originalname,
      file.mimetype,
    );

    return this.prisma.presentation.update({
      where: { id },
      data: { sourceFileUrl: `${baseUrl}/files/${stored.fileName}` },
    });
  }

  private summary(presentation: Presentation) {
    const slides = Array.isArray(presentation.slideMetadata)
      ? (presentation.slideMetadata as { url?: string }[])
      : [];

    return {
      id: presentation.id,
      name: presentation.name,
      category: presentation.category,
      slideCount: slides.length,
      thumbnailUrl: slides[0]?.url ?? null,
      slideMetadata: presentation.slideMetadata,
      sourceFileUrl: presentation.sourceFileUrl,
      updatedAt: presentation.updatedAt,
    };
  }
}
