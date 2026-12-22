import {
  DepotType,
  EntityRelationStatus,
  EntityRelationType,
  EntityTypes,
  FeiOwnerRole,
  Prisma,
  type Carcasse,
  type Entity,
} from '@prisma/client';
import dayjs from 'dayjs';
import departementsRegions from '~/data/departements-regions.json';
import prisma from '~/prisma';

export const ALL_DEPARTEMENT_CODES: string[] = Object.keys(
  (departementsRegions as { departements: Record<string, string> }).departements
).sort();

const ALL_DEPARTEMENT_CODES_SET = new Set(ALL_DEPARTEMENT_CODES);

const departementsLabels = (departementsRegions as { departements: Record<string, string> }).departements;
const regionsLabels = (departementsRegions as { regions: Record<string, string> }).regions;
const departementToRegion = (departementsRegions as { departementToRegion: Record<string, string> })
  .departementToRegion;

export const FEDERATION_ENTITY_TYPES: EntityTypes[] = [EntityTypes.FDC, EntityTypes.FRC, EntityTypes.FNC];

/**
 * Toutes les fédérations, pré-créées : une FDC par département, une FRC par région, la FNC.
 * Ids fixes pour que la création soit idempotente.
 */
export function getAllFederationEntities(): Array<Prisma.EntityCreateManyInput> {
  const fnc: Prisma.EntityCreateManyInput = {
    id: 'federation-fnc',
    type: EntityTypes.FNC,
    raison_sociale: 'Fédération Nationale des Chasseurs',
    nom_d_usage: 'FNC',
    scope_departements_codes: [...ALL_DEPARTEMENT_CODES],
  };
  const frcs = Object.entries(regionsLabels).map(
    ([regionCode, regionLabel]): Prisma.EntityCreateManyInput => ({
      id: `federation-frc-${regionCode}`,
      type: EntityTypes.FRC,
      raison_sociale: `Fédération Régionale des Chasseurs – ${regionLabel}`,
      nom_d_usage: `FRC ${regionLabel}`,
      scope_departements_codes: ALL_DEPARTEMENT_CODES.filter(
        (departementCode) => departementToRegion[departementCode] === regionCode
      ),
    })
  );
  const fdcs = ALL_DEPARTEMENT_CODES.map(
    (departementCode): Prisma.EntityCreateManyInput => ({
      id: `federation-fdc-${departementCode}`,
      type: EntityTypes.FDC,
      raison_sociale: `Fédération Départementale des Chasseurs – ${departementsLabels[departementCode]}`,
      nom_d_usage: `FDC ${departementsLabels[departementCode]} (${departementCode})`,
      scope_departements_codes: [departementCode],
    })
  );
  return [fnc, ...frcs, ...fdcs];
}

/**
 * Fédération dont l'utilisateur est membre (MEMBER ou ADMIN), ou null.
 * Un utilisateur n'est membre que d'une seule fédération (contrainte portée par le frontend).
 */
export async function getUserFederationEntity(userId: string): Promise<Entity | null> {
  const relation = await prisma.entityAndUserRelations.findFirst({
    where: {
      owner_id: userId,
      relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
      status: { in: [EntityRelationStatus.MEMBER, EntityRelationStatus.ADMIN] },
      deleted_at: null,
      EntityRelatedWithUser: { type: { in: FEDERATION_ENTITY_TYPES }, deleted_at: null },
    },
    include: { EntityRelatedWithUser: true },
  });
  return relation?.EntityRelatedWithUser ?? null;
}

/**
 * Une fédération peut consulter le tableau de bord d'une autre fédération si tous les départements
 * de celle-ci sont dans son propre périmètre : la FNC voit toutes les FRC/FDC, une FRC voit ses FDC,
 * une FDC ne voit qu'elle-même.
 */
export function canAccessFederation(
  viewer: Pick<Entity, 'scope_departements_codes'>,
  target: Pick<Entity, 'scope_departements_codes'>
): boolean {
  const viewerDepts = new Set(viewer.scope_departements_codes ?? []);
  const targetDepts = target.scope_departements_codes ?? [];
  if (targetDepts.length === 0) return false;
  return targetDepts.every((code) => viewerDepts.has(code));
}

/**
 * Fédération dont on affiche le tableau de bord : celle de l'utilisateur par défaut, ou
 * `targetFederationId` si l'utilisateur a le droit de la consulter. null = accès refusé.
 */
export async function getViewableFederationEntity(
  userId: string,
  targetFederationId: string | undefined
): Promise<Entity | null> {
  const federation = await getUserFederationEntity(userId);
  if (!federation) return null;
  if (!targetFederationId || targetFederationId === federation.id) return federation;
  const target = await prisma.entity.findFirst({
    where: { id: targetFederationId, type: { in: FEDERATION_ENTITY_TYPES }, deleted_at: null },
  });
  if (!target || !canAccessFederation(federation, target)) return null;
  return target;
}

export const circuitCourtRoles: FeiOwnerRole[] = [
  FeiOwnerRole.COMMERCE_DE_DETAIL,
  FeiOwnerRole.REPAS_DE_CHASSE_OU_ASSOCIATIF,
  FeiOwnerRole.CANTINE_OU_RESTAURATION_COLLECTIVE,
  FeiOwnerRole.ASSOCIATION_CARITATIVE,
  FeiOwnerRole.CONSOMMATEUR_FINAL,
  FeiOwnerRole.CIRCUIT_COURT,
];

export type CircuitValorisation = 'agree' | 'nonAgree' | 'domestique';

// colonnes que lit `getCircuitValorisation` : à sélectionner telles quelles dans la requête
export const CIRCUIT_VALORISATION_SELECT = {
  consommateur_final_usage_domestique: true,
  partage_entre_chasseurs_at: true,
  premier_detenteur_depot_type: true,
  current_owner_role: true,
  prev_owner_role: true,
  next_owner_role: true,
  CarcasseIntermediaire: { select: { intermediaire_role: true } },
} satisfies Prisma.CarcasseSelect;

/**
 * Circuit de valorisation d'une carcasse pour le tableau de bord des fédérations :
 *  - domestique : gardée par le premier détenteur pour son usage domestique, ou partagée entre chasseurs
 *  - agree      : passée par un ETG
 *  - nonAgree   : transmise à un destinataire du circuit court (commerce de détail, repas associatif…)
 *  - null       : pas encore transmise, ou en route vers un collecteur / un ETG
 */
export function getCircuitValorisation(
  carcasse: Pick<
    Carcasse,
    | 'consommateur_final_usage_domestique'
    | 'partage_entre_chasseurs_at'
    | 'premier_detenteur_depot_type'
    | 'current_owner_role'
    | 'prev_owner_role'
    | 'next_owner_role'
  > & { CarcasseIntermediaire: Array<{ intermediaire_role: FeiOwnerRole | null }> }
): CircuitValorisation | null {
  if (carcasse.consommateur_final_usage_domestique != null) return 'domestique';
  if (carcasse.partage_entre_chasseurs_at != null) return 'domestique';
  const wasInEtg =
    carcasse.premier_detenteur_depot_type === DepotType.ETG ||
    carcasse.current_owner_role === FeiOwnerRole.ETG ||
    carcasse.current_owner_role === FeiOwnerRole.SVI ||
    carcasse.prev_owner_role === FeiOwnerRole.ETG ||
    carcasse.prev_owner_role === FeiOwnerRole.SVI ||
    carcasse.CarcasseIntermediaire.some((ci) => ci.intermediaire_role === FeiOwnerRole.ETG);
  if (wasInEtg) return 'agree';
  // le destinataire du circuit court ne prend jamais en charge dans Zacharie : son rôle reste en
  // `next_owner_role`, le premier détenteur reste propriétaire courant
  const destinataireRole = carcasse.next_owner_role ?? carcasse.current_owner_role;
  if (destinataireRole && circuitCourtRoles.includes(destinataireRole)) return 'nonAgree';
  return null;
}

export const BPH_PATTERNS = [
  "souillures d'origine digestive",
  "souillures d'origine digestive liées à une balle d'abdomen",
  'souillures telluriques',
  'odeur anormale',
  'putréfaction superficielle',
  'putréfaction profonde',
  'moisissures',
  'œufs ou larves de mouche',
  'morsure de chien',
  'conditions de préparation des viandes par le producteur primaire',
];

export function hasBphMotif(motifs: string[] | null): boolean {
  return (motifs ?? []).some((m) => {
    const s = m.toLowerCase();
    return BPH_PATTERNS.some((p) => s.includes(p));
  });
}

/**
 * Extrait le code département depuis le champ `Fei.commune_mise_a_mort`
 * (format attendu : "<code_postal> <COMMUNE>").
 *  - DOM/COM : 3 premiers chiffres (97x, 98x)
 *  - Corse : 2A si CP ≤ 20190, 2B sinon
 *  - Métropole : 2 premiers chiffres
 */
export function extractDepartementFromCommune(commune: string | null | undefined): string | null {
  if (!commune) return null;
  const cp = commune.trim().split(/\s+/)[0];
  if (!cp || cp.length < 2 || !/^\d/.test(cp)) return null;
  if (cp.startsWith('97') || cp.startsWith('98')) return cp.slice(0, 3);
  if (cp.startsWith('20')) {
    const num = parseInt(cp, 10);
    if (!Number.isFinite(num)) return null;
    return num <= 20190 ? '2A' : '2B';
  }
  return cp.slice(0, 2);
}

/**
 * Saison de chasse en cours (1er juillet → 30 juin).
 */
export function getCurrentSeason() {
  const now = dayjs();
  const seasonStartYear = now.month() >= 6 ? now.year() : now.year() - 1;
  const seasonEndYear = seasonStartYear + 1;
  const season = `${String(seasonStartYear).slice(-2)}-${String(seasonEndYear).slice(-2)}`;
  const seasonStart = dayjs(`${seasonStartYear}-07-01`).startOf('day');
  const seasonEnd = dayjs(`${seasonEndYear}-06-30`).endOf('day');
  return { season, seasonStart, seasonEnd };
}

/**
 * Pré-filtre en base des fiches du périmètre, sur le début de `Fei.commune_mise_a_mort` : il évite
 * de charger les carcasses de toute la France pour une FDC ou une FRC. Il garde un peu trop large
 * (la Corse, 2A comme 2B, commence par « 20 ») : `extractDepartementFromCommune` reste le filtre exact.
 * `null` (national) = pas de filtre.
 */
export function scopeCommuneWhere(scopeDepts: string[] | null): Prisma.FeiWhereInput {
  if (!scopeDepts) return {};
  const prefixes = new Set(scopeDepts.map((code) => (code === '2A' || code === '2B' ? '20' : code)));
  return { OR: Array.from(prefixes, (prefix) => ({ commune_mise_a_mort: { startsWith: prefix } })) };
}

export type FederationScope = 'national' | 'regional' | 'departemental';

/**
 * Le périmètre est entièrement déclaratif : la seule source de vérité est
 * `entity.scope_departements_codes` de la fédération.
 *  - 0 département       → aucun accès (jamais "tout")
 *  - 1 département       → départemental
 *  - 101 départements    → national (équivalent à `null` pour le filtre)
 *  - sinon               → régional / multi-départemental
 */
export function resolveScope(federation: Pick<Entity, 'scope_departements_codes'>): {
  isNational: boolean;
  scopeDepts: string[] | null;
  scope: FederationScope;
} {
  const explicit = federation.scope_departements_codes ?? [];
  const isNational =
    explicit.length === ALL_DEPARTEMENT_CODES.length &&
    explicit.every((c) => ALL_DEPARTEMENT_CODES_SET.has(c));
  // Le filtre côté stats traite `null` comme "pas de filtre" (= toutes les depts).
  // On renvoie `null` uniquement quand la liste explicite couvre tous les départements.
  const scopeDepts: string[] | null = isNational ? null : explicit;
  const scope: FederationScope = isNational
    ? 'national'
    : explicit.length === 1
      ? 'departemental'
      : 'regional';
  return { isNational, scopeDepts, scope };
}
