import { Alert } from '@codegouvfr/react-dsfr/Alert';
import { Button } from '@codegouvfr/react-dsfr/Button';
import { matomoClickId } from '@app/services/matomo';

type SimilarAssociation = {
  id: string;
  nom_d_usage: string | null;
  code_postal: string | null;
  ville: string | null;
};

export default function AlerteAssociationExistante({
  associations,
  onChoose,
  onCreateAnyway,
  isSubmitting,
}: {
  associations: Array<SimilarAssociation>;
  onChoose: (entityId: string) => void;
  onCreateAnyway: () => void;
  isSubmitting: boolean;
}) {
  return (
    <Alert
      severity="warning"
      className="mt-6"
      title="Une association au nom proche existe déjà sur Zacharie"
      description={
        <>
          <p className="mb-4">
            Si c'est la vôtre, rattachez-vous à elle plutôt que d'en créer une nouvelle : vous partagerez les
            fiches avec les autres chasseurs de l'association.
          </p>
          <ul className="mb-4 list-none p-0">
            {associations.map((association) => (
              <li
                key={association.id}
                className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2"
              >
                <span>
                  <strong>{association.nom_d_usage}</strong> - {association.code_postal} {association.ville}
                </span>
                <Button
                  type="button"
                  size="small"
                  priority="secondary"
                  nativeButtonProps={{
                    onClick: () => onChoose(association.id),
                    ...matomoClickId('association-chasse-choisir-existante'),
                  }}
                >
                  Choisir cette entité
                </Button>
              </li>
            ))}
          </ul>
          <Button
            type="button"
            size="small"
            priority="tertiary"
            disabled={isSubmitting}
            nativeButtonProps={{
              onClick: onCreateAnyway,
              ...matomoClickId('association-chasse-creer-quand-meme'),
            }}
          >
            Non, créer quand même une nouvelle entité
          </Button>
        </>
      }
    />
  );
}
