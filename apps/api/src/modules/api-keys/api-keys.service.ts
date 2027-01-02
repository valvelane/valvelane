import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { hashToken } from '../../common/security/crypto.util';
import { AuditService } from '../../core/audit/audit.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { CreateApiKeyDto } from './dto/create-api-key.dto';

@Injectable()
export class ApiKeysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async list(projectId: string) {
    return this.prisma.apiKey.findMany({
      where: { projectId },
      select: {
        id: true,
        projectId: true,
        name: true,
        keyPrefix: true,
        lastUsedAt: true,
        expiresAt: true,
        revokedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async create(projectId: string, actorUserId: string, dto: CreateApiKeyDto) {
    let expiresAt: Date | null = null;
    if (dto.expiresAt) {
      expiresAt = new Date(dto.expiresAt);
      if (expiresAt.getTime() <= Date.now()) {
        throw new BadRequestException('expiresAt must be in the future');
      }
    }

    const secretKey = `vl_live_${randomBytes(24).toString('hex')}`;
    const keyPrefix = secretKey.slice(0, 16);
    const keyHash = hashToken(secretKey);

    const created = await this.prisma.$transaction(async (tx) => {
      const apiKey = await tx.apiKey.create({
        data: {
          projectId,
          name: dto.name.trim(),
          keyPrefix,
          keyHash,
          expiresAt,
        },
        select: {
          id: true,
          projectId: true,
          name: true,
          keyPrefix: true,
          lastUsedAt: true,
          expiresAt: true,
          revokedAt: true,
          createdAt: true,
        },
      });

      await this.auditService.record(
        {
          projectId,
          actorUserId,
          action: 'api_key.created',
          targetType: 'api_key',
          targetId: apiKey.id,
          metadata: { keyPrefix },
        },
        tx,
      );

      return apiKey;
    });

    return {
      ...created,
      secretKey,
    };
  }

  async revoke(projectId: string, keyId: string, actorUserId: string) {
    const existing = await this.prisma.apiKey.findFirst({
      where: { id: keyId, projectId },
      select: { id: true, revokedAt: true, keyPrefix: true },
    });

    if (!existing) {
      throw new NotFoundException('API key not found');
    }

    if (existing.revokedAt) {
      return { revoked: true, revokedAt: existing.revokedAt };
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.apiKey.update({
        where: { id: keyId },
        data: { revokedAt: now },
      });

      await this.auditService.record(
        {
          projectId,
          actorUserId,
          action: 'api_key.revoked',
          targetType: 'api_key',
          targetId: keyId,
          metadata: { keyPrefix: existing.keyPrefix },
        },
        tx,
      );
    });

    return { revoked: true, revokedAt: now };
  }
}
