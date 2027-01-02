import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { MembershipRole } from '@valvelane/shared';
import { BypassSessionCache } from '../../common/decorators/bypass-session-cache.decorator';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ProjectAccessGuard } from '../../common/guards/project-access.guard';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { ApiKeysService } from './api-keys.service';
import { CreateApiKeyDto } from './dto/create-api-key.dto';

@ApiTags('API Keys')
@ApiCookieAuth()
@UseGuards(SessionAuthGuard, ProjectAccessGuard)
@Controller('projects/:projectId/api-keys')
export class ApiKeysController {
  constructor(private readonly apiKeysService: ApiKeysService) {}

  @Get()
  @ApiOperation({ summary: 'List API keys for a project (secret hashes are never returned)' })
  list(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.apiKeysService.list(projectId);
  }

  @Post()
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN)
  @BypassSessionCache()
  @ApiOperation({ summary: 'Create a project-scoped API key (plaintext returned once)' })
  create(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateApiKeyDto,
  ) {
    return this.apiKeysService.create(projectId, user.id, dto);
  }

  @Delete(':keyId')
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN)
  @BypassSessionCache()
  @ApiOperation({ summary: 'Revoke an API key immediately' })
  revoke(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('keyId', ParseUUIDPipe) keyId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.apiKeysService.revoke(projectId, keyId, user.id);
  }
}
