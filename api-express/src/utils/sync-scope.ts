import prisma from '~/prisma';
import type { Fei, Prisma, User } from '@prisma/client';
import { getCarcasseAccessWhere } from '~/utils/carcasse-access';
import { getUserCarcasseEntityIds } from '~/utils/user-entities';

// Les colonnes de la fiche qui portent le rattachement d'un utilisateur : le reste de la chaîne se
// lit sur les carcasses.
type FeiOwnershipFields = Pick<
  Fei,
  | 'numero'
  | 'created_by_user_id'
  | 'examinateur_initial_user_id'
  | 'premier_detenteur_user_id'
  | 'premier_detenteur_entity_id'
>;

// Périmètre d'écriture d'une requête /sync, résolu une fois et passé à chaque fonction de synchro.
// Le lot porte plusieurs centaines de carcasses mais un seul utilisateur : ses entités et son WHERE
// d'accès ne changent pas d'une carcasse à l'autre.
export type SyncScope = {
  entityIds: Array<string>;
  // WHERE des carcasses que l'utilisateur peut lire, donc de sa branche de transmission. `null` : aucune.
  carcasseAccessWhere: Prisma.CarcasseWhereInput | null;
  // Résout en une requête l'accès à tout un lot. Facultatif — `canWriteCarcasse` sait résoudre seul,
  // c'est juste ce qui évite une requête par carcasse dans les boucles.
  prefetch: (zacharieCarcasseIds: Array<string>) => Promise<void>;
  canWriteCarcasse: (zacharieCarcasseId: string) => Promise<boolean>;
  // Accorde l'accès à une carcasse que l'appelant vient de créer. Elle naît avec ses colonnes de
  // rattachement vides, donc elle ne matche encore aucun périmètre : sans ça, l'échec d'une écriture
  // ultérieure du même appel laisserait une ligne nue que plus personne — pas même son créateur — ne
  // pourrait reprendre ni même lire.
  grant: (zacharieCarcasseId: string) => void;
  // Relit le périmètre en base, sans le cache des accès accordés : sert à repérer, après les
  // écritures, les carcasses que l'utilisateur vient lui-même de faire sortir de son périmètre.
  outOfScope: (zacharieCarcasseIds: Array<string>) => Promise<Array<string>>;
  isFeiOwner: (fei: FeiOwnershipFields) => boolean;
  // Premier détenteur de la fiche : en son nom propre, ou membre de l'entité (asso) désignée.
  isPremierDetenteur: (fei: FeiOwnershipFields) => boolean;
  canWriteFei: (fei: FeiOwnershipFields) => Promise<boolean>;
};

export async function createSyncScope(user: User): Promise<SyncScope> {
  const entityIds = await getUserCarcasseEntityIds(user.id);
  const accessWhere = await getCarcasseAccessWhere(user, entityIds);

  // On ne mémorise que les accès accordés. Une carcasse hors périmètre peut y entrer au cours de la
  // même requête — elle vient d'être créée, transmise, ou une ligne d'intermédiaire vient de la
  // rattacher — donc un refus mis en cache la bloquerait à tort quelques lignes plus loin.
  const granted = new Set<string>();

  async function resolve(zacharieCarcasseIds: Array<string>): Promise<void> {
    if (!accessWhere) return;
    const toResolve = [...new Set(zacharieCarcasseIds)].filter((id) => !!id && !granted.has(id));
    if (!toResolve.length) return;
    const accessible = await prisma.carcasse.findMany({
      where: { zacharie_carcasse_id: { in: toResolve }, ...accessWhere },
      select: { zacharie_carcasse_id: true },
    });
    for (const carcasse of accessible) granted.add(carcasse.zacharie_carcasse_id);
  }

  // Le rattachement direct s'arrête aux colonnes de la fiche qui nomment un utilisateur.
  function isFeiOwner(fei: FeiOwnershipFields): boolean {
    if (fei.created_by_user_id === user.id) return true;
    if (fei.examinateur_initial_user_id === user.id) return true;
    return fei.premier_detenteur_user_id === user.id;
  }

  function isPremierDetenteur(fei: FeiOwnershipFields): boolean {
    if (fei.premier_detenteur_user_id === user.id) return true;
    return !!fei.premier_detenteur_entity_id && entityIds.includes(fei.premier_detenteur_entity_id);
  }

  return {
    entityIds,
    carcasseAccessWhere: accessWhere,
    prefetch: resolve,
    grant(zacharieCarcasseId) {
      granted.add(zacharieCarcasseId);
    },
    async canWriteCarcasse(zacharieCarcasseId) {
      if (granted.has(zacharieCarcasseId)) return true;
      await resolve([zacharieCarcasseId]);
      return granted.has(zacharieCarcasseId);
    },
    async outOfScope(zacharieCarcasseIds) {
      const ids = [...new Set(zacharieCarcasseIds)].filter(Boolean);
      if (!ids.length) return [];
      if (!accessWhere) return ids;
      const accessible = await prisma.carcasse.findMany({
        where: { zacharie_carcasse_id: { in: ids }, ...accessWhere },
        select: { zacharie_carcasse_id: true },
      });
      const accessibleIds = new Set(accessible.map((carcasse) => carcasse.zacharie_carcasse_id));
      return ids.filter((id) => !accessibleIds.has(id));
    },
    isFeiOwner,
    isPremierDetenteur,
    // Une fiche est modifiable par son créateur et son examinateur initial. Les autres l'écrivent
    // quand ils la lisent, donc tant qu'ils en détiennent au moins une carcasse — même règle que
    // `/carcasse/refusees/:fei_numero`. C'est le cas du premier détenteur désigné (un autre chasseur,
    // ou les membres de l'asso) : la lecture ne lui ouvre la fiche qu'une fois l'examen certifié, et
    // si l'examinateur est activé (voir `getCarcasseAccessWhere`), des conditions qui se lisent sur
    // les carcasses et pas sur la fiche. Il obtient l'écriture exactement quand il obtient la lecture.
    async canWriteFei(fei) {
      if (fei.created_by_user_id === user.id || fei.examinateur_initial_user_id === user.id) return true;
      if (!accessWhere) return false;
      const carcassesInScope = await prisma.carcasse.count({
        where: { fei_numero: fei.numero, ...accessWhere },
      });
      return carcassesInScope > 0;
    },
  };
}
