import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { MembershipRole } from '@valvelane/shared';
import { BypassSessionCache } from '../../common/decorators/bypass-session-cache.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { ProjectAccessGuard } from '../../common/guards/project-access.guard';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { CreateProjectDto } from './dto/create-project.dto';
import { ProjectsService } from './projects.service';

@ApiTags('Projects')
@ApiCookieAuth()
@UseGuards(SessionAuthGuard)
@Controller()
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Get('organizations/:orgId/projects')
  @UseGuards(OrgRoleGuard)
  @ApiOperation({ summary: 'List active projects in an organization' })
  listForOrg(@Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.projectsService.listForOrg(orgId);
  }

  @Post('organizations/:orgId/projects')
  @UseGuards(OrgRoleGuard)
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN)
  @ApiOperation({ summary: 'Create a project inside an organization' })
  create(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() dto: CreateProjectDto,
  ) {
    return this.projectsService.create(orgId, dto);
  }

  @Delete('projects/:projectId')
  @UseGuards(ProjectAccessGuard)
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN)
  @BypassSessionCache()
  @ApiOperation({ summary: 'Archive a project (owner/admin only)' })
  archive(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.projectsService.archive(projectId);
  }
}
