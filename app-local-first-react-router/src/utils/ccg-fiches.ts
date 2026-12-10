import { useMemo } from 'react';
import dayjs from 'dayjs';
import type { Carcasse, CarcasseIntermediaire, Fei } from '@prisma/client';
import useZustandStore from '@app/zustand/store';

export type CcgCarcasseView = {
  carcasse: Carcasse;
  ccgId: string;
  deposeAt: Date | null;
  // null : dépôt par le premier détenteur
  deposant: CarcasseIntermediaire | null;
  // null : pas encore prise en charge par le détenteur suivant
  sortie: CarcasseIntermediaire | null;
  // sortie de la chambre froide : prise en charge par le détenteur suivant, ou carcasse clôturée
  collectee: boolean;
};

export type CcgFicheStatus = 'En cours' | 'Collectées';

export type CcgFiche = {
  fei: Fei;
  carcasses: Array<CcgCarcasseView>;
  // « En cours » tant qu'au moins une carcasse est encore dans la chambre froide
  status: CcgFicheStatus;
};

function isCarcasseClosed(carcasse: Carcasse) {
  return !!(carcasse.svi_closed_at || carcasse.svi_automatic_closed_at || carcasse.intermediaire_closed_at);
}

export function getCcgCarcasseView(
  carcasse: Carcasse,
  intermediaires: Array<CarcasseIntermediaire>,
  ccgIds: Array<string>
): CcgCarcasseView | null {
  const alive = intermediaires
    .filter((intermediaire) => !intermediaire.deleted_at)
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  if (
    carcasse.premier_detenteur_depot_entity_id &&
    ccgIds.includes(carcasse.premier_detenteur_depot_entity_id)
  ) {
    return {
      carcasse,
      ccgId: carcasse.premier_detenteur_depot_entity_id,
      deposeAt: carcasse.premier_detenteur_depot_ccg_at,
      deposant: null,
      sortie: alive[0] ?? null,
      collectee: !!alive[0] || isCarcasseClosed(carcasse),
    };
  }
  const depositIndex = alive.findIndex(
    (intermediaire) =>
      !!intermediaire.intermediaire_depot_entity_id &&
      ccgIds.includes(intermediaire.intermediaire_depot_entity_id)
  );
  if (depositIndex === -1) return null;
  const deposant = alive[depositIndex];
  const sortie = alive[depositIndex + 1] ?? null;
  return {
    carcasse,
    ccgId: deposant.intermediaire_depot_entity_id!,
    deposeAt: deposant.prise_en_charge_at,
    deposant,
    sortie,
    collectee: !!sortie || isCarcasseClosed(carcasse),
  };
}

// toutes les carcasses déposées dans les CCG de l'utilisateur, qu'il les lise comme propriétaire du CCG
// ou dans le périmètre de son rôle (ex. premier détenteur qui dépose dans sa propre chambre froide)
export function getCcgFiches({
  ccgEntityIds,
  feis,
  carcasses,
  carcassesIntermediaireById,
}: {
  ccgEntityIds: Array<string>;
  feis: Record<string, Fei>;
  carcasses: Record<string, Carcasse>;
  carcassesIntermediaireById: Record<string, CarcasseIntermediaire>;
}): Array<CcgFiche> {
  if (!ccgEntityIds.length) return [];
  const intermediairesByCarcasseId: Record<string, Array<CarcasseIntermediaire>> = {};
  for (const intermediaire of Object.values(carcassesIntermediaireById)) {
    (intermediairesByCarcasseId[intermediaire.zacharie_carcasse_id] ??= []).push(intermediaire);
  }
  const fichesByNumero: Record<string, CcgFiche> = {};
  for (const carcasse of Object.values(carcasses)) {
    if (carcasse.deleted_at) continue;
    const fei = feis[carcasse.fei_numero];
    if (!fei || fei.deleted_at) continue;
    const view = getCcgCarcasseView(
      carcasse,
      intermediairesByCarcasseId[carcasse.zacharie_carcasse_id] ?? [],
      ccgEntityIds
    );
    if (!view) continue;
    const fiche = (fichesByNumero[fei.numero] ??= { fei, carcasses: [], status: 'Collectées' });
    fiche.carcasses.push(view);
    if (!view.collectee) fiche.status = 'En cours';
  }
  return Object.values(fichesByNumero).sort((a, b) =>
    dayjs(b.fei.date_mise_a_mort ?? b.fei.created_at).diff(dayjs(a.fei.date_mise_a_mort ?? a.fei.created_at))
  );
}

export function useCcgFiches(): Array<CcgFiche> {
  const ccgEntityIds = useZustandStore((state) => state.ccgEntityIds);
  const feis = useZustandStore((state) => state.feis);
  const carcasses = useZustandStore((state) => state.carcasses);
  const carcassesIntermediaireById = useZustandStore((state) => state.carcassesIntermediaireById);
  return useMemo(
    () => getCcgFiches({ ccgEntityIds, feis, carcasses, carcassesIntermediaireById }),
    [ccgEntityIds, feis, carcasses, carcassesIntermediaireById]
  );
}
