import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { MembershipRole } from '@valvelane/shared';
import { FastifyRequest } from 'fastify';

export interface OrganizationContext {
  id: string;
  role: MembershipRole;
}

export const CurrentOrg = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): OrganizationContext | undefined => {
    const request = ctx
      .switchToHttp()
      .getRequest<FastifyRequest & { organization?: OrganizationContext }>();
    return request.organization;
  },
);
