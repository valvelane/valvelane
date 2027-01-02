import { Global, Module } from '@nestjs/common';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { ProjectAccessGuard } from '../../common/guards/project-access.guard';
import { SessionOrApiKeyGuard } from '../../common/guards/session-or-api-key.guard';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { SessionAuthGuard } from './guards/session-auth.guard';

@Global()
@Module({
  controllers: [AuthController],
  providers: [AuthService, SessionAuthGuard, SessionOrApiKeyGuard, OrgRoleGuard, ProjectAccessGuard],
  exports: [AuthService, SessionAuthGuard, SessionOrApiKeyGuard, OrgRoleGuard, ProjectAccessGuard],
})
export class AuthModule {}
