import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { MembershipRole } from '@valvelane/shared';
import { randomBytes } from 'crypto';
import {
  QuotaExceededException,
  ResourceConflictException,
} from '../../common/exceptions/domain.exceptions';
import { appConfig } from '../../config/app.config';
import { SANDBOX_LIMITS } from '../../config/sandbox.config';
import { PrismaService } from '../../core/prisma/prisma.service';
import { CreateOrganizationDto } from './dto/create-organization.dto';
import { UpdateOrganizationDto } from './dto/update-organization.dto';

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
  ) {}

  async listForUser(userId: string) {
    const memberships = await this.prisma.membership.findMany({
      where: {
        userId,
        organization: { archivedAt: null },
      },
      include: {
        organization: {
          select: {
            id: true,
            name: true,
            slug: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    return memberships.map((membership) => ({
      ...membership.organization,
      role: membership.role,
    }));
  }

  async create(userId: string, dto: CreateOrganizationDto) {
    if (this.config.policies.sandboxMode) {
      const ownedCount = await this.prisma.membership.count({
        where: {
          userId,
          role: MembershipRole.OWNER,
          organization: { archivedAt: null },
        },
      });
      if (ownedCount >= SANDBOX_LIMITS.maxOrganizationsPerUser) {
        throw new QuotaExceededException(
          `Sandbox mode allows at most ${SANDBOX_LIMITS.maxOrganizationsPerUser} organizations per account`,
        );
      }
    }

    const baseSlug = dto.slug ?? this.buildSlug(dto.name);
    if (dto.slug) {
      const existing = await this.prisma.organization.findUnique({
        where: { slug: baseSlug },
        select: { id: true },
      });
      if (existing) {
        throw new ResourceConflictException('An organization with this slug already exists');
      }
    }

    const finalSlug = dto.slug ? baseSlug : `${baseSlug}-${randomBytes(2).toString('hex')}`;

    return this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          name: dto.name.trim(),
          slug: finalSlug,
        },
      });

      await tx.membership.create({
        data: {
          userId,
          organizationId: organization.id,
          role: MembershipRole.OWNER,
        },
      });

      const defaultProject = await tx.project.create({
        data: {
          organizationId: organization.id,
          name: 'Default Project',
        },
      });

      return {
        ...organization,
        role: MembershipRole.OWNER,
        defaultProject,
      };
    });
  }

  async update(orgId: string, dto: UpdateOrganizationDto) {
    if (dto.slug) {
      const existing = await this.prisma.organization.findUnique({
        where: { slug: dto.slug },
        select: { id: true },
      });
      if (existing && existing.id !== orgId) {
        throw new ResourceConflictException('An organization with this slug already exists');
      }
    }

    const org = await this.prisma.organization.findFirst({
      where: { id: orgId, archivedAt: null },
      select: { id: true },
    });
    if (!org) {
      throw new NotFoundException('Organization not found');
    }

    return this.prisma.organization.update({
      where: { id: orgId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.slug !== undefined ? { slug: dto.slug } : {}),
      },
      select: {
        id: true,
        name: true,
        slug: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  async archive(orgId: string) {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.organization.update({
        where: { id: orgId },
        data: { archivedAt: now },
      });
      await tx.project.updateMany({
        where: { organizationId: orgId, archivedAt: null },
        data: { archivedAt: now },
      });
    });

    return { archived: true, archivedAt: now };
  }

  async getUsage(orgId: string) {
    const month = new Date().toISOString().slice(0, 7);
    const usage = await this.prisma.monthlyUsage.findUnique({
      where: {
        organizationId_month: {
          organizationId: orgId,
          month,
        },
      },
      select: {
        eventCount: true,
        updatedAt: true,
      },
    });

    return {
      organizationId: orgId,
      month,
      eventCount: usage?.eventCount ?? 0,
      monthlyLimit: this.config.policies.sandboxMode ? SANDBOX_LIMITS.monthlyEventLimitPerOrg : null,
      sandboxMode: this.config.policies.sandboxMode,
      updatedAt: usage?.updatedAt ?? null,
    };
  }

  private buildSlug(name: string): string {
    const cleaned = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    return cleaned || 'org';
  }
}
