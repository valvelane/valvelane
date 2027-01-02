import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { MembershipRole, Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { hashPassword, hashToken, verifyPassword } from '../../common/security/crypto.util';
import { appConfig } from '../../config/app.config';
import { EmailService } from '../../core/email/email.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { RedisService } from '../../core/redis/redis.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { SESSION_CACHE_TTL_SECONDS } from './guards/session-auth.guard';

const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const TOKEN_TTL_SECONDS = 30 * 60;
const OAUTH_STATE_TTL_SECONDS = 10 * 60;

export interface SessionMeta {
  deviceName?: string;
  ipAddress?: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly emailService: EmailService,
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
  ) {}

  async register(dto: RegisterDto) {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) {
      throw new ConflictException('An account with this email already exists');
    }

    const passwordHash = await hashPassword(dto.password);
    const workspaceName = `${dto.fullName.trim()}'s Workspace`;
    const orgSlug = this.generateSlug(workspaceName);

    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email,
          fullName: dto.fullName.trim(),
          passwordHash,
        },
      });

      const organization = await tx.organization.create({
        data: {
          name: workspaceName,
          slug: orgSlug,
        },
      });

      await tx.membership.create({
        data: {
          userId: user.id,
          organizationId: organization.id,
          role: MembershipRole.OWNER,
        },
      });

      const project = await tx.project.create({
        data: {
          organizationId: organization.id,
          name: 'Default Project',
        },
      });

      return { user, organization, project };
    });

    const verificationToken = randomBytes(32).toString('hex');
    await this.redisService
      .getClient()
      .set(`email-verify:${hashToken(verificationToken)}`, created.user.id, 'EX', TOKEN_TTL_SECONDS);

    await this.emailService.sendVerificationEmail(created.user.email, verificationToken);

    return {
      user: {
        id: created.user.id,
        email: created.user.email,
        fullName: created.user.fullName,
        emailVerifiedAt: created.user.emailVerifiedAt,
      },
      organization: {
        id: created.organization.id,
        name: created.organization.name,
        slug: created.organization.slug,
      },
      defaultProject: {
        id: created.project.id,
        name: created.project.name,
      },
      verificationRequired: this.config.policies.requireEmailVerification,
    };
  }

  async login(dto: LoginDto, meta: SessionMeta) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });

    if (!user || !user.passwordHash) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const passwordValid = await verifyPassword(dto.password, user.passwordHash);
    if (!passwordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (!user.isActive) {
      throw new ForbiddenException('Account is suspended');
    }

    if (this.config.policies.requireEmailVerification && !user.emailVerifiedAt) {
      throw new ForbiddenException('Please verify your email address before logging in');
    }

    const { rawToken, session } = await this.createSessionForUser(user.id, user.email, user.fullName, meta);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    return {
      sessionToken: rawToken,
      sessionId: session.id,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        emailVerifiedAt: user.emailVerifiedAt,
      },
    };
  }

  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) {
      return;
    }
    const tokenHash = hashToken(rawToken);
    await this.prisma.session.updateMany({
      where: { sessionTokenHash: tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.deleteSessionCache([tokenHash]);
  }

  async verifyEmail(dto: VerifyEmailDto): Promise<{ message: string }> {
    const tokenHash = hashToken(dto.token);
    const redisKey = `email-verify:${tokenHash}`;
    const userId = await this.redisService.getClient().get(redisKey);
    if (!userId) {
      throw new BadRequestException('Invalid or expired verification token');
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: { emailVerifiedAt: new Date() },
    });
    await this.redisService.getClient().del(redisKey);

    return { message: 'Email verified successfully' };
  }

  async forgotPassword(dto: ForgotPasswordDto): Promise<{ message: string }> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, isActive: true },
    });

    if (user && user.isActive) {
      const resetToken = randomBytes(32).toString('hex');
      await this.redisService
        .getClient()
        .set(`pwd-reset:${hashToken(resetToken)}`, user.id, 'EX', TOKEN_TTL_SECONDS);
      await this.emailService.sendPasswordResetEmail(user.email, resetToken);
    }

    return { message: 'If an account exists for that email, a password reset link has been sent' };
  }

  async resetPassword(dto: ResetPasswordDto): Promise<{ message: string }> {
    const tokenHash = hashToken(dto.token);
    const redisKey = `pwd-reset:${tokenHash}`;
    const userId = await this.redisService.getClient().get(redisKey);
    if (!userId) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    const passwordHash = await hashPassword(dto.newPassword);
    const revokedTokenHashes = await this.updatePasswordAndRevokeAllSessions(userId, passwordHash);
    await this.redisService.getClient().del(redisKey);
    await this.deleteSessionCache(revokedTokenHashes);

    return { message: 'Password reset successfully' };
  }

  async changePassword(userId: string, dto: ChangePasswordDto): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true },
    });

    if (!user || !user.passwordHash) {
      throw new BadRequestException('Password login is not enabled for this account');
    }

    const valid = await verifyPassword(dto.currentPassword, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    const passwordHash = await hashPassword(dto.newPassword);
    const revokedTokenHashes = await this.updatePasswordAndRevokeAllSessions(userId, passwordHash);
    await this.deleteSessionCache(revokedTokenHashes);

    return { message: 'Password updated and all active sessions revoked' };
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        emailVerifiedAt: true,
        lastLoginAt: true,
        createdAt: true,
        memberships: {
          where: { organization: { archivedAt: null } },
          select: {
            role: true,
            organization: {
              select: {
                id: true,
                name: true,
                slug: true,
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async listSessions(userId: string, currentSessionId?: string) {
    const sessions = await this.prisma.session.findMany({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        deviceName: true,
        ipAddress: true,
        lastUsedAt: true,
        expiresAt: true,
        createdAt: true,
      },
    });

    return sessions.map((session) => ({
      ...session,
      isCurrent: session.id === currentSessionId,
    }));
  }

  async revokeSession(userId: string, sessionId: string): Promise<void> {
    const session = await this.prisma.session.findFirst({
      where: { id: sessionId, userId, revokedAt: null },
      select: { id: true, sessionTokenHash: true },
    });

    if (!session) {
      throw new NotFoundException('Active session not found');
    }

    await this.prisma.session.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });

    await this.deleteSessionCache([session.sessionTokenHash]);
  }

  async revokeOtherSessions(userId: string, currentSessionId?: string): Promise<{ revokedCount: number }> {
    const where: Prisma.SessionWhereInput = {
      userId,
      revokedAt: null,
      ...(currentSessionId ? { id: { not: currentSessionId } } : {}),
    };

    const sessions = await this.prisma.session.findMany({
      where,
      select: { id: true, sessionTokenHash: true },
    });

    if (sessions.length === 0) {
      return { revokedCount: 0 };
    }

    await this.prisma.session.updateMany({
      where: { id: { in: sessions.map((s) => s.id) } },
      data: { revokedAt: new Date() },
    });

    await this.deleteSessionCache(sessions.map((s) => s.sessionTokenHash));
    return { revokedCount: sessions.length };
  }

  async getOAuthRedirectUrl(provider: 'google' | 'github'): Promise<string> {
    const state = randomBytes(24).toString('hex');
    await this.redisService
      .getClient()
      .set(`oauth:state:${provider}:${state}`, '1', 'EX', OAUTH_STATE_TTL_SECONDS);

    const callbackUrl = `${this.config.apiUrl}/api/v1/auth/${provider}/callback`;

    if (provider === 'google') {
      if (!this.config.oauth.googleClientId) {
        throw new BadRequestException('Google OAuth is not configured');
      }
      const params = new URLSearchParams({
        client_id: this.config.oauth.googleClientId,
        redirect_uri: callbackUrl,
        response_type: 'code',
        scope: 'openid email profile',
        state,
      });
      return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
    }

    if (!this.config.oauth.githubClientId) {
      throw new BadRequestException('GitHub OAuth is not configured');
    }
    const params = new URLSearchParams({
      client_id: this.config.oauth.githubClientId,
      redirect_uri: callbackUrl,
      scope: 'read:user user:email',
      state,
    });
    return `https://github.com/login/oauth/authorize?${params.toString()}`;
  }

  async handleOAuthCallback(
    provider: 'google' | 'github',
    code: string,
    state: string,
    meta: SessionMeta,
  ) {
    if (!code || !state) {
      throw new BadRequestException('Missing OAuth code or state');
    }

    const stateKey = `oauth:state:${provider}:${state}`;
    const validState = await this.redisService.getClient().get(stateKey);
    if (!validState) {
      throw new UnauthorizedException('Invalid or expired OAuth state');
    }
    await this.redisService.getClient().del(stateKey);

    const profile =
      provider === 'google'
        ? await this.fetchGoogleProfile(code)
        : await this.fetchGithubProfile(code);

    const email = profile.email.trim().toLowerCase();
    const providerWhere =
      provider === 'google' ? { googleId: profile.providerId } : { githubId: profile.providerId };

    let user = await this.prisma.user.findUnique({ where: providerWhere });

    if (!user) {
      const existingByEmail = await this.prisma.user.findUnique({ where: { email } });
      if (existingByEmail) {
        user = await this.prisma.user.update({
          where: { id: existingByEmail.id },
          data: {
            ...(provider === 'google'
              ? { googleId: profile.providerId }
              : { githubId: profile.providerId }),
            emailVerifiedAt: existingByEmail.emailVerifiedAt ?? new Date(),
            lastLoginAt: new Date(),
          },
        });
      } else {
        const workspaceName = `${profile.fullName}'s Workspace`;
        const orgSlug = this.generateSlug(workspaceName);
        user = await this.prisma.$transaction(async (tx) => {
          const createdUser = await tx.user.create({
            data: {
              email,
              fullName: profile.fullName,
              ...(provider === 'google'
                ? { googleId: profile.providerId }
                : { githubId: profile.providerId }),
              emailVerifiedAt: new Date(),
              lastLoginAt: new Date(),
            },
          });

          const org = await tx.organization.create({
            data: { name: workspaceName, slug: orgSlug },
          });

          await tx.membership.create({
            data: {
              userId: createdUser.id,
              organizationId: org.id,
              role: MembershipRole.OWNER,
            },
          });

          await tx.project.create({
            data: { organizationId: org.id, name: 'Default Project' },
          });

          return createdUser;
        });
      }
    } else {
      if (!user.isActive) {
        throw new ForbiddenException('Account is suspended');
      }
      await this.prisma.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      });
    }

    const { rawToken } = await this.createSessionForUser(user.id, user.email, user.fullName, meta);
    return { sessionToken: rawToken, user };
  }

  private async fetchGoogleProfile(code: string) {
    const callbackUrl = `${this.config.apiUrl}/api/v1/auth/google/callback`;
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: this.config.oauth.googleClientId,
        client_secret: this.config.oauth.googleClientSecret,
        redirect_uri: callbackUrl,
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenRes.ok) {
      throw new UnauthorizedException('Google OAuth token exchange failed');
    }
    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      throw new UnauthorizedException('Missing Google access token');
    }

    const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (!userRes.ok) {
      throw new UnauthorizedException('Failed to fetch Google user profile');
    }
    const profile = (await userRes.json()) as {
      sub: string;
      email: string;
      email_verified?: boolean;
      name?: string;
    };

    if (!profile.email || !profile.email_verified) {
      throw new UnauthorizedException('Google account email must be verified');
    }

    return {
      providerId: profile.sub,
      email: profile.email,
      fullName: profile.name || profile.email.split('@')[0],
    };
  }

  private async fetchGithubProfile(code: string) {
    const callbackUrl = `${this.config.apiUrl}/api/v1/auth/github/callback`;
    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        client_id: this.config.oauth.githubClientId,
        client_secret: this.config.oauth.githubClientSecret,
        code,
        redirect_uri: callbackUrl,
      }),
    });
    if (!tokenRes.ok) {
      throw new UnauthorizedException('GitHub OAuth token exchange failed');
    }
    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      throw new UnauthorizedException('Missing GitHub access token');
    }

    const headers = {
      Authorization: `Bearer ${tokenData.access_token}`,
      Accept: 'application/vnd.github+json',
    };

    const [userRes, emailsRes] = await Promise.all([
      fetch('https://api.github.com/user', { headers }),
      fetch('https://api.github.com/user/emails', { headers }),
    ]);
    if (!userRes.ok || !emailsRes.ok) {
      throw new UnauthorizedException('Failed to fetch GitHub user profile');
    }

    const user = (await userRes.json()) as { id: number; name?: string; login: string };
    const emails = (await emailsRes.json()) as Array<{
      email: string;
      primary: boolean;
      verified: boolean;
    }>;

    const primaryVerified =
      emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
    if (!primaryVerified) {
      throw new UnauthorizedException('GitHub account must have a verified email');
    }

    return {
      providerId: String(user.id),
      email: primaryVerified.email,
      fullName: user.name || user.login,
    };
  }

  private async createSessionForUser(
    userId: string,
    email: string,
    fullName: string,
    meta: SessionMeta,
  ) {
    const rawToken = randomBytes(32).toString('hex');
    const sessionTokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    const session = await this.prisma.session.create({
      data: {
        userId,
        deviceName: meta.deviceName?.slice(0, 255) || null,
        ipAddress: meta.ipAddress?.slice(0, 64) || null,
        sessionTokenHash,
        lastUsedAt: new Date(),
        expiresAt,
      },
    });

    try {
      await this.redisService.getClient().set(
        `session:${sessionTokenHash}`,
        JSON.stringify({
          sessionId: session.id,
          userId,
          email,
          fullName,
          expiresAt: expiresAt.toISOString(),
        }),
        'EX',
        SESSION_CACHE_TTL_SECONDS,
      );
    } catch (error) {
      this.logger.warn(`Redis session cache write failed: ${(error as Error).message}`);
    }

    return { rawToken, session };
  }

  private async updatePasswordAndRevokeAllSessions(
    userId: string,
    passwordHash: string,
  ): Promise<string[]> {
    return this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash },
      });

      const activeSessions = await tx.session.findMany({
        where: { userId, revokedAt: null },
        select: { id: true, sessionTokenHash: true },
      });

      if (activeSessions.length > 0) {
        await tx.session.updateMany({
          where: { id: { in: activeSessions.map((s) => s.id) } },
          data: { revokedAt: new Date() },
        });
      }

      return activeSessions.map((s) => s.sessionTokenHash);
    });
  }

  private async deleteSessionCache(tokenHashes: string[]): Promise<void> {
    if (tokenHashes.length === 0) {
      return;
    }
    try {
      await this.redisService
        .getClient()
        .del(...tokenHashes.map((tokenHash) => `session:${tokenHash}`));
    } catch (error) {
      this.logger.error(
        `Redis session cache invalidation failed for ${tokenHashes.length} session(s): ${(error as Error).message}`,
      );
    }
  }

  private generateSlug(name: string): string {
    const base = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40);
    const suffix = randomBytes(2).toString('hex');
    return `${base || 'workspace'}-${suffix}`;
  }
}
