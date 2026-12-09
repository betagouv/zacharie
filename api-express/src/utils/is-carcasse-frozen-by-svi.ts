import type { Carcasse } from '@prisma/client';

// Une carcasse inspectée par le SVI est figée : un certificat a pu être émis avec son numéro de
// marquage. Elle n'est plus ni renommée, ni supprimée par une demande de modification.
// Même règle côté client : `isFrozenBySvi` dans `CarcasseModificationRequest.tsx`.
export function isCarcasseFrozenBySvi(
  carcasse: Pick<
    Carcasse,
    'svi_ipm1_signed_at' | 'svi_ipm2_signed_at' | 'svi_closed_at' | 'svi_automatic_closed_at'
  >
): boolean {
  return !!(
    carcasse.svi_ipm1_signed_at ||
    carcasse.svi_ipm2_signed_at ||
    carcasse.svi_closed_at ||
    carcasse.svi_automatic_closed_at
  );
}
