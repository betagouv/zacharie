import express from 'express';
import request from 'supertest';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import entiteRouter from '~/controllers/entite';
import prisma from '~/prisma';
import { sendEmail } from '~/third-parties/brevo';
import { inviteUser } from '~/utils/invite-user';
import { classifyDestinataire } from '~/utils/classify-destinataire';
import { findSameDestinataire } from '~/utils/match-destinataire-existant';
import { EntityRelationStatus, EntityRelationType, EntityTypes, UserRoles } from '@prisma/client';

vi.mock('~/third-parties/brevo', () => ({
  linkBrevoCompanyToContact: vi.fn().mockResolvedValue(undefined),
  createBrevoContact: vi.fn().mockImplementation(async (user) => user),
  updateBrevoContact: vi.fn().mockResolvedValue(undefined),
  updateOrCreateBrevoCompany: vi.fn().mockImplementation(async (entity) => entity),
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('~/utils/invite-user', () => ({
  inviteUser: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('~/utils/classify-destinataire', () => ({
  classifyDestinataire: vi.fn().mockResolvedValue('CIRCUIT_COURT'),
}));

vi.mock('~/utils/match-destinataire-existant', () => ({
  findSameDestinataire: vi.fn().mockResolvedValue(null),
}));

vi.mock('~/third-parties/sentry', () => ({
  capture: vi.fn(),
  captureException: vi.fn(),
}));

// vitest.setup.ts ne mocke pas entity.create ni user.create, utilisés par POST /partenaire
(prisma.entity as any).create = vi.fn();
(prisma.user as any).create = vi.fn();
(prisma.entity as any).update = vi.fn();
(prisma.user as any).update = vi.fn();

const app = express();
app.use(express.json());
app.use('/entite/', entiteRouter);

const regularUser = {
  id: 'user-1',
  email: 'user1@example.com',
  prenom: 'Jean',
  nom_de_famille: 'Dupont',
  roles: [UserRoles.CHASSEUR],
  activated: true,
  isZacharieAdmin: false,
};

function authed(req: request.Test, user: object = regularUser) {
  return req.set('x-test-user', JSON.stringify(user));
}

const PARTENAIRE_TYPES = [
  EntityTypes.COMMERCE_DE_DETAIL,
  EntityTypes.CANTINE_OU_RESTAURATION_COLLECTIVE,
  EntityTypes.ASSOCIATION_CARITATIVE,
  EntityTypes.REPAS_DE_CHASSE_OU_ASSOCIATIF,
  EntityTypes.CONSOMMATEUR_FINAL,
  EntityTypes.CIRCUIT_COURT,
];

describe('GET /entite/partenaires', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('unauthenticated → 401', async () => {
    await request(app).get('/entite/partenaires').expect(401);
  });

  test('ne renvoie que mes partenaires, avec ma seule relation et sans aucune donnée de contact', async () => {
    const myBoucherie = {
      id: 'boucherie-mine',
      type: EntityTypes.COMMERCE_DE_DETAIL,
      nom_d_usage: 'Ma Boucherie',
      raison_sociale: 'Ma Boucherie',
      siret: '12345678900012',
      brevo_id: 'brevo-secret',
      deleted_at: null as Date | null,
      EntityRelationsWithUsers: [
        {
          id: 'mine-rel',
          relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
          status: EntityRelationStatus.MEMBER,
          owner_id: regularUser.id,
          entity_id: 'boucherie-mine',
        },
      ],
    };
    vi.mocked(prisma.entity.findMany).mockResolvedValueOnce([myBoucherie] as any);

    const res = await authed(request(app).get('/entite/partenaires'));

    expect(res.status).toBe(200);
    // une seule requête : il n'existe plus de liste de tous les partenaires de Zacharie
    expect(prisma.entity.findMany).toHaveBeenCalledTimes(1);
    expect(res.body.data.allEntitiesById).toBeUndefined();

    const args = vi.mocked(prisma.entity.findMany).mock.calls[0][0] as any;
    expect(args.where.type.in).toEqual(PARTENAIRE_TYPES);
    expect(args.where.deleted_at).toBeNull();
    // toute relation active compte, quel que soit son statut
    expect(args.where.EntityRelationsWithUsers.some).toEqual({
      owner_id: regularUser.id,
      relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
      deleted_at: null,
    });
    // seule ma relation est incluse, jamais le contact du partenaire ni les autres chasseurs
    expect(args.include.EntityRelationsWithUsers.where).toEqual({
      owner_id: regularUser.id,
      relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
      deleted_at: null,
    });
    expect(args.include.EntityRelationsWithUsers.select.UserRelatedWithEntity).toBeUndefined();

    const userById = res.body.data.userEntitiesById;
    expect(userById['boucherie-mine'].nom_d_usage).toBe('Ma Boucherie');
    expect(userById['boucherie-mine'].brevo_id).toBeUndefined();
    expect(userById['boucherie-mine'].EntityRelationsWithUsers).toHaveLength(1);
    expect(userById['boucherie-mine'].EntityRelationsWithUsers[0].owner_id).toBe(regularUser.id);
    expect(userById['boucherie-mine'].EntityRelationsWithUsers[0].UserRelatedWithEntity).toBeUndefined();
  });
});

describe('POST /entite/partenaire', () => {
  const validBody = {
    raison_sociale: 'Boucherie Martin',
    particulier: false,
    qualite_du_destinataire: 'boucherie',
    address_ligne_1: '12 rue du Commerce',
    address_ligne_2: '',
    code_postal: '75015',
    ville: 'Paris',
    siret: '123 456 789 00012',
    email: 'boucher@example.com',
    nom_de_famille: 'Martin',
    prenom: 'Paul',
  };

  const existingEntity = {
    id: 'boucherie-existante',
    type: EntityTypes.COMMERCE_DE_DETAIL,
    nom_d_usage: 'Boucherie Martin',
    siret: '12345678900012',
    deleted_at: null as Date | null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.entityAndUserRelations.create).mockImplementation((async ({ data }: any) => ({
      id: 'rel-created',
      ...data,
    })) as any);
  });

  test('partenaire existant (même SIRET) → rattachement silencieux, aucun doublon, aucun compte créé', async () => {
    vi.mocked(prisma.entity.findFirst).mockResolvedValueOnce(existingEntity as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.entityAndUserRelations.findMany).mockResolvedValueOnce([
      { UserRelatedWithEntity: { email: 'admin-existant@example.com' } },
    ] as any);

    const res = await authed(request(app).post('/entite/partenaire').send(validBody));

    expect(res.status).toBe(200);
    // recherche par SIRET normalisé (sans espaces)
    const findArgs = vi.mocked(prisma.entity.findFirst).mock.calls[0][0] as any;
    expect(findArgs.where).toEqual({
      deleted_at: null,
      type: {
        in: [
          EntityTypes.ETG,
          EntityTypes.COLLECTEUR_PRO,
          EntityTypes.COMMERCE_DE_DETAIL,
          EntityTypes.CANTINE_OU_RESTAURATION_COLLECTIVE,
          EntityTypes.ASSOCIATION_CARITATIVE,
          EntityTypes.REPAS_DE_CHASSE_OU_ASSOCIATIF,
          EntityTypes.CIRCUIT_COURT,
        ],
      },
      siret: '12345678900012',
    });

    expect(prisma.entity.create).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(inviteUser).not.toHaveBeenCalled();

    // ma relation est créée sans statut particulier
    expect(prisma.entityAndUserRelations.create).toHaveBeenCalledTimes(1);
    expect(vi.mocked(prisma.entityAndUserRelations.create).mock.calls[0][0].data).toEqual({
      owner_id: regularUser.id,
      entity_id: 'boucherie-existante',
      relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
      status: EntityRelationStatus.MEMBER,
      deleted_at: null,
    });

    // l'équipe est prévenue, jamais le chasseur
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const email = vi.mocked(sendEmail).mock.calls[0][0] as any;
    expect(email.emails).toEqual(['contact@zacharie.beta.gouv.fr']);
    expect(email.subject).toBe('Partenaire existant rattaché par un chasseur');
    expect(email.text).toContain('boucher@example.com');
    expect(email.text).toContain('admin-existant@example.com');

    // la réponse a la même forme qu'une création : rien ne révèle que le partenaire existait
    expect(res.body.data.entity.id).toBe('boucherie-existante');
    expect(res.body.data.relation.id).toBe('rel-created');
    expect(JSON.stringify(res.body)).not.toContain('admin-existant@example.com');
  });

  test('partenaire existant déjà rattaché → 200 idempotent, pas de nouvelle relation ni de notice', async () => {
    vi.mocked(prisma.entity.findFirst).mockResolvedValueOnce(existingEntity as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValueOnce({ id: 'rel-existing' } as any);

    const res = await authed(request(app).post('/entite/partenaire').send(validBody));

    expect(res.status).toBe(200);
    expect(res.body.data.relation.id).toBe('rel-existing');
    expect(prisma.entityAndUserRelations.create).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test('partenaire existant → seulement les champs d’une fiche, ni responsable ni données internes', async () => {
    vi.mocked(prisma.entity.findFirst).mockResolvedValueOnce({
      ...existingEntity,
      nom_prenom_responsable: 'Jean Secret',
      brevo_id: 'brevo-42',
      code_trichine: 'CD01',
      at_least_one_fei_treated: new Date(),
      for_testing: false,
    } as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValueOnce({ id: 'rel-existing' } as any);

    const res = await authed(request(app).post('/entite/partenaire').send(validBody));

    expect(res.status).toBe(200);
    expect(res.body.data.entity).toMatchObject({
      id: 'boucherie-existante',
      nom_d_usage: 'Boucherie Martin',
    });
    for (const field of [
      'nom_prenom_responsable',
      'brevo_id',
      'code_trichine',
      'at_least_one_fei_treated',
      'for_testing',
    ]) {
      expect(res.body.data.entity).not.toHaveProperty(field);
    }
  });

  test('sans SIRET, le partenaire existant est retrouvé par raison sociale + code postal', async () => {
    vi.mocked(prisma.entity.findFirst).mockResolvedValueOnce(existingEntity as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValueOnce({ id: 'rel-existing' } as any);

    await authed(
      request(app)
        .post('/entite/partenaire')
        .send({ ...validBody, siret: '', raison_sociale: '  boucherie MARTIN ' })
    ).expect(200);

    const findArgs = vi.mocked(prisma.entity.findFirst).mock.calls[0][0] as any;
    expect(findArgs.where).toEqual({
      deleted_at: null,
      type: {
        in: [
          EntityTypes.ETG,
          EntityTypes.COLLECTEUR_PRO,
          EntityTypes.COMMERCE_DE_DETAIL,
          EntityTypes.CANTINE_OU_RESTAURATION_COLLECTIVE,
          EntityTypes.ASSOCIATION_CARITATIVE,
          EntityTypes.REPAS_DE_CHASSE_OU_ASSOCIATIF,
          EntityTypes.CIRCUIT_COURT,
        ],
      },
      raison_sociale: { equals: 'boucherie MARTIN', mode: 'insensitive' },
      code_postal: '75015',
    });
    expect(prisma.entity.create).not.toHaveBeenCalled();
  });

  describe('email du représentant d’un destinataire déjà enregistré, autre raison sociale', () => {
    const boucherExistant = {
      id: 'boucher-existant',
      email: validBody.email,
      prenom: 'Paul',
      nom_de_famille: 'Martin',
      roles: [UserRoles.COMMERCE_DE_DETAIL],
    };
    const autreBoutique = {
      ...existingEntity,
      id: 'boucherie-rue-haute',
      nom_d_usage: 'Boucherie Martin Haute',
    };
    const saisie = { ...validBody, siret: '', raison_sociale: 'Boucherie Martinn' };

    beforeEach(() => {
      vi.mocked(prisma.entity.findFirst).mockResolvedValueOnce(null); // ni SIRET, ni raison sociale + code postal
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(boucherExistant as any);
      vi.mocked(prisma.entity.findMany).mockResolvedValueOnce([existingEntity, autreBoutique] as any);
    });

    test('Albert reconnaît l’un de ses établissements → rattachement silencieux, rien n’est créé', async () => {
      vi.mocked(findSameDestinataire).mockResolvedValueOnce(autreBoutique as any);
      vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValueOnce(null);

      const res = await authed(request(app).post('/entite/partenaire').send(saisie));

      expect(res.status).toBe(200);
      // seuls les établissements que ce compte représente sont proposés à Albert
      const findManyArgs = vi.mocked(prisma.entity.findMany).mock.calls[0][0] as any;
      expect(findManyArgs.where.EntityRelationsWithUsers).toEqual({
        some: {
          owner_id: 'boucher-existant',
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
          deleted_at: null,
        },
      });
      expect(vi.mocked(findSameDestinataire).mock.calls[0][0]).toMatchObject({
        raison_sociale: 'Boucherie Martinn',
        code_postal: '75015',
      });
      expect(vi.mocked(findSameDestinataire).mock.calls[0][1]).toEqual([existingEntity, autreBoutique]);
      expect(prisma.entity.create).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(inviteUser).not.toHaveBeenCalled();
      expect(vi.mocked(prisma.entityAndUserRelations.create).mock.calls[0][0].data).toEqual({
        owner_id: regularUser.id,
        entity_id: 'boucherie-rue-haute',
        relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        status: EntityRelationStatus.MEMBER,
        deleted_at: null,
      });
      expect(res.body.data.entity.id).toBe('boucherie-rue-haute');
    });

    test('Albert ne reconnaît aucun établissement → nouvel établissement représenté par le compte existant', async () => {
      vi.mocked(findSameDestinataire).mockResolvedValueOnce(null);
      vi.mocked(prisma.entity.create).mockImplementation((async ({ data }: any) => ({
        id: 'nouvelle-boutique',
        nom_d_usage: data.nom_d_usage,
        ...data,
      })) as any);

      const res = await authed(request(app).post('/entite/partenaire').send(saisie));

      expect(res.status).toBe(200);
      // l'établissement prend le type du rôle du gérant, sans classification : un seul rôle par utilisateur
      const created = vi.mocked(prisma.entity.create).mock.calls[0][0].data;
      expect(created.type).toBe(EntityTypes.COMMERCE_DE_DETAIL);
      expect(created.raison_sociale).toBe('Boucherie Martinn');
      expect(classifyDestinataire).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();

      expect(vi.mocked(prisma.entityAndUserRelations.create).mock.calls[0][0].data).toEqual({
        owner_id: 'boucher-existant',
        entity_id: 'nouvelle-boutique',
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.ADMIN,
      });
      expect(vi.mocked(prisma.entityAndUserRelations.create).mock.calls[1][0].data).toEqual({
        owner_id: regularUser.id,
        relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        status: EntityRelationStatus.MEMBER,
        entity_id: 'nouvelle-boutique',
      });

      // le gérant est prévenu comme destinataire, pas comme membre d'une équipe
      expect(inviteUser).toHaveBeenCalledWith(
        boucherExistant,
        expect.objectContaining({ id: regularUser.id }),
        expect.objectContaining({ id: 'nouvelle-boutique' }),
        { destinataire: true }
      );
      // l'équipe est prévenue d'un doublon possible, avec les autres établissements du compte
      const email = vi.mocked(sendEmail).mock.calls[0][0] as any;
      expect(email.emails).toEqual(['contact@zacharie.beta.gouv.fr']);
      expect(email.subject).toBe('Nouvel établissement pour un compte existant, doublon possible');
      expect(email.text).toContain('Boucherie Martin Haute');

      // la réponse ne révèle pas les autres établissements
      expect(res.body.data.entity.id).toBe('nouvelle-boutique');
      expect(JSON.stringify(res.body)).not.toContain('boucherie-rue-haute');
    });
  });

  test('email d’un compte qui ne représente aucun destinataire (chasseur) → 409, rien n’est créé', async () => {
    vi.mocked(prisma.entity.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: 'un-chasseur',
      email: validBody.email,
      roles: [UserRoles.CHASSEUR],
    } as any);
    vi.mocked(prisma.entity.findMany).mockResolvedValueOnce([]);
    vi.mocked(findSameDestinataire).mockResolvedValueOnce(null);

    const res = await authed(
      request(app)
        .post('/entite/partenaire')
        .send({ ...validBody, siret: '' })
    );

    expect(res.status).toBe(409);
    expect(prisma.entity.create).not.toHaveBeenCalled();
  });

  test('nouveau partenaire → création de l’entité, du contact administrateur et invitation', async () => {
    vi.mocked(prisma.entity.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.entity.create).mockImplementation((async ({ data }: any) => ({
      id: 'entity-created',
      ...data,
    })) as any);
    vi.mocked(prisma.user.create).mockImplementation((async ({ data }: any) => ({ ...data })) as any);

    const res = await authed(request(app).post('/entite/partenaire').send(validBody));

    expect(res.status).toBe(200);
    expect(vi.mocked(prisma.entity.create).mock.calls[0][0].data.siret).toBe('12345678900012');
    expect(prisma.user.create).toHaveBeenCalledTimes(1);
    expect(inviteUser).toHaveBeenCalledTimes(1);

    const relations = vi.mocked(prisma.entityAndUserRelations.create).mock.calls.map((call) => call[0].data);
    expect(relations).toEqual([
      expect.objectContaining({
        entity_id: 'entity-created',
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.ADMIN,
      }),
      {
        owner_id: regularUser.id,
        entity_id: 'entity-created',
        relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        status: EntityRelationStatus.MEMBER,
      },
    ]);
    expect(res.body.data.entity.id).toBe('entity-created');
    expect(res.body.data.relation.id).toBe('rel-created');
  });

  test('un ETG saisi comme commerce de détail est retrouvé comme ETG : rattachement, pas de commerce créé', async () => {
    const existingEtg = {
      ...existingEntity,
      id: 'etg-existant',
      type: EntityTypes.ETG,
      nom_d_usage: 'ETG Martin',
    };
    vi.mocked(prisma.entity.findFirst).mockResolvedValueOnce(existingEtg as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.entityAndUserRelations.findMany).mockResolvedValueOnce([] as any);

    const res = await authed(request(app).post('/entite/partenaire').send(validBody));

    expect(res.status).toBe(200);
    expect(prisma.entity.create).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(inviteUser).not.toHaveBeenCalled();
    expect(vi.mocked(prisma.entityAndUserRelations.create).mock.calls[0][0].data).toEqual({
      owner_id: regularUser.id,
      entity_id: 'etg-existant',
      relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
      status: EntityRelationStatus.MEMBER,
      deleted_at: null,
    });
    expect(res.body.data.entity.type).toBe(EntityTypes.ETG);
  });

  test('collecteur pro existant → rattachement, aucun compte créé', async () => {
    const existingCollecteur = {
      ...existingEntity,
      id: 'collecteur-existant',
      type: EntityTypes.COLLECTEUR_PRO,
    };
    vi.mocked(prisma.entity.findFirst).mockResolvedValueOnce(existingCollecteur as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.entityAndUserRelations.findMany).mockResolvedValueOnce([] as any);

    const res = await authed(
      request(app)
        .post('/entite/partenaire')
        .send({ ...validBody, type: EntityTypes.COLLECTEUR_PRO })
    );

    expect(res.status).toBe(200);
    expect(prisma.entity.create).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(res.body.data.entity.id).toBe('collecteur-existant');
  });

  test('SIRET d’une entité qui ne reçoit pas de carcasses (CCG, SVI…) → 409, rien n’est créé', async () => {
    vi.mocked(prisma.entity.findFirst)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'ccg-1', type: EntityTypes.CCG, siret: '12345678900012' } as any);

    const res = await authed(request(app).post('/entite/partenaire').send(validBody));

    expect(res.status).toBe(409);
    expect(prisma.entity.create).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.entityAndUserRelations.create).not.toHaveBeenCalled();
    expect(inviteUser).not.toHaveBeenCalled();
  });

  function mockCreation(entityId: string) {
    vi.mocked(prisma.entity.findFirst).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.entity.create).mockImplementation((async ({ data }: any) => ({
      id: entityId,
      ...data,
    })) as any);
    vi.mocked(prisma.user.create).mockImplementation((async ({ data }: any) => ({
      ...data,
      id: 'owner-1',
    })) as any);
    vi.mocked(prisma.entity.update).mockImplementation((async ({ data }: any) => ({
      id: entityId,
      nom_d_usage: 'Boucherie Martin',
      qualite_du_destinataire: 'boucherie',
      ...data,
    })) as any);
  }

  test('professionnel → créé en CIRCUIT_COURT, puis classé par Albert sans faire attendre le chasseur', async () => {
    mockCreation('pro-created');
    vi.mocked(classifyDestinataire).mockResolvedValueOnce(EntityTypes.COMMERCE_DE_DETAIL);

    const res = await authed(request(app).post('/entite/partenaire').send(validBody));

    expect(res.status).toBe(200);
    const created = vi.mocked(prisma.entity.create).mock.calls[0][0].data;
    expect(created.type).toBe(EntityTypes.CIRCUIT_COURT);
    expect(created.qualite_du_destinataire).toBe('boucherie');
    expect(vi.mocked(prisma.user.create).mock.calls[0][0].data.roles).toEqual([UserRoles.CIRCUIT_COURT]);
    expect(res.body.data.entity.type).toBe(EntityTypes.CIRCUIT_COURT);

    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(1));
    expect(classifyDestinataire).toHaveBeenCalledWith({
      raisonSociale: 'Boucherie Martin',
      qualiteDuDestinataire: 'boucherie',
    });
    expect(vi.mocked(prisma.entity.update).mock.calls[0][0]).toEqual({
      where: { id: 'pro-created' },
      data: { type: EntityTypes.COMMERCE_DE_DETAIL },
    });
    // le représentant garde un seul rôle, égal au type de son entité
    expect(vi.mocked(prisma.user.update).mock.calls[0][0]).toEqual({
      where: { id: 'owner-1' },
      data: { roles: [UserRoles.COMMERCE_DE_DETAIL] },
    });
    const email = vi.mocked(sendEmail).mock.calls[0][0] as any;
    expect(email.subject).toBe('Nouveau partenaire pré-enregistré dans Zacharie');
    expect(email.text).toContain('boucherie');
    expect(email.text).toContain(EntityTypes.COMMERCE_DE_DETAIL);
  });

  test('professionnel non classé par Albert → reste CIRCUIT_COURT, l’équipe est prévenue', async () => {
    mockCreation('pro-created');
    vi.mocked(classifyDestinataire).mockResolvedValueOnce(EntityTypes.CIRCUIT_COURT);

    await authed(request(app).post('/entite/partenaire').send(validBody)).expect(200);

    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(1));
    expect(prisma.entity.update).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect((vi.mocked(sendEmail).mock.calls[0][0] as any).text).toContain(EntityTypes.CIRCUIT_COURT);
  });

  test('professionnel sans qualité du destinataire → 400, rien n’est créé', async () => {
    const res = await authed(
      request(app)
        .post('/entite/partenaire')
        .send({ ...validBody, qualite_du_destinataire: '  ' })
    );

    expect(res.status).toBe(400);
    expect(prisma.entity.create).not.toHaveBeenCalled();
  });

  test('particulier → CONSOMMATEUR_FINAL directement, sans passer par Albert', async () => {
    mockCreation('particulier-created');
    const { qualite_du_destinataire: _qualite, ...particulierBody } = validBody;

    await authed(
      request(app)
        .post('/entite/partenaire')
        .send({ ...particulierBody, particulier: true, siret: '', raison_sociale: 'Paul Martin' })
    ).expect(200);

    const created = vi.mocked(prisma.entity.create).mock.calls[0][0].data;
    expect(created.type).toBe(EntityTypes.CONSOMMATEUR_FINAL);
    expect(created.qualite_du_destinataire).toBeNull();
    expect(vi.mocked(prisma.user.create).mock.calls[0][0].data.roles).toEqual([UserRoles.CONSOMMATEUR_FINAL]);
    expect(classifyDestinataire).not.toHaveBeenCalled();
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  const particulierBody = {
    raison_sociale: 'Paul Martin',
    particulier: true,
    address_ligne_1: '3 rue des Lilas',
    address_ligne_2: '',
    code_postal: '03000',
    ville: 'Moulins',
    siret: '',
    email: 'paul.martin@example.fr',
    nom_de_famille: 'Martin',
    prenom: 'Paul',
  };

  test('particulier : jamais retrouvé parmi les entités existantes, toujours créé pour le chasseur', async () => {
    mockCreation('particulier-created');

    const res = await authed(request(app).post('/entite/partenaire').send(particulierBody));

    expect(res.status).toBe(200);
    // aucune recherche d'entité existante (ni par SIRET, ni par raison sociale + code postal)
    expect(prisma.entity.findFirst).not.toHaveBeenCalled();
    expect(prisma.entity.create).toHaveBeenCalledTimes(1);
    expect(res.body.data.entity.id).toBe('particulier-created');
    expect(res.body.data.relation).toMatchObject({
      owner_id: regularUser.id,
      entity_id: 'particulier-created',
      relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
    });
  });

  test('particulier avec un SIRET : pas de recherche par SIRET, créé quand même', async () => {
    mockCreation('particulier-created');

    await authed(
      request(app)
        .post('/entite/partenaire')
        .send({ ...particulierBody, siret: '12345678900012' })
    ).expect(200);

    expect(prisma.entity.findFirst).not.toHaveBeenCalled();
    expect(prisma.entity.create).toHaveBeenCalledTimes(1);
  });

  test('particulier déjà enregistré par un autre chasseur (même email) : nouvelle entité, même compte', async () => {
    mockCreation('particulier-bis');
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'consommateur-existant',
      email: particulierBody.email,
      roles: [UserRoles.CONSOMMATEUR_FINAL],
    } as any);

    const res = await authed(request(app).post('/entite/partenaire').send(particulierBody));

    expect(res.status).toBe(200);
    expect(prisma.entity.create).toHaveBeenCalledTimes(1);
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.entityAndUserRelations.create).toHaveBeenCalledWith({
      data: {
        owner_id: 'consommateur-existant',
        entity_id: 'particulier-bis',
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.ADMIN,
      },
    });
    expect(res.body.data.entity.id).toBe('particulier-bis');
  });

  test('particulier avec l’email d’un compte d’un autre rôle → 409, rien n’est créé', async () => {
    mockCreation('particulier-created');
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'un-chasseur',
      email: particulierBody.email,
      roles: [UserRoles.CHASSEUR],
    } as any);

    const res = await authed(request(app).post('/entite/partenaire').send(particulierBody));

    expect(res.status).toBe(409);
    expect(prisma.entity.create).not.toHaveBeenCalled();
  });

  test('professionnel : le SIRET d’un particulier ne bloque pas la création', async () => {
    mockCreation('pro-created');

    await authed(request(app).post('/entite/partenaire').send(validBody)).expect(200);

    const otherEntityArgs = vi.mocked(prisma.entity.findFirst).mock.calls[1][0] as any;
    expect(otherEntityArgs.where).toEqual({
      deleted_at: null,
      siret: '12345678900012',
      type: { not: EntityTypes.CONSOMMATEUR_FINAL },
    });
  });
});
