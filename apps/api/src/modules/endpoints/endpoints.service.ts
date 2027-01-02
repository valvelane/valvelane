import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { VerificationMode, WebhookProvider } from '@valvelane/shared';
import { randomBytes } from 'crypto';
import { QuotaExceededException } from '../../common/exceptions/domain.exceptions';
import { encryptSecret } from '../../common/security/crypto.util';
import { appConfig } from '../../config/app.config';
import { SANDBOX_LIMITS } from '../../config/sandbox.config';
import { AuditService } from '../../core/audit/audit.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { CreateEndpointDto } from './dto/create-endpoint.dto';
import { RotateEndpointSecretDto } from './dto/rotate-endpoint-secret.dto';
import { UpdateEndpointDto } from './dto/update-endpoint.dto';

const SECONDARY_SECRET_OVERLAP_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class EndpointsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
  ) {}

  async list(projectId: string) {
    const endpoints = await this.prisma.endpoint.findMany({
      where: { projectId, archivedAt: null },
      select: {
        id: true,
        projectId: true,
        name: true,
        publicToken: true,
        provider: true,
        verificationMode: true,
        signingSecretEncrypted: true,
        secondarySecretExpiresAt: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    return endpoints.map(({ signingSecretEncrypted, ...rest }) => ({
      ...rest,
      hasSigningSecret: Boolean(signingSecretEncrypted),
    }));
  }

  async create(
    projectId: string,
    organizationId: string,
    actorUserId: string | null,
    dto: CreateEndpointDto,
  ) {
    if (this.config.policies.sandboxMode) {
      const count = await this.prisma.endpoint.count({
        where: {
          archivedAt: null,
          project: { organizationId, archivedAt: null },
        },
      });
      if (count >= SANDBOX_LIMITS.maxEndpointsPerOrg) {
        throw new QuotaExceededException(
          `Sandbox mode allows at most ${SANDBOX_LIMITS.maxEndpointsPerOrg} endpoints per organization`,
        );
      }
    }

    const provider = dto.provider ?? WebhookProvider.GENERIC;
    const verificationMode = dto.verificationMode ?? VerificationMode.REQUIRED;
    const publicToken = `ep_${randomBytes(12).toString('hex')}`;

    let generatedSecret: string | undefined;
    let signingSecretEncrypted: string | null = null;
    if (dto.signingSecret) {
      signingSecretEncrypted = encryptSecret(dto.signingSecret, this.config.security.encryptionKey);
    } else if (verificationMode !== VerificationMode.NONE) {
      generatedSecret = `whsec_${randomBytes(24).toString('hex')}`;
      signingSecretEncrypted = encryptSecret(generatedSecret, this.config.security.encryptionKey);
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const endpoint = await tx.endpoint.create({
        data: {
          projectId,
          name: dto.name.trim(),
          publicToken,
          provider,
          verificationMode,
          signingSecretEncrypted,
        },
        select: {
          id: true,
          projectId: true,
          name: true,
          publicToken: true,
          provider: true,
          verificationMode: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await this.auditService.record(
        {
          projectId,
          actorUserId,
          action: 'endpoint.created',
          targetType: 'endpoint',
          targetId: endpoint.id,
          metadata: { provider, verificationMode },
        },
        tx,
      );

      return endpoint;
    });

    return {
      ...created,
      hasSigningSecret: Boolean(signingSecretEncrypted),
      ...(generatedSecret ? { signingSecret: generatedSecret } : {}),
    };
  }

  async update(
    projectId: string,
    endpointId: string,
    actorUserId: string | null,
    dto: UpdateEndpointDto,
  ) {
    const existing = await this.prisma.endpoint.findFirst({
      where: { id: endpointId, projectId, archivedAt: null },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Endpoint not found');
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.endpoint.update({
        where: { id: endpointId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.verificationMode !== undefined ? { verificationMode: dto.verificationMode } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
        select: {
          id: true,
          projectId: true,
          name: true,
          publicToken: true,
          provider: true,
          verificationMode: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await this.auditService.record(
        {
          projectId,
          actorUserId,
          action: 'endpoint.updated',
          targetType: 'endpoint',
          targetId: endpointId,
          metadata: {
            ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
            ...(dto.verificationMode !== undefined ? { verificationMode: dto.verificationMode } : {}),
            ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          },
        },
        tx,
      );

      return updated;
    });
  }

  async rotateSecret(
    projectId: string,
    endpointId: string,
    actorUserId: string | null,
    dto: RotateEndpointSecretDto,
  ) {
    const existing = await this.prisma.endpoint.findFirst({
      where: { id: endpointId, projectId, archivedAt: null },
      select: { id: true, signingSecretEncrypted: true },
    });
    if (!existing) {
      throw new NotFoundException('Endpoint not found');
    }

    const immediate = dto.immediate ?? false;
    const newSecret = dto.signingSecret ?? `whsec_${randomBytes(24).toString('hex')}`;
    const newSecretEncrypted = encryptSecret(newSecret, this.config.security.encryptionKey);
    const secondarySecretEncrypted = immediate ? null : existing.signingSecretEncrypted;
    const secondarySecretExpiresAt =
      !immediate && existing.signingSecretEncrypted
        ? new Date(Date.now() + SECONDARY_SECRET_OVERLAP_MS)
        : null;

    await this.prisma.$transaction(async (tx) => {
      await tx.endpoint.update({
        where: { id: endpointId },
        data: {
          signingSecretEncrypted: newSecretEncrypted,
          secondarySecretEncrypted,
          secondarySecretExpiresAt,
        },
      });

      await this.auditService.record(
        {
          projectId,
          actorUserId,
          action: 'endpoint.secret_rotated',
          targetType: 'endpoint',
          targetId: endpointId,
          metadata: { immediate },
        },
        tx,
      );
    });

    return {
      rotated: true,
      immediate,
      secondarySecretExpiresAt,
      ...(dto.signingSecret ? {} : { signingSecret: newSecret }),
    };
  }

  async archive(projectId: string, endpointId: string, actorUserId: string | null) {
    const existing = await this.prisma.endpoint.findFirst({
      where: { id: endpointId, projectId, archivedAt: null },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Endpoint not found');
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.endpoint.update({
        where: { id: endpointId },
        data: { archivedAt: now, isActive: false },
      });

      await tx.route.updateMany({
        where: { endpointId, archivedAt: null },
        data: { archivedAt: now, isActive: false },
      });

      await this.auditService.record(
        {
          projectId,
          actorUserId,
          action: 'endpoint.archived',
          targetType: 'endpoint',
          targetId: endpointId,
        },
        tx,
      );
    });

    return { archived: true, archivedAt: now };
  }
}
