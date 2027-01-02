import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { CurrentProject, ProjectContext } from '../../common/decorators/current-project.decorator';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { ProjectAccessGuard } from '../../common/guards/project-access.guard';
import { SessionOrApiKeyGuard } from '../../common/guards/session-or-api-key.guard';
import { DestinationsService } from './destinations.service';
import { CreateDestinationDto } from './dto/create-destination.dto';
import { RotateDestinationSecretDto } from './dto/rotate-destination-secret.dto';
import { UpdateDestinationDto } from './dto/update-destination.dto';

@ApiTags('Destinations')
@ApiCookieAuth()
@ApiSecurity('api-key')
@UseGuards(SessionOrApiKeyGuard, ProjectAccessGuard)
@Controller('projects/:projectId/destinations')
export class DestinationsController {
  constructor(private readonly destinationsService: DestinationsService) {}

  @Get()
  @ApiOperation({ summary: 'List active outbound destinations in a project' })
  list(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.destinationsService.list(projectId);
  }

  @Post()
  @ApiOperation({ summary: 'Create an outbound destination' })
  create(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @CurrentProject() project: ProjectContext,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body() dto: CreateDestinationDto,
  ) {
    return this.destinationsService.create(projectId, project.organizationId, user?.id ?? null, dto);
  }

  @Patch(':destinationId')
  @ApiOperation({ summary: 'Update destination settings or URL' })
  update(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('destinationId', ParseUUIDPipe) destinationId: string,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body() dto: UpdateDestinationDto,
  ) {
    return this.destinationsService.update(projectId, destinationId, user?.id ?? null, dto);
  }

  @Post(':destinationId/pause')
  @ApiOperation({ summary: 'Pause outbound delivery to a destination' })
  pause(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('destinationId', ParseUUIDPipe) destinationId: string,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    return this.destinationsService.pause(projectId, destinationId, user?.id ?? null);
  }

  @Post(':destinationId/resume')
  @ApiOperation({ summary: 'Resume outbound delivery to a destination' })
  resume(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('destinationId', ParseUUIDPipe) destinationId: string,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    return this.destinationsService.resume(projectId, destinationId, user?.id ?? null);
  }

  @Post(':destinationId/rotate-secret')
  @ApiOperation({ summary: 'Rotate outbound X-Valvelane-Signature signing secret' })
  rotateSecret(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('destinationId', ParseUUIDPipe) destinationId: string,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body() dto: RotateDestinationSecretDto,
  ) {
    return this.destinationsService.rotateSecret(projectId, destinationId, user?.id ?? null, dto);
  }

  @Delete(':destinationId')
  @ApiOperation({ summary: 'Archive destination and its active routes' })
  archive(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('destinationId', ParseUUIDPipe) destinationId: string,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    return this.destinationsService.archive(projectId, destinationId, user?.id ?? null);
  }
}
