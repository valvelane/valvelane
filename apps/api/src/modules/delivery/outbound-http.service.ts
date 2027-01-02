import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import * as http from 'http';
import * as https from 'https';
import { SsrfBlockedException } from '../../common/exceptions/domain.exceptions';
import { createSsrfSafeLookup, validateDestinationUrl } from '../../common/security/ssrf.util';
import { appConfig } from '../../config/app.config';

const MAX_RESPONSE_BYTES = 16 * 1024;

export interface OutboundHttpRequest {
  url: string;
  body: string;
  contentType: string;
  headers: Record<string, string>;
  timeoutMs: number;
}

export interface OutboundHttpResult {
  statusCode: number | null;
  responseHeaders: Record<string, string | string[]> | null;
  responseBodyTruncated: string | null;
  latencyMs: number;
  errorCode: string | null;
  errorMessage: string | null;
  retryAfterSeconds: number | null;
}

@Injectable()
export class OutboundHttpService {
  constructor(
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
  ) {}

  async send(input: OutboundHttpRequest): Promise<OutboundHttpResult> {
    const startedAt = Date.now();
    const allowPrivate = this.config.security.allowPrivateDestinations;

    let parsedUrl: URL;
    try {
      parsedUrl = validateDestinationUrl(input.url, allowPrivate);
    } catch (error) {
      return {
        statusCode: null,
        responseHeaders: null,
        responseBodyTruncated: null,
        latencyMs: Date.now() - startedAt,
        errorCode: error instanceof SsrfBlockedException ? 'SSRF_BLOCKED' : 'INVALID_URL',
        errorMessage: error instanceof Error ? error.message : 'Invalid destination URL',
        retryAfterSeconds: null,
      };
    }

    const bodyBuffer = Buffer.from(input.body, 'utf8');
    const isHttps = parsedUrl.protocol === 'https:';
    const transport = isHttps ? https : http;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (result: OutboundHttpResult) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      const req = transport.request(
        parsedUrl,
        {
          method: 'POST',
          lookup: createSsrfSafeLookup(allowPrivate),
          headers: {
            ...input.headers,
            'content-type': input.contentType,
            'content-length': String(bodyBuffer.byteLength),
            'user-agent': 'Valvelane-Webhook-Dispatcher/1.0',
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          let truncated = false;

          res.on('data', (chunk: Buffer) => {
            if (totalBytes >= MAX_RESPONSE_BYTES) {
              return;
            }
            const remaining = MAX_RESPONSE_BYTES - totalBytes;
            if (chunk.length > remaining) {
              chunks.push(chunk.subarray(0, remaining));
              totalBytes = MAX_RESPONSE_BYTES;
              truncated = true;
              res.destroy();
            } else {
              chunks.push(chunk);
              totalBytes += chunk.length;
            }
          });

          const finalizeResponse = () => {
            const rawText = Buffer.concat(chunks).toString('utf8');
            const bodyText = truncated ? `${rawText}\n...[truncated at 16KB]` : rawText;
            const retryAfterSeconds = this.parseRetryAfter(res.headers['retry-after']);
            const statusCode = res.statusCode ?? null;
            finish({
              statusCode,
              responseHeaders: this.sanitizeHeaders(res.headers),
              responseBodyTruncated: bodyText,
              latencyMs: Date.now() - startedAt,
              errorCode: statusCode && statusCode >= 400 ? `HTTP_${statusCode}` : null,
              errorMessage:
                statusCode && statusCode >= 400 ? `Destination responded with HTTP ${statusCode}` : null,
              retryAfterSeconds,
            });
          };

          res.on('end', finalizeResponse);
          res.on('close', finalizeResponse);
        },
      );

      req.setTimeout(input.timeoutMs, () => {
        req.destroy(Object.assign(new Error(`Request timed out after ${input.timeoutMs}ms`), { code: 'ETIMEDOUT' }));
      });

      req.on('error', (error: NodeJS.ErrnoException) => {
        const isSsrf = error instanceof SsrfBlockedException;
        finish({
          statusCode: null,
          responseHeaders: null,
          responseBodyTruncated: null,
          latencyMs: Date.now() - startedAt,
          errorCode: isSsrf ? 'SSRF_BLOCKED' : (error.code ?? 'NETWORK_ERROR'),
          errorMessage: error.message,
          retryAfterSeconds: null,
        });
      });

      req.write(bodyBuffer);
      req.end();
    });
  }

  private parseRetryAfter(header: string | string[] | undefined): number | null {
    const raw = Array.isArray(header) ? header[0] : header;
    if (!raw) return null;

    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(3600, Math.ceil(seconds));
    }

    const targetTime = Date.parse(raw);
    if (!Number.isNaN(targetTime)) {
      const diffSeconds = Math.ceil((targetTime - Date.now()) / 1000);
      if (diffSeconds > 0) {
        return Math.min(3600, diffSeconds);
      }
    }

    return null;
  }

  private sanitizeHeaders(headers: http.IncomingHttpHeaders): Record<string, string | string[]> {
    const result: Record<string, string | string[]> = {};
    for (const [key, value] of Object.entries(headers)) {
      if (value !== undefined) {
        result[key] = value;
      }
    }
    return result;
  }
}
