import { Controller, HttpCode, HttpStatus, Param, Post, RawBodyRequest, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { FastifyRequest } from 'fastify';
import { IngestService } from './ingest.service';

@ApiTags('Ingest')
@Controller('ingest')
export class IngestController {
  constructor(private readonly ingestService: IngestService) {}

  @Post(':publicToken')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Receive and buffer a provider webhook by endpoint public token' })
  async ingest(
    @Param('publicToken') publicToken: string,
    @Req() request: RawBodyRequest<FastifyRequest>,
  ) {
    const rawBody =
      request.rawBody ??
      Buffer.from(
        typeof request.body === 'string'
          ? request.body
          : JSON.stringify(request.body ?? {}),
        'utf8',
      );

    return this.ingestService.ingest(
      publicToken,
      rawBody,
      request.headers,
      request.ip ?? null,
    );
  }
}
