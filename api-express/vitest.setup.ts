import { vi } from 'vitest';

// Mock Prisma for tests
vi.mock('./src/prisma', () => ({
  default: {
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn().mockResolvedValue([]),
    $transaction: vi.fn((operations: Array<Promise<unknown>>) => Promise.all(operations)),
    fei: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    carcasse: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    carcasseIntermediaire: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      upsert: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    log: {
      upsert: vi.fn(),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    apiKey: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    apiKeyLog: {
      create: vi.fn(),
    },
    apiKeyApprovalByUserOrEntity: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    entity: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
    },
    entityAndUserRelations: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    carcasseCertificat: {
      findFirst: vi.fn().mockResolvedValue(null),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
    },
    carcasseCertificatCarcasse: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
    },
    carcasseModificationRequest: {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    adminAuditLog: {
      create: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    securityLog: {
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    password: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
    },
    userRelations: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
    },
    officialCfei: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    notificationLog: {
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    trichineEchantillon: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    trichinePool: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    trichineFTP: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      update: vi.fn(),
    },
    trichineAlias: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    trichinePoolFTP: {
      create: vi.fn(),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    trichineDocument: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
      delete: vi.fn(),
    },
    emailEntrant: {
      upsert: vi.fn(),
      update: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    trichineNotification: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
    },
    trichineHistoriqueStatut: {
      create: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    statsRefNational: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
  },
}));

// Mock passport authentication for tests
vi.mock('passport', () => ({
  default: {
    authenticate: vi.fn((strategy: string, options: any) => (req: any, res: any, next: any) => {
      // 'user' strategy: set req.user from x-test-user header (JSON-encoded user object)
      if (strategy === 'user') {
        const testUser = req.headers['x-test-user'];
        if (!testUser) {
          return res.status(401).json({ ok: false, error: 'Unauthorized', message: 'Unauthenticated' });
        }
        try {
          req.user = JSON.parse(testUser);
        } catch {
          return res.status(401).json({ ok: false, error: 'Unauthorized', message: 'Invalid test user' });
        }
        return next();
      }

      // API key strategy (used by v1 routes)
      const authHeader = req.headers.authorization;

      if (!authHeader || authHeader === 'Bearer invalid-key') {
        return res.status(401).json({
          ok: false,
          error: 'Unauthorized',
          message: 'Invalid API key',
        });
      }

      if (authHeader === 'Bearer test-api-key') {
        req.apiKey = {
          id: 'test-key-id',
          active: true,
          expires_at: null,
          scopes: ['FEI_READ_FOR_ENTITY', 'CARCASSE_READ_FOR_ENTITY'],
          dedicated_to_entity_id: 'test-entity-id',
        };
        return next();
      }

      return res.status(401).json({
        ok: false,
        error: 'Unauthorized',
        message: 'Invalid API key',
      });
    }),
    initialize: vi.fn(() => (req: any, res: any, next: any) => next()),
    // appelé au chargement de middlewares/passport.ts (enregistrement des stratégies)
    use: vi.fn(),
  },
}));

// Mock the API utilities
vi.mock('./src/utils/api', async () => {
  const actual = await vi.importActual('./src/utils/api');
  return {
    ...actual,
    checkApiKeyIsValidMiddleware: vi.fn((scopes: any) => (req: any, res: any, next: any) => {
      // Mock successful scope validation for test API key
      if (req.apiKey && req.apiKey.id === 'test-key-id') {
        return next();
      }
      return res.status(401).json({
        ok: false,
        error: 'Unauthorized',
        message: 'Invalid API key scope',
      });
    }),
    getDedicatedEntityLinkedToApiKey: vi.fn().mockResolvedValue({
      id: 'test-entity-id',
      type: 'SVI',
      raison_sociale: 'Test Entity',
    }),
  };
});
