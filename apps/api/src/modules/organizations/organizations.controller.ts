import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { MembershipRole } from '@valvelane/shared';
import { BypassSessionCache } from '../../common/decorators/bypass-session-cache.decorator';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { CreateOrganizationDto } from './dto/create-organization.dto';
import { UpdateOrganizationDto } from './dto/update-organization.dto';
import { OrganizationsService } from './organizations.service';

@ApiTags('Organizations')
@ApiCookieAuth()
@UseGuards(SessionAuthGuard)
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly organizationsService: OrganizationsService) {}

  @Get()
  @ApiOperation({ summary: 'List organizations the authenticated user belongs to' })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.organizationsService.listForUser(user.id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a new organization and default project' })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateOrganizationDto) {
    return this.organizationsService.create(user.id, dto);
  }

  @Patch(':orgId')
  @UseGuards(OrgRoleGuard)
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN)
  @ApiOperation({ summary: 'Update organization name or slug' })
  update(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() dto: UpdateOrganizationDto,
  ) {
    return this.organizationsService.update(orgId, dto);
  }

  @Delete(':orgId')
  @UseGuards(OrgRoleGuard)
  @Roles(MembershipRole.OWNER)
  @BypassSessionCache()
  @ApiOperation({ summary: 'Archive organization (owner only)' })
  archive(@Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.organizationsService.archive(orgId);
  }

  @Get(':orgId/usage')
  @UseGuards(OrgRoleGuard)
  @ApiOperation({ summary: 'Get current monthly event usage for an organization' })
  getUsage(@Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.organizationsService.getUsage(orgId);
  }
}
