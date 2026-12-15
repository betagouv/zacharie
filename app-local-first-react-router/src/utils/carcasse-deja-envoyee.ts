import { FeiOwnerRole } from '@prisma/client';

// Deux frontières distinctes, à ne pas confondre.
// Les deux acceptent aussi bien une Carcasse qu'un CarcasseTransmission (champs optionnels).

// « Un destinataire lui a été attribué » — elle ne doit plus entrer dans un lot de dispatch, sinon
// on la transmettrait deux fois. Le chasseur garde pourtant encore la main dessus : voir ci-dessous.
export function isCarcasseDejaEnvoyee(carcasse: {
  next_owner_entity_id?: string | null;
  next_owner_role?: FeiOwnerRole | null;
  current_owner_role?: FeiOwnerRole | null;
  consommateur_final_usage_domestique?: Date | null;
  partage_entre_chasseurs_at?: Date | null;
}) {
  // Une association désignée comme premier détenteur porte aussi next_owner_entity_id : ce n'est pas
  // un destinataire, la carcasse reste à répartir.
  if (carcasse.next_owner_entity_id != null && carcasse.next_owner_role !== FeiOwnerRole.PREMIER_DETENTEUR) {
    return true;
  }
  // Gardée par le premier détenteur pour son usage domestique privé : elle ne part chez personne,
  // mais son sort est réglé — elle sort du lot à répartir.
  if (carcasse.consommateur_final_usage_domestique != null) {
    return true;
  }
  // Partagée entre chasseurs : même chose, son sort est réglé.
  if (carcasse.partage_entre_chasseurs_at != null) {
    return true;
  }
  return isCarcassePriseEnChargeEnAval(carcasse);
}

// « L'aval l'a réellement prise en charge » — le chasseur est dessaisi : plus d'édition, plus de
// suppression, et surtout son poste ne doit plus repousser cette carcasse au serveur.
// Choisir un destinataire ne suffit pas : tant que personne n'a pris en charge, le détenteur courant
// reste le chasseur et il peut encore corriger ou supprimer la carcasse (cf. canEdit, chasseur-fei.tsx).
export function isCarcassePriseEnChargeEnAval(carcasse: { current_owner_role?: FeiOwnerRole | null }) {
  if (carcasse.current_owner_role == null) {
    return false;
  }
  return (
    carcasse.current_owner_role !== FeiOwnerRole.PREMIER_DETENTEUR &&
    carcasse.current_owner_role !== FeiOwnerRole.EXAMINATEUR_INITIAL
  );
}

// « Le propriétaire initial ne peut plus changer » — le changer réécrit next_owner sur toutes les
// carcasses, ce qui annulerait sans prévenir une transmission en aval déjà faite.
// Désigner le premier détenteur (y compris une association, donc avec next_owner_entity_id) ne verrouille pas.
export function isPremierDetenteurVerrouille(carcasse: {
  next_owner_role?: FeiOwnerRole | null;
  current_owner_role?: FeiOwnerRole | null;
  consommateur_final_usage_domestique?: Date | null;
  partage_entre_chasseurs_at?: Date | null;
}) {
  if (carcasse.next_owner_role != null && carcasse.next_owner_role !== FeiOwnerRole.PREMIER_DETENTEUR) {
    return true;
  }
  if (carcasse.consommateur_final_usage_domestique != null) {
    return true;
  }
  if (carcasse.partage_entre_chasseurs_at != null) {
    return true;
  }
  return isCarcassePriseEnChargeEnAval(carcasse);
}
