import { Injectable } from '@nestjs/common';
import { RedisService } from '../../core/redis/redis.service';

@Injectable()
export class RateLimiterService {
  constructor(private readonly redisService: RedisService) {}

  async checkAndConsume(
    destinationId: string,
    rateLimitPerSec: number | null,
  ): Promise<{ allowed: boolean; delayMs: number }> {
    if (!rateLimitPerSec || rateLimitPerSec <= 0) {
      return { allowed: true, delayMs: 0 };
    }

    const nowMs = Date.now();
    const epochSecond = Math.floor(nowMs / 1000);
    const key = `rl:dest:${destinationId}:${epochSecond}`;

    try {
      const client = this.redisService.getClient();
      const count = await client.incr(key);
      if (count === 1) {
        await client.pexpire(key, 1500);
      }

      if (count <= rateLimitPerSec) {
        return { allowed: true, delayMs: 0 };
      }

      const msRemainingInWindow = 1000 - (nowMs % 1000);
      return { allowed: false, delayMs: Math.max(250, msRemainingInWindow) };
    } catch {
      return { allowed: true, delayMs: 0 };
    }
  }
}
