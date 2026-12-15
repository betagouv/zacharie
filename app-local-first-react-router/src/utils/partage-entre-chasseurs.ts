import type { Carcasse } from '@prisma/client';
import type { PartageChasseur } from '@api/src/types/carcasse';

// Le premier détenteur peut partager des carcasses entre chasseurs (membres de l'association, amis
// chasseurs de la battue) : elles ne partent chez aucun destinataire, la fiche est clôturée. Comme
// l'usage domestique, ces carcasses forment un groupe à part sous cet identifiant réservé.
export const PARTAGE_ENTRE_CHASSEURS_ID = 'partage-entre-chasseurs';

export const PARTAGE_ENTRE_CHASSEURS_LABEL = 'Partage entre chasseurs';

// Même limite que le serveur, qui écarte les adresses en trop.
export const PARTAGE_ENTRE_CHASSEURS_MAX_EMAILS = 50;

export type { PartageChasseur };

// La liste des chasseurs du partage, stockée en JSON sur la carcasse.
export function getPartageChasseurs(
  carcasse: Pick<Carcasse, 'partage_entre_chasseurs_destinataires'>
): Array<PartageChasseur> {
  return (carcasse.partage_entre_chasseurs_destinataires ?? []) as Array<PartageChasseur>;
}

// « Prénom Nom », ou l'email quand le nom manque.
export function getPartageChasseurDisplay(chasseur: PartageChasseur): string {
  const nom = `${chasseur.prenom} ${chasseur.nom_de_famille}`.trim();
  return nom || chasseur.email;
}
