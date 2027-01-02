import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { CurrentProject, ProjectContext } from '../../common/decorators/current-project.decorator';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { ProjectAccessGuard } from '../../common/guards/project-access.guard';
import { SessionOrApiKeyGuard } from '../../common/guards/session-or-api-key.guard';
import { CreateRouteDto } from './dto/create-route.dto';
import { UpdateRouteDto } from './dto/update-route.dto';
import { RoutesService } from './routes.service';

@ApiTags('Routes')
@ApiCookieAuth()
@ApiSecurity('api-key')
@UseGuards(SessionOrApiKeyGuard, ProjectAccessGuard)
@Controller('projects/:projectId/routes')
export class RoutesController {
  constructor(private readonly routesService: RoutesService) {}

  @Get()
  @ApiOperation({ summary: 'List active routes in a project' })
  list(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.routesService.list(projectId);
  }

  @Post()
  @ApiOperation({ summary: 'Connect an endpoint to a destination' })
  create(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @CurrentProject() project: ProjectContext,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body() dto: CreateRouteDto,
  ) {
    return this.routesService.create(projectId, project.organizationId, user?.id ?? null, dto);
  }

  @Patch(':routeId')
  @ApiOperation({ summary: 'Enable or disable a route' })
  update(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('routeId', ParseUUIDPipe) routeId: string,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body() dto: UpdateRouteDto,
  ) {
    return this.routesService.update(projectId, routeId, user?.id ?? null, dto);
  }

  @Delete(':routeId')
  @ApiOperation({ summary: 'Archive a route while preserving historical deliveries' })
  archive(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('routeId', ParseUUIDPipe) routeId: string,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    return this.routesService.archive(projectId, routeId, user?.id ?? null);
  }
}
