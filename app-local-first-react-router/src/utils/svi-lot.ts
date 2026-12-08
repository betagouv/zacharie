import { CarcasseType, IPM1Decision, type Carcasse } from '@prisma/client';

export type IpmLot = 'ipm1' | 'ipm2';

// Carcasses de la sélection sur lesquelles une décision en lot est possible
export function getCarcassesEligiblesLot(carcasses: Array<Carcasse>, ipm: IpmLot): Array<Carcasse> {
  return carcasses.filter((carcasse) => {
    if (carcasse.type !== CarcasseType.GROS_GIBIER) return false;
    if (ipm === 'ipm1') return !carcasse.svi_ipm1_signed_at;
    return carcasse.svi_ipm1_decision === IPM1Decision.MISE_EN_CONSIGNE;
  });
}

// Carcasses de la même transmission que `carcasse` (même fiche, même groupe premier détenteur → destinataire)
export function getSameTransmissionCarcasseIds(
  allCarcasses: Record<string, Carcasse>,
  carcasse: Carcasse
): Array<string> {
  return Object.values(allCarcasses)
    .filter((c) => !c.deleted_at)
    .filter((c) => c.fei_numero === carcasse.fei_numero)
    .filter(
      (c) =>
        c.premier_detenteur_prochain_detenteur_id_cache ===
        carcasse.premier_detenteur_prochain_detenteur_id_cache
    )
    .map((c) => c.zacharie_carcasse_id);
}
