import {
  CanActivate,
  ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { MembershipRole } from '@valvelane/shared';
import { FastifyRequest } from 'fastify';
import { PrismaService } from '../../core/prisma/prisma.service';
import { OrganizationContext } from '../decorators/current-org.decorator';
import { AuthenticatedUser } from '../decorators/current-user.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { TenantForbiddenException } from '../exceptions/domain.exceptions';

@Injectable()
export class OrgRoleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<
      FastifyRequest & {
        user?: AuthenticatedUser;
        organization?: OrganizationContext;
        params?: { orgId?: string };
      }
    >();

    const user = request.user;
    const orgId = request.params?.orgId;
    if (!user || !orgId) {
      throw new TenantForbiddenException('Organization access denied');
    }

    const organization = await this.prisma.organization.findFirst({
      where: { id: orgId, archivedAt: null },
      select: { id: true },
    });

    if (!organization) {
      throw new NotFoundException('Organization not found');
    }

    const membership = await this.prisma.membership.findUnique({
      where: {
        userId_organizationId: {
          userId: user.id,
          organizationId: orgId,
        },
      },
      select: { role: true },
    });

    if (!membership) {
      throw new TenantForbiddenException('You are not a member of this organization');
    }

    const requiredRoles = this.reflector.getAllAndOverride<MembershipRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const role = membership.role as MembershipRole;
    if (requiredRoles && requiredRoles.length > 0 && !requiredRoles.includes(role)) {
      throw new TenantForbiddenException('Insufficient organization role for this action');
    }

    request.organization = { id: orgId, role };
    return true;
  }
}
