import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import {
  QuotaExceededException,
  ResourceConflictException,
} from '../../common/exceptions/domain.exceptions';
import { appConfig } from '../../config/app.config';
import { SANDBOX_LIMITS } from '../../config/sandbox.config';
import { AuditService } from '../../core/audit/audit.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { CreateRouteDto } from './dto/create-route.dto';
import { UpdateRouteDto } from './dto/update-route.dto';

@Injectable()
export class RoutesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
  ) {}

  async list(projectId: string) {
    return this.prisma.route.findMany({
      where: { projectId, archivedAt: null },
      select: {
        id: true,
        projectId: true,
        endpointId: true,
        destinationId: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        endpoint: {
          select: { id: true, name: true, provider: true, isActive: true },
        },
        destination: {
          select: { id: true, name: true, url: true, status: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async create(
    projectId: string,
    organizationId: string,
    actorUserId: string | null,
    dto: CreateRouteDto,
  ) {
    const [endpoint, destination] = await Promise.all([
      this.prisma.endpoint.findFirst({
        where: { id: dto.endpointId, projectId, archivedAt: null },
        select: { id: true },
      }),
      this.prisma.destination.findFirst({
        where: { id: dto.destinationId, projectId, archivedAt: null },
        select: { id: true },
      }),
    ]);

    if (!endpoint) {
      throw new NotFoundException('Endpoint not found in this project');
    }
    if (!destination) {
      throw new NotFoundException('Destination not found in this project');
    }

    const existing = await this.prisma.route.findUnique({
      where: {
        endpointId_destinationId: {
          endpointId: dto.endpointId,
          destinationId: dto.destinationId,
        },
      },
      select: { id: true, archivedAt: true },
    });

    if (existing && existing.archivedAt === null) {
      throw new ResourceConflictException('A route between this endpoint and destination already exists');
    }

    if (this.config.policies.sandboxMode) {
      const count = await this.prisma.route.count({
        where: {
          archivedAt: null,
          project: { organizationId, archivedAt: null },
        },
      });
      if (count >= SANDBOX_LIMITS.maxRoutesPerOrg) {
        throw new QuotaExceededException(
          `Sandbox mode allows at most ${SANDBOX_LIMITS.maxRoutesPerOrg} routes per organization`,
        );
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const route = existing
        ? await tx.route.update({
            where: { id: existing.id },
            data: { archivedAt: null, isActive: true },
            select: {
              id: true,
              projectId: true,
              endpointId: true,
              destinationId: true,
              isActive: true,
              createdAt: true,
              updatedAt: true,
            },
          })
        : await tx.route.create({
            data: {
              projectId,
              endpointId: dto.endpointId,
              destinationId: dto.destinationId,
            },
            select: {
              id: true,
              projectId: true,
              endpointId: true,
              destinationId: true,
              isActive: true,
              createdAt: true,
              updatedAt: true,
            },
          });

      await this.auditService.record(
        {
          projectId,
          actorUserId,
          action: 'route.created',
          targetType: 'route',
          targetId: route.id,
          metadata: { endpointId: dto.endpointId, destinationId: dto.destinationId },
        },
        tx,
      );

      return route;
    });
  }

  async update(
    projectId: string,
    routeId: string,
    actorUserId: string | null,
    dto: UpdateRouteDto,
  ) {
    const existing = await this.prisma.route.findFirst({
      where: { id: routeId, projectId, archivedAt: null },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Route not found');
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.route.update({
        where: { id: routeId },
        data: { isActive: dto.isActive },
        select: {
          id: true,
          projectId: true,
          endpointId: true,
          destinationId: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await this.auditService.record(
        {
          projectId,
          actorUserId,
          action: 'route.updated',
          targetType: 'route',
          targetId: routeId,
          metadata: { isActive: dto.isActive },
        },
        tx,
      );

      return updated;
    });
  }

  async archive(projectId: string, routeId: string, actorUserId: string | null) {
    const existing = await this.prisma.route.findFirst({
      where: { id: routeId, projectId, archivedAt: null },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Route not found');
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.route.update({
        where: { id: routeId },
        data: { archivedAt: now, isActive: false },
      });

      await this.auditService.record(
        {
          projectId,
          actorUserId,
          action: 'route.archived',
          targetType: 'route',
          targetId: routeId,
        },
        tx,
      );
    });

    return { archived: true, archivedAt: now };
  }
}
