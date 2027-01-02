import { SsrfBlockedException } from '../exceptions/domain.exceptions';
import { isPrivateOrReservedIp, validateDestinationUrl } from './ssrf.util';

describe('ssrf.util', () => {
  describe('isPrivateOrReservedIp', () => {
    it('blocks private, loopback, and metadata IPv4 addresses', () => {
      expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
      expect(isPrivateOrReservedIp('10.0.0.1')).toBe(true);
      expect(isPrivateOrReservedIp('172.16.0.1')).toBe(true);
      expect(isPrivateOrReservedIp('192.168.1.10')).toBe(true);
      expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
      expect(isPrivateOrReservedIp('0.0.0.0')).toBe(true);
    });

    it('blocks private, loopback, and IPv4-mapped IPv6 addresses', () => {
      expect(isPrivateOrReservedIp('::1')).toBe(true);
      expect(isPrivateOrReservedIp('::')).toBe(true);
      expect(isPrivateOrReservedIp('fc00::1')).toBe(true);
      expect(isPrivateOrReservedIp('fe80::1')).toBe(true);
      expect(isPrivateOrReservedIp('::ffff:127.0.0.1')).toBe(true);
      expect(isPrivateOrReservedIp('::ffff:169.254.169.254')).toBe(true);
    });

    it('allows public IPv4 and IPv6 addresses', () => {
      expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
      expect(isPrivateOrReservedIp('1.1.1.1')).toBe(false);
      expect(isPrivateOrReservedIp('2606:4700:4700::1111')).toBe(false);
    });
  });

  describe('validateDestinationUrl', () => {
    it('rejects non-HTTPS and private/local targets in production mode', () => {
      expect(() => validateDestinationUrl('http://api.example.com/hook', false)).toThrow(
        SsrfBlockedException,
      );
      expect(() => validateDestinationUrl('https://localhost/hook', false)).toThrow(
        SsrfBlockedException,
      );
      expect(() => validateDestinationUrl('https://127.0.0.1/hook', false)).toThrow(
        SsrfBlockedException,
      );
      expect(() => validateDestinationUrl('https://169.254.169.254/latest', false)).toThrow(
        SsrfBlockedException,
      );
      expect(() => validateDestinationUrl('ftp://api.example.com/file', true)).toThrow(
        SsrfBlockedException,
      );
    });

    it('allows public HTTPS URLs in production and localhost HTTP when allowPrivate is true', () => {
      const prodUrl = validateDestinationUrl('https://api.example.com/webhooks', false);
      expect(prodUrl.hostname).toBe('api.example.com');

      const localUrl = validateDestinationUrl('http://localhost:3001/webhooks', true);
      expect(localUrl.hostname).toBe('localhost');
    });
  });
});
