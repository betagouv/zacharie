import { useMemo, useState } from 'react';
import { useParams } from 'react-router';
import { Input } from '@app/components/Input';
import {
  Prisma,
  CarcasseType,
  UserRoles,
  IPM1Protocole,
  IPM1Decision,
  Carcasse,
  FeiOwnerRole,
  PoidsType,
} from '@prisma/client';
import { lesionsList, lesionsTree } from '@app/utils/lesions';
import piecesList from '@app/data/svi/pieces-list.json';
import piecesTree from '@app/data/svi/pieces-tree.json';
import dayjs from 'dayjs';
import InputNotEditable from '@app/components/InputNotEditable';
import { createModal } from '@app/components/Modal';
import ModalTreeDisplay from '@app/components/ModalTreeDisplay';
import { RadioButtons } from '@codegouvfr/react-dsfr/RadioButtons';
import useUser from '@app/zustand/user';
import useZustandStore from '@app/zustand/store';
import { syncData } from '@app/utils/sync-data';
import { IpmSaveStatus } from './ipm-save-status';
import { Button } from '@codegouvfr/react-dsfr/Button';
import { createHistoryInput } from '@app/utils/create-history-entry';
import { Alert } from '@codegouvfr/react-dsfr/Alert';
import InputMultiSelect from '@app/components/InputMultiSelect';
import { useGetTransmissionFromCarcasse } from '@app/utils/get-transmissions-sorted';
import { TRICHINE_FEATURE_ENABLED } from '@app/utils/trichine';
import { useTrichineResultat } from '@app/utils/trichine-hooks';
import { v4 as uuidv4 } from 'uuid';
import { LotPoidsParCarcasse } from './lot-poids-par-carcasse';
import { getSameTransmissionCarcasseIds } from '@app/utils/svi-lot';

const lesionsOuMotifsConsigneModal = createModal({
  isOpenedByDefault: false,
  id: 'observations-gors-gibier-modal',
});
const piecesGibier = createModal({
  isOpenedByDefault: false,
  id: 'pieces-gors-gibier-modal',
});

// `lotCarcasseIds` : IPM1 faite en lot depuis le registre (mise en consigne de toutes les carcasses,
// avec les mêmes pièces et lésions, et un seul certificat de consigne pour le lot)
export function CarcasseIPM1({
  canEdit = false,
  lotCarcasseIds,
}: {
  canEdit?: boolean;
  lotCarcasseIds?: Array<string>;
}) {
  const params = useParams();
  const user = useUser((state) => state.user)!;

  const updateCarcasse = useZustandStore((state) => state.updateCarcasse);
  const updateCarcassesTransmission = useZustandStore((state) => state.updateCarcassesTransmission);
  const addLog = useZustandStore((state) => state.addLog);
  const allCarcasses = useZustandStore((state) => state.carcasses);
  const isLot = !!lotCarcasseIds;
  const lotCarcasses = (lotCarcasseIds ?? []).map((id) => allCarcasses[id]).filter(Boolean);
  const carcasse = isLot ? lotCarcasses[0] : allCarcasses[params.zacharie_carcasse_id!];
  const transmission = useGetTransmissionFromCarcasse(carcasse);
  // on ne met à jour que les carcasses du même groupe de transmission
  const carcasseIds = transmission.carcasses
    .filter(
      (c) =>
        c.premier_detenteur_prochain_detenteur_id_cache ===
        carcasse.premier_detenteur_prochain_detenteur_id_cache
    )
    .map((c) => c.zacharie_carcasse_id);

  // Circuit agréé : pas d'acceptation d'un sanglier sans résultat trichine négatif (cf doc/trichine.md §6.2).
  // Fail-closed : on bloque aussi tant que les analyses ne sont pas chargées.
  const trichineConcernee = !isLot && TRICHINE_FEATURE_ENABLED && carcasse.espece === 'Sanglier';
  const trichine = useTrichineResultat(carcasse.zacharie_carcasse_id, trichineConcernee);
  const trichineBloqueAcceptation = trichineConcernee && !trichine.hasNegatif;

  const [sviIpm1PresenteeInspection, setSviIpm1PresenteeInspection] = useState(
    carcasse.svi_ipm1_presentee_inspection ?? true
  );
  const [sviIpm1Date, setSviIpm1Date] = useState(carcasse.svi_ipm1_date);
  const [sviIpm1Protocole, setSviIpm1Protocole] = useState(
    carcasse.svi_ipm1_protocole ?? IPM1Protocole.STANDARD
  );
  const [sviIpm1Pieces, setSviIpm1Pieces] = useState(carcasse.svi_ipm1_pieces);
  const [sviIpm1LesionsOuMotifs, setSviIpm1LesionsOuMotifs] = useState(carcasse.svi_ipm1_lesions_ou_motifs);
  const [sviIpm1NombreAnimaux, setSviIpm1NombreAnimaux] = useState(carcasse.svi_ipm1_nombre_animaux);
  const [sviIpm1Commentaire, setSviIpm1Commentaire] = useState(carcasse.svi_ipm1_commentaire);
  const [sviIpm1Decision, setSviIpm1Decision] = useState(
    carcasse.svi_ipm1_decision ?? IPM1Decision.MISE_EN_CONSIGNE
  );
  const [sviIpm1DureeConsigne, setSviIpm1DureeConsigne] = useState(carcasse.svi_ipm1_duree_consigne);
  const [sviIpm1PoidsConsigne, setSviIpm1PoidsConsigne] = useState(carcasse.svi_ipm1_poids_consigne);
  const [sviIpm1PoidsType, setSviIpm1PoidsType] = useState(carcasse.svi_ipm1_poids_type);
  const [lotPoidsConsigne, setLotPoidsConsigne] = useState<Record<string, number | null>>({});
  const [sviIpm1UserName, setSviIpm1UserName] = useState(
    carcasse.svi_ipm1_user_name_cache ?? `${user.prenom} ${user.nom_de_famille}`
  );
  const [saveAttempts, setSaveAttempts] = useState(0);
  const [saved, setSaved] = useState(false);

  const missingFields = useMemo(() => {
    if (!sviIpm1Date) {
      return "Il manque la date de l'inspection";
    }
    if (!sviIpm1Protocole) {
      return "Il manque le protocole d'inspection";
    }
    if (!sviIpm1Decision) {
      return 'Il manque la décision IPM1';
    }
    if (sviIpm1PresenteeInspection && sviIpm1Decision === IPM1Decision.ACCEPTE) {
      return null;
    }
    if (!sviIpm1PresenteeInspection) {
      return null;
    }
    if (carcasse.type === CarcasseType.PETIT_GIBIER && !sviIpm1NombreAnimaux) {
      return "Il manque le nombre d'animaux inspectés";
    }
    if (!sviIpm1Pieces?.length) {
      return 'Il manque les pièces inspectées nécessitant une observation';
    }
    if (!sviIpm1LesionsOuMotifs?.length) {
      return 'Il manque les lésions ou motifs';
    }
    if (sviIpm1Decision === IPM1Decision.MISE_EN_CONSIGNE && !sviIpm1DureeConsigne) {
      return 'Il manque la durée de la consigne';
    }
    return null;
  }, [
    sviIpm1Date,
    sviIpm1Protocole,
    sviIpm1Decision,
    sviIpm1PresenteeInspection,
    carcasse.type,
    sviIpm1NombreAnimaux,
    sviIpm1Pieces?.length,
    sviIpm1LesionsOuMotifs?.length,
    sviIpm1DureeConsigne,
  ]);

  function handleSave() {
    setSaveAttempts((n) => n + 1);
    if (missingFields) {
      setSaved(false);
      return;
    }
    const lotId = isLot ? uuidv4() : null;
    const carcassesToSave = isLot ? lotCarcasses : [carcasse];
    for (const carcasseToSave of carcassesToSave) {
      // lu dans le store : une carcasse précédente du lot a pu changer la transmission de celle-ci
      const current = useZustandStore.getState().carcasses[carcasseToSave.zacharie_carcasse_id];
      let newCarcasseCommentaire = '';
      if (sviIpm1Commentaire) {
        newCarcasseCommentaire += `IPM1\u00A0: ${sviIpm1Commentaire}`;
        if (current.svi_ipm2_commentaire) {
          newCarcasseCommentaire += `\n\n`;
        }
      }
      if (current.svi_ipm2_commentaire) {
        newCarcasseCommentaire += `IPM2\u00A0: ${current.svi_ipm2_commentaire}`;
      }
      const poidsConsigne = isLot
        ? (lotPoidsConsigne[current.zacharie_carcasse_id] ?? null)
        : sviIpm1PoidsConsigne;
      const partialCarcasse: Partial<Carcasse> = {
        svi_ipm1_presentee_inspection: sviIpm1PresenteeInspection,
        svi_ipm1_date: sviIpm1Date,
        svi_ipm1_protocole: sviIpm1Protocole,
        svi_ipm1_pieces: sviIpm1Pieces,
        svi_ipm1_lesions_ou_motifs: sviIpm1LesionsOuMotifs,
        svi_ipm1_nombre_animaux: sviIpm1NombreAnimaux,
        svi_ipm1_commentaire: sviIpm1Commentaire,
        svi_carcasse_commentaire: newCarcasseCommentaire,
        svi_ipm1_decision: sviIpm1Decision,
        svi_ipm1_user_id: user.id,
        svi_ipm1_user_name_cache: sviIpm1UserName,
        svi_ipm1_duree_consigne: sviIpm1DureeConsigne,
        svi_ipm1_poids_consigne: poidsConsigne,
        svi_ipm1_poids_type: isLot ? (poidsConsigne ? sviIpm1PoidsType : null) : sviIpm1PoidsType,
        svi_ipm1_signed_at: dayjs.utc().toDate(),
        svi_ipm1_lot_id: lotId,
        svi_assigned_at: current.svi_assigned_at ?? dayjs.utc().toDate(),
      };
      updateCarcasse(current.zacharie_carcasse_id, partialCarcasse);
      if (current.current_owner_role !== FeiOwnerRole.SVI) {
        updateCarcassesTransmission(
          isLot ? getSameTransmissionCarcasseIds(useZustandStore.getState().carcasses, current) : carcasseIds,
          {
            current_owner_role: FeiOwnerRole.SVI,
            current_owner_entity_id: current.next_owner_entity_id ?? null,
            current_owner_entity_name_cache: current.next_owner_entity_name_cache ?? null,
            current_owner_user_id: user.id,
            current_owner_user_name_cache:
              current.next_owner_user_name_cache || `${user.prenom} ${user.nom_de_famille}`,
            next_owner_role: null,
            next_owner_user_id: null,
            next_owner_user_name_cache: null,
            next_owner_entity_id: null,
            next_owner_entity_name_cache: null,
            prev_owner_role: current.current_owner_role || null,
            prev_owner_user_id: current.current_owner_user_id || null,
            prev_owner_entity_id: current.current_owner_entity_id || null,
            svi_user_id: user.id,
          }
        );
      }
      addLog({
        user_id: user.id,
        user_role: UserRoles.SVI,
        fei_numero: current.fei_numero,
        action: 'svi-ipm1-edit',
        history: createHistoryInput(current, partialCarcasse),
        entity_id: null,
        zacharie_carcasse_id: current.zacharie_carcasse_id,
        intermediaire_id: null,
        carcasse_intermediaire_id: null,
      });
    }
    syncData('svi-ipm1-edit');
    setSaved(true);
  }

  const canDoIPM1 = useMemo(() => {
    if (!canEdit) {
      return false;
    }
    if (carcasse.svi_ipm1_signed_at) {
      return false;
    }
    return true;
  }, [canEdit, carcasse]);
  const lotSaved = isLot && lotCarcasses.every((c) => c.svi_ipm1_signed_at);

  const Component = canDoIPM1 ? Input : InputNotEditable;

  return (
    <form
      method="POST"
      id={`svi-carcasse-${carcasse.numero_bracelet}`}
      onSubmit={(e) => e.preventDefault()}
    >
      {!isLot && (
        <RadioButtons
          legend={
            carcasse.type === CarcasseType.PETIT_GIBIER
              ? "Lot présenté à l'inspection *"
              : "Carcasse présentée à l'inspection *"
          }
          orientation="horizontal"
          options={[
            {
              nativeInputProps: {
                required: true,
                checked: sviIpm1PresenteeInspection,
                onChange: () => {
                  setSviIpm1PresenteeInspection(true);
                  setSviIpm1Decision(IPM1Decision.MISE_EN_CONSIGNE);
                },
              },
              label: 'Oui',
            },
            {
              nativeInputProps: {
                required: true,
                checked: !sviIpm1PresenteeInspection,
                onChange: () => {
                  setSviIpm1PresenteeInspection(false);
                  setSviIpm1Decision(IPM1Decision.NON_RENSEIGNEE);
                },
              },
              label: 'Non, carcasse manquante',
            },
          ]}
        />
      )}
      <Component
        label="Date de l'inspection *"
        key={`${sviIpm1Date}`}
        hintText={
          canDoIPM1 ? (
            <button
              className="inline-block"
              type="button"
              onClick={() => {
                const date = dayjs.utc().startOf('day').toDate();
                setSviIpm1Date(date);
              }}
            >
              <u className="inline">Cliquez ici</u> pour définir la date du jour
            </button>
          ) : null
        }
        nativeInputProps={{
          id: Prisma.CarcasseScalarFieldEnum.svi_ipm1_date,
          name: Prisma.CarcasseScalarFieldEnum.svi_ipm1_date,
          type: 'date',
          autoComplete: 'off',
          required: true,
          suppressHydrationWarning: true,
          onBlur: (e) => {
            const date = dayjs.utc(e.target.value).startOf('day').toDate();
            setSviIpm1Date(date);
          },
          onChange: (e) => {
            const date = dayjs.utc(e.target.value).startOf('day').toDate();
            setSviIpm1Date(date);
          },
          value: sviIpm1Date ? dayjs(sviIpm1Date).format('YYYY-MM-DD') : '',
        }}
      />
      <Input
        label="Inspection faite par *"
        nativeInputProps={{
          id: Prisma.CarcasseScalarFieldEnum.svi_ipm1_user_id,
          name: Prisma.CarcasseScalarFieldEnum.svi_ipm1_user_id,
          type: 'text',
          autoComplete: 'off',
          required: true,
          suppressHydrationWarning: true,
          value: sviIpm1UserName,
          onChange: (e) => {
            setSviIpm1UserName(e.target.value);
          },
        }}
      />
      {sviIpm1PresenteeInspection && (
        <>
          <RadioButtons
            legend="Protocole d'inspection *"
            hintText="Le protocole d'inspection «Renforcé » est utilisé lorsqu’une analyse de risque locale le juge nécessaire (exemple : animal provenant de zone réglementée vis-à-vis d’une maladie animale)."
            orientation="horizontal"
            options={[
              {
                nativeInputProps: {
                  required: true,
                  checked: sviIpm1Protocole === IPM1Protocole.STANDARD,
                  onChange: () => {
                    setSviIpm1Protocole(IPM1Protocole.STANDARD);
                  },
                },
                label: 'Standard',
              },
              {
                nativeInputProps: {
                  required: true,
                  checked: sviIpm1Protocole === IPM1Protocole.RENFORCE,
                  onChange: () => {
                    setSviIpm1Protocole(IPM1Protocole.RENFORCE);
                  },
                },
                label: 'Renforcé',
              },
            ]}
          />
          {carcasse.type === CarcasseType.PETIT_GIBIER && (
            <Input
              label="Nombre de carcasses consignées *"
              hintText={`Nombre d'animaux initialement prélevés\u00A0: ${carcasse.nombre_d_animaux}`}
              nativeInputProps={{
                type: 'number',
                min: 0,
                required: true,
                value: sviIpm1NombreAnimaux ?? '',
                // max: Number(carcasse.nombre_d_animaux),
                onChange: (e) => {
                  const clampedValue = Math.max(
                    0,
                    Math.min(Number(e.target.value), Number(carcasse.nombre_d_animaux))
                  );
                  setSviIpm1NombreAnimaux(clampedValue);
                },
              }}
            />
          )}
          <div>
            <InputMultiSelect
              label="Pièces inspectées nécessitant une observation *"
              hintText={
                <button
                  type="button"
                  onClick={() => piecesGibier.open()}
                >
                  Voir le référentiel des pièces en <u className="inline">cliquant ici</u>
                </button>
              }
              canEdit
              data={piecesList[carcasse.type ?? CarcasseType.GROS_GIBIER]}
              placeholder="Commencez à taper une pièce"
              onChange={setSviIpm1Pieces}
              values={sviIpm1Pieces}
              creatable
            />
            <ModalTreeDisplay
              data={piecesTree[carcasse.type ?? CarcasseType.GROS_GIBIER]}
              modal={piecesGibier}
              title={
                carcasse.type === CarcasseType.PETIT_GIBIER
                  ? 'Pièces de petits gibiers'
                  : 'Pièces de grands gibiers'
              }
              onItemClick={(newPiece) => {
                const nextPieces = [...sviIpm1Pieces.filter((p) => p !== newPiece), newPiece];
                setSviIpm1Pieces(nextPieces);
              }}
            />
          </div>
          <div>
            <div className="mb-6 flex flex-col items-center gap-2 md:flex-row md:items-end md:gap-6">
              <div className="w-full flex-1">
                <InputMultiSelect
                  data={lesionsList[carcasse.type ?? CarcasseType.GROS_GIBIER]}
                  label="Lésion ou motif *"
                  canEdit
                  placeholder="Commencez à taper une lésion ou un motif"
                  onChange={setSviIpm1LesionsOuMotifs}
                  values={sviIpm1LesionsOuMotifs}
                />
              </div>
              <p className="text-sm md:mb-3">ou</p>
              <div className="flex-1">
                <Button
                  type="button"
                  priority="tertiary no outline"
                  onClick={() => lesionsOuMotifsConsigneModal.open()}
                >
                  Filtrez par catégorie de lésion ou motif
                </Button>
              </div>
            </div>
            <ModalTreeDisplay
              data={lesionsTree[carcasse.type ?? CarcasseType.GROS_GIBIER]}
              skipParent
              modal={lesionsOuMotifsConsigneModal}
              title={`Lésion ou motif`}
              onItemClick={(newLesionsOuMotifSaisie) => {
                const nextLesionsOuMotifsSaisie = [...sviIpm1LesionsOuMotifs, newLesionsOuMotifSaisie];
                setSviIpm1LesionsOuMotifs(nextLesionsOuMotifsSaisie);
              }}
            />
          </div>
        </>
      )}
      <Input
        label="Commentaire"
        hintText="Un commentaire à ajouter ?"
        textArea
        nativeTextAreaProps={{
          required: true,
          name: Prisma.CarcasseScalarFieldEnum.svi_ipm1_commentaire,
          form: `svi-carcasse-ipm1-${carcasse.numero_bracelet}`,
          value: sviIpm1Commentaire || '',
          onChange: (e) => {
            setSviIpm1Commentaire(e.target.value);
          },
        }}
      />
      {sviIpm1PresenteeInspection && (
        <>
          {trichineBloqueAcceptation && (
            <Alert
              severity="warning"
              small
              className="fr-mb-2w"
              description={
                trichine.hasTriedLoading
                  ? "Recherche trichine obligatoire avant acceptation : aucun résultat négatif n'est associé à cette carcasse de sanglier. Réalisez un prélèvement (section « Recherche de trichine ») ou attendez le résultat du laboratoire."
                  : 'Vérification des analyses trichine en cours…'
              }
            />
          )}
          {!isLot && (
            <RadioButtons
              legend="Décision IPM1 *"
              orientation="horizontal"
              options={[
                {
                  nativeInputProps: {
                    required: true,
                    checked: sviIpm1Decision === IPM1Decision.MISE_EN_CONSIGNE,
                    onChange: () => {
                      setSviIpm1Decision(IPM1Decision.MISE_EN_CONSIGNE);
                    },
                  },
                  label: 'Mise en consigne',
                },
                {
                  hintText: trichineBloqueAcceptation
                    ? 'Indisponible : recherche trichine sans résultat négatif'
                    : 'Aucune anomalie constatée',
                  nativeInputProps: {
                    required: true,
                    disabled: trichineBloqueAcceptation,
                    checked: sviIpm1Decision === IPM1Decision.ACCEPTE,
                    onChange: () => {
                      setSviIpm1Decision(IPM1Decision.ACCEPTE);
                    },
                  },
                  label: 'Acceptée',
                },
              ]}
            />
          )}
        </>
      )}
      {sviIpm1Decision === IPM1Decision.MISE_EN_CONSIGNE && (
        <>
          <Input
            label="Durée de la consigne *"
            hintText="En heures"
            nativeInputProps={{
              type: 'number',
              required: true,
              min: 0,
              name: Prisma.CarcasseScalarFieldEnum.svi_ipm1_duree_consigne,
              form: `svi-carcasse-ipm1-${carcasse.numero_bracelet}`,
              value: sviIpm1DureeConsigne || '',
              onChange: (e) => {
                setSviIpm1DureeConsigne(Number(e.target.value));
              },
            }}
          />
          {isLot ? (
            <LotPoidsParCarcasse
              label="Poids de la consigne"
              carcasses={lotCarcasses}
              values={lotPoidsConsigne}
              onChange={(id, value) => {
                setLotPoidsConsigne((poids) => ({ ...poids, [id]: value }));
                if (!sviIpm1PoidsType) {
                  setSviIpm1PoidsType(PoidsType.DEPOUILLE);
                }
              }}
            />
          ) : (
            <Input
              label="Poids de la consigne"
              hintText="En kg, facultatif"
              nativeInputProps={{
                type: 'number',
                min: 0,
                name: Prisma.CarcasseScalarFieldEnum.svi_ipm1_poids_consigne,
                form: `svi-carcasse-ipm1-${carcasse.numero_bracelet}`,
                value: sviIpm1PoidsConsigne || '',
                onChange: (e) => {
                  setSviIpm1PoidsConsigne(Number(e.target.value));
                  if (!sviIpm1PoidsType) {
                    setSviIpm1PoidsType(PoidsType.DEPOUILLE);
                  }
                },
              }}
            />
          )}
          {((isLot && Object.values(lotPoidsConsigne).some((poids) => poids && poids > 0)) ||
            (!isLot && sviIpm1PoidsConsigne && sviIpm1PoidsConsigne > 0)) && (
            <RadioButtons
              orientation="horizontal"
              options={[
                {
                  nativeInputProps: {
                    required: true,
                    checked: sviIpm1PoidsType === PoidsType.DEPOUILLE,
                    onChange: () => {
                      setSviIpm1PoidsType(PoidsType.DEPOUILLE);
                    },
                  },
                  label: 'Dépouillée/plumée',
                },
                {
                  nativeInputProps: {
                    required: true,
                    checked: sviIpm1PoidsType === PoidsType.NON_DEPOUILLE,
                    onChange: () => {
                      setSviIpm1PoidsType(PoidsType.NON_DEPOUILLE);
                    },
                  },
                  label: 'Non dépouillée/non plumée',
                },
              ]}
            />
          )}
        </>
      )}
      <div>
        <Button
          type="button"
          onClick={handleSave}
          disabled={lotSaved}
        >
          {isLot ? `Mettre en consigne les ${lotCarcasses.length} carcasses` : 'Enregistrer'}
        </Button>
      </div>
      <IpmSaveStatus
        ipm="IPM1"
        zacharieCarcasseId={carcasse.zacharie_carcasse_id}
        missingFields={missingFields}
        saveAttempts={saveAttempts}
        saved={saved}
      />
    </form>
  );
}
