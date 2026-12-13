import { ForbiddenException, Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { CreateOrganizationDto } from "./dto/create-organization.dto";
import { Organization } from "../prisma/client";

@Injectable()
export class OrganizationsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    createOrganizationDto: CreateOrganizationDto,
    userId: string,
  ): Promise<Organization> {
    const { name } = createOrganizationDto;

    return this.prisma.organization.create({
      data: {
        name,
        memberships: {
          create: {
            userId,
            role: "ADMIN",
          },
        },
      },
    });
  }

  /**
   * Member directory for an organization. The requester must be a member;
   * results are the limited public fields the Add Speaker modal needs.
   */
  async listMembers(organizationId: string, requesterId: string, query = "") {
    const membership = await this.prisma.orgMembership.findUnique({
      where: {
        organizationId_userId: { organizationId, userId: requesterId },
      },
    });
    if (!membership) {
      throw new ForbiddenException("You are not a member of this organization.");
    }

    const where: any = {
      memberships: { some: { organizationId } },
    };
    if (query) {
      where.OR = [
        { name: { contains: query, mode: "insensitive" } },
        { email: { contains: query, mode: "insensitive" } },
      ];
    }

    const members: any[] = await this.prisma.user.findMany({
      where,
      orderBy: { name: "asc" },
      take: 100,
      select: {
        id: true,
        name: true,
        email: true,
        avatarUrl: true,
        title: true,
        company: true,
      },
    } as any);

    return members.map((member) => ({
      id: member.id,
      name: member.name,
      email: member.email,
      avatarUrl: member.avatarUrl ?? null,
      title: member.title ?? null,
      company: member.company ?? null,
    }));
  }
}
