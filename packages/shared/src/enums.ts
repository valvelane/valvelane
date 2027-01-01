export enum MembershipRole {
  OWNER = 'OWNER',
  ADMIN = 'ADMIN',
  MEMBER = 'MEMBER',
}

export enum WebhookProvider {
  GENERIC = 'GENERIC',
  PAYSTACK = 'PAYSTACK',
  FLUTTERWAVE = 'FLUTTERWAVE',
  STRIPE = 'STRIPE',
  GITHUB = 'GITHUB',
  SHOPIFY = 'SHOPIFY',
}

export enum VerificationMode {
  REQUIRED = 'REQUIRED',
  OPTIONAL = 'OPTIONAL',
  NONE = 'NONE',
}

export enum DestinationStatus {
  ACTIVE = 'ACTIVE',
  PAUSED = 'PAUSED',
  CIRCUIT_OPEN = 'CIRCUIT_OPEN',
}

export enum DeliveryStatus {
  PENDING = 'PENDING',
  PROCESSING = 'PROCESSING',
  RETRYING = 'RETRYING',
  DELIVERED = 'DELIVERED',
  FAILED = 'FAILED',
  PAUSED = 'PAUSED',
}
