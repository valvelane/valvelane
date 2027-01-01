export interface SandboxLimits {
  maxOrganizationsPerUser: number;
  maxEndpointsPerOrg: number;
  maxDestinationsPerOrg: number;
  maxRoutesPerOrg: number;
  monthlyEventLimitPerOrg: number;
}

export const SANDBOX_LIMITS: SandboxLimits = {
  maxOrganizationsPerUser: 2,
  maxEndpointsPerOrg: 3,
  maxDestinationsPerOrg: 3,
  maxRoutesPerOrg: 5,
  monthlyEventLimitPerOrg: 5000,
};
