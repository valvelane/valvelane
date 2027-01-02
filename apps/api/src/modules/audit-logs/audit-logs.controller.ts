import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { ProjectAccessGuard } from '../../common/guards/project-access.guard';
import { SessionOrApiKeyGuard } from '../../common/guards/session-or-api-key.guard';
import { AuditLogsService } from './audit-logs.service';
import { ListAuditLogsQueryDto } from './dto/list-audit-logs-query.dto';

@ApiTags('Audit Logs')
@ApiCookieAuth()
@ApiSecurity('api-key')
@UseGuards(SessionOrApiKeyGuard, ProjectAccessGuard)
@Controller('projects/:projectId/audit-logs')
export class AuditLogsController {
  constructor(private readonly auditLogsService: AuditLogsService) {}

  @Get()
  @ApiOperation({ summary: 'List paginated audit logs for a project' })
  list(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query() query: ListAuditLogsQueryDto,
  ) {
    return this.auditLogsService.list(projectId, query);
  }
}
