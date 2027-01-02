import { PrismaClient, MembershipRole, WebhookProvider, VerificationMode, DestinationStatus } from '@prisma/client';
import { randomBytes, scryptSync } from 'crypto';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const passwordSalt = randomBytes(16).toString('hex');
  const passwordHash = `scrypt:${passwordSalt}:${scryptSync('Password123!', passwordSalt, 64).toString('hex')}`;

  const user = await prisma.user.upsert({
    where: { email: 'demo@valvelane.com' },
    update: {},
    create: {
      email: 'demo@valvelane.com',
      fullName: 'Valvelane Demo',
      passwordHash,
      emailVerifiedAt: new Date(),
    },
  });

  const organization = await prisma.organization.upsert({
    where: { slug: 'demo-workspace' },
    update: {},
    create: {
      name: 'Demo Workspace',
      slug: 'demo-workspace',
    },
  });

  await prisma.membership.upsert({
    where: {
      userId_organizationId: {
        userId: user.id,
        organizationId: organization.id,
      },
    },
    update: {},
    create: {
      userId: user.id,
      organizationId: organization.id,
      role: MembershipRole.OWNER,
    },
  });

  let project = await prisma.project.findFirst({
    where: { organizationId: organization.id, name: 'Default Project' },
  });

  if (!project) {
    project = await prisma.project.create({
      data: {
        organizationId: organization.id,
        name: 'Default Project',
      },
    });
  }

  const endpoint = await prisma.endpoint.upsert({
    where: { publicToken: 'ep_demo_local_0000000000000001' },
    update: {},
    create: {
      projectId: project.id,
      name: 'Demo Generic Endpoint',
      publicToken: 'ep_demo_local_0000000000000001',
      provider: WebhookProvider.GENERIC,
      verificationMode: VerificationMode.NONE,
    },
  });

  let destination = await prisma.destination.findFirst({
    where: { projectId: project.id, name: 'Local Demo Receiver' },
  });

  if (!destination) {
    destination = await prisma.destination.create({
      data: {
        projectId: project.id,
        name: 'Local Demo Receiver',
        url: 'http://localhost:3001/webhooks',
        signingSecretEncrypted: 'dev_placeholder_secret',
        timeoutMs: 10000,
        maxAttempts: 5,
        status: DestinationStatus.ACTIVE,
      },
    });
  }

  await prisma.route.upsert({
    where: {
      endpointId_destinationId: {
        endpointId: endpoint.id,
        destinationId: destination.id,
      },
    },
    update: {},
    create: {
      projectId: project.id,
      endpointId: endpoint.id,
      destinationId: destination.id,
      isActive: true,
    },
  });

  console.log('Seed completed:', {
    userEmail: user.email,
    organizationSlug: organization.slug,
    projectId: project.id,
    endpointToken: endpoint.publicToken,
    destinationUrl: destination.url,
  });
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
