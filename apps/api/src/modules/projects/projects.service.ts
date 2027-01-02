import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import {
  assertHostResolvesSafely,
  validateDestinationUrl,
} from '../../common/security/ssrf.util';
import { appConfig } from '../../config/app.config';
import { PrismaService } from '../../core/prisma/prisma.service';
import { CreateProjectDto } from './dto/create-project.dto';

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
  ) {}

  async listForOrg(orgId: string) {
    return this.prisma.project.findMany({
      where: { organizationId: orgId, archivedAt: null },
      select: {
        id: true,
        organizationId: true,
        name: true,
        alertWebhookUrl: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async create(orgId: string, dto: CreateProjectDto) {
    if (dto.alertWebhookUrl) {
      const parsed = validateDestinationUrl(
        dto.alertWebhookUrl,
        this.config.security.allowPrivateDestinations,
      );
      await assertHostResolvesSafely(
        parsed.hostname,
        this.config.security.allowPrivateDestinations,
      );
    }

    return this.prisma.project.create({
      data: {
        organizationId: orgId,
        name: dto.name.trim(),
        alertWebhookUrl: dto.alertWebhookUrl ?? null,
      },
      select: {
        id: true,
        organizationId: true,
        name: true,
        alertWebhookUrl: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  async archive(projectId: string) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, archivedAt: null },
      select: { id: true },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const now = new Date();
    await this.prisma.project.update({
      where: { id: projectId },
      data: { archivedAt: now },
    });

    return { archived: true, archivedAt: now };
  }
}
