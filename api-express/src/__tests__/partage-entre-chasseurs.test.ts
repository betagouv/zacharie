import { describe, test, expect, vi, beforeEach } from 'vitest';
import { UserRoles } from '@prisma/client';
import prisma from '~/prisma';
import sendNotificationToUser from '~/service/notifications';
import { sendEmail } from '~/third-parties/brevo';
import { getFichePdf } from '~/templates/get-fiche-pdf';
import { notifyPartageEntreChasseurs } from '~/utils/carcasse-side-effects';
import {
  normalizePartageDestinataires,
  PARTAGE_ENTRE_CHASSEURS_MAX_EMAILS,
} from '~/utils/partage-entre-chasseurs';

vi.mock('~/service/notifications', () => ({
  default: vi.fn().mockResolvedValue({ status: 'SENT', messageId: null }),
}));
vi.mock('~/templates/get-fiche-pdf', () => ({
  getFichePdf: vi.fn().mockResolvedValue('base64pdf'),
}));
vi.mock('~/third-parties/brevo', () => ({
  sendEmail: vi.fn().mockResolvedValue({ messageId: null }),
  sendTemplateEmail: vi.fn().mockResolvedValue(undefined),
  getEmailDeliveryFailure: vi.fn().mockResolvedValue(null),
  updateBrevoChasseurDeal: vi.fn().mockResolvedValue(undefined),
  updateBrevoETGDealPremiereFiche: vi.fn().mockResolvedValue(undefined),
  updateBrevoSVIDealPremiereFiche: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('~/third-parties/sentry', () => ({ capture: vi.fn() }));

const sender = { id: 'pd-1', prenom: 'Jean', nom_de_famille: 'Dupont', email: 'pd@example.fr' } as any;

const makeCarcasse = (overrides: any = {}) =>
  ({
    zacharie_carcasse_id: 'ZACH-1_BR-A',
    fei_numero: 'ZACH-1',
    partage_entre_chasseurs_at: null,
    partage_entre_chasseurs_emails: [],
    ...overrides,
  }) as any;

const shared = makeCarcasse({
  partage_entre_chasseurs_at: new Date(),
  partage_entre_chasseurs_emails: ['inscrit@example.fr', 'pas-inscrit@example.fr', 'pd@example.fr'],
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.user.findMany).mockResolvedValue([
    { id: 'chasseur-1', email: 'inscrit@example.fr', roles: [UserRoles.CHASSEUR] },
  ] as any);
  vi.mocked(prisma.notificationLog.findMany).mockResolvedValue([]);
});

describe('normalizePartageDestinataires', () => {
  test('garde les chasseurs avec un email valide, en minuscules et sans doublon', () => {
    expect(
      normalizePartageDestinataires([
        { prenom: ' Paul ', nom_de_famille: 'Martin ', email: ' A@Example.fr' },
        { prenom: 'Autre', nom_de_famille: 'Nom', email: 'a@example.fr' },
        { prenom: 'Sans', nom_de_famille: 'Email', email: 'pas-un-email' },
        'b@example.fr',
        42,
        { email: 'b@example.fr', prenom: 3 },
      ])
    ).toEqual([
      { prenom: 'Paul', nom_de_famille: 'Martin', email: 'a@example.fr' },
      { prenom: '', nom_de_famille: '', email: 'b@example.fr' },
    ]);
  });

  test('renvoie une liste vide pour une valeur qui n’est pas un tableau', () => {
    expect(normalizePartageDestinataires(null)).toEqual([]);
    expect(normalizePartageDestinataires({ email: 'a@example.fr' })).toEqual([]);
  });

  test('limite le nombre de chasseurs', () => {
    const chasseurs = Array.from({ length: 80 }, (_, i) => ({
      prenom: 'P',
      nom_de_famille: 'N',
      email: `chasseur${i}@example.fr`,
    }));
    expect(normalizePartageDestinataires(chasseurs)).toHaveLength(PARTAGE_ENTRE_CHASSEURS_MAX_EMAILS);
  });
});

describe('notifyPartageEntreChasseurs', () => {
  test('ne fait rien si le partage était déjà enregistré', async () => {
    await notifyPartageEntreChasseurs(shared, shared, sender);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(sendNotificationToUser).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test('ne fait rien sans partage', async () => {
    await notifyPartageEntreChasseurs(makeCarcasse(), makeCarcasse(), sender);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  test('notifie le chasseur inscrit sans PDF, envoie le PDF aux autres, jamais à l’expéditeur', async () => {
    await notifyPartageEntreChasseurs(makeCarcasse(), shared, sender);

    expect(sendNotificationToUser).toHaveBeenCalledTimes(1);
    const notification = vi.mocked(sendNotificationToUser).mock.calls[0][0];
    expect(notification.user.id).toBe('chasseur-1');
    expect(notification.attachments).toBeUndefined();
    expect(notification.notificationLogAction).toBe('PARTAGE_ENTRE_CHASSEURS_ZACH-1');

    expect(getFichePdf).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const email = vi.mocked(sendEmail).mock.calls[0][0];
    expect(email.emails).toEqual(['pas-inscrit@example.fr']);
    expect(email.attachments).toEqual([{ content: 'base64pdf', name: 'ZACH-1.pdf' }]);
    expect(prisma.notificationLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        email: 'pas-inscrit@example.fr',
        action: 'PARTAGE_ENTRE_CHASSEURS_ZACH-1',
      }),
    });
  });

  test('n’envoie pas deux fois le PDF à la même adresse pour la même fiche', async () => {
    vi.mocked(prisma.notificationLog.findMany).mockResolvedValue([
      { email: 'pas-inscrit@example.fr' },
    ] as any);
    await notifyPartageEntreChasseurs(makeCarcasse(), shared, sender);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(getFichePdf).not.toHaveBeenCalled();
  });

  test('un compte qui n’est pas chasseur reçoit le PDF comme une adresse inconnue', async () => {
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: 'etg-1', email: 'inscrit@example.fr', roles: [UserRoles.ETG] },
    ] as any);
    await notifyPartageEntreChasseurs(makeCarcasse(), shared, sender);
    expect(sendNotificationToUser).not.toHaveBeenCalled();
    expect(vi.mocked(sendEmail).mock.calls.map((call) => call[0].emails[0])).toEqual([
      'inscrit@example.fr',
      'pas-inscrit@example.fr',
    ]);
  });
});
