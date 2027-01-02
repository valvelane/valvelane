import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { FastifyRequest } from 'fastify';
import { PrismaService } from '../../core/prisma/prisma.service';
import { SessionAuthGuard } from '../../modules/auth/guards/session-auth.guard';
import { ProjectContext } from '../decorators/current-project.decorator';
import { AuthenticatedUser } from '../decorators/current-user.decorator';
import { hashToken } from '../security/crypto.util';

export interface ApiKeyContext {
  id: string;
  projectId: string;
  keyPrefix: string;
}

@Injectable()
export class SessionOrApiKeyGuard implements CanActivate {
  constructor(
    private readonly sessionAuthGuard: SessionAuthGuard,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<
      FastifyRequest & {
        user?: AuthenticatedUser;
        apiKey?: ApiKeyContext;
        project?: ProjectContext;
      }
    >();

    const rawApiKey = request.headers['x-api-key'];
    if (typeof rawApiKey === 'string' && rawApiKey.trim().length > 0) {
      const keyHash = hashToken(rawApiKey.trim());
      const apiKey = await this.prisma.apiKey.findUnique({
        where: { keyHash },
        include: {
          project: {
            include: { organization: true },
          },
        },
      });

      if (
        !apiKey ||
        apiKey.revokedAt !== null ||
        (apiKey.expiresAt !== null && apiKey.expiresAt.getTime() <= Date.now()) ||
        apiKey.project.archivedAt !== null ||
        apiKey.project.organization.archivedAt !== null
      ) {
        throw new UnauthorizedException('Invalid, expired, or revoked API key');
      }

      void this.prisma.apiKey
        .update({
          where: { id: apiKey.id },
          data: { lastUsedAt: new Date() },
        })
        .catch(() => {});

      request.apiKey = {
        id: apiKey.id,
        projectId: apiKey.projectId,
        keyPrefix: apiKey.keyPrefix,
      };
      request.project = {
        id: apiKey.project.id,
        organizationId: apiKey.project.organizationId,
        name: apiKey.project.name,
      };
      return true;
    }

    return this.sessionAuthGuard.canActivate(context);
  }
}
