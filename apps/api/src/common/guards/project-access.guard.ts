import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { MembershipRole } from '@valvelane/shared';
import { FastifyRequest } from 'fastify';
import { PrismaService } from '../../core/prisma/prisma.service';
import { OrganizationContext } from '../decorators/current-org.decorator';
import { ProjectContext } from '../decorators/current-project.decorator';
import { AuthenticatedUser } from '../decorators/current-user.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { TenantForbiddenException } from '../exceptions/domain.exceptions';
import { ApiKeyContext } from './session-or-api-key.guard';

@Injectable()
export class ProjectAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<
      FastifyRequest & {
        user?: AuthenticatedUser;
        apiKey?: ApiKeyContext;
        project?: ProjectContext;
        organization?: OrganizationContext;
        params?: { projectId?: string };
      }
    >();

    const projectId = request.params?.projectId;
    if (!projectId) {
      throw new TenantForbiddenException();
    }

    const requiredRoles = this.reflector.getAllAndOverride<MembershipRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (request.apiKey) {
      if (request.apiKey.projectId !== projectId) {
        throw new TenantForbiddenException('API key is not scoped to this project');
      }
      if (requiredRoles && requiredRoles.length > 0) {
        throw new TenantForbiddenException('This action requires an organization owner or admin session');
      }
      return true;
    }

    const user = request.user;
    if (!user) {
      throw new TenantForbiddenException();
    }

    const project = await this.prisma.project.findFirst({
      where: {
        id: projectId,
        archivedAt: null,
        organization: { archivedAt: null },
      },
      select: {
        id: true,
        organizationId: true,
        name: true,
      },
    });

    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const membership = await this.prisma.membership.findUnique({
      where: {
        userId_organizationId: {
          userId: user.id,
          organizationId: project.organizationId,
        },
      },
      select: { role: true },
    });

    if (!membership) {
      throw new TenantForbiddenException();
    }

    const role = membership.role as MembershipRole;
    if (requiredRoles && requiredRoles.length > 0 && !requiredRoles.includes(role)) {
      throw new TenantForbiddenException('Insufficient organization role for this action');
    }

    request.project = project;
    request.organization = { id: project.organizationId, role };
    return true;
  }
}
