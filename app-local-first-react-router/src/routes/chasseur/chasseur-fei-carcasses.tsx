import NouvelleCarcasse from './examinateur-carcasses-nouvelle';
import { UserRoles } from '@prisma/client';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { Button } from '@codegouvfr/react-dsfr/Button';
import Alert from '@codegouvfr/react-dsfr/Alert';
import { createModal } from '@app/components/Modal';
import { useIsModalOpen } from '@codegouvfr/react-dsfr/Modal/useIsModalOpen';
import CarcasseExamenInitialForm from '@app/components/CarcasseExamenInitialForm';
import { formatCarcasseLotCount } from '@app/utils/count-carcasses';
import { useParams } from 'react-router';
import useUser from '@app/zustand/user';
import useZustandStore from '@app/zustand/store';
import { useCarcassesForFei } from '@app/utils/get-carcasses-for-fei';
import dayjs from 'dayjs';
import { createHistoryInput } from '@app/utils/create-history-entry';
import CardCarcasse from '@app/components/CardCarcasse';
import LazyModal from '@app/components/LazyModal';
import { useLazyModal } from '@app/utils/use-lazy-modal';
import { isCarcasseDejaEnvoyee, isCarcassePriseEnChargeEnAval } from '@app/utils/carcasse-deja-envoyee';
import type { Carcasse } from '@prisma/client';
import { anomalieSeverity, lookupAnomalie } from '@app/utils/anomalies-referentiel';
import { USAGE_DOMESTIQUE_ID, USAGE_DOMESTIQUE_LABEL } from '@app/utils/usage-domestique';
import {
  PARTAGE_ENTRE_CHASSEURS_ID,
  PARTAGE_ENTRE_CHASSEURS_LABEL,
  getPartageChasseurDisplay,
  getPartageChasseurs,
} from '@app/utils/partage-entre-chasseurs';
import { track } from '@app/services/matomo';
import { syncData } from '@app/utils/sync-data';

export default function CarcassesExaminateur({
  canEdit,
  canEditAsPremierDetenteur,
  allCarcassesConfirmed,
  onAllCarcassesConfirmed,
}: {
  canEdit: boolean;
  canEditAsPremierDetenteur: boolean;
  allCarcassesConfirmed: boolean;
  onAllCarcassesConfirmed: () => void;
}) {
  const params = useParams();
  const feis = useZustandStore((state) => state.feis);
  const fei_numero = params.fei_numero!;
  const fei = feis[fei_numero];
  const entities = useZustandStore((state) => state.entities);
  const carcasses = useCarcassesForFei(params.fei_numero);

  const hasCarcasses = carcasses.length > 0;
  const lastEspece = hasCarcasses ? carcasses[carcasses.length - 1].espece : null;

  const { restantes, renvoyeesParDestinataire, dejaEnvoyeesParDestinataire } = useMemo(() => {
    const restantesList: Carcasse[] = [];
    const renvoyees: Record<string, Carcasse[]> = {};
    const grouped: Record<string, Carcasse[]> = {};
    for (const c of carcasses) {
      if (!isCarcasseDejaEnvoyee(c)) {
        // Le destinataire a renvoyé la carcasse à l'expéditeur : il vide next_owner mais le
        // destinataire choisi par le premier détenteur reste en cache jusqu'au prochain envoi.
        const renvoyeurId = c.premier_detenteur_prochain_detenteur_id_cache;
        if (!renvoyeurId) {
          restantesList.push(c);
          continue;
        }
        if (!renvoyees[renvoyeurId]) renvoyees[renvoyeurId] = [];
        renvoyees[renvoyeurId].push(c);
        continue;
      }
      // Côté chasseur, on ne regroupe que par le destinataire choisi par le premier détenteur.
      // Le reste de la chaîne aval (ETG suivant, SVI…) ne le concerne pas.
      const destinataireId = c.consommateur_final_usage_domestique
        ? USAGE_DOMESTIQUE_ID
        : c.partage_entre_chasseurs_at
          ? PARTAGE_ENTRE_CHASSEURS_ID
          : c.premier_detenteur_prochain_detenteur_id_cache!;
      if (!grouped[destinataireId]) grouped[destinataireId] = [];
      grouped[destinataireId].push(c);
    }
    return {
      restantes: restantesList,
      renvoyeesParDestinataire: renvoyees,
      dejaEnvoyeesParDestinataire: grouped,
    };
  }, [carcasses]);

  const hasGroups =
    Object.keys(dejaEnvoyeesParDestinataire).length > 0 || Object.keys(renvoyeesParDestinataire).length > 0;

  const confirmModal = useRef(
    createModal({ id: `carcasse-confirm-${fei.numero}`, isOpenedByDefault: false })
  ).current;

  const addModal = useRef(
    createModal({ id: `carcasse-add-${fei.numero}`, isOpenedByDefault: false })
  ).current;
  const isAddModalOpen = useIsModalOpen(addModal);

  // CTA « Ajouter la carcasse » rendu dans le footer natif de la modale (épinglé, hors scroll).
  // NouvelleCarcasse expose sa soumission via addSubmitRef et remonte libellé/état via onAddFooterChange.
  const addSubmitRef = useRef<(() => void) | null>(null);
  const [addFooter, setAddFooter] = useState({ label: 'Ajouter la carcasse', disabled: true });
  const onAddFooterChange = useCallback((f: { label: string; disabled: boolean }) => setAddFooter(f), []);

  // La confirmation est invalidée par le parent dès qu'une carcasse est créée ou modifiée :
  // ouvrir puis refermer cette modale sans rien créer ne change donc rien.
  const openAddModal = () => addModal.open();

  // Synthèse des anomalies renseignées sur l'ensemble des carcasses de la fiche,
  // pour la modale de confirmation. `total` = nombre total renseigné ;
  // `avecMessage` = anomalies distinctes porteuses d'un avertissement (dédupliquées),
  // avec les carcasses concernées pour les retrouver dans la liste.
  const { total: anomaliesTotal, avecMessage: anomaliesAvecMessage } = useMemo(() => {
    let total = 0;
    // On garde le canonical : un même intitulé existe dans plusieurs familles
    // (« Abcès », « Echinococcose », « Lésions hémorragiques » sont chacun sur deux systèmes)
    // avec des messages différents. C'est lui qui identifie l'anomalie, pas l'intitulé.
    const byCanonical = new Map<
      string,
      { canonical: string; message: string; alertLevel: number | null; carcasses: string[] }
    >();
    for (const carcasse of carcasses) {
      const canonicals = [
        ...(carcasse.examinateur_anomalies_carcasse ?? []),
        ...(carcasse.examinateur_anomalies_abats ?? []),
      ];
      total += canonicals.length;
      for (const canonical of canonicals) {
        const found = lookupAnomalie(canonical);
        if (!found?.item.message) continue;
        let entry = byCanonical.get(found.canonical);
        if (!entry) {
          entry = {
            canonical: found.canonical,
            message: found.item.message,
            alertLevel: found.item.alert_level,
            carcasses: [],
          };
          byCanonical.set(found.canonical, entry);
        }
        entry.carcasses.push(`${carcasse.espece} N°\u00A0${carcasse.numero_bracelet}`);
      }
    }
    // Les plus graves en tête ; celles dont le référentiel ne donne pas le niveau ferment la marche.
    const avecMessage = [...byCanonical.values()].sort((a, b) => (b.alertLevel ?? 0) - (a.alertLevel ?? 0));
    return { total, avecMessage };
  }, [carcasses]);

  // On n'affiche la modale de confirmation que s'il y a un message d'anomalie à montrer,
  // ou si aucune anomalie n'a été renseignée. Des anomalies déclarées sans message
  // passent directement, sans modale.
  const shouldConfirmWithModal = anomaliesAvecMessage.length > 0 || anomaliesTotal === 0;

  const renderCarcasseCard = (carcasse: Carcasse) => (
    <CarcasseExaminateur
      key={carcasse.zacharie_carcasse_id}
      carcasse={carcasse}
      canEditAsExaminateurInitial={canEdit}
      canEditAsPremierDetenteur={canEditAsPremierDetenteur}
    />
  );

  return (
    <>
      {hasGroups ? (
        <div className="flex flex-col gap-4">
          {(restantes.length > 0 || canEdit) && (
            <div>
              {restantes.length > 0 && (
                <p className="mt-0 mb-2 text-sm text-gray-500">
                  À attribuer ({formatCarcasseLotCount(restantes)})
                </p>
              )}
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {restantes.map(renderCarcasseCard)}
                {canEdit && (
                  <AddCarcasseCard
                    id="add-more-carcasses-button"
                    onClick={openAddModal}
                  />
                )}
              </div>
            </div>
          )}
          {Object.entries(renvoyeesParDestinataire).map(([entityId, group]) => (
            <div key={`renvoi-${entityId}`}>
              <p className="mt-0 mb-2 text-sm text-gray-500">
                Renvoyée par {entities[entityId]?.nom_d_usage ?? 'le destinataire'}, à attribuer de nouveau (
                {formatCarcasseLotCount(group)})
              </p>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">{group.map(renderCarcasseCard)}</div>
            </div>
          ))}
          {Object.entries(dejaEnvoyeesParDestinataire).map(([entityId, group]) => (
            <div key={entityId}>
              <p className="mt-0 mb-2 text-sm text-gray-500">
                {entityId === USAGE_DOMESTIQUE_ID
                  ? USAGE_DOMESTIQUE_LABEL
                  : entityId === PARTAGE_ENTRE_CHASSEURS_ID
                    ? `${PARTAGE_ENTRE_CHASSEURS_LABEL} : ${getPartageChasseurs(group[0]).map(getPartageChasseurDisplay).join(', ')}`
                    : `Envoyée à ${entities[entityId]?.nom_d_usage ?? 'destinataire inconnu'}`}{' '}
                ({formatCarcasseLotCount(group)})
              </p>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">{group.map(renderCarcasseCard)}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {carcasses.map(renderCarcasseCard)}
          {canEdit && (
            <AddCarcasseCard
              id="add-more-carcasses-button"
              onClick={openAddModal}
            />
          )}
        </div>
      )}
      {canEdit && hasCarcasses && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          {!allCarcassesConfirmed && (
            <Button
              type="button"
              priority="primary"
              onClick={() => (shouldConfirmWithModal ? confirmModal.open() : onAllCarcassesConfirmed())}
            >
              Continuer
            </Button>
          )}
          <span className="text-sm text-gray-500">
            Total : {carcasses.length} carcasse{carcasses.length > 1 ? 's' : ''}
          </span>
        </div>
      )}
      {canEdit && (
        <addModal.Component
          size="large"
          title="Ajouter une carcasse"
          buttons={[
            {
              children: addFooter.label,
              disabled: addFooter.disabled,
              doClosesModal: false,
              onClick: () => addSubmitRef.current?.(),
            },
          ]}
        >
          {isAddModalOpen && (
            <NouvelleCarcasse
              key={`${fei.commune_mise_a_mort}-${lastEspece}`}
              defaultEspece={lastEspece ?? undefined}
              onCarcasseAdded={() => addModal.close()}
              footerRef={addSubmitRef}
              onFooterChange={onAddFooterChange}
            />
          )}
        </addModal.Component>
      )}
      {canEdit && hasCarcasses && (
        <>
          {anomaliesAvecMessage.length > 0 ? (
            <confirmModal.Component
              title="Anomalies renseignées"
              buttons={[
                {
                  children: 'Annuler',
                  priority: 'secondary',
                  doClosesModal: true,
                },
                {
                  children: 'Continuer',
                  doClosesModal: true,
                  onClick: () => onAllCarcassesConfirmed(),
                },
              ]}
            >
              <div className="flex flex-col gap-4">
                <p className="mb-0">
                  Vous avez renseigné {anomaliesTotal} anomalie{anomaliesTotal > 1 ? 's' : ''}.
                </p>
                {anomaliesAvecMessage.map(({ canonical, message, alertLevel, carcasses }) => (
                  <Alert
                    key={canonical}
                    severity={anomalieSeverity(alertLevel)}
                    title={canonical}
                    description={
                      <>
                        {message}
                        <span className="mt-2 block font-bold">
                          {carcasses.length > 1 ? 'Carcasses concernées' : 'Carcasse concernée'}
                          &nbsp;: {carcasses.join(', ')}
                        </span>
                      </>
                    }
                  />
                ))}
              </div>
            </confirmModal.Component>
          ) : anomaliesTotal === 0 ? (
            <confirmModal.Component
              title="Aucune anomalie renseignée"
              buttons={[
                {
                  children: 'Annuler',
                  priority: 'secondary',
                  doClosesModal: true,
                },
                {
                  children: 'Continuer',
                  doClosesModal: true,
                  onClick: () => onAllCarcassesConfirmed(),
                },
              ]}
            >
              <Alert
                severity="info"
                small
                description="Vous n'avez pas renseigné d'anomalie. Cela implique que l'examen initial des carcasses n'a pas détecté d'anomalies sur les carcasses, les abats ou le comportement de l'animal."
              />
            </confirmModal.Component>
          ) : null}
        </>
      )}
    </>
  );
}

// memo : ajouter une carcasse ne re-rend pas les autres cartes de la liste (les objets carcasse
// non modifiés gardent la même référence dans le store)
export const CarcasseExaminateur = memo(function CarcasseExaminateur({
  carcasse,
  canEditAsPremierDetenteur,
  canEditAsExaminateurInitial,
}: {
  carcasse: Carcasse;
  canEditAsPremierDetenteur?: boolean;
  canEditAsExaminateurInitial?: boolean;
}) {
  const user = useUser((state) => state.user)!;
  const updateCarcasse = useZustandStore((state) => state.updateCarcasse);
  const addLog = useZustandStore((state) => state.addLog);

  const editModal = useLazyModal(`carcasse-edit-${carcasse.zacharie_carcasse_id}`);
  const confirmDeleteModal = useLazyModal(`carcasse-delete-${carcasse.zacharie_carcasse_id}`);

  // Une carcasse prise en charge par l'aval ne se modifie ni ne se supprime plus, même si d'autres
  // carcasses de la fiche sont restées et rouvrent les droits d'édition du chasseur. Tant que la
  // prise en charge n'a pas eu lieu, le chasseur reste détenteur et peut encore la corriger.
  // Idem pour une carcasse clôturée sans prise en charge (circuit court, clôturé dès l'envoi).
  if (
    isCarcassePriseEnChargeEnAval(carcasse) ||
    carcasse.svi_automatic_closed_at ||
    carcasse.svi_closed_at ||
    carcasse.intermediaire_closed_at
  ) {
    return <CardCarcasse carcasse={carcasse} />;
  }

  // Seul l'examinateur initial édite l'examen (espèce, numéro, anomalies) via la modale.
  // Le premier détenteur, propriétaire de la fiche, consulte en lecture seule mais peut
  // supprimer une carcasse avant transmission (corbeille + confirmation navigateur).

  const doDelete = () => {
    const nextPartialCarcasse: Partial<Carcasse> = {
      deleted_at: dayjs().toDate(),
    };
    updateCarcasse(carcasse.zacharie_carcasse_id, nextPartialCarcasse);
    track('carcasse', 'supprimer');
    addLog({
      user_id: user.id,
      user_role: UserRoles.CHASSEUR,
      fei_numero: carcasse.fei_numero,
      action: 'examinateur-carcasse-delete',
      history: createHistoryInput(carcasse, nextPartialCarcasse),
      entity_id: null,
      zacharie_carcasse_id: carcasse.zacharie_carcasse_id,
      intermediaire_id: null,
      carcasse_intermediaire_id: null,
    });
    syncData('examinateur-carcasse-delete');
  };

  // Examinateur : suppression via la modale de confirmation DSFR.
  const handleDelete = () => {
    doDelete();
    confirmDeleteModal.close();
  };

  // Premier détenteur : suppression via la corbeille de la carte + confirmation navigateur.
  const handleTrashDelete = () => {
    if (window.confirm('Voulez-vous supprimer cette carcasse ? Cette opération est irréversible')) {
      doDelete();
    }
  };

  if (!canEditAsExaminateurInitial) {
    return (
      <CardCarcasse
        carcasse={carcasse}
        onDelete={canEditAsPremierDetenteur ? handleTrashDelete : undefined}
      />
    );
  }
  return (
    <>
      <CardCarcasse
        carcasse={carcasse}
        onEdit={() => editModal.open()}
        onClick={() => editModal.open()}
      />
      {editModal.isMounted && (
        <LazyModal
          modal={editModal.modal}
          size="large"
          title={`${carcasse.espece || 'Carcasse'} — N° ${carcasse.numero_bracelet}`}
          buttons={[
            {
              children: 'Supprimer',
              priority: 'tertiary no outline',
              iconId: 'fr-icon-delete-bin-line',
              className: 'text-error-main-525',
              doClosesModal: false,
              // On ferme la modale d'édition avant d'ouvrir la confirmation :
              // les modales DSFR ne s'empilent pas proprement (verrou de scroll booléen).
              onClick: () => {
                editModal.close();
                confirmDeleteModal.open();
              },
            },
            { children: 'Terminer', doClosesModal: true },
          ]}
        >
          {(isOpen) => isOpen && <CarcasseExamenInitialForm carcasse={carcasse} />}
        </LazyModal>
      )}

      {confirmDeleteModal.isMounted && (
        <LazyModal
          modal={confirmDeleteModal.modal}
          title="Supprimer la carcasse"
          buttons={[
            { children: 'Annuler', priority: 'secondary', doClosesModal: true },
            {
              children: 'Supprimer',
              priority: 'tertiary',
              iconId: 'fr-icon-delete-bin-line',
              className: 'bg-error-main-525 text-white',
              doClosesModal: false,
              onClick: handleDelete,
            },
          ]}
        >
          {() => (
            <p className="mb-0">
              Voulez-vous supprimer la carcasse <strong>N° {carcasse.numero_bracelet}</strong>
              {carcasse.espece ? ` (${carcasse.espece})` : ''}&nbsp;? Cette opération est irréversible.
            </p>
          )}
        </LazyModal>
      )}
    </>
  );
});

// === Carte d'ajout : même gabarit que les cartes remplies, en squelette ===
function AddCarcasseCard({ id, onClick }: { id: string; onClick: () => void }) {
  return (
    <button
      type="button"
      id={id}
      data-matomo="carcasse-ouvrir-ajout"
      onClick={onClick}
      className="hover:border-action-high-blue-france flex min-h-24 basis-full flex-col items-center justify-center gap-3 border border-dashed border-gray-300 bg-white p-4 text-left transition-colors hover:bg-blue-50"
    >
      <span className="text-action-high-blue-france flex items-center gap-2 text-base font-medium">
        <span
          className="fr-icon-add-line"
          aria-hidden="true"
        />
        Ajouter une carcasse
      </span>
    </button>
  );
}
