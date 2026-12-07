import prisma from '~/prisma';
import { EntityTypes, type User } from '@prisma/client';
import { SyncRejectedError } from '~/utils/sync-errors';

// Une entité désignée sur une fiche ou une carcasse est ensuite renvoyée par GET /carcasse (et par
// /user/my-relations via la relation CAN_TRANSMIT que crée la transmission) : un client ne doit pas
// pouvoir y écrire l'id d'une entité confidentielle (CCG, association, circuit court, particulier…)
// pour en lire les données.

// ETG, collecteurs pro et SVI sont des établissements publics : tout utilisateur peut les choisir.
const PUBLIC_ENTITY_TYPES: Array<EntityTypes> = [
  EntityTypes.ETG,
  EntityTypes.COLLECTEUR_PRO,
  EntityTypes.SVI,
];

// Une entité nouvellement désignée doit être publique, liée à l'utilisateur (membre, partenaire qu'il
// a enregistré, CCG), ou déjà présente sur la fiche (autre carcasse, ligne d'intermédiaire) : renvoi
// à un détenteur précédent, carcasse manquante ajoutée en aval. L'appelant écarte avant les valeurs
// inchangées et celles déjà portées par la fiche ou la carcasse enregistrées.
export async function assertCanDesignateEntityIds(
  entityIds: Array<string>,
  feiNumero: string,
  user: User
): Promise<void> {
  for (const entityId of new Set(entityIds)) {
    const entity = await prisma.entity.findUnique({ where: { id: entityId }, select: { type: true } });
    // une entité inexistante ne révèle rien
    if (!entity) continue;
    if (PUBLIC_ENTITY_TYPES.includes(entity.type)) continue;
    const relation = await prisma.entityAndUserRelations.findFirst({
      where: { owner_id: user.id, entity_id: entityId, deleted_at: null },
      select: { id: true },
    });
    if (relation) continue;
    const onFiche = await prisma.carcasse.findFirst({
      where: {
        fei_numero: feiNumero,
        OR: [
          { current_owner_entity_id: entityId },
          { next_owner_entity_id: entityId },
          { prev_owner_entity_id: entityId },
          { premier_detenteur_entity_id: entityId },
          { premier_detenteur_depot_entity_id: entityId },
        ],
      },
      select: { zacharie_carcasse_id: true },
    });
    if (onFiche) continue;
    const intermediaireOnFiche = await prisma.carcasseIntermediaire.findFirst({
      where: { fei_numero: feiNumero, intermediaire_entity_id: entityId },
      select: { intermediaire_id: true },
    });
    if (intermediaireOnFiche) continue;
    throw new SyncRejectedError('Vous ne pouvez pas choisir cette entité');
  }
}
