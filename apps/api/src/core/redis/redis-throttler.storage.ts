import { Injectable } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { RedisService } from './redis.service';

@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly redisService: RedisService) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const client = this.redisService.getClient();
    const redisKey = `throttle:${throttlerName}:${key}`;
    const ttlSeconds = Math.max(1, Math.ceil(ttl / 1000));

    const totalHits = await client.incr(redisKey);
    if (totalHits === 1) {
      await client.expire(redisKey, ttlSeconds);
    }

    const remainingTtl = await client.ttl(redisKey);
    const timeToExpire = remainingTtl > 0 ? remainingTtl * 1000 : ttl;

    if (totalHits > limit && blockDuration > 0) {
      const blockSeconds = Math.max(1, Math.ceil(blockDuration / 1000));
      await client.expire(redisKey, blockSeconds);
      return {
        totalHits,
        timeToExpire: blockSeconds * 1000,
        isBlocked: true,
        timeToBlockExpire: blockSeconds * 1000,
      };
    }

    return {
      totalHits,
      timeToExpire,
      isBlocked: false,
      timeToBlockExpire: 0,
    };
  }
}
