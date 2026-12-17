import express from 'express';
import request from 'supertest';
import {
  EntityRelationStatus,
  EntityRelationType,
  EntityTypes,
  FeiOwnerRole,
  PrismaClient,
  UserRoles,
} from '@prisma/client';
import { describe, test, expect, vi, beforeAll, afterAll } from 'vitest';
import prismaClient from '~/prisma';
import carcasseRouter from '~/controllers/carcasse';

// GET /carcasse/count et GET /carcasse/refusees/:fei_numero sur une vraie base : les carcasses hors
// périmètre (carcasses de CCG, refusées en amont) ont des colonnes de détenteur à NULL. En SQL,
// `NOT (col = x OR ...)` vaut NULL sur ces lignes et les exclut : un mock Prisma ne le voit pas.
// Sauté sans VITEST_DB_URL (base jetable : le test y écrit puis supprime ses lignes).
const VITEST_DB_URL = process.env.VITEST_DB_URL;

vi.mock('~/prisma', async () => {
  const { PrismaClient: Client } = await vi.importActual<typeof import('@prisma/client')>('@prisma/client');
  if (!process.env.VITEST_DB_URL) return { default: new Client() };
  return { default: new Client({ datasourceUrl: process.env.VITEST_DB_URL }) };
});

const PREFIX = 'hors-perimetre-db-test-';
const id = (suffix: string) => `${PREFIX}${suffix}`;

const app = express();
app.use(express.json());
app.use('/carcasse', carcasseRouter);

const chasseur = { id: id('chasseur'), roles: [UserRoles.CHASSEUR], activated: true };
const etg = { id: id('etg'), roles: [UserRoles.ETG], activated: true };
const asUser = (user: object) => JSON.stringify(user);

describe.skipIf(!VITEST_DB_URL)('carcasses hors périmètre sur une vraie base', () => {
  const prisma = prismaClient as unknown as PrismaClient;

  async function cleanup() {
    await prisma.carcasseIntermediaire.deleteMany({ where: { fei_numero: { startsWith: PREFIX } } });
    await prisma.carcasse.deleteMany({ where: { fei_numero: { startsWith: PREFIX } } });
    await prisma.fei.deleteMany({ where: { numero: { startsWith: PREFIX } } });
    await prisma.entityAndUserRelations.deleteMany({ where: { owner_id: { startsWith: PREFIX } } });
    await prisma.entity.deleteMany({ where: { id: { startsWith: PREFIX } } });
    await prisma.user.deleteMany({ where: { id: { startsWith: PREFIX } } });
  }

  beforeAll(async () => {
    await cleanup();
    await prisma.user.createMany({
      data: [chasseur.id, etg.id].map((userId) => ({
        id: userId,
        email: `${userId}@example.fr`,
        activated: true,
      })),
    });
    await prisma.entity.createMany({
      data: [
        { id: id('CCG'), type: EntityTypes.CCG, raison_sociale: id('CCG') },
        { id: id('ETG'), type: EntityTypes.ETG, raison_sociale: id('ETG') },
        { id: id('COLLECTEUR'), type: EntityTypes.COLLECTEUR_PRO, raison_sociale: id('COLLECTEUR') },
      ],
    });
    await prisma.entityAndUserRelations.createMany({
      data: [
        {
          owner_id: chasseur.id,
          entity_id: id('CCG'),
          relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
          status: EntityRelationStatus.ADMIN,
        },
        {
          owner_id: etg.id,
          entity_id: id('ETG'),
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
          status: EntityRelationStatus.MEMBER,
        },
      ],
    });
    await prisma.fei.createMany({
      data: [id('FEI-CCG'), id('FEI-REFUS')].map((numero) => ({
        numero,
        created_by_user_id: chasseur.id,
        examinateur_initial_user_id: chasseur.id,
      })),
    });

    const carcasse = (fei: string, suffix: string, data: object) =>
      prisma.carcasse.create({
        data: { zacharie_carcasse_id: id(suffix), numero_bracelet: suffix, fei_numero: id(fei), ...data },
      });

    // chasseur : une carcasse de son périmètre, une déposée dans son CCG ET dans son périmètre, deux
    // seulement déposées dans son CCG (colonnes de détenteur à NULL)
    await carcasse('FEI-CCG', 'perimetre', {
      premier_detenteur_user_id: chasseur.id,
      current_owner_role: FeiOwnerRole.PREMIER_DETENTEUR,
    });
    await carcasse('FEI-CCG', 'ccg-et-perimetre', {
      premier_detenteur_user_id: chasseur.id,
      current_owner_role: FeiOwnerRole.PREMIER_DETENTEUR,
      premier_detenteur_depot_entity_id: id('CCG'),
    });
    await carcasse('FEI-CCG', 'ccg-depot-premier-detenteur', {
      premier_detenteur_depot_entity_id: id('CCG'),
      next_owner_entity_id: id('COLLECTEUR'),
    });
    await carcasse('FEI-CCG', 'ccg-depot-intermediaire', { current_owner_entity_id: id('COLLECTEUR') });
    await prisma.carcasseIntermediaire.create({
      data: {
        fei_numero: id('FEI-CCG'),
        numero_bracelet: 'ccg-depot-intermediaire',
        zacharie_carcasse_id: id('ccg-depot-intermediaire'),
        intermediaire_id: id('collecteur-depot'),
        intermediaire_entity_id: id('COLLECTEUR'),
        intermediaire_user_id: etg.id,
        intermediaire_depot_entity_id: id('CCG'),
      },
    });
    await carcasse('FEI-CCG', 'ccg-supprimee', {
      premier_detenteur_depot_entity_id: id('CCG'),
      deleted_at: new Date(),
    });

    // ETG : une carcasse de son périmètre, une refusée par le collecteur du même groupe de dispatch
    // (next_owner_entity_id NULL), une refusée d'un autre groupe de dispatch
    await carcasse('FEI-REFUS', 'etg-perimetre', {
      current_owner_entity_id: id('ETG'),
      premier_detenteur_prochain_detenteur_id_cache: id('COLLECTEUR'),
    });
    await carcasse('FEI-REFUS', 'refusee-meme-groupe', {
      current_owner_entity_id: id('COLLECTEUR'),
      premier_detenteur_prochain_detenteur_id_cache: id('COLLECTEUR'),
      intermediaire_carcasse_refus_intermediaire_id: id('collecteur-refus'),
    });
    await carcasse('FEI-REFUS', 'refusee-autre-groupe', {
      current_owner_entity_id: id('COLLECTEUR'),
      premier_detenteur_prochain_detenteur_id_cache: id('AUTRE'),
      intermediaire_carcasse_refus_intermediaire_id: id('collecteur-refus'),
    });
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  test('GET /count compte les carcasses du CCG hors périmètre, même avec des détenteurs NULL', async () => {
    const res = await request(app).get('/carcasse/count').set('x-test-user', asUser(chasseur));
    expect(res.status).toBe(200);
    // perimetre + ccg-et-perimetre (une seule fois) + ccg-depot-premier-detenteur + ccg-depot-intermediaire
    expect(res.body.data).toEqual({ count: 4, refuseesHorsPerimetreIds: [] });
  });

  test('GET /count renvoie la refusée du même groupe de dispatch, détenteur suivant NULL', async () => {
    const res = await request(app).get('/carcasse/count').set('x-test-user', asUser(etg));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ count: 1, refuseesHorsPerimetreIds: [id('refusee-meme-groupe')] });
  });

  test('GET /refusees/:fei_numero renvoie la refusée du même groupe de dispatch, détenteur suivant NULL', async () => {
    const res = await request(app)
      .get(`/carcasse/refusees/${id('FEI-REFUS')}`)
      .set('x-test-user', asUser(etg));
    expect(res.status).toBe(200);
    expect(
      res.body.data.carcasses.map((c: { zacharie_carcasse_id: string }) => c.zacharie_carcasse_id)
    ).toEqual([id('refusee-meme-groupe')]);
  });
});
