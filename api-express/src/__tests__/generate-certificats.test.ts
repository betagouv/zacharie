import { describe, test, expect, vi, beforeEach } from 'vitest';
import { CarcasseCertificatType, CarcasseType, IPM1Decision, Prisma } from '@prisma/client';
import prisma from '~/prisma';
import { generateDBCertificat } from '~/utils/generate-certificats';
import { generateConsigneDocx } from '~/templates/get-consigne-docx';
import { generateSaisieDocx } from '~/templates/get-saisie-docx';
import { generateLeveeSaisieDocx } from '~/templates/get-levee-saisie-docx';
import { generateLaissezPasserSanitaireDocx } from '~/templates/get-laissez-passer-sanitaire';
import { getCertificatDocxData } from '~/templates/certificat-carcasses-docx';

// Certificat de consigne d'une IPM1 faite en lot : un seul certificat par lot (et par ETG),
// la première carcasse synchronisée le crée, les suivantes s'y ajoutent.

const lotId = 'lot-1';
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

function carcasseConsignee(numero_bracelet: string) {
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
    svi_ipm1_pieces: ['Cuisse'],
    svi_ipm1_lesions_ou_motifs: ['Abcès'],
    svi_ipm1_commentaire: null as string | null,
    svi_ipm1_duree_consigne: 48,
    svi_ipm1_poids_consigne: numero_bracelet === 'MM-001' ? 30 : 25,
    svi_ipm1_lot_id: lotId,
    svi_ipm2_signed_at: null as Date | null,
    svi_ipm2_lot_id: null as string | null,
    Fei: {
      date_mise_a_mort: new Date('2026-12-07'),
      commune_mise_a_mort: 'Moulins',
      premier_detenteur_name_cache: 'Pierre Détenteur',
      FeiExaminateurInitialUser: { prenom: 'Paul', nom_de_famille: 'Examinateur' },
      CarcasseIntermediaire: [] as Array<unknown>,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.carcasseCertificatCarcasse.findFirst).mockResolvedValue(null);
  vi.mocked(prisma.carcasseCertificat.findFirst).mockResolvedValue(null);
  vi.mocked(prisma.carcasseIntermediaire.findFirst).mockImplementation((async (args: {
    select: Record<string, unknown>;
  }) =>
    args.select.CarcasseIntermediaireEntity
      ? { CarcasseIntermediaireEntity: etg }
      : { numero_bon_reception: 'BR-1' }) as any);
  vi.mocked(prisma.entity.update).mockResolvedValue({ inc_certificat: 1, inc_decision: 1 } as any);
  vi.mocked(prisma.carcasseCertificat.create).mockImplementation((async (args: any) => args.data) as any);
  vi.mocked(prisma.carcasseCertificat.findUniqueOrThrow).mockResolvedValue({
    certificat_id: 'lot-cert',
  } as any);
});

describe('generateDBCertificat - IPM1 en lot', () => {
  test('la première carcasse du lot crée le certificat du lot, avec sa ligne', async () => {
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValue(carcasseConsignee('MM-001') as any);

    const res = await generateDBCertificat(CarcasseCertificatType.CC, 'FEI-1_MM-001');

    expect(res.ok).toBe(true);
    expect(prisma.carcasseCertificat.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { lot_id: lotId, type: CarcasseCertificatType.CC, etg_entity_id: 'etg-1' },
      })
    );
    const data = vi.mocked(prisma.carcasseCertificat.create).mock.calls[0][0].data as any;
    expect(data.lot_id).toBe(lotId);
    expect(data.etg_entity_id).toBe('etg-1');
    expect(data.pieces).toEqual(['Cuisse']);
    expect(data.CertificatCarcasses.create).toEqual([
      expect.objectContaining({
        zacharie_carcasse_id: 'FEI-1_MM-001',
        numero_bracelet: 'MM-001',
        poids: 30,
        numero_bon_reception: 'BR-1',
      }),
    ]);
    expect(prisma.carcasseCertificatCarcasse.create).not.toHaveBeenCalled();
  });

  test('une carcasse suivante du lot est ajoutée au certificat existant, sans nouveau numéro', async () => {
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValue(carcasseConsignee('MM-002') as any);
    vi.mocked(prisma.carcasseCertificat.findFirst).mockResolvedValue({ certificat_id: 'lot-cert' } as any);

    const res = await generateDBCertificat(CarcasseCertificatType.CC, 'FEI-1_MM-002');

    expect(res.ok).toBe(true);
    expect(prisma.carcasseCertificat.create).not.toHaveBeenCalled();
    expect(prisma.entity.update).not.toHaveBeenCalled();
    expect(prisma.carcasseCertificatCarcasse.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        certificat_id: 'lot-cert',
        zacharie_carcasse_id: 'FEI-1_MM-002',
        poids: 25,
      }),
    });
  });

  test('deux carcasses du lot synchronisées en même temps : la seconde rejoint le certificat créé', async () => {
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValue(carcasseConsignee('MM-002') as any);
    vi.mocked(prisma.carcasseCertificat.findFirst)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ certificat_id: 'lot-cert' } as any);
    vi.mocked(prisma.carcasseCertificat.create).mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      })
    );

    const res = await generateDBCertificat(CarcasseCertificatType.CC, 'FEI-1_MM-002');

    expect(res.ok).toBe(true);
    expect(prisma.carcasseCertificatCarcasse.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ certificat_id: 'lot-cert', zacharie_carcasse_id: 'FEI-1_MM-002' }),
    });
  });

  test('une carcasse déjà présente sur un certificat pour cette décision ne crée rien', async () => {
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValue(carcasseConsignee('MM-001') as any);
    vi.mocked(prisma.carcasseCertificatCarcasse.findFirst).mockResolvedValueOnce({
      certificat_id: 'lot-cert',
    } as any);

    const res = await generateDBCertificat(CarcasseCertificatType.CC, 'FEI-1_MM-001');

    expect(res.ok).toBe(true);
    expect(res.data.certificat?.certificat_id).toBe('lot-cert');
    expect(prisma.carcasseCertificat.create).not.toHaveBeenCalled();
    expect(prisma.carcasseCertificatCarcasse.create).not.toHaveBeenCalled();
  });

  test('sans lot, une carcasse a son propre certificat', async () => {
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValue({
      ...carcasseConsignee('MM-001'),
      svi_ipm1_lot_id: null,
    } as any);

    await generateDBCertificat(CarcasseCertificatType.CC, 'FEI-1_MM-001');

    expect(prisma.carcasseCertificat.findFirst).not.toHaveBeenCalled();
    const data = vi.mocked(prisma.carcasseCertificat.create).mock.calls[0][0].data as any;
    expect(data.lot_id).toBeNull();
    expect(data.CertificatCarcasses.create).toHaveLength(1);
  });
});

describe('certificats .docx d’un lot', () => {
  const ligne = (numero_bracelet: string, poids: number | null) => ({
    certificat_id: 'ETG01-CC-2026-0001',
    zacharie_carcasse_id: `FEI-1_${numero_bracelet}`,
    fei_numero: 'FEI-1',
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
    poids,
    svi_ipm1_signed_at: null as Date | null,
    svi_ipm2_signed_at: null as Date | null,
    created_at: new Date(),
  });
  const certificat = (type: CarcasseCertificatType, nbCarcasses: number) => ({
    certificat_id: `ETG01-${type}-2026-0001`,
    lot_id: 'lot-1',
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
    pieces: ['Cuisse'],
    motifs: ['Abcès'],
    commentaire: null as string | null,
    duree_consigne: 48,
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

  test('poids total, date et n° de consigne regroupés sur le lot', () => {
    const data = getCertificatDocxData(certificat(CarcasseCertificatType.CSP, 3));
    expect(data.poids).toBe(40);
    expect(data.date_consigne).toBe('08/12/2026');
    expect(data.numero_decision_ipm1).toBe('ETG01-2026-0001');
  });
});
