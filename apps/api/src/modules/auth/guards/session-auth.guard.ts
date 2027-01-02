import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { FastifyRequest } from 'fastify';
import { BYPASS_SESSION_CACHE_KEY } from '../../../common/decorators/bypass-session-cache.decorator';
import { AuthenticatedUser } from '../../../common/decorators/current-user.decorator';
import { hashToken } from '../../../common/security/crypto.util';
import { appConfig } from '../../../config/app.config';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { RedisService } from '../../../core/redis/redis.service';

export const SESSION_COOKIE_NAME = 'vl_session';
export const SESSION_CACHE_TTL_SECONDS = 60;

interface CachedSession {
  sessionId: string;
  userId: string;
  email: string;
  fullName: string;
  expiresAt: string;
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

@Injectable()
export class SessionAuthGuard implements CanActivate {
  private readonly logger = new Logger(SessionAuthGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<
      FastifyRequest & { user?: AuthenticatedUser; cookies?: Record<string, string | undefined> }
    >();

    if (MUTATING_METHODS.has(request.method.toUpperCase())) {
      this.assertSafeOrigin(request);
    }

    const rawToken = request.cookies?.[SESSION_COOKIE_NAME];
    if (!rawToken) {
      throw new UnauthorizedException('Authentication required');
    }

    const tokenHash = hashToken(rawToken);
    const cacheKey = `session:${tokenHash}`;
    const bypassCache = this.reflector.getAllAndOverride<boolean>(BYPASS_SESSION_CACHE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!bypassCache) {
      const cached = await this.readCache(cacheKey);
      if (cached && new Date(cached.expiresAt).getTime() > Date.now()) {
        request.user = {
          id: cached.userId,
          email: cached.email,
          fullName: cached.fullName,
          sessionId: cached.sessionId,
        };
        return true;
      }
    }

    const session = await this.prisma.session.findUnique({
      where: { sessionTokenHash: tokenHash },
      include: { user: true },
    });

    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= Date.now() ||
      !session.user.isActive
    ) {
      throw new UnauthorizedException('Invalid or expired session');
    }

    if (!bypassCache) {
      const remainingSeconds = Math.floor((session.expiresAt.getTime() - Date.now()) / 1000);
      const ttl = Math.min(SESSION_CACHE_TTL_SECONDS, remainingSeconds);
      if (ttl > 0) {
        await this.writeCache(
          cacheKey,
          {
            sessionId: session.id,
            userId: session.user.id,
            email: session.user.email,
            fullName: session.user.fullName,
            expiresAt: session.expiresAt.toISOString(),
          },
          ttl,
        );
      }
    }

    request.user = {
      id: session.user.id,
      email: session.user.email,
      fullName: session.user.fullName,
      sessionId: session.id,
    };

    return true;
  }

  private assertSafeOrigin(request: FastifyRequest): void {
    const origin = request.headers.origin;
    if (!origin) {
      return;
    }

    const allowed = new Set<string>([
      ...this.config.corsOrigins,
      new URL(this.config.appUrl).origin,
      new URL(this.config.apiUrl).origin,
    ]);

    if (!allowed.has(origin)) {
      throw new ForbiddenException('Invalid request origin');
    }
  }

  private async readCache(cacheKey: string): Promise<CachedSession | null> {
    try {
      const raw = await this.redisService.getClient().get(cacheKey);
      return raw ? (JSON.parse(raw) as CachedSession) : null;
    } catch (error) {
      this.logger.warn(`Redis session read failed, falling back to PostgreSQL: ${(error as Error).message}`);
      return null;
    }
  }

  private async writeCache(cacheKey: string, payload: CachedSession, ttlSeconds: number): Promise<void> {
    try {
      await this.redisService.getClient().set(cacheKey, JSON.stringify(payload), 'EX', ttlSeconds);
    } catch (error) {
      this.logger.warn(`Redis session write failed: ${(error as Error).message}`);
    }
  }
}
