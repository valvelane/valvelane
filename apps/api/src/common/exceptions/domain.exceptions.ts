import { HttpException, HttpStatus } from '@nestjs/common';

export class DomainException extends HttpException {
  readonly code: string;

  constructor(code: string, message: string, status: HttpStatus) {
    super({ code, message }, status);
    this.code = code;
  }
}

export class SsrfBlockedException extends DomainException {
  constructor(message = 'Destination URL targets a blocked private or internal network address') {
    super('SSRF_BLOCKED', message, HttpStatus.BAD_REQUEST);
  }
}

export class InvalidWebhookSignatureException extends DomainException {
  constructor(message = 'Invalid webhook signature') {
    super('INVALID_WEBHOOK_SIGNATURE', message, HttpStatus.UNAUTHORIZED);
  }
}

export class QuotaExceededException extends DomainException {
  constructor(message = 'Monthly sandbox event quota exceeded') {
    super('QUOTA_EXCEEDED', message, HttpStatus.TOO_MANY_REQUESTS);
  }
}

export class TenantForbiddenException extends DomainException {
  constructor(message = 'You do not have access to this project resource') {
    super('TENANT_FORBIDDEN', message, HttpStatus.FORBIDDEN);
  }
}

export class ResourceConflictException extends DomainException {
  constructor(message = 'Resource already exists or conflicts with existing state') {
    super('RESOURCE_CONFLICT', message, HttpStatus.CONFLICT);
  }
}

export class PayloadTooLargeException extends DomainException {
  constructor(message = 'Webhook payload exceeds maximum allowed size') {
    super('PAYLOAD_TOO_LARGE', message, HttpStatus.PAYLOAD_TOO_LARGE);
  }
}

export class ReplayNotAllowedException extends DomainException {
  constructor(message = 'This delivery cannot be replayed in its current state') {
    super('REPLAY_NOT_ALLOWED', message, HttpStatus.UNPROCESSABLE_ENTITY);
  }
}
