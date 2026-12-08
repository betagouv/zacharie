-- Une relation « peut transmettre à » (CAN_TRANSMIT_CARCASSES_TO_ENTITY) n'a de statut significatif que
-- vers un CCG (ADMIN = propriétaire du CCG, MEMBER = y dépose ses carcasses). Vers toute autre entité, elle
-- est toujours MEMBER : les REQUESTED venaient de la valeur par défaut du schéma, les ADMIN de la migration
-- qui a ajouté le statut en août 2025 (toutes les relations existantes passées ADMIN).
UPDATE "EntityAndUserRelations" r
SET status = 'MEMBER'
FROM "Entity" e
WHERE e.id = r.entity_id
  AND e.type <> 'CCG'
  AND r.relation = 'CAN_TRANSMIT_CARCASSES_TO_ENTITY'
  AND r.status <> 'MEMBER';
