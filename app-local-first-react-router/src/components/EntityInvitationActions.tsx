import { Button } from '@codegouvfr/react-dsfr/Button';
import { EntityRelationStatus, EntityRelationType, Prisma } from '@prisma/client';
import API from '@app/services/api';

// un admin de l'entité a invité l'utilisateur : lui seul accepte (il devient membre) ou refuse (la relation est supprimée)
export default function EntityInvitationActions({
  entityId,
  userId,
  onChange,
}: {
  entityId: string;
  userId: string;
  onChange?: () => void;
}) {
  const body = {
    [Prisma.EntityAndUserRelationsScalarFieldEnum.owner_id]: userId,
    [Prisma.EntityAndUserRelationsScalarFieldEnum.entity_id]: entityId,
    relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
  };
  const handleResponse = (res: { ok: boolean; error?: string | null }) => {
    if (res.ok) onChange?.();
    else if (res.error) window.alert(res.error);
  };

  return (
    <div className="flex flex-1 flex-col gap-2 md:flex-none">
      <p className="m-0 italic">Vous avez été invité à rejoindre cette entité</p>
      <div className="flex flex-row flex-wrap gap-2">
        <Button
          type="button"
          onClick={() =>
            API.put({
              path: '/user-entity',
              body: { ...body, status: EntityRelationStatus.MEMBER },
            }).then(handleResponse)
          }
        >
          Accepter l'invitation
        </Button>
        <Button
          type="button"
          priority="secondary"
          onClick={() => {
            if (!window.confirm("Voulez-vous vraiment refuser l'invitation ?")) return;
            API.delete({ path: '/user-entity', body }).then(handleResponse);
          }}
        >
          Refuser
        </Button>
      </div>
    </div>
  );
}
