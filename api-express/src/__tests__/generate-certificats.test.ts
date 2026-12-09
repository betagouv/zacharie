import { describe, test, expect, vi, beforeEach } from 'vitest';
import { CarcasseCertificatType, CarcasseType, IPM1Decision, IPM2Decision } from '@prisma/client';
import prisma from '~/prisma';
import { generateCertificatGroupe, generateDBCertificat } from '~/utils/generate-certificats';
import { generateConsigneDocx } from '~/templates/get-consigne-docx';
import { generateSaisieDocx } from '~/templates/get-saisie-docx';
import { generateLeveeSaisieDocx } from '~/templates/get-levee-saisie-docx';
import { generateLaissezPasserSanitaireDocx } from '~/templates/get-laissez-passer-sanitaire';
import { getCertificatDocxData } from '~/templates/certificat-carcasses-docx';

// Certificats SVI : un certificat individuel émis à la signature de l'IPM de chaque carcasse, et un
// certificat groupé que le SVI émet pour plusieurs carcasses d'une même fiche, en plus.

const etg = {
  id: 'etg-1',
  code_etbt_certificat: 'ETG01',
  prefecture_svi: 'Allier',
  ville: 'Moulins',
  nom_d_usage: 'ETG 1',
  address_ligne_1: '1 rue',
  address_ligne_2: '',
  code_postal: '03000',
  nom_prenom_responsable: 'Jean Responsable',
  raison_sociale: 'ETG 1 SAS',
  siret: '123',
};

function carcasseConsignee(numero_bracelet: string, overrides: Record<string, unknown> = {}) {
  return {
    zacharie_carcasse_id: `FEI-1_${numero_bracelet}`,
    fei_numero: 'FEI-1',
    numero_bracelet,
    espece: 'Cerf élaphe',
    type: CarcasseType.GROS_GIBIER,
    nombre_d_animaux: 1,
    svi_ipm1_date: new Date('2026-12-08'),
    svi_ipm1_signed_at: new Date('2026-12-08T10:00:00Z'),
    svi_ipm1_decision: IPM1Decision.MISE_EN_CONSIGNE,
    svi_ipm1_pieces: [`Cuisse ${numero_bracelet}`],
    svi_ipm1_lesions_ou_motifs: ['Abcès'],
    svi_ipm1_commentaire: null as string | null,
    svi_ipm1_duree_consigne: 48,
    svi_ipm1_poids_consigne: numero_bracelet === 'MM-001' ? 30 : 25,
    svi_ipm2_signed_at: null as Date | null,
    svi_ipm2_decision: null as IPM2Decision | null,
    Fei: {
      date_mise_a_mort: new Date('2026-12-07'),
      commune_mise_a_mort: 'Moulins',
      premier_detenteur_name_cache: 'Pierre Détenteur',
      FeiExaminateurInitialUser: { prenom: 'Paul', nom_de_famille: 'Examinateur' },
      CarcasseIntermediaire: [] as Array<unknown>,
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.carcasseCertificatCarcasse.findFirst).mockResolvedValue(null);
  vi.mocked(prisma.carcasseIntermediaire.findFirst).mockImplementation((async (args: {
    select: Record<string, unknown>;
  }) =>
    args.select.CarcasseIntermediaireEntity
      ? { CarcasseIntermediaireEntity: etg }
      : { numero_bon_reception: 'BR-1' }) as any);
  vi.mocked(prisma.entity.update).mockResolvedValue({ inc_certificat: 1, inc_decision: 1 } as any);
  vi.mocked(prisma.carcasseCertificat.create).mockImplementation((async (args: any) => args.data) as any);
});

describe('generateDBCertificat - certificat individuel', () => {
  test('crée un certificat pour la carcasse, avec ses pièces, motifs et poids', async () => {
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValue(carcasseConsignee('MM-001') as any);

    const res = await generateDBCertificat(CarcasseCertificatType.CC, 'FEI-1_MM-001');

    expect(res.ok).toBe(true);
    const data = vi.mocked(prisma.carcasseCertificat.create).mock.calls[0][0].data as any;
    expect(data.groupe).toBe(false);
    expect(data.fei_numero).toBe('FEI-1');
    expect(data.CertificatCarcasses.create).toEqual([
      expect.objectContaining({
        zacharie_carcasse_id: 'FEI-1_MM-001',
        pieces: ['Cuisse MM-001'],
        motifs: ['Abcès'],
        duree_consigne: 48,
        poids: 30,
        numero_bon_reception: 'BR-1',
      }),
    ]);
  });

  test('ne regarde que les certificats individuels pour savoir si la carcasse en a déjà un', async () => {
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValue(carcasseConsignee('MM-001') as any);

    await generateDBCertificat(CarcasseCertificatType.CC, 'FEI-1_MM-001');

    expect(prisma.carcasseCertificatCarcasse.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          Certificat: { groupe: false, type: CarcasseCertificatType.CC },
        }),
      })
    );
  });
});

describe('generateCertificatGroupe', () => {
  test('crée un seul certificat groupé avec une ligne par carcasse', async () => {
    vi.mocked(prisma.carcasse.findMany).mockResolvedValue([
      carcasseConsignee('MM-001'),
      carcasseConsignee('MM-002'),
    ] as any);

    const res = await generateCertificatGroupe(CarcasseCertificatType.CC, ['FEI-1_MM-001', 'FEI-1_MM-002']);

    expect(res.ok).toBe(true);
    const data = vi.mocked(prisma.carcasseCertificat.create).mock.calls[0][0].data as any;
    expect(data.groupe).toBe(true);
    expect(data.remplace_certificat_id).toBeUndefined();
    expect(data.CertificatCarcasses.create.map((l: any) => [l.numero_bracelet, l.pieces, l.poids])).toEqual([
      ['MM-001', ['Cuisse MM-001'], 30],
      ['MM-002', ['Cuisse MM-002'], 25],
    ]);
  });

  test('refuse des carcasses de deux fiches', async () => {
    vi.mocked(prisma.carcasse.findMany).mockResolvedValue([
      carcasseConsignee('MM-001'),
      carcasseConsignee('MM-002', { fei_numero: 'FEI-2' }),
    ] as any);

    const res = await generateCertificatGroupe(CarcasseCertificatType.CC, ['FEI-1_MM-001', 'FEI-2_MM-002']);

    expect(res.ok).toBe(false);
    expect(res.error).toBe("Un certificat ne concerne que des carcasses d'une même fiche");
    expect(prisma.carcasseCertificat.create).not.toHaveBeenCalled();
  });

  test('refuse une carcasse dont la décision ne correspond pas au certificat', async () => {
    vi.mocked(prisma.carcasse.findMany).mockResolvedValue([
      carcasseConsignee('MM-001'),
      carcasseConsignee('MM-002', { svi_ipm1_decision: IPM1Decision.ACCEPTE }),
    ] as any);

    const res = await generateCertificatGroupe(CarcasseCertificatType.CC, ['FEI-1_MM-001', 'FEI-1_MM-002']);

    expect(res.ok).toBe(false);
    expect(res.error).toBe("MM-002 : La carcasse n'a pas été mise en consigne");
  });

  test('refuse un certificat de saisie totale pour une carcasse en saisie partielle', async () => {
    const saisie = (bracelet: string, decision: IPM2Decision) =>
      carcasseConsignee(bracelet, { svi_ipm2_signed_at: new Date(), svi_ipm2_decision: decision });
    vi.mocked(prisma.carcasse.findMany).mockResolvedValue([
      saisie('MM-001', IPM2Decision.SAISIE_TOTALE),
      saisie('MM-002', IPM2Decision.SAISIE_PARTIELLE),
    ] as any);

    const res = await generateCertificatGroupe(CarcasseCertificatType.CST, ['FEI-1_MM-001', 'FEI-1_MM-002']);

    expect(res.ok).toBe(false);
    expect(res.error).toBe('MM-002 : Ce certificat ne correspond pas à la décision du service vétérinaire');
  });

  test('refuse moins de 2 carcasses et les types non groupables', async () => {
    expect((await generateCertificatGroupe(CarcasseCertificatType.CC, ['FEI-1_MM-001'])).ok).toBe(false);
    expect(
      (await generateCertificatGroupe(CarcasseCertificatType.LPS, ['FEI-1_MM-001', 'FEI-1_MM-002'])).ok
    ).toBe(false);
  });
});

describe('certificats .docx', () => {
  const ligne = (numero_bracelet: string, poids: number | null) => ({
    certificat_id: 'ETG01-CC-2026-0001',
    zacharie_carcasse_id: `FEI-1_${numero_bracelet}`,
    numero_bracelet,
    espece: 'Cerf élaphe',
    nombre_d_animaux: 1,
    date_mise_a_mort: '07/12/2026',
    commune_mise_a_mort: 'Moulins',
    examinateur_initial: 'Paul Examinateur',
    premier_detenteur: 'Pierre Détenteur',
    collecteur_pro: '',
    numero_bon_reception: 'BR-1',
    date_consigne: '08/12/2026',
    numero_decision_ipm1: 'ETG01-2026-0001',
    pieces: ['Cuisse'],
    motifs: ['Abcès'],
    commentaire: null as string | null,
    duree_consigne: 48,
    poids,
    svi_ipm1_signed_at: null as Date | null,
    svi_ipm2_signed_at: null as Date | null,
    created_at: new Date(),
  });
  const certificat = (type: CarcasseCertificatType, nbCarcasses: number) => ({
    certificat_id: `ETG01-${type}-2026-0001`,
    fei_numero: 'FEI-1',
    groupe: nbCarcasses > 1,
    etg_entity_id: 'etg-1',
    remplace_certificat_id: null as string | null,
    numero_decision: 'ETG01-2026-0002',
    type,
    prefecture_svi: 'Allier',
    commune_etg: 'Moulins',
    lieu_consigne: 'ETG 1 sis 1 rue 03000 Moulins',
    nom_etg_personne_physique: 'Jean Responsable',
    nom_etg_personne_morale: 'ETG 1 SAS',
    siret_etg: '123',
    traitement_assainissant_etablissement: null as string | null,
    traitement_type: 'Cuisson',
    traitement_parametre: '70°C 2h',
    carcasse_type: CarcasseType.GROS_GIBIER,
    created_at: new Date(),
    updated_at: new Date(),
    CertificatCarcasses: Array.from({ length: nbCarcasses }, (_, i) =>
      ligne(`MM-00${i + 1}`, i === 0 ? null : 20)
    ),
  });
  const user = { prenom: 'Sophie', nom_de_famille: 'Vétérinaire' } as any;

  test.each([1, 3])('les 4 modèles se génèrent pour %i carcasse(s)', async (nbCarcasses) => {
    const buffers = await Promise.all([
      generateConsigneDocx(certificat(CarcasseCertificatType.CC, nbCarcasses), user),
      generateSaisieDocx(certificat(CarcasseCertificatType.CSP, nbCarcasses), user),
      generateLeveeSaisieDocx(certificat(CarcasseCertificatType.LC, nbCarcasses), user),
      generateLaissezPasserSanitaireDocx(certificat(CarcasseCertificatType.LPS, nbCarcasses), user),
    ]);
    for (const buffer of buffers) expect(buffer.length).toBeGreaterThan(1000);
  });

  test('date, n° de consigne et durée regroupés sur le certificat', () => {
    const data = getCertificatDocxData(certificat(CarcasseCertificatType.CSP, 3));
    expect(data.date_consigne).toBe('08/12/2026');
    expect(data.numero_decision_ipm1).toBe('ETG01-2026-0001');
    expect(data.duree_consigne).toBe('48');
  });
});
