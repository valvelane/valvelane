import * as dns from 'dns';
import * as net from 'net';
import { SsrfBlockedException } from '../exceptions/domain.exceptions';

const BLOCKED_HOSTNAMES = new Set(['localhost', 'metadata.google.internal']);

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function inIpv4Cidr(ip: string, cidrBase: string, prefixBits: number): boolean {
  const mask = prefixBits === 0 ? 0 : (~0 << (32 - prefixBits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(cidrBase) & mask);
}

function extractMappedIpv4(ip: string): string | null {
  const lower = ip.toLowerCase();
  if (!lower.startsWith('::ffff:')) {
    return null;
  }
  const rest = lower.slice(7);
  if (net.isIPv4(rest)) {
    return rest;
  }
  const hexParts = rest.split(':');
  if (hexParts.length === 2) {
    const high = parseInt(hexParts[0], 16);
    const low = parseInt(hexParts[1], 16);
    if (!Number.isNaN(high) && !Number.isNaN(low)) {
      return `${(high >> 8) & 0xff}.${high & 0xff}.${(low >> 8) & 0xff}.${low & 0xff}`;
    }
  }
  return null;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase().split('%')[0];

  if (net.isIPv4(normalized)) {
    return (
      inIpv4Cidr(normalized, '0.0.0.0', 8) ||
      inIpv4Cidr(normalized, '10.0.0.0', 8) ||
      inIpv4Cidr(normalized, '100.64.0.0', 10) ||
      inIpv4Cidr(normalized, '127.0.0.0', 8) ||
      inIpv4Cidr(normalized, '169.254.0.0', 16) ||
      inIpv4Cidr(normalized, '172.16.0.0', 12) ||
      inIpv4Cidr(normalized, '192.0.0.0', 24) ||
      inIpv4Cidr(normalized, '192.0.2.0', 24) ||
      inIpv4Cidr(normalized, '192.168.0.0', 16) ||
      inIpv4Cidr(normalized, '198.18.0.0', 15) ||
      inIpv4Cidr(normalized, '198.51.100.0', 24) ||
      inIpv4Cidr(normalized, '203.0.113.0', 24) ||
      inIpv4Cidr(normalized, '224.0.0.0', 4) ||
      inIpv4Cidr(normalized, '240.0.0.0', 4)
    );
  }

  if (net.isIPv6(normalized)) {
    const mappedV4 = extractMappedIpv4(normalized);
    if (mappedV4) {
      return isPrivateOrReservedIp(mappedV4);
    }

    if (normalized === '::' || normalized === '::1') {
      return true;
    }

    const firstSegment = parseInt(normalized.split(':')[0] || '0', 16);
    if ((firstSegment & 0xfe00) === 0xfc00) {
      return true;
    }
    if ((firstSegment & 0xffc0) === 0xfe80) {
      return true;
    }
    if ((firstSegment & 0xff00) === 0xff00) {
      return true;
    }
    return false;
  }

  return true;
}

export function validateDestinationUrl(rawUrl: string, allowPrivate: boolean): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedException('Invalid destination URL');
  }

  const allowedProtocols = allowPrivate ? ['https:', 'http:'] : ['https:'];
  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new SsrfBlockedException(
      allowPrivate
        ? 'Destination URL must use http or https'
        : 'Destination URL must use https in production',
    );
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!allowPrivate) {
    if (
      BLOCKED_HOSTNAMES.has(hostname) ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      hostname.endsWith('.localhost')
    ) {
      throw new SsrfBlockedException();
    }

    if (net.isIP(hostname) !== 0 && isPrivateOrReservedIp(hostname)) {
      throw new SsrfBlockedException();
    }
  }

  return parsed;
}

export async function assertHostResolvesSafely(
  hostname: string,
  allowPrivate: boolean,
): Promise<void> {
  if (allowPrivate) {
    return;
  }

  const cleanHost = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(cleanHost) !== 0) {
    if (isPrivateOrReservedIp(cleanHost)) {
      throw new SsrfBlockedException();
    }
    return;
  }

  const records = await dns.promises.lookup(cleanHost, { all: true });
  if (records.length === 0) {
    throw new SsrfBlockedException('Destination hostname did not resolve');
  }

  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new SsrfBlockedException();
    }
  }
}

export function createSsrfSafeLookup(allowPrivate: boolean) {
  return (
    hostname: string,
    options: dns.LookupOneOptions | dns.LookupAllOptions,
    callback: (
      err: NodeJS.ErrnoException | null,
      address: string | dns.LookupAddress[],
      family?: number,
    ) => void,
  ): void => {
    dns.lookup(hostname, options, (err, address, family) => {
      if (err) {
        callback(err, address, family);
        return;
      }

      if (!allowPrivate) {
        const addresses = Array.isArray(address)
          ? address.map((item) => item.address)
          : [address];
        if (addresses.some((ip) => isPrivateOrReservedIp(ip))) {
          callback(new SsrfBlockedException() as unknown as NodeJS.ErrnoException, address, family);
          return;
        }
      }

      callback(null, address, family);
    });
  };
}
