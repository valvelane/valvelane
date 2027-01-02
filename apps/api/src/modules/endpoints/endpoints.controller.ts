import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { CurrentProject, ProjectContext } from '../../common/decorators/current-project.decorator';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { ProjectAccessGuard } from '../../common/guards/project-access.guard';
import { SessionOrApiKeyGuard } from '../../common/guards/session-or-api-key.guard';
import { CreateEndpointDto } from './dto/create-endpoint.dto';
import { RotateEndpointSecretDto } from './dto/rotate-endpoint-secret.dto';
import { UpdateEndpointDto } from './dto/update-endpoint.dto';
import { EndpointsService } from './endpoints.service';

@ApiTags('Endpoints')
@ApiCookieAuth()
@ApiSecurity('api-key')
@UseGuards(SessionOrApiKeyGuard, ProjectAccessGuard)
@Controller('projects/:projectId/endpoints')
export class EndpointsController {
  constructor(private readonly endpointsService: EndpointsService) {}

  @Get()
  @ApiOperation({ summary: 'List active inbound endpoints in a project' })
  list(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.endpointsService.list(projectId);
  }

  @Post()
  @ApiOperation({ summary: 'Create an inbound webhook endpoint' })
  create(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @CurrentProject() project: ProjectContext,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body() dto: CreateEndpointDto,
  ) {
    return this.endpointsService.create(projectId, project.organizationId, user?.id ?? null, dto);
  }

  @Patch(':endpointId')
  @ApiOperation({ summary: 'Update endpoint name, verification mode, or active state' })
  update(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('endpointId', ParseUUIDPipe) endpointId: string,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body() dto: UpdateEndpointDto,
  ) {
    return this.endpointsService.update(projectId, endpointId, user?.id ?? null, dto);
  }

  @Post(':endpointId/rotate-secret')
  @ApiOperation({ summary: 'Rotate inbound endpoint signing secret' })
  rotateSecret(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('endpointId', ParseUUIDPipe) endpointId: string,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body() dto: RotateEndpointSecretDto,
  ) {
    return this.endpointsService.rotateSecret(projectId, endpointId, user?.id ?? null, dto);
  }

  @Delete(':endpointId')
  @ApiOperation({ summary: 'Archive endpoint and its active routes' })
  archive(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('endpointId', ParseUUIDPipe) endpointId: string,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    return this.endpointsService.archive(projectId, endpointId, user?.id ?? null);
  }
}
