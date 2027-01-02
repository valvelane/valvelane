import { Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { ProjectAccessGuard } from '../../common/guards/project-access.guard';
import { SessionOrApiKeyGuard } from '../../common/guards/session-or-api-key.guard';
import { ListEventsQueryDto } from './dto/list-events-query.dto';
import { EventsService } from './events.service';

@ApiTags('Events')
@ApiCookieAuth()
@ApiSecurity('api-key')
@UseGuards(SessionOrApiKeyGuard, ProjectAccessGuard)
@Controller('projects/:projectId/events')
export class EventsController {
  constructor(private readonly eventsService: EventsService) {}

  @Get()
  @ApiOperation({ summary: 'List paginated inbound events for a project' })
  list(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query() query: ListEventsQueryDto,
  ) {
    return this.eventsService.list(projectId, query);
  }

  @Get(':eventId')
  @ApiOperation({ summary: 'Get full event payload, headers, and deliveries' })
  findOne(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('eventId', ParseUUIDPipe) eventId: string,
  ) {
    return this.eventsService.findOne(projectId, eventId);
  }

  @Post(':eventId/replay')
  @ApiOperation({ summary: 'Replay an event through its endpoint current active routes' })
  replay(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    return this.eventsService.replay(projectId, eventId, user?.id ?? null);
  }
}
