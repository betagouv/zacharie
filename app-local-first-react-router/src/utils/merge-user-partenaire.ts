import type { UserForFei, UserPartenaire } from '@api/src/types/user';

// La recherche par email et la liste des partenaires ne donnent ni téléphone ni commune : on garde
// ceux déjà reçus avec les fiches (synchro des carcasses) au lieu de les effacer.
export function mergeUserPartenaire(
  existing: UserForFei | undefined,
  partenaire: UserPartenaire
): UserForFei {
  return {
    telephone: null,
    code_postal: null,
    ville: null,
    numero_cfei: null,
    ...existing,
    ...partenaire,
  };
}
