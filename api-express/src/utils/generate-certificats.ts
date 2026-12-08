import {
  Carcasse,
  CarcasseCertificatType,
  Entity,
  EntityTypes,
  FeiOwnerRole,
  IPM1Decision,
  IPM2Decision,
  IPM2Traitement,
  Prisma,
} from '@prisma/client';
import dayjs from 'dayjs';
import prisma from '~/prisma';
import { CertificatResponse } from '~/types/responses';

function checkDatesAreEqual(oldDate: Date, newDate: Date) {
  if (!oldDate) {
    if (!newDate) {
      return true;
    }
    return false;
  }
  if (!newDate) {
    return false;
  }
  return dayjs(oldDate).toISOString() === dayjs(newDate).toISOString();
}

// Certificat émis pour chaque décision IPM2 qui en donne un.
const certificatTypeByIpm2Decision: Partial<Record<IPM2Decision, CarcasseCertificatType>> = {
  [IPM2Decision.SAISIE_PARTIELLE]: CarcasseCertificatType.CSP,
  [IPM2Decision.SAISIE_TOTALE]: CarcasseCertificatType.CST,
  [IPM2Decision.TRAITEMENT_ASSAINISSANT]: CarcasseCertificatType.LPS,
  [IPM2Decision.LEVEE_DE_LA_CONSIGNE]: CarcasseCertificatType.LC,
};

export async function checkGenerateCertificat(oldCarcasse: Carcasse, newCarcasse: Carcasse) {
  if (!checkDatesAreEqual(oldCarcasse.svi_ipm1_signed_at, newCarcasse.svi_ipm1_signed_at)) {
    if (newCarcasse.svi_ipm1_decision === IPM1Decision.MISE_EN_CONSIGNE) {
      await generateDBCertificat(CarcasseCertificatType.CC, newCarcasse.zacharie_carcasse_id);
    }
  } else if (!checkDatesAreEqual(oldCarcasse.svi_ipm2_signed_at, newCarcasse.svi_ipm2_signed_at)) {
    const certificatType = newCarcasse.svi_ipm2_decision
      ? certificatTypeByIpm2Decision[newCarcasse.svi_ipm2_decision]
      : undefined;
    if (certificatType) {
      await generateDBCertificat(certificatType, newCarcasse.zacharie_carcasse_id);
    }
  }
}

export async function generateCertficatId(entity: Entity, type: CarcasseCertificatType) {
  const year = dayjs().format('YYYY');
  // incrément atomique : deux générations simultanées ne peuvent pas obtenir le même numéro
  const { inc_certificat: inc } = await prisma.entity.update({
    where: { id: entity.id },
    data: { inc_certificat: { increment: 1 } },
    select: { inc_certificat: true },
  });
  const code = entity.code_etbt_certificat;
  return `${code}-${type}-${year}-${inc.toString().padStart(4, '0')}`;
}

export async function generateDecisionId(entity: Entity) {
  const year = dayjs().format('YYYY');
  const { inc_decision: inc } = await prisma.entity.update({
    where: { id: entity.id },
    data: { inc_decision: { increment: 1 } },
    select: { inc_decision: true },
  });
  const code = entity.code_etbt_certificat;
  return `${code}-${year}-${inc.toString().padStart(4, '0')}`;
}

function getTraitementAssainissant(existingCarcasse: Carcasse) {
  let types = [];
  let parametres = [];
  if (existingCarcasse.svi_ipm2_traitement_assainissant.includes(IPM2Traitement.CUISSON)) {
    types.push('Cuisson');
    parametres.push(
      `${existingCarcasse.svi_ipm2_traitement_assainissant_cuisson_temp}°C ${existingCarcasse.svi_ipm2_traitement_assainissant_cuisson_temps}`
    );
  }
  if (existingCarcasse.svi_ipm2_traitement_assainissant.includes(IPM2Traitement.CONGELATION)) {
    types.push('Congélation');
    parametres.push(
      `${existingCarcasse.svi_ipm2_traitement_assainissant_congelation_temp}°C ${existingCarcasse.svi_ipm2_traitement_assainissant_congelation_temps}`
    );
  }
  if (existingCarcasse.svi_ipm2_traitement_assainissant.includes(IPM2Traitement.AUTRE)) {
    types.push(existingCarcasse.svi_ipm2_traitement_assainissant_type);
    parametres.push(existingCarcasse.svi_ipm2_traitement_assainissant_paramètres);
  }
  return {
    type: types.join(' | '),
    parametre: parametres.join(' | '),
  };
}

const certificatInclude = {
  CertificatCarcasses: { orderBy: [{ created_at: 'asc' }, { numero_bracelet: 'asc' }] },
} satisfies Prisma.CarcasseCertificatInclude;

const carcasseInclude = {
  Fei: {
    include: {
      FeiExaminateurInitialUser: true,
      CarcasseIntermediaire: {
        select: {
          CarcasseIntermediaireEntity: true,
          intermediaire_role: true,
        },
      },
    },
  },
} satisfies Prisma.CarcasseInclude;

type CarcasseForCertificat = Prisma.CarcasseGetPayload<{ include: typeof carcasseInclude }>;

function isAfterConsigne(certificatType: CarcasseCertificatType) {
  return (
    certificatType === CarcasseCertificatType.CSP ||
    certificatType === CarcasseCertificatType.CST ||
    certificatType === CarcasseCertificatType.LPS ||
    certificatType === CarcasseCertificatType.LC
  );
}

// null si la décision IPM de la carcasse donne bien ce type de certificat, sinon le motif du refus
function getDecisionError(certificatType: CarcasseCertificatType, carcasse: Carcasse): string | null {
  if (certificatType === CarcasseCertificatType.CC) {
    if (!carcasse.svi_ipm1_signed_at || carcasse.svi_ipm1_decision !== IPM1Decision.MISE_EN_CONSIGNE) {
      return "La carcasse n'a pas été mise en consigne";
    }
    return null;
  }
  if (
    !carcasse.svi_ipm2_signed_at ||
    !carcasse.svi_ipm2_decision ||
    certificatTypeByIpm2Decision[carcasse.svi_ipm2_decision] !== certificatType
  ) {
    return 'Ce certificat ne correspond pas à la décision du service vétérinaire';
  }
  return null;
}

// l'ETG qui a reçu CETTE carcasse (en dispatch multi-destinataires, une fiche peut avoir plusieurs ETG)
async function getEtgOfCarcasse(zacharie_carcasse_id: string) {
  const intermediaire = await prisma.carcasseIntermediaire.findFirst({
    where: {
      zacharie_carcasse_id,
      intermediaire_role: FeiOwnerRole.ETG,
      deleted_at: null,
    },
    orderBy: { created_at: 'desc' },
    select: { CarcasseIntermediaireEntity: true },
  });
  return intermediaire?.CarcasseIntermediaireEntity ?? null;
}

// Signalement et décision de la carcasse, recopiés sur le certificat au moment de l'émission
async function getLigneCertificat(
  certificatType: CarcasseCertificatType,
  carcasse: CarcasseForCertificat
): Promise<Omit<Prisma.CarcasseCertificatCarcasseUncheckedCreateInput, 'certificat_id'>> {
  const fei = carcasse.Fei;
  const examinateur = fei.FeiExaminateurInitialUser;
  const collecteursPro = Array.from(
    new Set(
      fei.CarcasseIntermediaire.filter(
        (intermediaire) => intermediaire.intermediaire_role === EntityTypes.COLLECTEUR_PRO
      ).map((intermediaire) => intermediaire.CarcasseIntermediaireEntity.nom_d_usage)
    )
  ).join(', ');

  // Le n° de bon de réception est saisi par l'ETG au contrôle à réception, sur ses propres carcasses.
  // On le lit sur l'intermédiaire ETG de CETTE carcasse qui l'a saisi.
  const intermediaireEtgDeLaCarcasse = await prisma.carcasseIntermediaire.findFirst({
    where: {
      zacharie_carcasse_id: carcasse.zacharie_carcasse_id,
      intermediaire_role: FeiOwnerRole.ETG,
      numero_bon_reception: { not: null },
      deleted_at: null,
    },
    orderBy: { created_at: 'desc' },
    select: { numero_bon_reception: true },
  });

  // décision de consigne rappelée sur les certificats émis après la consigne
  let numero_decision_ipm1: string | null = null;
  if (isAfterConsigne(certificatType)) {
    const consigneLigne = await prisma.carcasseCertificatCarcasse.findFirst({
      where: {
        zacharie_carcasse_id: carcasse.zacharie_carcasse_id,
        svi_ipm1_signed_at: carcasse.svi_ipm1_signed_at,
        Certificat: { type: CarcasseCertificatType.CC, groupe: false },
      },
      orderBy: { created_at: 'desc' },
      select: { Certificat: { select: { numero_decision: true } } },
    });
    numero_decision_ipm1 = consigneLigne?.Certificat.numero_decision ?? null;
  }

  const consigne = certificatType === CarcasseCertificatType.CC;
  return {
    zacharie_carcasse_id: carcasse.zacharie_carcasse_id,
    numero_bracelet: carcasse.numero_bracelet,
    espece: carcasse.espece,
    nombre_d_animaux: carcasse.nombre_d_animaux,
    date_mise_a_mort: dayjs(fei.date_mise_a_mort).format('DD/MM/YYYY'),
    commune_mise_a_mort: fei.commune_mise_a_mort,
    examinateur_initial: `${examinateur?.prenom} ${examinateur?.nom_de_famille}`,
    premier_detenteur: fei.premier_detenteur_name_cache,
    collecteur_pro: collecteursPro,
    numero_bon_reception: intermediaireEtgDeLaCarcasse?.numero_bon_reception,
    date_consigne: dayjs(carcasse.svi_ipm1_date!).format('DD/MM/YYYY'),
    numero_decision_ipm1,
    pieces: consigne ? carcasse.svi_ipm1_pieces : carcasse.svi_ipm2_pieces,
    motifs: consigne ? carcasse.svi_ipm1_lesions_ou_motifs : carcasse.svi_ipm2_lesions_ou_motifs,
    commentaire: consigne ? carcasse.svi_ipm1_commentaire : carcasse.svi_ipm2_commentaire,
    duree_consigne: consigne ? carcasse.svi_ipm1_duree_consigne : null,
    poids: consigne ? carcasse.svi_ipm1_poids_consigne : carcasse.svi_ipm2_poids_saisie,
    svi_ipm1_signed_at: carcasse.svi_ipm1_signed_at,
    svi_ipm2_signed_at: carcasse.svi_ipm2_signed_at,
  };
}

function getCertificatEtgData(etg: Entity) {
  return {
    etg_entity_id: etg.id,
    prefecture_svi: etg.prefecture_svi,
    commune_etg: etg.ville,
    lieu_consigne: `${etg.nom_d_usage} sis ${etg.address_ligne_1} ${etg.address_ligne_2} ${etg.code_postal} ${etg.ville}`,
    nom_etg_personne_physique: etg.nom_prenom_responsable,
    nom_etg_personne_morale: etg.raison_sociale,
    siret_etg: etg.siret,
  };
}

// Certificat émis automatiquement pour une carcasse, à la signature de sa décision IPM1 (consigne) ou IPM2.
export async function generateDBCertificat(
  certificatType: CarcasseCertificatType,
  zacharie_carcasse_id: Carcasse['zacharie_carcasse_id']
): Promise<CertificatResponse> {
  if (!zacharie_carcasse_id) {
    return {
      ok: false,
      data: { certificat: null },
      error: 'Le numéro de la carcasse est obligatoire',
    };
  }
  const existingCarcasse = await prisma.carcasse.findFirst({
    where: { zacharie_carcasse_id },
    include: carcasseInclude,
  });
  if (!existingCarcasse) {
    return {
      ok: false,
      data: { certificat: null },
      error: 'Carcasse non trouvée',
    };
  }

  const decisionError = getDecisionError(certificatType, existingCarcasse);
  if (decisionError) {
    return { ok: false, data: { certificat: null }, error: decisionError };
  }

  const afterConsigne = isAfterConsigne(certificatType);
  // certificats individuels de la même famille (consigne, ou décision après consigne)
  const familleWhere: Prisma.CarcasseCertificatWhereInput = {
    groupe: false,
    ...(afterConsigne ? { type: { not: CarcasseCertificatType.CC } } : { type: certificatType }),
  };

  const existingLigne = await prisma.carcasseCertificatCarcasse.findFirst({
    where: {
      zacharie_carcasse_id: existingCarcasse.zacharie_carcasse_id,
      Certificat: familleWhere,
      ...(afterConsigne
        ? { svi_ipm2_signed_at: existingCarcasse.svi_ipm2_signed_at }
        : { svi_ipm1_signed_at: existingCarcasse.svi_ipm1_signed_at }),
    },
    orderBy: { created_at: 'desc' },
    select: { certificat_id: true },
  });
  if (existingLigne) {
    const certificat = await prisma.carcasseCertificat.findUniqueOrThrow({
      where: { certificat_id: existingLigne.certificat_id },
      include: certificatInclude,
    });
    return { ok: true, data: { certificat }, error: '' };
  }

  const etg = await getEtgOfCarcasse(existingCarcasse.zacharie_carcasse_id);
  if (!etg) {
    return {
      ok: false,
      data: { certificat: null },
      error: "Aucun ETG n'a pris en charge cette carcasse",
    };
  }

  // une nouvelle décision sur la carcasse annule et remplace son certificat individuel précédent
  const lastLigne = await prisma.carcasseCertificatCarcasse.findFirst({
    where: {
      zacharie_carcasse_id: existingCarcasse.zacharie_carcasse_id,
      Certificat: familleWhere,
    },
    orderBy: { created_at: 'desc' },
    select: { Certificat: { select: { certificat_id: true, numero_decision: true } } },
  });
  const lastCertificat = lastLigne?.Certificat ?? null;

  const ligne = await getLigneCertificat(certificatType, existingCarcasse);
  const certificat = await prisma.carcasseCertificat.create({
    data: {
      certificat_id: await generateCertficatId(etg, certificatType),
      fei_numero: existingCarcasse.fei_numero,
      groupe: false,
      remplace_certificat_id: lastCertificat?.certificat_id,
      numero_decision: lastCertificat ? lastCertificat.numero_decision : await generateDecisionId(etg),
      type: certificatType,
      ...getCertificatEtgData(etg),
      traitement_assainissant_etablissement: existingCarcasse.svi_ipm2_traitement_assainissant_etablissement,
      carcasse_type: existingCarcasse.type,
      traitement_type:
        certificatType === CarcasseCertificatType.LPS
          ? getTraitementAssainissant(existingCarcasse).type
          : null,
      traitement_parametre:
        certificatType === CarcasseCertificatType.LPS
          ? getTraitementAssainissant(existingCarcasse).parametre
          : null,
      CertificatCarcasses: { create: [ligne] },
    },
    include: certificatInclude,
  });
  return { ok: true, data: { certificat }, error: '' };
}

// Types de certificat que le SVI peut émettre pour plusieurs carcasses d'une fiche
export const certificatGroupeTypes: Array<CarcasseCertificatType> = [
  CarcasseCertificatType.CC,
  CarcasseCertificatType.CST,
  CarcasseCertificatType.CSP,
];

// Certificat émis par le SVI pour plusieurs carcasses d'une même fiche, en plus de leurs certificats
// individuels : une ligne par carcasse, chacune avec ses pièces, motifs et poids.
export async function generateCertificatGroupe(
  certificatType: CarcasseCertificatType,
  zacharie_carcasse_ids: Array<string>
): Promise<CertificatResponse> {
  const refus = (error: string): CertificatResponse => ({ ok: false, data: { certificat: null }, error });
  if (!certificatGroupeTypes.includes(certificatType)) {
    return refus('Ce type de certificat ne peut pas être émis pour plusieurs carcasses');
  }
  const ids = Array.from(new Set(zacharie_carcasse_ids));
  if (ids.length < 2) {
    return refus('Sélectionnez au moins 2 carcasses');
  }
  const carcasses = await prisma.carcasse.findMany({
    where: { zacharie_carcasse_id: { in: ids }, deleted_at: null },
    include: carcasseInclude,
    orderBy: { numero_bracelet: 'asc' },
  });
  if (carcasses.length !== ids.length) {
    return refus('Carcasse non trouvée');
  }
  if (new Set(carcasses.map((carcasse) => carcasse.fei_numero)).size > 1) {
    return refus("Un certificat ne concerne que des carcasses d'une même fiche");
  }
  for (const carcasse of carcasses) {
    const decisionError = getDecisionError(certificatType, carcasse);
    if (decisionError) return refus(`${carcasse.numero_bracelet} : ${decisionError}`);
  }
  const etgs = await Promise.all(
    carcasses.map((carcasse) => getEtgOfCarcasse(carcasse.zacharie_carcasse_id))
  );
  const etg = etgs[0];
  if (!etg || etgs.some((e) => e?.id !== etg.id)) {
    return refus("Les carcasses n'ont pas été prises en charge par le même ETG");
  }

  const lignes = [];
  for (const carcasse of carcasses) {
    lignes.push(await getLigneCertificat(certificatType, carcasse));
  }
  const certificat = await prisma.carcasseCertificat.create({
    data: {
      certificat_id: await generateCertficatId(etg, certificatType),
      fei_numero: carcasses[0].fei_numero,
      groupe: true,
      numero_decision: await generateDecisionId(etg),
      type: certificatType,
      ...getCertificatEtgData(etg),
      carcasse_type: carcasses[0].type,
      CertificatCarcasses: { create: lignes },
    },
    include: certificatInclude,
  });
  return { ok: true, data: { certificat }, error: '' };
}
