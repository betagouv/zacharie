import express from 'express';
import request from 'supertest';
import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import userRouter from '~/controllers/user';
import { sendError } from '~/middlewares/errors';
import prisma from '~/prisma';
import { type Entity, EntityRelationStatus, EntityTypes, UserRoles } from '@prisma/client';

vi.mock('~/third-parties/brevo', () => ({
  createBrevoContact: vi.fn().mockResolvedValue(undefined),
  updateBrevoContact: vi.fn().mockResolvedValue(undefined),
  updateBrevoChasseurDeal: vi.fn().mockResolvedValue(undefined),
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('~/third-parties/sentry', () => ({
  capture: vi.fn(),
  captureException: vi.fn(),
}));

vi.mock('~/utils/invite-user', () => ({
  inviteUser: vi.fn().mockResolvedValue(undefined),
}));

const app = express();
app.use(express.json());
app.use('/user', userRouter);
app.use(sendError);

const BASE = '/user/invite-user';

const chasseur = {
  id: 'user-chasseur',
  email: 'chasseur@example.com',
  roles: [UserRoles.CHASSEUR],
};

const etgUser = {
  id: 'user-etg',
  email: 'etg@example.com',
  roles: [UserRoles.ETG],
};

const testEntity: Partial<Entity> = {
  id: 'entity-1',
  nom_d_usage: 'Test ETG',
  type: EntityTypes.ETG,
  deleted_at: null,
};

const federationEntity: Partial<Entity> = {
  id: 'federation-fdc-03',
  nom_d_usage: 'FDC Allier (03)',
  type: EntityTypes.FDC,
  deleted_at: null,
};

function authed(req: request.Test, user: object) {
  return req.set('x-test-user', JSON.stringify(user));
}

describe('POST /user/invite-user — CHASSEUR guard and federations', () => {
  beforeAll(() => {
    // global vitest setup mocks user.{findUnique, findFirst, update, delete} but not create
    (prisma.user as any).create = vi.fn();
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.password.findUnique).mockResolvedValue(null);
  });

  test('unauthenticated → 401', async () => {
    await request(app).post(BASE).send({ email: 'newbie@example.com', entity_id: 'entity-1' }).expect(401);
  });

  test('CHASSEUR is blocked with 400 and French error message on a non-federation entity', async () => {
    vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);

    const res = await authed(
      request(app).post(BASE).send({ email: 'newbie@example.com', entity_id: 'entity-1' }),
      chasseur
    );

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/chasseur ne peut pas inviter/i);
  });

  test('CHASSEUR guard performs no DB writes and no invite side effects', async () => {
    // @ts-expect-error
    const { inviteUser } = await import('~/utils/invite-user');
    // @ts-expect-error
    const { createBrevoContact } = await import('~/third-parties/brevo');
    vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);

    await authed(
      request(app).post(BASE).send({ email: 'victim@example.com', entity_id: 'entity-1' }),
      chasseur
    );

    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.entityAndUserRelations.findFirst).not.toHaveBeenCalled();
    expect(prisma.entityAndUserRelations.create).not.toHaveBeenCalled();
    expect(inviteUser).not.toHaveBeenCalled();
    expect(createBrevoContact).not.toHaveBeenCalled();
  });

  test('CHASSEUR with additional roles is still blocked (defense in depth)', async () => {
    // Project rule: a user shall not have multiple roles, but the guard must hold if it ever happens.
    const multiRoleUser = {
      id: 'user-multi',
      email: 'multi@example.com',
      roles: [UserRoles.CHASSEUR, UserRoles.ETG],
    };
    vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);

    const res = await authed(
      request(app).post(BASE).send({ email: 'newbie@example.com', entity_id: 'entity-1' }),
      multiRoleUser
    );

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/chasseur ne peut pas inviter/i);
  });

  test('CHASSEUR admin of a federation → invite succeeds, invitee gets the FEDERATION role', async () => {
    // @ts-expect-error
    const { inviteUser } = await import('~/utils/invite-user');

    vi.mocked(prisma.entity.findUnique).mockResolvedValue(federationEntity as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst)
      .mockResolvedValueOnce({ status: EntityRelationStatus.ADMIN } as any) // my ADMIN relation
      .mockResolvedValueOnce(null); // no existing relation for the invitee
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.user.create).mockResolvedValue({
      id: 'user-new',
      email: 'directeur@example.com',
      roles: [UserRoles.FEDERATION],
    } as any);
    vi.mocked(prisma.entityAndUserRelations.create).mockResolvedValue({} as any);

    const res = await authed(
      request(app).post(BASE).send({ email: 'directeur@example.com', entity_id: 'federation-fdc-03' }),
      chasseur
    );

    expect(res.status).toBe(200);
    expect(inviteUser).toHaveBeenCalledOnce();
    const createCall = vi.mocked(prisma.user.create).mock.calls[0][0];
    expect((createCall.data as any).roles).toEqual([UserRoles.FEDERATION]);
  });

  test('CHASSEUR member (not admin) of a federation → 400 permissions', async () => {
    // @ts-expect-error
    const { inviteUser } = await import('~/utils/invite-user');

    vi.mocked(prisma.entity.findUnique).mockResolvedValue(federationEntity as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValue({
      status: EntityRelationStatus.MEMBER,
    } as any);

    const res = await authed(
      request(app).post(BASE).send({ email: 'directeur@example.com', entity_id: 'federation-fdc-03' }),
      chasseur
    );

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/permissions/i);
    expect(inviteUser).not.toHaveBeenCalled();
  });

  test('non-CHASSEUR admin of entity → invite succeeds', async () => {
    // @ts-expect-error
    const { inviteUser } = await import('~/utils/invite-user');

    vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst)
      .mockResolvedValueOnce({ status: EntityRelationStatus.ADMIN } as any) // my ADMIN relation
      .mockResolvedValueOnce(null); // no existing relation for the invitee
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.user.create).mockResolvedValue({
      id: 'user-new',
      email: 'newbie@example.com',
      roles: [UserRoles.ETG],
    } as any);
    vi.mocked(prisma.entityAndUserRelations.create).mockResolvedValue({} as any);

    const res = await authed(
      request(app).post(BASE).send({ email: 'newbie@example.com', entity_id: 'entity-1' }),
      etgUser
    );

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(inviteUser).toHaveBeenCalledOnce();
    expect(prisma.user.create).toHaveBeenCalledOnce();
    // invited user inherits inviter's role (not CHASSEUR)
    const createCall = vi.mocked(prisma.user.create).mock.calls[0][0];
    expect((createCall.data as any).roles).toEqual([UserRoles.ETG]);
    // the new relation triggers a full carcasses reload for the invitee
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-new' },
      data: { carcasses_reload_version: { increment: 1 } },
    });
  });

  test('invited user gets a single role even if the inviter has several', async () => {
    vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst)
      .mockResolvedValueOnce({ status: EntityRelationStatus.ADMIN } as any)
      .mockResolvedValueOnce(null);
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.user.create).mockResolvedValue({ id: 'user-new', email: 'newbie@example.com' } as any);
    vi.mocked(prisma.entityAndUserRelations.create).mockResolvedValue({} as any);

    const res = await authed(
      request(app).post(BASE).send({ email: 'newbie@example.com', entity_id: 'entity-1' }),
      { id: 'user-multi', email: 'multi@example.com', roles: [UserRoles.ETG, UserRoles.SVI] }
    );

    expect(res.status).toBe(200);
    const createCall = vi.mocked(prisma.user.create).mock.calls[0][0];
    expect((createCall.data as any).roles).toEqual([UserRoles.ETG]);
  });

  test('existing account → response only exposes id and email, not the whole user', async () => {
    vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst)
      .mockResolvedValueOnce({ status: EntityRelationStatus.ADMIN } as any)
      .mockResolvedValueOnce(null);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-existing',
      email: 'existing@example.com',
      telephone: '0600000000',
      addresse_ligne_1: '1 rue des Lilas',
      roles: [UserRoles.CHASSEUR],
      isZacharieAdmin: true,
      numero_cfei: 'CFEI-123',
      web_push_tokens: ['token'],
    } as any);
    vi.mocked(prisma.entityAndUserRelations.create).mockResolvedValue({} as any);

    const res = await authed(
      request(app).post(BASE).send({ email: 'existing@example.com', entity_id: 'entity-1' }),
      etgUser
    );

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ newUser: { id: 'user-existing', email: 'existing@example.com' } });
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  test('existing account → relation INVITED (the invitee accepts in the app), no carcasses reload', async () => {
    vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst)
      .mockResolvedValueOnce({ status: EntityRelationStatus.ADMIN } as any)
      .mockResolvedValueOnce(null);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-existing',
      email: 'existing@example.com',
      roles: [UserRoles.ETG],
    } as any);
    vi.mocked(prisma.password.findUnique).mockResolvedValue({ password: 'hash' } as any);
    vi.mocked(prisma.entityAndUserRelations.create).mockResolvedValue({} as any);

    const res = await authed(
      request(app).post(BASE).send({ email: 'existing@example.com', entity_id: 'entity-1' }),
      etgUser
    );

    expect(res.status).toBe(200);
    const createCall = vi.mocked(prisma.entityAndUserRelations.create).mock.calls[0][0];
    expect(createCall.data.status).toBe(EntityRelationStatus.INVITED);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  test('new account created by the invitation → relation MEMBER', async () => {
    vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst)
      .mockResolvedValueOnce({ status: EntityRelationStatus.ADMIN } as any)
      .mockResolvedValueOnce(null);
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.user.create).mockResolvedValue({ id: 'user-new', email: 'newbie@example.com' } as any);
    vi.mocked(prisma.password.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.entityAndUserRelations.create).mockResolvedValue({} as any);

    const res = await authed(
      request(app).post(BASE).send({ email: 'newbie@example.com', entity_id: 'entity-1' }),
      etgUser
    );

    expect(res.status).toBe(200);
    const createCall = vi.mocked(prisma.entityAndUserRelations.create).mock.calls[0][0];
    expect(createCall.data.status).toBe(EntityRelationStatus.MEMBER);
  });

  test('invitee already in the entity → no new relation and no carcasses reload', async () => {
    vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst)
      .mockResolvedValueOnce({ status: EntityRelationStatus.ADMIN } as any)
      .mockResolvedValueOnce({ status: EntityRelationStatus.MEMBER } as any);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-existing',
      email: 'existing@example.com',
    } as any);

    const res = await authed(
      request(app).post(BASE).send({ email: 'existing@example.com', entity_id: 'entity-1' }),
      etgUser
    );

    expect(res.status).toBe(200);
    expect(prisma.entityAndUserRelations.create).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  test('non-CHASSEUR but not admin of entity → 400 (different message)', async () => {
    // @ts-expect-error
    const { inviteUser } = await import('~/utils/invite-user');

    vi.mocked(prisma.entity.findUnique).mockResolvedValue(testEntity as any);
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValue({
      status: EntityRelationStatus.MEMBER,
    } as any);

    const res = await authed(
      request(app).post(BASE).send({ email: 'newbie@example.com', entity_id: 'entity-1' }),
      etgUser
    );

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/permissions/i);
    expect(inviteUser).not.toHaveBeenCalled();
  });
});
