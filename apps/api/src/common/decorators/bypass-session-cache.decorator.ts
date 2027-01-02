import { SetMetadata } from '@nestjs/common';

export const BYPASS_SESSION_CACHE_KEY = 'bypassSessionCache';

export const BypassSessionCache = () => SetMetadata(BYPASS_SESSION_CACHE_KEY, true);
