import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Alert } from '@codegouvfr/react-dsfr/Alert';
import { Breadcrumb } from '@codegouvfr/react-dsfr/Breadcrumb';
import { EntityRelationType, UserRoles } from '@prisma/client';
import { getCarcassesEligiblesLot, type IpmLot } from '@app/utils/svi-lot';
import useUser from '@app/zustand/user';
import useZustandStore from '@app/zustand/store';
import Section from '@app/components/Section';
import { CarcasseIPM1 } from '@app/routes/svi/svi-inspection-carcasse/ipm1';
import { CarcasseIPM2 } from '@app/routes/svi/svi-inspection-carcasse/ipm2';

// Décision IPM1 (mise en consigne) ou IPM2 prise en une fois pour plusieurs carcasses du registre :
// mêmes pièces, lésions et décision pour toutes, poids carcasse par carcasse, un seul certificat.
export default function SviIpmLot() {
  const [searchParams] = useSearchParams();
  const ipm: IpmLot = searchParams.get('ipm') === 'ipm2' ? 'ipm2' : 'ipm1';
  const user = useUser((state) => state.user)!;
  const entities = useZustandStore((state) => state.entities);
  const allCarcasses = useZustandStore((state) => state.carcasses);
  // éligibilité figée à l'ouverture : après l'enregistrement, les carcasses ne sont plus éligibles
  const [carcasseIds] = useState(() => {
    const ids = (searchParams.get('carcasses') ?? '').split(',').filter(Boolean);
    const carcasses = ids.map((id) => allCarcasses[id]).filter(Boolean);
    return getCarcassesEligiblesLot(carcasses, ipm).map((c) => c.zacharie_carcasse_id);
  });
  const carcasses = carcasseIds.map((id) => allCarcasses[id]).filter(Boolean);

  const canEdit =
    user.roles.includes(UserRoles.SVI) &&
    carcasses.every(
      (carcasse) =>
        carcasse.current_owner_role === UserRoles.SVI ||
        (carcasse.svi_entity_id &&
          entities[carcasse.svi_entity_id]?.relation ===
            EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY)
    );

  const title = ipm === 'ipm1' ? 'Mise en consigne en lot (IPM1)' : 'Inspection Post-Mortem 2 en lot (IPM2)';

  return (
    <div className="fr-container fr-container--fluid fr-my-md-14v">
      <title>{`${title} - Zacharie`}</title>
      <div className="fr-grid-row fr-grid-row-gutters fr-grid-row--center">
        <div className="fr-col-12 fr-col-md-10 p-4 md:p-0">
          <h1 className="fr-h3 fr-mb-2w">{title}</h1>
          <Breadcrumb
            className="[&_a]:text-base!"
            currentPageLabel={title}
            segments={[
              {
                label: 'Registre des carcasses',
                linkProps: { to: '/app/svi/carcasses', href: '#' },
              },
            ]}
          />
          {carcasses.length < 2 ? (
            <Alert
              severity="warning"
              title="Décision en lot impossible"
              description={
                ipm === 'ipm1'
                  ? 'Sélectionnez au moins 2 carcasses de grand gibier sans IPM1 dans le registre.'
                  : 'Sélectionnez au moins 2 carcasses de grand gibier mises en consigne dans le registre.'
              }
            />
          ) : !canEdit ? (
            <Alert
              severity="warning"
              title="Décision en lot impossible"
              description="Certaines carcasses sélectionnées ne sont pas prises en charge par votre service."
            />
          ) : (
            <>
              <Section title={`Carcasses du lot (${carcasses.length})`}>
                <ul className="m-0 list-none p-0">
                  {carcasses.map((carcasse) => (
                    <li key={carcasse.zacharie_carcasse_id}>
                      <Link
                        to={`/app/svi/carcasse-svi/${carcasse.fei_numero}/${carcasse.zacharie_carcasse_id}`}
                        className="fr-link"
                      >
                        {carcasse.numero_bracelet} - {carcasse.espece}
                      </Link>{' '}
                      <span className="text-sm text-gray-600">(fiche {carcasse.fei_numero})</span>
                    </li>
                  ))}
                </ul>
              </Section>
              <Section
                title={ipm === 'ipm1' ? 'Inspection Post-Mortem 1 (IPM1)' : 'Inspection Post-Mortem 2 (IPM2)'}
              >
                {ipm === 'ipm1' ? (
                  <CarcasseIPM1
                    canEdit
                    lotCarcasseIds={carcasseIds}
                  />
                ) : (
                  <CarcasseIPM2
                    canEdit
                    lotCarcasseIds={carcasseIds}
                  />
                )}
              </Section>
              <p className="fr-mt-4w">
                Un seul certificat est émis pour le lot. Il est disponible dans la section « Certificats » de
                chaque carcasse, et dans le téléchargement des certificats du registre.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
