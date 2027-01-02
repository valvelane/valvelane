import { Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { ProjectAccessGuard } from '../../common/guards/project-access.guard';
import { SessionOrApiKeyGuard } from '../../common/guards/session-or-api-key.guard';
import { DeliveriesService } from './deliveries.service';
import { ListDeliveriesQueryDto } from './dto/list-deliveries-query.dto';

@ApiTags('Deliveries')
@ApiCookieAuth()
@ApiSecurity('api-key')
@UseGuards(SessionOrApiKeyGuard, ProjectAccessGuard)
@Controller('projects/:projectId/deliveries')
export class DeliveriesController {
  constructor(private readonly deliveriesService: DeliveriesService) {}

  @Get()
  @ApiOperation({ summary: 'List paginated deliveries for a project' })
  list(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query() query: ListDeliveriesQueryDto,
  ) {
    return this.deliveriesService.list(projectId, query);
  }

  @Get(':deliveryId')
  @ApiOperation({ summary: 'Get delivery details with attempt timeline' })
  findOne(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('deliveryId', ParseUUIDPipe) deliveryId: string,
  ) {
    return this.deliveriesService.findOne(projectId, deliveryId);
  }

  @Post(':deliveryId/replay')
  @ApiOperation({ summary: 'Replay a delivery as a new delivery record' })
  replay(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('deliveryId', ParseUUIDPipe) deliveryId: string,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    return this.deliveriesService.replay(projectId, deliveryId, user?.id ?? null);
  }
}
