import express from 'express';
import request from 'supertest';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import userEntityRouter from '~/controllers/user-entity';
import prisma from '~/prisma';
import {
  Entity,
  EntityAndUserRelations,
  EntityRelationStatus,
  EntityRelationType,
  EntityTypes,
  UserRoles,
} from '@prisma/client';

// Mock third-party side effects
vi.mock('~/third-parties/brevo', () => ({
  linkBrevoCompanyToContact: vi.fn().mockResolvedValue(undefined),
  unlinkBrevoCompanyToContact: vi.fn().mockResolvedValue(undefined),
  createBrevoContact: vi.fn().mockResolvedValue(undefined),
  updateBrevoContact: vi.fn().mockResolvedValue(undefined),
  updateBrevoChasseurDeal: vi.fn().mockResolvedValue(undefined),
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));

// Mock Passport to not require auth in tests
vi.mock('passport', () => {
  const authenticateMock = vi.fn(() => (req: any, res: any, next: any) => {
    const userHeader = req.get('x-test-user');
    if (userHeader) {
      req.user = JSON.parse(userHeader);
      next();
    } else {
      // Simulate Passport failing auth with failWithError: true
      const err = new Error('Unauthorized');
      (err as any).status = 401;
      next(err);
    }
  });

  return {
    default: {
      authenticate: authenticateMock,
    },
    authenticate: authenticateMock,
  };
});

vi.mock('~/service/notifications', () => ({
  default: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('~/third-parties/sentry', () => ({
  capture: vi.fn(),
  captureException: vi.fn(),
}));

// Test users
const regularUser: {
  id: string;
  email: string;
  prenom: string;
  nom_de_famille: string;
  roles: UserRoles[];
} = {
  id: 'user-1',
  email: 'user1@example.com',
  prenom: 'Jean',
  nom_de_famille: 'Dupont',
  roles: [UserRoles.CHASSEUR],
};

const platformAdmin = {
  id: 'admin-1',
  email: 'admin@example.com',
  prenom: 'Admin',
  nom_de_famille: 'User',
  isZacharieAdmin: true,
};

const otherUser = {
  id: 'user-2',
  email: 'user2@example.com',
  roles: [UserRoles.CHASSEUR],
};

const testEntity: Partial<Entity> = {
  id: 'entity-1',
  nom_d_usage: 'Test ETG',
  type: EntityTypes.ETG,
  deleted_at: null,
};

const app = express();
app.use(express.json());
app.use('/user-entity/', userEntityRouter);

function authed(req: request.Test, user = regularUser) {
  return req.set('x-test-user', JSON.stringify(user));
}

const BASE = '/user-entity/';

describe('POST /user-entity/', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('authentication', () => {
    test('unauthenticated → 401', async () => {
      await request(app)
        .post(BASE)
        .send({
          owner_id: 'user-1',
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        })
        .expect(401);
    });
  });

  describe('authorization', () => {
    test('regular user managing their own entity → allowed', async () => {
      vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
      vi.mocked(prisma.entity.findFirst).mockResolvedValue(testEntity as any);
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValueOnce(null); // no duplicate
      const createdRelation: EntityAndUserRelations = {
        id: 'rel-1',
        owner_id: regularUser.id,
        entity_id: 'entity-1',
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.REQUESTED,
        deleted_at: null,
        created_at: new Date().toISOString() as unknown as Date,
        updated_at: new Date().toISOString() as unknown as Date,
        is_synced: true,
        brevo_id: null,
      };
      vi.mocked(prisma.entityAndUserRelations.create).mockResolvedValue(createdRelation);

      const res = await authed(
        request(app).post(BASE).send({
          owner_id: regularUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        ok: true,
        error: '',
        data: {
          relation: createdRelation,
          entity: testEntity,
        },
      });
    });

    test('regular user trying to manage another user → 403', async () => {
      const res = await authed(
        request(app).post(BASE).send({
          owner_id: otherUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(403);
    });

    // un admin d'entité invite (POST /user/invite-user) : il ne rattache pas directement un autre compte
    test.each([EntityRelationStatus.MEMBER, EntityRelationStatus.ADMIN, undefined])(
      'entity admin cannot attach another user to their entity (status %s) → 403',
      async (status) => {
        vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
        vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValue({
          id: 'rel-admin',
          status: EntityRelationStatus.ADMIN,
        } as any);

        const res = await authed(
          request(app).post(BASE).send({
            owner_id: otherUser.id,
            entity_id: 'entity-1',
            relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
            status,
          }),
          regularUser
        );

        expect(res.status).toBe(403);
        expect(prisma.entityAndUserRelations.create).not.toHaveBeenCalled();
      }
    );

    // les pouvoirs d'admin Zacharie passent par /admin/user-entity (ProConnect)
    test('platform admin without entity admin relation cannot manage another user → 403', async () => {
      vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);

      const res = await authed(
        request(app).post(BASE).send({
          owner_id: otherUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        platformAdmin as any
      );

      expect(res.status).toBe(403);
      expect(prisma.entityAndUserRelations.create).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    test('missing owner_id → 406 (schema validation)', async () => {
      const res = await authed(
        request(app).post(BASE).send({
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(406);
    });

    test('missing entity_id → 400', async () => {
      const res = await authed(
        request(app).post(BASE).send({
          owner_id: regularUser.id,
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(400);
    });

    test('missing relation → 400', async () => {
      const res = await authed(
        request(app).post(BASE).send({ owner_id: regularUser.id, entity_id: 'entity-1' }),
        regularUser
      );

      expect(res.status).toBe(400);
    });

    test('duplicate relation → 409', async () => {
      const existingRelation: EntityAndUserRelations = {
        id: 'rel-existing',
        owner_id: regularUser.id,
        entity_id: 'entity-1',
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.REQUESTED,
        deleted_at: null,
        created_at: new Date().toISOString() as unknown as Date,
        updated_at: new Date().toISOString() as unknown as Date,
        is_synced: true,
        brevo_id: null,
      };
      vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
      vi.mocked(prisma.entity.findFirst).mockResolvedValue(testEntity as any);
      // @ts-expect-error
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockImplementation((args: any) => {
        // Check for duplicate: where has owner_id, entity_id, relation, deleted_at
        if (args.where?.relation && !args.where?.status) {
          return Promise.resolve(existingRelation);
        }
        // Check for admin: where has owner_id, entity_id, status
        if (args.where?.status === EntityRelationStatus.ADMIN) {
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      });

      const res = await authed(
        request(app).post(BASE).send({
          owner_id: regularUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(409);
    });

    test('CCG entity not found by numero_ddecpp → 400', async () => {
      vi.mocked(prisma.entity.findFirst).mockResolvedValue(null);

      const res = await authed(
        request(app).post(BASE).send({
          owner_id: regularUser.id,
          numero_ddecpp: 'ccg-DEP-1',
          type: EntityTypes.CCG,
          relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(400);
    });

    test('CCG entity found by numero_ddecpp → 200', async () => {
      const ccgEntity = {
        ...testEntity,
        id: 'entity-ccg',
        type: EntityTypes.CCG,
        numero_ddecpp: 'ccg-dep-1',
      };
      vi.mocked(prisma.entity.findFirst).mockResolvedValue(ccgEntity as any);
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockImplementation(null);
      const createdRelation: EntityAndUserRelations = {
        id: 'rel-ccg',
        owner_id: regularUser.id,
        entity_id: 'entity-ccg',
        relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        status: EntityRelationStatus.REQUESTED,
        deleted_at: null,
        created_at: new Date().toISOString() as unknown as Date,
        updated_at: new Date().toISOString() as unknown as Date,
        is_synced: true,
        brevo_id: null,
      };
      vi.mocked(prisma.entityAndUserRelations.create).mockResolvedValue(createdRelation);

      const res = await authed(
        request(app).post(BASE).send({
          owner_id: regularUser.id,
          numero_ddecpp: 'CCG-DEP-1',
          type: EntityTypes.CCG,
          relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(200);
      expect(res.body.data.relation.entity_id).toBe('entity-ccg');
    });

    test('non-admin cannot set status', async () => {
      vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
      vi.mocked(prisma.entity.findFirst).mockResolvedValue(testEntity as any);
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockImplementation(null);
      const createdRelation: EntityAndUserRelations = {
        id: 'rel-1',
        owner_id: regularUser.id,
        entity_id: 'entity-1',
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.REQUESTED, // default, not what user sent
        deleted_at: null,
        created_at: new Date().toISOString() as unknown as Date,
        updated_at: new Date().toISOString() as unknown as Date,
        is_synced: true,
        brevo_id: null,
      };
      vi.mocked(prisma.entityAndUserRelations.create).mockResolvedValue(createdRelation);

      const res = await authed(
        request(app).post(BASE).send({
          owner_id: regularUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
          status: EntityRelationStatus.ADMIN, // basic user trying to set status should not be allowed
        }),
        regularUser
      );

      expect(res.status).toBe(200);
      // status should not have been forwarded to create
      const createCall = vi.mocked(prisma.entityAndUserRelations.create).mock.calls[0][0];
      expect(createCall.data).not.toHaveProperty('status');
      expect(res.body).toEqual({
        ok: true,
        error: '',
        data: {
          relation: createdRelation,
          entity: testEntity,
        },
      });
    });

    test('CAN_HANDLE relation triggers Brevo integration', async () => {
      // @ts-expect-error
      const { linkBrevoCompanyToContact } = await import('~/third-parties/brevo');
      vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
      vi.mocked(prisma.entity.findFirst).mockResolvedValue(testEntity as any);
      // @ts-expect-error
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockImplementation((args: any) => {
        if (args.where?.status === EntityRelationStatus.ADMIN) {
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      });
      const createdRelation: EntityAndUserRelations = {
        id: 'rel-1',
        owner_id: regularUser.id,
        entity_id: 'entity-1',
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.REQUESTED,
        deleted_at: null,
        created_at: new Date().toISOString() as unknown as Date,
        updated_at: new Date().toISOString() as unknown as Date,
        is_synced: true,
        brevo_id: null,
      };
      vi.mocked(prisma.entityAndUserRelations.create).mockResolvedValue(createdRelation);
      vi.mocked(prisma.entityAndUserRelations.findMany).mockResolvedValue([]); // no admin notifications

      const res = await authed(
        request(app).post(BASE).send({
          owner_id: regularUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(200);
      expect(linkBrevoCompanyToContact).toHaveBeenCalledWith(testEntity, regularUser);
    });

    test('non-CAN_HANDLE relations do not trigger Brevo', async () => {
      //
      // @ts-expect-error
      const { linkBrevoCompanyToContact } = await import('~/third-parties/brevo');
      vi.mocked(prisma.entity.findFirst).mockResolvedValue(testEntity as any);
      // @ts-expect-error
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockImplementation((args: any) => {
        if (args.where?.status === EntityRelationStatus.ADMIN) {
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      });
      const createdRelation: EntityAndUserRelations = {
        id: 'rel-transmit',
        owner_id: regularUser.id,
        entity_id: 'entity-1',
        relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        status: EntityRelationStatus.REQUESTED,
        deleted_at: null,
        created_at: new Date().toISOString() as unknown as Date,
        updated_at: new Date().toISOString() as unknown as Date,
        is_synced: true,
        brevo_id: null,
      };
      vi.mocked(prisma.entityAndUserRelations.create).mockResolvedValue(createdRelation);

      const res = await authed(
        request(app).post(BASE).send({
          owner_id: regularUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(200);
      expect(linkBrevoCompanyToContact).not.toHaveBeenCalled();
    });

    test('REQUESTED relation sends notification to entity admins', async () => {
      // @ts-expect-error
      const { default: sendNotification } = await import('~/service/notifications');
      vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
      vi.mocked(prisma.entity.findFirst).mockResolvedValue(testEntity as any);
      // @ts-expect-error
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockImplementation((args: any) => {
        if (args.where?.status === EntityRelationStatus.ADMIN) {
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      });
      const createdRelation: EntityAndUserRelations = {
        id: 'rel-1',
        owner_id: regularUser.id,
        entity_id: 'entity-1',
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.REQUESTED,
        deleted_at: null,
        created_at: new Date().toISOString() as unknown as Date,
        updated_at: new Date().toISOString() as unknown as Date,
        is_synced: true,
        brevo_id: null,
      };
      vi.mocked(prisma.entityAndUserRelations.create).mockResolvedValue(createdRelation);
      const adminUser = { ...regularUser, id: 'admin-user', prenom: 'Admin', nom_de_famille: 'Entity' };
      const adminRelation = {
        id: 'rel-admin',
        status: EntityRelationStatus.ADMIN,
        UserRelatedWithEntity: adminUser,
      };
      vi.mocked(prisma.entityAndUserRelations.findMany).mockResolvedValue([adminRelation as any]);

      const res = await authed(
        request(app).post(BASE).send({
          owner_id: regularUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(200);
      expect(sendNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          user: adminUser,
          notificationLogAction: `NEW_USER_IN_ENTITY_entity-1`,
        })
      );
    });

    describe('association de chasse sans membre (ex. importée par l’équipe Zacharie)', () => {
      const associationDeChasse: Partial<Entity> = {
        id: 'entity-pd',
        nom_d_usage: '4111101 ANDREST',
        code_postal: '65800',
        ville: 'AUREILHAN',
        type: EntityTypes.PREMIER_DETENTEUR,
        deleted_at: null,
      };

      function mockAssociation({ hasMembers }: { hasMembers: boolean }) {
        vi.mocked(prisma.entity.findUnique).mockResolvedValue(associationDeChasse as any);
        // @ts-expect-error
        vi.mocked(prisma.entityAndUserRelations.findFirst).mockImplementation((args: any) => {
          // recherche d'un membre ou admin existant (règle du premier utilisateur)
          if (args.where?.status?.in) {
            return Promise.resolve(hasMembers ? ({ id: 'rel-existing' } as any) : null);
          }
          return Promise.resolve(null);
        });
        // @ts-expect-error
        vi.mocked(prisma.entityAndUserRelations.create).mockImplementation((args: any) =>
          Promise.resolve({ id: 'rel-pd', status: EntityRelationStatus.REQUESTED, ...args.data })
        );
        vi.mocked(prisma.entityAndUserRelations.findMany).mockResolvedValue([]);
      }

      const joinRequest = () =>
        authed(
          request(app).post(BASE).send({
            owner_id: regularUser.id,
            entity_id: 'entity-pd',
            relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
            status: EntityRelationStatus.REQUESTED,
          }),
          regularUser
        );

      test('le premier chasseur qui la rejoint en devient admin et l’équipe Zacharie est prévenue', async () => {
        // @ts-expect-error
        const { sendEmail } = await import('~/third-parties/brevo');
        mockAssociation({ hasMembers: false });

        const res = await joinRequest();

        expect(res.status).toBe(200);
        expect(res.body.data.relation.status).toBe(EntityRelationStatus.ADMIN);
        expect(sendEmail).toHaveBeenCalledWith(
          expect.objectContaining({
            emails: ['contact@zacharie.beta.gouv.fr'],
            subject: "Premier membre d'une association de chasse : 4111101 ANDREST",
          })
        );
      });

      test('un chasseur qui rejoint une association avec des membres reste en attente, sans email à l’équipe', async () => {
        // @ts-expect-error
        const { sendEmail } = await import('~/third-parties/brevo');
        mockAssociation({ hasMembers: true });

        const res = await joinRequest();

        expect(res.status).toBe(200);
        expect(res.body.data.relation.status).toBe(EntityRelationStatus.REQUESTED);
        expect(sendEmail).not.toHaveBeenCalled();
      });

      test('un chasseur déjà rattaché à 10 associations (demandes en attente comprises) ne peut pas en rejoindre une 11e', async () => {
        mockAssociation({ hasMembers: true });
        vi.mocked(prisma.entityAndUserRelations.count).mockResolvedValueOnce(10);

        const res = await joinRequest();

        expect(res.status).toBe(409);
        expect(res.body.error).toBe('Vous ne pouvez pas être rattaché à plus de 10 associations de chasse.');
        expect(prisma.entityAndUserRelations.create).not.toHaveBeenCalled();
      });

      test('un chasseur rattaché à 9 associations peut en rejoindre une 10e', async () => {
        mockAssociation({ hasMembers: true });
        vi.mocked(prisma.entityAndUserRelations.count).mockResolvedValueOnce(9);

        const res = await joinRequest();

        expect(res.status).toBe(200);
        expect(prisma.entityAndUserRelations.create).toHaveBeenCalledOnce();
      });
    });

    test('REQUESTED relation by non-CHASSEUR is blocked from notifying admins', async () => {
      // Guard rail: only CHASSEUR users may legitimately reach the REQUESTED notification path.
      // Frontend already prevents it; the backend throws to trip Sentry if anything bypasses.
      // The relation row IS still persisted (guard is after create, by design).
      // @ts-expect-error
      const { default: sendNotification } = await import('~/service/notifications');
      const etgUser = { ...regularUser, id: 'etg-user', roles: [UserRoles.ETG] };
      vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
      vi.mocked(prisma.entity.findFirst).mockResolvedValue(testEntity as any);
      // @ts-expect-error
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockImplementation((args: any) => {
        if (args.where?.status === EntityRelationStatus.ADMIN) {
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      });
      const createdRelation: EntityAndUserRelations = {
        id: 'rel-1',
        owner_id: etgUser.id,
        entity_id: 'entity-1',
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.REQUESTED,
        deleted_at: null,
        created_at: new Date().toISOString() as unknown as Date,
        updated_at: new Date().toISOString() as unknown as Date,
        is_synced: true,
        brevo_id: null,
      };
      vi.mocked(prisma.entityAndUserRelations.create).mockResolvedValue(createdRelation);

      const res = await authed(
        request(app).post(BASE).send({
          owner_id: etgUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        etgUser
      );

      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(sendNotification).not.toHaveBeenCalled();
      expect(prisma.entityAndUserRelations.findMany).not.toHaveBeenCalled();
      expect(prisma.entityAndUserRelations.create).toHaveBeenCalledOnce();
    });
  });

  describe('IDOR / cross-boundary', () => {
    test('user cannot modify relations outside their entity', async () => {
      // User-1 tries to create relation for otherUser at entity-2
      vi.mocked(prisma.entity.findUnique).mockResolvedValue({ ...testEntity, id: 'entity-2' } as any);

      const res = await authed(
        request(app).post(BASE).send({
          owner_id: otherUser.id,
          entity_id: 'entity-2',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(403); // blocked: not admin of entity-2
    });
  });
});

describe('PUT /user-entity/', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('authentication', () => {
    test('unauthenticated → 401', async () => {
      await request(app)
        .put(BASE)
        .send({
          owner_id: 'user-1',
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        })
        .expect(401);
    });
  });

  describe('update', () => {
    test('relation not found → 404', async () => {
      vi.mocked(prisma.entityAndUserRelations.findFirst)
        .mockResolvedValueOnce(null) // isEntityAdmin check
        .mockResolvedValueOnce(null); // find existing relation

      const res = await authed(
        request(app).put(BASE).send({
          owner_id: regularUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(404);
    });

    test('regular user can not update status → 200', async () => {
      const existingRelation: EntityAndUserRelations = {
        id: 'rel-1',
        owner_id: regularUser.id,
        entity_id: 'entity-1',
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.REQUESTED,
        deleted_at: null,
        created_at: new Date().toISOString() as unknown as Date,
        updated_at: new Date().toISOString() as unknown as Date,
        is_synced: true,
        brevo_id: null,
      };
      vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
      // @ts-expect-error
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockImplementation((args: any) => {
        // Admin check
        if (args.where?.status === EntityRelationStatus.ADMIN) {
          return Promise.resolve(null);
        }
        // Find existing relation for update
        return Promise.resolve(existingRelation);
      });
      vi.mocked(prisma.entityAndUserRelations.update).mockResolvedValue(existingRelation);

      const res = await authed(
        request(app).put(BASE).send({
          owner_id: regularUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
          status: EntityRelationStatus.MEMBER,
        }),
        regularUser
      );

      expect(res.status).toBe(200);
      const updateCall = vi.mocked(prisma.entityAndUserRelations.update).mock.calls[0][0];
      expect(updateCall.data).not.toHaveProperty('status');
      expect(res.body).toEqual({
        ok: true,
        error: '',
        data: {
          relation: existingRelation,
          entity: testEntity,
        },
      });
    });

    test('platform admin cannot update status of a relation → status ignored', async () => {
      const existingRelation: EntityAndUserRelations = {
        id: 'rel-1',
        owner_id: platformAdmin.id,
        entity_id: 'entity-1',
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.REQUESTED,
        deleted_at: null,
        created_at: new Date().toISOString() as unknown as Date,
        updated_at: new Date().toISOString() as unknown as Date,
        is_synced: true,
        brevo_id: null,
      };
      vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
      vi.mocked(prisma.entityAndUserRelations.findFirst)
        .mockResolvedValueOnce(null) // not entity admin
        .mockResolvedValueOnce(existingRelation);
      vi.mocked(prisma.entityAndUserRelations.update).mockResolvedValue(existingRelation);

      const res = await authed(
        request(app).put(BASE).send({
          owner_id: platformAdmin.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
          status: EntityRelationStatus.ADMIN,
        }),
        platformAdmin as any
      );

      expect(res.status).toBe(200);
      const updateCall = vi.mocked(prisma.entityAndUserRelations.update).mock.calls[0][0];
      expect(updateCall.data).not.toHaveProperty('status');
    });

    test('missing relation → 400', async () => {
      const res = await authed(
        request(app).put(BASE).send({ owner_id: regularUser.id, entity_id: 'entity-1' }),
        regularUser
      );

      expect(res.status).toBe(400);
    });

    test('missing entity_id → 400', async () => {
      const res = await authed(
        request(app).put(BASE).send({
          owner_id: regularUser.id,
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(400);
    });

    test('regular user cannot update another user relation → 403', async () => {
      vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
      // @ts-expect-error
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockImplementation((args: any) => {
        // Admin check
        if (args.where?.status === EntityRelationStatus.ADMIN) {
          return Promise.resolve(null);
        }
        // Existing relation lookup
        return Promise.resolve(null);
      });

      const res = await authed(
        request(app).put(BASE).send({
          owner_id: otherUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(403);
    });

    test('entity admin can update status in their entity', async () => {
      const existingRelation: EntityAndUserRelations = {
        id: 'rel-1',
        owner_id: otherUser.id,
        entity_id: 'entity-1',
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.REQUESTED,
        deleted_at: null,
        created_at: new Date().toISOString() as unknown as Date,
        updated_at: new Date().toISOString() as unknown as Date,
        is_synced: true,
        brevo_id: null,
      };
      const updatedRelation: EntityAndUserRelations = {
        ...existingRelation,
        status: EntityRelationStatus.ADMIN,
      };
      vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
      // @ts-expect-error
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockImplementation((args: any) => {
        // Admin check returns the entity admin relation
        if (args.where?.status === EntityRelationStatus.ADMIN && args.where?.owner_id === regularUser.id) {
          return Promise.resolve({ id: 'rel-admin', status: EntityRelationStatus.ADMIN } as any);
        }
        // Find existing relation
        return Promise.resolve(existingRelation);
      });
      vi.mocked(prisma.entityAndUserRelations.update).mockResolvedValue(updatedRelation);

      const res = await authed(
        request(app).put(BASE).send({
          owner_id: otherUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
          status: EntityRelationStatus.ADMIN,
        }),
        regularUser
      );

      expect(res.status).toBe(200);
      const updateCall = vi.mocked(prisma.entityAndUserRelations.update).mock.calls[0][0];
      expect(updateCall.data).toHaveProperty('status', EntityRelationStatus.ADMIN);
    });
  });

  describe('invitation (relation INVITED créée par un admin de l’entité)', () => {
    const invitedRelation: EntityAndUserRelations = {
      id: 'rel-invited',
      owner_id: otherUser.id,
      entity_id: 'entity-1',
      relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
      status: EntityRelationStatus.INVITED,
      deleted_at: null,
      created_at: new Date().toISOString() as unknown as Date,
      updated_at: new Date().toISOString() as unknown as Date,
      is_synced: true,
      brevo_id: null,
    };

    function mockRelations(existingRelation: EntityAndUserRelations) {
      vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
      // @ts-expect-error
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockImplementation((args: any) => {
        // regularUser est admin de l'entité
        if (args.where?.status === EntityRelationStatus.ADMIN) {
          return Promise.resolve(
            args.where?.owner_id === regularUser.id
              ? ({ id: 'rel-admin', status: EntityRelationStatus.ADMIN } as any)
              : null
          );
        }
        return Promise.resolve(existingRelation);
      });
      // @ts-expect-error
      vi.mocked(prisma.entityAndUserRelations.update).mockImplementation((args: any) =>
        Promise.resolve({ ...existingRelation, ...args.data })
      );
    }

    const putStatus = (owner_id: string, status: EntityRelationStatus, user: any) =>
      authed(
        request(app).put(BASE).send({
          owner_id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
          status,
        }),
        user
      );

    test.each([EntityRelationStatus.MEMBER, EntityRelationStatus.ADMIN])(
      'l’admin qui a invité ne peut pas valider l’invitation à sa place (%s) → 403',
      async (status) => {
        mockRelations(invitedRelation);
        const res = await putStatus(otherUser.id, status, regularUser);
        expect(res.status).toBe(403);
        expect(prisma.entityAndUserRelations.update).not.toHaveBeenCalled();
      }
    );

    test('l’invité accepte l’invitation → membre', async () => {
      mockRelations(invitedRelation);
      const res = await putStatus(otherUser.id, EntityRelationStatus.MEMBER, otherUser);
      expect(res.status).toBe(200);
      const updateCall = vi.mocked(prisma.entityAndUserRelations.update).mock.calls[0][0];
      expect(updateCall.data).toHaveProperty('status', EntityRelationStatus.MEMBER);
    });

    test('l’invité ne peut pas se nommer admin en acceptant → 403', async () => {
      mockRelations(invitedRelation);
      const res = await putStatus(otherUser.id, EntityRelationStatus.ADMIN, otherUser);
      expect(res.status).toBe(403);
      expect(prisma.entityAndUserRelations.update).not.toHaveBeenCalled();
    });

    test('l’invité refuse l’invitation : sa relation est supprimée', async () => {
      mockRelations(invitedRelation);
      vi.mocked(prisma.entityAndUserRelations.findMany).mockResolvedValue([]);
      const res = await authed(
        request(app).delete(BASE).send({
          owner_id: otherUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        otherUser as any
      );
      expect(res.status).toBe(200);
      expect(prisma.entityAndUserRelations.delete).toHaveBeenCalledWith({ where: { id: 'rel-invited' } });
    });

    test('un admin ne peut pas repasser une relation en invitation → 400', async () => {
      mockRelations({ ...invitedRelation, status: EntityRelationStatus.MEMBER });
      const res = await putStatus(otherUser.id, EntityRelationStatus.INVITED, regularUser);
      expect(res.status).toBe(400);
      expect(prisma.entityAndUserRelations.update).not.toHaveBeenCalled();
    });

    test('un utilisateur ne valide pas sa propre demande en attente', async () => {
      mockRelations({ ...invitedRelation, status: EntityRelationStatus.REQUESTED });
      const res = await putStatus(otherUser.id, EntityRelationStatus.MEMBER, otherUser);
      expect(res.status).toBe(200);
      const updateCall = vi.mocked(prisma.entityAndUserRelations.update).mock.calls[0][0];
      expect(updateCall.data).not.toHaveProperty('status');
    });
  });

  describe('IDOR / cross-boundary', () => {
    test('entity admin for entity-1 cannot modify entity-2 relations', async () => {
      // regularUser is admin of entity-1, but not entity-2
      vi.mocked(prisma.entity.findUnique).mockResolvedValue({ ...testEntity, id: 'entity-2' } as any);
      vi.mocked(prisma.entity.findFirst).mockResolvedValue({ ...testEntity, id: 'entity-2' } as any);
      // @ts-expect-error
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockImplementation((args: any) => {
        // Admin check for entity-2 → not admin
        if (args.where?.status === EntityRelationStatus.ADMIN) {
          return Promise.resolve(null);
        }
        // Duplicate check
        return Promise.resolve(null);
      });

      const res = await authed(
        request(app).post(BASE).send({
          owner_id: otherUser.id,
          entity_id: 'entity-2',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
          status: EntityRelationStatus.MEMBER,
        }),
        regularUser
      );

      expect(res.status).toBe(403); // blocked: not admin of entity-2, can't manage others
    });
  });
});

describe('DELETE /user-entity/', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: entity exists
    vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
    vi.mocked(prisma.entity.findFirst).mockResolvedValue(testEntity as any);
    // Default: not an entity admin
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValue(null);
  });

  describe('authentication', () => {
    test('unauthenticated → 401', async () => {
      await request(app)
        .delete(BASE)
        .send({
          owner_id: 'user-1',
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        })
        .expect(401);
    });
  });

  describe('delete action', () => {
    test('existing relation deleted → 200', async () => {
      const existingRelation: Partial<EntityAndUserRelations> = {
        id: 'rel-1',
        owner_id: regularUser.id,
        entity_id: 'entity-1',
        relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        deleted_at: null,
      };
      // Reset mocks and setup fresh for this test
      vi.mocked(prisma.entity.findUnique).mockReset();
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockReset();
      vi.mocked(prisma.entityAndUserRelations.delete).mockReset();

      vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
      vi.mocked(prisma.entityAndUserRelations.findFirst)
        .mockResolvedValueOnce(null) // isEntityAdmin check
        .mockResolvedValueOnce(existingRelation as any); // find relation to delete
      vi.mocked(prisma.entityAndUserRelations.delete).mockResolvedValue(existingRelation as any);

      const res = await authed(
        request(app).delete(BASE).send({
          owner_id: regularUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(200);
      expect(vi.mocked(prisma.entityAndUserRelations.delete)).toHaveBeenCalledOnce();
    });

    test('relation not found → still 200', async () => {
      // Reset mocks and setup fresh for this test
      vi.mocked(prisma.entity.findUnique).mockReset();
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockReset();
      vi.mocked(prisma.entityAndUserRelations.delete).mockReset();

      vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValue(null); // all findFirst calls return null

      const res = await authed(
        request(app).delete(BASE).send({
          owner_id: regularUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(200);
      expect(vi.mocked(prisma.entityAndUserRelations.delete)).not.toHaveBeenCalled();
    });

    test('CAN_HANDLE deletion triggers Brevo unlink', async () => {
      //
      // @ts-expect-error
      const { unlinkBrevoCompanyToContact } = await import('~/third-parties/brevo');
      const existingRelation: Partial<EntityAndUserRelations> = {
        id: 'rel-1',
        owner_id: regularUser.id,
        entity_id: 'entity-1',
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        deleted_at: null,
      };
      vi.mocked(prisma.entity.findUnique).mockReset();
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockReset();
      vi.mocked(prisma.entityAndUserRelations.delete).mockReset();

      vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
      // @ts-expect-error
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockImplementation((args: any) => {
        // Admin check
        if (args.where?.status === EntityRelationStatus.ADMIN) {
          return Promise.resolve(null);
        }
        // Find relation to delete
        return Promise.resolve(existingRelation);
      });
      vi.mocked(prisma.entityAndUserRelations.delete).mockResolvedValue(existingRelation as any);

      const res = await authed(
        request(app).delete(BASE).send({
          owner_id: regularUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(200);
      expect(unlinkBrevoCompanyToContact).toHaveBeenCalledWith(testEntity, regularUser);
    });

    test('non-CAN_HANDLE deletion does not trigger Brevo', async () => {
      //
      // @ts-expect-error
      const { unlinkBrevoCompanyToContact } = await import('~/third-parties/brevo');
      const existingRelation: Partial<EntityAndUserRelations> = {
        id: 'rel-transmit',
        owner_id: regularUser.id,
        entity_id: 'entity-1',
        relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        deleted_at: null,
      };
      vi.mocked(prisma.entity.findUnique).mockReset();
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockReset();
      vi.mocked(prisma.entityAndUserRelations.delete).mockReset();

      vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.entityAndUserRelations.delete).mockResolvedValue(existingRelation as any);

      const res = await authed(
        request(app).delete(BASE).send({
          owner_id: regularUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(200);
      expect(unlinkBrevoCompanyToContact).not.toHaveBeenCalled();
    });

    test('unauthenticated DELETE → 401', async () => {
      await request(app)
        .delete(BASE)
        .send({
          owner_id: 'user-1',
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        })
        .expect(401);
    });

    test('missing owner_id → 406 (schema validation)', async () => {
      const res = await authed(
        request(app).delete(BASE).send({
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(406);
    });

    test('missing relation → 400', async () => {
      const res = await authed(
        request(app).delete(BASE).send({
          owner_id: regularUser.id,
          entity_id: 'entity-1',
        }),
        regularUser
      );

      expect(res.status).toBe(400);
    });

    test('missing entity_id → 400', async () => {
      const res = await authed(
        request(app).delete(BASE).send({
          owner_id: regularUser.id,
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(400);
    });

    test('cannot delete another user relation without admin', async () => {
      vi.mocked(prisma.entity.findUnique).mockReset();
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockReset();

      vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
      // @ts-expect-error
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockImplementation((args: any) => {
        // Admin check - regularUser is not admin of entity-1 for otherUser
        if (args.where?.status === EntityRelationStatus.ADMIN) {
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      });

      const res = await authed(
        request(app).delete(BASE).send({
          owner_id: otherUser.id,
          entity_id: 'entity-1',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        }),
        regularUser
      );

      expect(res.status).toBe(403);
    });
  });
});

describe('CCG : seule l’équipe Zacharie gère les rattachements', () => {
  const ccg: Partial<Entity> = {
    id: 'ccg-1',
    nom_d_usage: 'Le renard',
    type: EntityTypes.CCG,
    deleted_at: null,
  };

  afterEach(() => {
    vi.clearAllMocks();
  });

  test('un admin du CCG ne peut pas y rattacher un autre utilisateur', async () => {
    vi.mocked(prisma.entity.findUnique).mockResolvedValue(ccg as any);
    vi.mocked(prisma.entity.findFirst).mockResolvedValue(ccg as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValue({
      status: EntityRelationStatus.ADMIN,
    } as any);
    await authed(request(app).post(BASE))
      .send({
        owner_id: otherUser.id,
        entity_id: 'ccg-1',
        relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        status: EntityRelationStatus.ADMIN,
      })
      .expect(403);
    expect(prisma.entityAndUserRelations.create).not.toHaveBeenCalled();
  });

  test('rejoindre un CCG donne le statut membre, jamais admin', async () => {
    vi.mocked(prisma.entity.findUnique).mockResolvedValue(ccg as any);
    vi.mocked(prisma.entity.findFirst).mockResolvedValue(ccg as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.entityAndUserRelations.create).mockResolvedValue({
      id: 'rel-ccg',
      owner_id: regularUser.id,
      entity_id: 'ccg-1',
      relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
      status: EntityRelationStatus.MEMBER,
    } as any);
    await authed(request(app).post(BASE))
      .send({
        owner_id: regularUser.id,
        entity_id: 'ccg-1',
        relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        status: EntityRelationStatus.ADMIN,
      })
      .expect(200);
    expect(prisma.entityAndUserRelations.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ status: EntityRelationStatus.MEMBER }),
    });
  });

  // sinon, deviner un numéro de CCG suffit à en devenir membre validé et à lister ses chasseurs
  test('un chasseur ne peut pas se déclarer membre (CAN_HANDLE) d’un CCG, même par son numéro', async () => {
    vi.mocked(prisma.entity.findUnique).mockResolvedValue(ccg as any);
    vi.mocked(prisma.entity.findFirst).mockResolvedValue(ccg as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValue(null);
    for (const body of [{ entity_id: 'ccg-1' }, { numero_ddecpp: '03-CCG-12', type: EntityTypes.CCG }]) {
      await authed(request(app).post(BASE))
        .send({
          owner_id: regularUser.id,
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
          ...body,
        })
        .expect(403);
    }
    expect(prisma.entityAndUserRelations.create).not.toHaveBeenCalled();
  });
});

describe('POST /user-entity : entité renvoyée', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  test('ne renvoie que les champs affichés sur une fiche (ni responsable, ni codes internes)', async () => {
    const fullCcg = {
      id: 'ccg-1',
      nom_d_usage: 'Le renard',
      type: EntityTypes.CCG,
      numero_ddecpp: '03-CCG-12',
      ccg_status: 'Pré-enregistré dans Zacharie',
      deleted_at: null as Date | null,
      nom_prenom_responsable: 'Secret Responsable',
      brevo_id: 'brevo-1',
      code_trichine: 'CG01',
      for_testing: false,
      scope_departements_codes: ['03'],
    };
    vi.mocked(prisma.entity.findFirst).mockResolvedValue(fullCcg as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.entityAndUserRelations.create).mockResolvedValue({
      id: 'rel-ccg',
      owner_id: regularUser.id,
      entity_id: 'ccg-1',
      relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
      status: EntityRelationStatus.MEMBER,
    } as any);
    const res = await authed(request(app).post(BASE))
      .send({
        owner_id: regularUser.id,
        relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        numero_ddecpp: '03-CCG-12',
        type: EntityTypes.CCG,
      })
      .expect(200);
    expect(res.body.data.entity).toMatchObject({
      id: 'ccg-1',
      nom_d_usage: 'Le renard',
      numero_ddecpp: '03-CCG-12',
      ccg_status: 'Pré-enregistré dans Zacharie',
    });
    for (const field of [
      'nom_prenom_responsable',
      'brevo_id',
      'code_trichine',
      'for_testing',
      'scope_departements_codes',
    ]) {
      expect(res.body.data.entity).not.toHaveProperty(field);
    }
  });
});
