import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { FastifyRequest } from 'fastify';

export interface ProjectContext {
  id: string;
  organizationId: string;
  name: string;
}

export const CurrentProject = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): ProjectContext | undefined => {
    const request = ctx.switchToHttp().getRequest<FastifyRequest & { project?: ProjectContext }>();
    return request.project;
  },
);
