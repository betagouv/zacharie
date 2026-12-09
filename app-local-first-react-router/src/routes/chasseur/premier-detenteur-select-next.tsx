import { useNavigate, useParams } from 'react-router';
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  UserRoles,
  Prisma,
  EntityTypes,
  DepotType,
  TransportType,
  EntityRelationType,
  FeiOwnerRole,
  type Carcasse,
} from '@prisma/client';
import dayjs from 'dayjs';
import { Input } from '@app/components/Input';
import { RadioButtons } from '@codegouvfr/react-dsfr/RadioButtons';
import InputNotEditable from '@app/components/InputNotEditable';
import { Alert } from '@codegouvfr/react-dsfr/Alert';
import useUser from '@app/zustand/user';
import useZustandStore from '@app/zustand/store';
import { syncData } from '@app/utils/sync-data';
import { useCarcassesForFei } from '@app/utils/get-carcasses-for-fei';
import { formatCarcasseLotCount, formatCountCarcasseByEspece } from '@app/utils/count-carcasses';
import {
  useCcgIds,
  useEtgIds,
  useCollecteursProIds,
  useCircuitCourtIds,
} from '@app/utils/get-entity-relations';
import { usePrefillPremierDétenteurInfos } from '@app/utils/usePrefillPremierDétenteur';
import SelectCustom from '@app/components/SelectCustom';
import { Tag } from '@codegouvfr/react-dsfr/Tag';
import { getEntityDisplay } from '@app/utils/get-entity-display';
import Button from '@codegouvfr/react-dsfr/Button';
import { createHistoryInput } from '@app/utils/create-history-entry';
import { getCarcasseTransmission } from '@app/utils/get-carcasses-transmission';
import { createModal, type ModalProps } from '@app/components/Modal';
import PartenaireNouveau from '@app/components/PartenaireNouveau';
import CCGNouveau from '@app/components/CCGNouveau';
import InputDestinataire from '@app/components/InputDestinataire';
import { useIsModalOpen } from '@codegouvfr/react-dsfr/Modal/useIsModalOpen';
import { Checkbox } from '@codegouvfr/react-dsfr/Checkbox';
import { Badge } from '@codegouvfr/react-dsfr/Badge';
import type { EntityWithUserRelation } from '~/src/types/entity';
import { CarcasseTransmission } from '@app/types/carcasse';
import { isCarcasseDejaEnvoyee } from '@app/utils/carcasse-deja-envoyee';
import { USAGE_DOMESTIQUE_ID, USAGE_DOMESTIQUE_LABEL } from '@app/utils/usage-domestique';
import { track } from '@app/services/matomo';
import type { MatomoName } from '@app/services/matomo-events';

export interface DestinatairePremierDetenteurHandle {
  validate: () => string | null;
  submit: () => void;
}

// Une vente / un don = un prochain détenteur + son stockage + son transport + les carcasses concernées.
interface DispatchGroup {
  id: string;
  recipientEntityId: string | null;
  carcasseIds: string[];
  depotType: DepotType | null;
  depotEntityId: string | null;
  depotDate: string | undefined;
  transportType: TransportType | null;
  transportDate: string | undefined;
}

// Étape « Carcasses » : soit tout part chez le destinataire, soit le chasseur retire ce qui reste.
type CarcasseMode = 'all' | 'partial';

// Dans le wizard, l'usage domestique privé est un destinataire comme un autre, sauf que rien
// ne bouge : pas de prochain détenteur, pas de stockage, pas de transport.
function isUsageDomestique(group: Pick<DispatchGroup, 'recipientEntityId'>): boolean {
  return group.recipientEntityId === USAGE_DOMESTIQUE_ID;
}

// Ordre d'affichage des carcasses : groupées par espèce, dans leur ordre d'apparition.
function orderCarcassesByEspece(carcasses: Carcasse[]): Carcasse[] {
  const parEspece = new Map<string, Carcasse[]>();
  for (const carcasse of carcasses) {
    const espece = carcasse.espece ?? 'Espèce non renseignée';
    const existing = parEspece.get(espece);
    if (existing) {
      existing.push(carcasse);
    } else {
      parEspece.set(espece, [carcasse]);
    }
  }
  return Array.from(parEspece.values()).flat();
}

function getCarcasseMode(carcasseIds: Array<string>, poolSize: number): CarcasseMode {
  return poolSize > 0 && carcasseIds.length === poolSize ? 'all' : 'partial';
}

// Options en cartes : sans ces réglages DSFR impose 5,5rem de haut par option, presque vides.
const richRadioClasses = {
  content: 'flex flex-col gap-2',
  inputGroup:
    'fr-radio-rich my-0 [&>label]:min-h-0 [&>label]:font-medium [&>input:checked+label]:bg-alt-blue-france',
};

function getCarcasseNombre(carcasse: Carcasse): string {
  return carcasse.nombre_d_animaux && carcasse.nombre_d_animaux > 1 ? ` (${carcasse.nombre_d_animaux})` : '';
}

const dispatchModal = createModal({
  isOpenedByDefault: false,
  id: 'dispatch-modal-pd',
});

const trichineModal = createModal({
  isOpenedByDefault: false,
  id: 'trichine-modal-pd',
});

const confirmDeleteDispatchModal = createModal({
  isOpenedByDefault: false,
  id: 'confirm-delete-dispatch-modal-pd',
});

// Le transport est à renseigner par le premier détenteur sauf quand le prochain détenteur
// vient chercher les carcasses lui-même (collecteur) ou est en bout de chaîne (conso final, circuit court).
function needTransportForType(type?: EntityTypes | null): boolean {
  if (
    type === EntityTypes.CONSOMMATEUR_FINAL ||
    type === EntityTypes.COMMERCE_DE_DETAIL ||
    type === EntityTypes.REPAS_DE_CHASSE_OU_ASSOCIATIF ||
    type === EntityTypes.CIRCUIT_COURT
  ) {
    return false;
  }
  return type !== EntityTypes.COLLECTEUR_PRO;
}

function getDepotLabel(group: DispatchGroup, entities: Record<string, EntityWithUserRelation>): string {
  if (group.depotType === DepotType.CCG) {
    const name = group.depotEntityId ? entities[group.depotEntityId]?.nom_d_usage : null;
    return name ? `Chambre froide ${name}` : 'Chambre froide (CCG)';
  }
  return 'Pas de stockage';
}

function getTransportLabel(
  group: DispatchGroup,
  entities: Record<string, EntityWithUserRelation>
): string | null {
  if (isUsageDomestique(group)) return null;
  const type = group.recipientEntityId ? entities[group.recipientEntityId]?.type : null;
  if (!needTransportForType(type)) return null;
  if (group.transportType === TransportType.PREMIER_DETENTEUR) return 'Je transporte moi-même';
  if (group.transportType === TransportType.COLLECTEUR_PRO)
    return 'Transporté par un collecteur professionnel';
  return '—';
}

interface GroupFieldErrors {
  recipientEntityId?: string;
  carcasseIds?: string;
  depotType?: string;
  depotEntityId?: string;
  depotDate?: string;
  transportType?: string;
  transportDate?: string;
}

const STEP_TRACKING_NAME: Record<string, MatomoName<'vente-don', 'bloquer'>> = {
  Destinataire: 'destinataire',
  Carcasses: 'carcasses',
  Stockage: 'stockage',
  Transport: 'transport',
};

function getGroupFieldErrors(
  group: DispatchGroup,
  entities: Record<string, EntityWithUserRelation>
): GroupFieldErrors {
  const errors: GroupFieldErrors = {};
  if (!group.recipientEntityId) {
    errors.recipientEntityId = 'Veuillez sélectionner le prochain détenteur des carcasses';
  }
  if (group.carcasseIds.length === 0) {
    errors.carcasseIds = 'Veuillez sélectionner au moins une carcasse pour ce destinataire';
  }
  if (isUsageDomestique(group)) {
    return errors;
  }
  if (!group.depotType) {
    errors.depotType = 'Veuillez indiquer le lieu de stockage des carcasses';
  }
  if (group.depotType === DepotType.CCG && !group.depotEntityId) {
    errors.depotEntityId = 'Veuillez sélectionner la chambre froide';
  }
  if (group.depotType === DepotType.CCG && !group.depotDate) {
    errors.depotDate = 'Veuillez indiquer la date de dépôt dans la chambre froide';
  }
  const prochainDetenteurType = group.recipientEntityId ? entities[group.recipientEntityId]?.type : null;
  if (needTransportForType(prochainDetenteurType)) {
    if (!group.transportType) {
      errors.transportType = 'Veuillez indiquer le mode de transport des carcasses';
    }
    if (
      group.transportType === TransportType.PREMIER_DETENTEUR &&
      group.depotType === DepotType.CCG &&
      !group.transportDate
    ) {
      errors.transportDate = 'Veuillez indiquer la date de transport des carcasses';
    }
  }
  return errors;
}

// Champs validés à chaque étape de la modale, avant de pouvoir passer à la suivante.
const STEP_FIELDS: Record<string, Array<keyof GroupFieldErrors>> = {
  Destinataire: ['recipientEntityId'],
  Carcasses: ['carcasseIds'],
  Stockage: ['depotType', 'depotEntityId', 'depotDate'],
  Transport: ['transportType', 'transportDate'],
};

// Priority order used to surface a single message for the global validation string.
const GROUP_FIELD_ERROR_ORDER: Array<keyof GroupFieldErrors> = [
  'recipientEntityId',
  'carcasseIds',
  'depotType',
  'depotEntityId',
  'depotDate',
  'transportType',
  'transportDate',
];

function getGroupValidationError(
  group: DispatchGroup,
  entities: Record<string, EntityWithUserRelation>
): string | null {
  const errors = getGroupFieldErrors(group, entities);
  for (const key of GROUP_FIELD_ERROR_ORDER) {
    if (errors[key]) {
      return errors[key]!;
    }
  }
  return null;
}

// === Carte résumé d'une vente / d'un don (formulaire refermé) ===
function DispatchGroupCard({
  group,
  index,
  variant,
  entities,
  groupCarcasses,
  canEdit,
  onEdit,
}: {
  group: DispatchGroup;
  index: number;
  // 'sent' = déjà transmis, reconstruit depuis les carcasses : consultable mais plus modifiable.
  variant: 'draft' | 'sent';
  entities: Record<string, EntityWithUserRelation>;
  groupCarcasses: Carcasse[];
  canEdit: boolean;
  onEdit: () => void;
}) {
  const usageDomestique = isUsageDomestique(group);
  const recipient = group.recipientEntityId ? entities[group.recipientEntityId] : null;
  const title = usageDomestique
    ? USAGE_DOMESTIQUE_LABEL
    : (recipient?.nom_d_usage ?? `Destinataire ${index + 1}`);
  const transportLabel = getTransportLabel(group, entities);
  const details = (
    <div className="flex flex-1 flex-col">
      <p className="text-base font-bold">{title}</p>
      {groupCarcasses.length === 0 ? (
        <Badge
          severity="warning"
          small
          noIcon
          as="span"
          className="my-1 self-start"
        >
          Aucune carcasse
        </Badge>
      ) : (
        <p className="text-sm/4">{formatCarcasseLotCount(groupCarcasses)}</p>
      )}
      {usageDomestique ? (
        <p className="text-sm/4">Je garde ces carcasses pour moi</p>
      ) : (
        <p className="text-sm/4">{getDepotLabel(group, entities)}</p>
      )}
      {transportLabel && <p className="text-sm/4">{transportLabel}</p>}
      {variant === 'sent' && (
        <Badge
          severity="success"
          small
          noIcon
          as="span"
          className="mt-2 self-start"
        >
          Transmis
        </Badge>
      )}
    </div>
  );

  if (variant === 'sent') {
    return <div className="bg-contrast-grey flex basis-full flex-row p-4 text-left">{details}</div>;
  }

  return (
    <div className="bg-contrast-grey flex basis-full flex-row items-center justify-between text-left">
      <button
        className="flex flex-1 flex-row items-center gap-3 border-none p-4 text-left hover:bg-transparent"
        type="button"
        onClick={onEdit}
      >
        {details}
      </button>
      {canEdit && (
        <div className="flex shrink-0 flex-row gap-2 pr-4">
          <Button
            type="button"
            iconId="fr-icon-pencil-line"
            onClick={onEdit}
            title="Modifier"
            priority="tertiary no outline"
          />
        </div>
      )}
    </div>
  );
}

// === Carte d'ajout : même gabarit que les cartes remplies, en squelette ===
function AddDispatchGroupCard({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="hover:border-action-high-blue-france flex min-h-24 basis-full flex-col items-center justify-center gap-3 border border-dashed border-gray-300 bg-white p-4 text-left transition-colors hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span className="text-action-high-blue-france flex items-center gap-2 text-base font-medium">
        <span
          className="fr-icon-add-line"
          aria-hidden="true"
        />
        Ajouter un destinataire
      </span>
    </button>
  );
}

// Une carcasse dans l'étape 2 : même gabarit que les cartes de carcasses du reste de l'app
// (bordure + fond bleu clair), en version compacte sur une ligne.
function CarcasseChip({
  carcasse,
  variant,
  canEdit,
  autreVenteDon,
  onClick,
}: {
  carcasse: Carcasse;
  variant: 'retenue' | 'retiree';
  canEdit: boolean;
  autreVenteDon?: string;
  onClick: () => void;
}) {
  const retenue = variant === 'retenue';
  return (
    <div
      className={[
        'flex min-h-11 w-full items-center gap-2 rounded border px-3 py-2 text-left transition-colors duration-150 sm:w-auto',
        retenue
          ? 'border-action-high-blue-france text-action-high-blue-france border-solid bg-blue-100 hover:bg-blue-50'
          : 'border-dashed border-gray-400 bg-white text-gray-700 hover:bg-gray-50',
      ].join(' ')}
    >
      <button
        type="button"
        disabled={!canEdit}
        aria-label={`${retenue ? 'Retirer' : 'Remettre'} ${carcasse.espece} N° ${carcasse.numero_bracelet}`}
        onClick={onClick}
        className={[
          'flex flex-1 items-center gap-2 border-none bg-transparent p-0 text-left text-inherit hover:bg-transparent',
          canEdit ? 'cursor-pointer' : 'cursor-not-allowed',
        ].join(' ')}
      >
        <span className="flex-1 text-sm">
          <span className="font-bold">
            {carcasse.espece}
            {getCarcasseNombre(carcasse)}
          </span>
          <span className="ml-2">N° {carcasse.numero_bracelet}</span>
          {autreVenteDon && <span className="ml-2 text-gray-600">chez {autreVenteDon}</span>}
        </span>
        <span
          className={[
            'shrink-0',
            retenue ? 'fr-icon-close-line' : 'fr-icon-arrow-go-back-line',
            'fr-icon--sm',
          ].join(' ')}
          aria-hidden="true"
        />
      </button>
    </div>
  );
}

// === Étape 2 — Carcasses ===
// Dans la très grande majorité des cas tout part chez le même destinataire : on propose donc
// « toutes » par défaut, et le chasseur retire une à une les carcasses qui restent à attribuer.
function CarcassesStep({
  canEdit,
  mode,
  recipientName,
  pool,
  selectedIds,
  carcasseToGroupLabel,
  error,
  onChangeMode,
  onToggleCarcasse,
}: {
  canEdit: boolean;
  mode: CarcasseMode;
  recipientName: string;
  pool: Carcasse[];
  selectedIds: Array<string>;
  carcasseToGroupLabel: Record<string, string>;
  error?: string;
  onChangeMode: (mode: CarcasseMode) => void;
  onToggleCarcasse: (carcasseId: string) => void;
}) {
  const ordered = useMemo(() => orderCarcassesByEspece(pool), [pool]);
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const retenues = ordered.filter((carcasse) => selected.has(carcasse.zacharie_carcasse_id));
  const retirees = ordered.filter((carcasse) => !selected.has(carcasse.zacharie_carcasse_id));
  const partAilleurs = retirees.filter((carcasse) => carcasseToGroupLabel[carcasse.zacharie_carcasse_id]);
  const resteAAttribuer = retirees.filter((carcasse) => !carcasseToGroupLabel[carcasse.zacharie_carcasse_id]);
  // « Toutes les carcasses restantes » ne prend que ce qui n'est pas déjà promis à un autre lot.
  const libres = ordered.filter((carcasse) => !carcasseToGroupLabel[carcasse.zacharie_carcasse_id]);

  // Une seule carcasse : il n'y a rien à répartir, on se contente de la rappeler.
  if (ordered.length === 1) {
    const carcasse = ordered[0];
    return (
      <div>
        <p className="mb-1 text-sm font-bold">Carcasse concernée</p>
        <p className="mb-0">
          {carcasse.espece}
          {getCarcasseNombre(carcasse)} N° {carcasse.numero_bracelet} part chez{' '}
          <strong>{recipientName}</strong>
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <RadioButtons
        legend={`Quelles carcasses partent chez ${recipientName}\u00A0?`}
        classes={richRadioClasses}
        className={canEdit ? '' : 'radio-black'}
        state={error ? 'error' : 'default'}
        stateRelatedMessage={error}
        options={[
          {
            label: `Toutes les carcasses restantes (${libres.length})`,
            hintText: formatCountCarcasseByEspece(libres).join(', '),
            nativeInputProps: {
              checked: mode === 'all',
              readOnly: !canEdit,
              onChange: () => onChangeMode('all'),
            },
          },
          {
            label: 'Une partie seulement',
            hintText: 'Je retire ce qui ne part pas chez ce destinataire',
            nativeInputProps: {
              checked: mode === 'partial',
              readOnly: !canEdit,
              onChange: () => onChangeMode('partial'),
            },
          },
        ]}
      />

      {mode === 'partial' && (
        <>
          <div>
            <p className="mb-2 text-sm font-bold tracking-wide text-gray-600 uppercase">
              Part chez {recipientName}
            </p>
            {retenues.length === 0 && (
              <p className="mb-2 text-sm text-gray-600">
                Aucune carcasse pour l'instant — touchez une carcasse ci-dessous pour l'ajouter.
              </p>
            )}
            <div
              id="vente-don-carcasses-retenues"
              className="flex flex-col items-stretch gap-2 sm:flex-row sm:flex-wrap sm:items-start"
            >
              {retenues.map((carcasse) => (
                <CarcasseChip
                  key={carcasse.zacharie_carcasse_id}
                  carcasse={carcasse}
                  variant="retenue"
                  canEdit={canEdit}
                  onClick={() => onToggleCarcasse(carcasse.zacharie_carcasse_id)}
                />
              ))}
            </div>
          </div>

          <div id="vente-don-carcasses-retirees">
            {resteAAttribuer.length > 0 && (
              <div>
                <p className="mb-2 text-sm font-bold tracking-wide text-gray-600 uppercase">
                  Reste à attribuer
                </p>
                <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:flex-wrap sm:items-start">
                  {resteAAttribuer.map((carcasse) => (
                    <CarcasseChip
                      key={carcasse.zacharie_carcasse_id}
                      carcasse={carcasse}
                      variant="retiree"
                      canEdit={canEdit}
                      onClick={() => onToggleCarcasse(carcasse.zacharie_carcasse_id)}
                    />
                  ))}
                </div>
              </div>
            )}

            {partAilleurs.length > 0 && (
              <div
                id="vente-don-carcasses-part-ailleurs"
                className="mt-4"
              >
                <p className="mb-2 text-sm font-bold tracking-wide text-gray-600 uppercase">Part ailleurs</p>
                <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:flex-wrap sm:items-start">
                  {partAilleurs.map((carcasse) => (
                    <CarcasseChip
                      key={carcasse.zacharie_carcasse_id}
                      carcasse={carcasse}
                      variant="retiree"
                      canEdit={canEdit}
                      autreVenteDon={carcasseToGroupLabel[carcasse.zacharie_carcasse_id]}
                      onClick={() => onToggleCarcasse(carcasse.zacharie_carcasse_id)}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      <p
        className="mb-0 text-sm text-gray-600"
        aria-live="polite"
      >
        {retenues.length} carcasse{retenues.length > 1 ? 's' : ''} transmise
        {retenues.length > 1 ? 's' : ''} · {resteAAttribuer.length} conservée
        {resteAAttribuer.length > 1 ? 's' : ''}
      </p>
    </div>
  );
}

const NB_DESTINATAIRES_AFFICHES = 3;

// === Formulaire d'une vente / d'un don (contenu de la modale, en étapes) ===
function DispatchGroupForm({
  group,
  canEdit,
  showCarcasseSelector,
  carcasseMode,
  currentStep,
  steps,
  entities,
  prochainsDetenteursOptions,
  destinatairesEnregistres,
  destinataireDuPremierDetenteur,
  ccgsOptions,
  ccgsWorkingWith,
  allCarcassesRestantes,
  carcasseToGroupLabel,
  fieldErrors,
  showErrors,
  creatingPartenaire,
  creatingCcg,
  onChangeCarcasseMode,
  onToggleCarcasse,
  onChange,
  onCreatingPartenaireChange,
  onCreatingCcgChange,
}: {
  group: DispatchGroup;
  canEdit: boolean;
  showCarcasseSelector: boolean;
  carcasseMode: CarcasseMode;
  currentStep: number;
  steps: string[];
  entities: Record<string, EntityWithUserRelation>;
  prochainsDetenteursOptions: Array<{ label: string | null; value: string }>;
  destinatairesEnregistres: EntityWithUserRelation[];
  destinataireDuPremierDetenteur: { label: string; value: string };
  ccgsOptions: Array<{ label: string | null; value: string; isLink?: boolean }>;
  ccgsWorkingWith: EntityWithUserRelation[];
  allCarcassesRestantes: Carcasse[];
  carcasseToGroupLabel: Record<string, string>;
  fieldErrors: GroupFieldErrors;
  showErrors: boolean;
  creatingPartenaire: boolean;
  creatingCcg: boolean;
  onChangeCarcasseMode: (mode: CarcasseMode) => void;
  onToggleCarcasse: (carcasseId: string) => void;
  onChange: (updates: Partial<DispatchGroup>) => void;
  onCreatingPartenaireChange: (creating: boolean) => void;
  onCreatingCcgChange: (creating: boolean) => void;
}) {
  const usageDomestique = isUsageDomestique(group);
  const prochainDetenteur = group.recipientEntityId ? entities[group.recipientEntityId] : null;
  const recipientInputId = `${Prisma.CarcasseScalarFieldEnum.premier_detenteur_prochain_detenteur_id_cache}_${group.id}`;
  // le nom tapé dans la recherche préremplit la raison sociale du destinataire à créer
  const [nomPartenaireACreer, setNomPartenaireACreer] = useState('');

  // On propose d'abord les destinataires enregistrés les plus récents et « Moi-même » ou « Repas de
  // chasse » (seul choix proposé tant que le chasseur n'a enregistré aucun destinataire), la recherche
  // restant accessible via « Envoyer à un autre destinataire ». Un destinataire déjà choisi hors de ces
  // boutons (via la recherche) s'affiche dans la recherche.
  const [showAllDestinataires, setShowAllDestinataires] = useState(
    () =>
      !!group.recipientEntityId &&
      destinatairesEnregistres.findIndex((entity) => entity.id === group.recipientEntityId) >=
        NB_DESTINATAIRES_AFFICHES
  );
  const [showSearch, setShowSearch] = useState(
    () =>
      !!group.recipientEntityId &&
      group.recipientEntityId !== destinataireDuPremierDetenteur.value &&
      !destinatairesEnregistres.some((entity) => entity.id === group.recipientEntityId)
  );
  // « Moi-même » ou « Repas de chasse » est toujours proposé, après les destinataires enregistrés
  const destinatairesAffiches = [
    ...(showAllDestinataires
      ? destinatairesEnregistres
      : destinatairesEnregistres.slice(0, NB_DESTINATAIRES_AFFICHES)
    ).map((entity) => ({ id: entity.id, label: getEntityDisplay(entity, { withType: false }) })),
    { id: destinataireDuPremierDetenteur.value, label: destinataireDuPremierDetenteur.label },
  ];

  // Le raccourci de date affiche l'heure qu'il va renseigner, on la garde à jour tant que la modale est ouverte.
  const [now, setNow] = useState(() => dayjs().format('YYYY-MM-DDTHH:mm'));
  useEffect(() => {
    const interval = setInterval(() => setNow(dayjs().format('YYYY-MM-DDTHH:mm')), 15_000);
    return () => clearInterval(interval);
  }, []);

  const Component = canEdit ? Input : InputNotEditable;

  const errorFor = (key: keyof GroupFieldErrors) => (showErrors ? fieldErrors[key] : undefined);

  // En édition on n'affiche que l'étape courante ; en lecture seule on empile tout.
  const currentStepName = steps[currentStep - 1];
  const showStep = (name: string) => !canEdit || currentStepName === name;

  return (
    <div className="space-y-4">
      {/* Étape 1 — Destinataire */}
      {showStep('Destinataire') && (
        <>
          {creatingPartenaire ? (
            <div className="rounded border border-gray-300 p-3">
              <p className="mb-2 text-sm font-bold">Ajouter un destinataire</p>
              <PartenaireNouveau
                defaultRaisonSociale={nomPartenaireACreer}
                onFinish={(newEntity) => {
                  if (newEntity) {
                    onChange({ recipientEntityId: newEntity.id });
                  }
                  onCreatingPartenaireChange(false);
                }}
              />
            </div>
          ) : (
            <div>
              {!canEdit ? (
                <InputNotEditable
                  label="Prochain détenteur des carcasses"
                  nativeInputProps={{
                    id: recipientInputId,
                    value:
                      prochainsDetenteursOptions.find((option) => option.value === group.recipientEntityId)
                        ?.label ?? '',
                  }}
                />
              ) : showSearch ? (
                <InputDestinataire
                  label="Prochain détenteur des carcasses"
                  hintText="Indiquez ici la personne ou la structure avec qui vous êtes en contact pour prendre en charge le gibier."
                  inputId={recipientInputId}
                  options={prochainsDetenteursOptions}
                  value={group.recipientEntityId}
                  onSelect={(recipientEntityId) => onChange({ recipientEntityId })}
                  onCreate={(query) => {
                    setNomPartenaireACreer(query);
                    onCreatingPartenaireChange(true);
                  }}
                />
              ) : (
                <div className="flex w-full flex-col items-start gap-2">
                  <RadioButtons
                    className="mb-0 w-full"
                    classes={richRadioClasses}
                    legend="Prochain détenteur des carcasses"
                    hintText={
                      destinatairesEnregistres.length > 0
                        ? 'Choisissez parmi vos destinataires habituels.'
                        : undefined
                    }
                    options={destinatairesAffiches.map((destinataire) => ({
                      label: destinataire.label,
                      nativeInputProps: {
                        checked: group.recipientEntityId === destinataire.id,
                        onChange: () => onChange({ recipientEntityId: destinataire.id }),
                      },
                    }))}
                  />
                  {destinatairesEnregistres.length > NB_DESTINATAIRES_AFFICHES && (
                    <button
                      type="button"
                      className="fr-link fr-text--sm"
                      onClick={() => setShowAllDestinataires((showAll) => !showAll)}
                    >
                      {showAllDestinataires
                        ? 'Afficher moins'
                        : `Afficher tout (${destinatairesEnregistres.length})`}
                    </button>
                  )}
                  <Button
                    type="button"
                    priority="secondary"
                    iconId="fr-icon-add-line"
                    className="mt-2"
                    onClick={() => {
                      onChange({ recipientEntityId: null });
                      setShowSearch(true);
                    }}
                  >
                    Envoyer à un autre destinataire
                  </Button>
                </div>
              )}
              {errorFor('recipientEntityId') && (
                <p className="fr-error-text mt-1">{errorFor('recipientEntityId')}</p>
              )}
            </div>
          )}

          {!!prochainDetenteur && !prochainDetenteur?.zacharie_compatible && (
            <Alert
              severity="warning"
              title="Attention"
              description={`${prochainDetenteur?.nom_d_usage} n'est pas prêt pour Zacharie. Vous pouvez contacter un représentant avant de leur envoyer leur première fiche.`}
            />
          )}
        </>
      )}

      {/* Étape 2 — Carcasses concernées */}
      {showCarcasseSelector && showStep('Carcasses') && (
        <CarcassesStep
          canEdit={canEdit}
          mode={carcasseMode}
          recipientName={
            usageDomestique
              ? 'vous (usage domestique privé)'
              : (prochainDetenteur?.nom_d_usage ?? 'ce destinataire')
          }
          pool={allCarcassesRestantes}
          selectedIds={group.carcasseIds}
          carcasseToGroupLabel={carcasseToGroupLabel}
          error={errorFor('carcasseIds')}
          onChangeMode={onChangeCarcasseMode}
          onToggleCarcasse={onToggleCarcasse}
        />
      )}

      {/* Étape 3 — Stockage */}
      {!usageDomestique && showStep('Stockage') && (
        <>
          <RadioButtons
            // legend="Lieu de stockage des carcasses"
            classes={richRadioClasses}
            className={canEdit ? '' : 'radio-black'}
            state={errorFor('depotType') ? 'error' : 'default'}
            stateRelatedMessage={errorFor('depotType')}
            options={[
              {
                label: <span className="inline-block">Pas de stockage</span>,
                hintText: (
                  <span>
                    Sans stockage en chambre froide, les carcasses doivent être transportées{' '}
                    <b>le jour-même du tir</b>
                  </span>
                ),
                nativeInputProps: {
                  checked: group.depotType === DepotType.AUCUN,
                  readOnly: !canEdit,
                  onChange: () => {
                    onChange({
                      depotType: DepotType.AUCUN,
                      depotDate: undefined,
                      depotEntityId: null,
                    });
                  },
                },
              },
              {
                label: 'Carcasses déposées dans une chambre froide',
                nativeInputProps: {
                  checked: group.depotType === DepotType.CCG,
                  readOnly: !canEdit,
                  onChange: () => {
                    onChange({ depotType: DepotType.CCG });
                  },
                },
              },
            ]}
          />
          {group.depotType === DepotType.CCG &&
            (creatingCcg ? (
              <div className="rounded border border-gray-300 p-3">
                <p className="mb-2 text-sm font-bold">Ajouter une chambre froide (CCG)</p>
                <CCGNouveau
                  onFinish={(newEntity) => {
                    if (newEntity) {
                      onChange({ depotEntityId: newEntity.id });
                    }
                    onCreatingCcgChange(false);
                  }}
                />
              </div>
            ) : ccgsWorkingWith.length > 0 ? (
              <>
                <div>
                  <SelectCustom
                    label="Chambre froide"
                    isReadOnly={!canEdit}
                    hint={
                      <>
                        {!group.depotEntityId ? (
                          <div>
                            {ccgsWorkingWith.map((entity) => {
                              return (
                                <button
                                  key={entity.id}
                                  type="button"
                                  className="mr-1 mb-1 rounded-full bg-[#E8EDFF] px-3 py-1 text-left text-sm text-[#000091]"
                                  onClick={(e) => {
                                    e.preventDefault();
                                    onChange({ depotEntityId: entity.id });
                                  }}
                                >
                                  {entity.nom_d_usage}
                                </button>
                              );
                            })}
                          </div>
                        ) : null}
                      </>
                    }
                    options={ccgsOptions}
                    placeholder="Sélectionnez la chambre froide"
                    value={ccgsOptions.find((option) => option.value === group.depotEntityId) ?? null}
                    getOptionLabel={(f) => f.label!}
                    getOptionValue={(f) => f.value}
                    onChange={(f) => {
                      if (f?.value === 'add_new') {
                        onCreatingCcgChange(true);
                        return;
                      }
                      onChange({ depotEntityId: f?.value ?? null });
                    }}
                    isClearable={!!group.depotEntityId}
                    inputId={`${Prisma.CarcasseScalarFieldEnum.premier_detenteur_depot_entity_id}_${group.id}`}
                    classNamePrefix={`select-ccg-${group.id}`}
                    required
                    name={`${Prisma.CarcasseScalarFieldEnum.premier_detenteur_depot_entity_id}_${group.id}`}
                  />
                  {errorFor('depotEntityId') && (
                    <p className="fr-error-text mt-1">{errorFor('depotEntityId')}</p>
                  )}
                </div>
                <Component
                  label="Date de dépôt dans la chambre froide"
                  state={errorFor('depotDate') ? 'error' : 'default'}
                  stateRelatedMessage={errorFor('depotDate')}
                  hintText={
                    canEdit && !group.depotDate ? (
                      <button
                        className="rounded-full bg-[#E8EDFF] px-3 py-1 text-sm text-[#000091]"
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          onChange({ depotDate: now });
                        }}
                      >
                        {dayjs(now).format('DD/MM/YYYY HH:mm')}
                      </button>
                    ) : null
                  }
                  nativeInputProps={{
                    id: `${Prisma.CarcasseScalarFieldEnum.premier_detenteur_depot_ccg_at}_${group.id}`,
                    name: `${Prisma.CarcasseScalarFieldEnum.premier_detenteur_depot_ccg_at}_${group.id}`,
                    type: 'datetime-local',
                    required: true,
                    autoComplete: 'off',
                    suppressHydrationWarning: true,
                    value: group.depotDate,
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                      onChange({
                        depotDate: dayjs(e.target.value).format('YYYY-MM-DDTHH:mm'),
                      });
                    },
                  }}
                />
                <span className="fr-hint-text">
                  Note : Toute chambre froide où vous entreposez le gibier avant de le céder ou le vendre est
                  un Centre de Collecte du Gibier sauvage (CCG).
                </span>
              </>
            ) : (
              <div className="flex flex-col items-start gap-2">
                <label>Chambre froide (Centre de Collecte du Gibier sauvage)</label>
                <Button
                  type="button"
                  nativeButtonProps={{
                    onClick: () => onCreatingCcgChange(true),
                  }}
                >
                  Renseigner ma chambre froide (CCG)
                </Button>
              </div>
            ))}
        </>
      )}

      {/* Étape 4 — Transport */}
      {!usageDomestique && showStep('Transport') && (
        <>
          <RadioButtons
            legend="Transport des carcasses jusqu'au destinataire"
            classes={richRadioClasses}
            className={canEdit ? '' : 'radio-black'}
            state={errorFor('transportType') ? 'error' : 'default'}
            stateRelatedMessage={errorFor('transportType')}
            options={[
              {
                label: <span className="inline-block">Je transporte les carcasses moi-même</span>,
                hintText: (
                  <span>
                    N'oubliez pas de notifier le prochain détenteur des carcasses de votre dépôt.{' '}
                    {group.depotType === DepotType.AUCUN ? (
                      <>
                        Sans stockage en chambre froide, les carcasses doivent être transportées{' '}
                        <b>le jour-même du tir</b>
                      </>
                    ) : (
                      ''
                    )}
                  </span>
                ),
                nativeInputProps: {
                  checked: group.transportType === TransportType.PREMIER_DETENTEUR,
                  readOnly: !canEdit,
                  onChange: () => {
                    onChange({ transportType: TransportType.PREMIER_DETENTEUR });
                  },
                },
              },
              {
                label: 'Le transport est réalisé par un collecteur professionnel',
                hintText: 'La gestion du transport est sous la responsabilité du prochain détenteur.',
                nativeInputProps: {
                  checked: group.transportType === TransportType.COLLECTEUR_PRO,
                  readOnly: !canEdit,
                  onChange: () => {
                    onChange({
                      transportType: TransportType.COLLECTEUR_PRO,
                      transportDate: undefined,
                    });
                  },
                },
              },
            ]}
          />
          {group.transportType === TransportType.PREMIER_DETENTEUR && group.depotType === DepotType.CCG && (
            <Component
              label="Date à laquelle je transporte les carcasses"
              state={errorFor('transportDate') ? 'error' : 'default'}
              stateRelatedMessage={errorFor('transportDate')}
              hintText={
                canEdit && !group.transportDate ? (
                  <>
                    <button
                      className="mr-1 rounded-full bg-[#E8EDFF] px-3 py-1 text-sm text-[#000091]"
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        onChange({ transportDate: now });
                      }}
                    >
                      {dayjs(now).format('DD/MM/YYYY HH:mm')}
                    </button>
                  </>
                ) : null
              }
              nativeInputProps={{
                id: `${Prisma.CarcasseScalarFieldEnum.premier_detenteur_transport_date}_${group.id}`,
                name: `${Prisma.CarcasseScalarFieldEnum.premier_detenteur_transport_date}_${group.id}`,
                type: 'datetime-local',
                required: true,
                autoComplete: 'off',
                suppressHydrationWarning: true,
                value: group.transportDate,
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  onChange({
                    transportDate: dayjs(e.target.value).format('YYYY-MM-DDTHH:mm'),
                  });
                },
              }}
            />
          )}
        </>
      )}
    </div>
  );
}

export default function DestinataireSelectPremierDetenteur({
  className = '',
  canEdit,
  disabled,
  submitRef,
  hideSubmitButton,
  onClotureChange,
}: {
  className?: string;
  canEdit: boolean;
  disabled?: boolean;
  submitRef?: MutableRefObject<DestinatairePremierDetenteurHandle | null>;
  hideSubmitButton?: boolean;
  // true quand les carcasses restent toutes chez le premier détenteur (usage domestique, repas de
  // chasse) : la fiche est clôturée, pas transmise.
  onClotureChange?: (cloture: boolean) => void;
}) {
  const params = useParams();
  const navigate = useNavigate();
  const user = useUser((state) => state.user)!;
  const updateCarcassesTransmission = useZustandStore((state) => state.updateCarcassesTransmission);
  const addLog = useZustandStore((state) => state.addLog);
  const feis = useZustandStore((state) => state.feis);
  const storeEntities = useZustandStore((state) => state.entities);
  const allStoreCarcasses = useZustandStore((state) => state.carcasses);
  const ccgsIds = useCcgIds();
  const etgsIds = useEtgIds();
  const collecteursProIds = useCollecteursProIds();
  const circuitCourtIds = useCircuitCourtIds();

  const isDispatchModalOpen = useIsModalOpen(dispatchModal);
  // Création inline (pas de modale imbriquée dans la modale de vente / don) : pendant la saisie,
  // le pied de la modale ne propose que « Annuler », le formulaire a son propre bouton d'enregistrement
  const [creatingPartenaire, setCreatingPartenaire] = useState(false);
  const [creatingCcg, setCreatingCcg] = useState(false);
  useEffect(() => {
    if (!isDispatchModalOpen) {
      setCreatingPartenaire(false);
      setCreatingCcg(false);
    }
  }, [isDispatchModalOpen]);
  const isTrichineModalOpen = useIsModalOpen(trichineModal);
  const [dontShowTrichineAgain, setDontShowTrichineAgain] = useState(false);
  const [showErrors, setShowErrors] = useState(false);

  const fei = feis[params.fei_numero!];

  // Quand le premier détenteur est une association, elle peut garder les carcasses pour un repas de
  // chasse : c'est elle le destinataire, mais avec le rôle « repas de chasse ou associatif ».
  // On présente donc l'association sous ce type dans tout le wizard (étapes, trichine, transmission).
  const repasDeChasseEntityId = fei.premier_detenteur_entity_id;
  const entities = useMemo(() => {
    if (!repasDeChasseEntityId || !storeEntities[repasDeChasseEntityId]) return storeEntities;
    const association = storeEntities[repasDeChasseEntityId];
    return {
      ...storeEntities,
      [repasDeChasseEntityId]: {
        ...association,
        type: EntityTypes.REPAS_DE_CHASSE_OU_ASSOCIATIF,
        nom_d_usage: `Repas de chasse – ${association.nom_d_usage}`,
        // l'association utilise déjà Zacharie : pas d'alerte « pas prêt pour Zacharie »
        zacharie_compatible: true,
      },
    };
  }, [storeEntities, repasDeChasseEntityId]);
  const prefilledInfos = usePrefillPremierDétenteurInfos();

  const allCarcasses = useCarcassesForFei(params.fei_numero);

  const carcassesDejaEnvoyees = useMemo(() => allCarcasses.filter(isCarcasseDejaEnvoyee), [allCarcasses]);

  const carcassesRestantes = useMemo(
    () => allCarcasses.filter((c) => !isCarcasseDejaEnvoyee(c)),
    [allCarcasses]
  );

  const carcassesRestantesIds = useMemo(
    () => carcassesRestantes.map((c) => c.zacharie_carcasse_id),
    [carcassesRestantes]
  );

  // le store contient aussi les CCG vus sur des fiches (relation NONE) : le serveur refuse un dépôt
  // dans un CCG que le chasseur n'a pas enregistré, sauf s'il est déjà le dépôt d'une carcasse de la fiche
  const depotsDeLaFiche = new Set(allCarcasses.map((c) => c.premier_detenteur_depot_entity_id));
  const ccgs = ccgsIds
    .map((id) => entities[id])
    .filter((entity) => entity.relation !== EntityRelationType.NONE || depotsDeLaFiche.has(entity.id));
  const etgs = etgsIds.map((id) => entities[id]);
  const collecteursPros = collecteursProIds.map((id) => entities[id]);
  // le store contient aussi les partenaires circuit court vus sur des fiches (relation NONE) :
  // on ne propose que ceux que le chasseur a lui-même enregistrés
  const circuitCourt = circuitCourtIds
    .map((id) => entities[id])
    .filter((entity) => entity.relation !== EntityRelationType.NONE);

  const prochainsDetenteurs = useMemo(() => {
    return [
      ...circuitCourt.sort((a, b) => a.nom_d_usage!.localeCompare(b.nom_d_usage!)),
      ...etgs.sort((a, b) => a.nom_d_usage!.localeCompare(b.nom_d_usage!)),
      ...collecteursPros.sort((a, b) => a.nom_d_usage!.localeCompare(b.nom_d_usage!)),
    ];
  }, [etgs, collecteursPros, circuitCourt]);

  // Destinataires enregistrés par le chasseur, du plus récemment utilisé au plus ancien
  // (d'après les carcasses présentes localement), puis ceux jamais utilisés.
  const destinatairesEnregistres = useMemo(() => {
    const derniereUtilisation: Record<string, number> = {};
    for (const carcasse of Object.values(allStoreCarcasses)) {
      const destinataireId = carcasse.premier_detenteur_prochain_detenteur_id_cache;
      if (!destinataireId || carcasse.deleted_at) continue;
      const date = dayjs(carcasse.created_at).valueOf();
      if (date > (derniereUtilisation[destinataireId] ?? 0)) derniereUtilisation[destinataireId] = date;
    }
    return prochainsDetenteurs
      .filter((entity) => entity.relation === EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY)
      .sort((a, b) => (derniereUtilisation[b.id] ?? 0) - (derniereUtilisation[a.id] ?? 0));
  }, [prochainsDetenteurs, allStoreCarcasses]);

  const ccgsOptions = useMemo(() => {
    return [
      ...ccgs.map((entity) => ({
        label: getEntityDisplay(entity, { withType: false }),
        value: entity.id,
      })),
      {
        label: 'Ajouter une autre chambre froide (CCG)',
        value: 'add_new',
        isLink: true,
      },
    ];
  }, [ccgs]);

  const ccgsWorkingWith = useMemo(() => {
    return ccgs.filter((entity) => entity.relation === EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY);
  }, [ccgs]);

  // Toujours proposé : « moi-même » si le premier détenteur est le chasseur, « repas de chasse »
  // si c'est son association.
  const destinataireDuPremierDetenteur = useMemo(() => {
    if (repasDeChasseEntityId) {
      return {
        label: entities[repasDeChasseEntityId]?.nom_d_usage ?? 'Repas de chasse',
        value: repasDeChasseEntityId,
      };
    }
    return {
      label: `Moi-même — ${user.prenom} ${user.nom_de_famille}`,
      value: USAGE_DOMESTIQUE_ID,
    };
  }, [repasDeChasseEntityId, entities, user.prenom, user.nom_de_famille]);

  const prochainsDetenteursOptions = useMemo(() => {
    return [
      destinataireDuPremierDetenteur,
      ...prochainsDetenteurs.map((entity) => ({
        label: getEntityDisplay(entity, { withType: false }),
        value: entity.id,
      })),
    ];
  }, [prochainsDetenteurs, destinataireDuPremierDetenteur]);

  // Ventes / dons déjà transmis. La transmission est portée par les carcasses, pas par un lot en base :
  // on les regroupe par destinataire + stockage + transport pour reconstituer les cartes en revenant
  // sur la fiche, sinon une transmission partielle laisse la liste vide.
  const ventesDonsDejaEnvoyes = useMemo(() => {
    const parSignature = new Map<string, DispatchGroup>();
    for (const carcasse of carcassesDejaEnvoyees) {
      // Les carcasses gardées pour soi n'ont ni destinataire ni stockage ni transport :
      // elles forment un lot à part, sinon elles se mélangeraient dans une signature toute vide.
      const usageDomestique = !!carcasse.consommateur_final_usage_domestique;
      const depotDate = carcasse.premier_detenteur_depot_ccg_at
        ? dayjs(carcasse.premier_detenteur_depot_ccg_at).format('YYYY-MM-DDTHH:mm')
        : undefined;
      const transportDate = carcasse.premier_detenteur_transport_date
        ? dayjs(carcasse.premier_detenteur_transport_date).format('YYYY-MM-DDTHH:mm')
        : undefined;
      const signature = usageDomestique
        ? USAGE_DOMESTIQUE_ID
        : [
            carcasse.premier_detenteur_prochain_detenteur_id_cache,
            carcasse.premier_detenteur_depot_type,
            carcasse.premier_detenteur_depot_entity_id,
            depotDate,
            carcasse.premier_detenteur_transport_type,
            transportDate,
          ].join('|');
      const existing = parSignature.get(signature);
      if (existing) {
        existing.carcasseIds.push(carcasse.zacharie_carcasse_id);
        continue;
      }
      parSignature.set(signature, {
        id: `sent-${signature}`,
        recipientEntityId: usageDomestique
          ? USAGE_DOMESTIQUE_ID
          : carcasse.premier_detenteur_prochain_detenteur_id_cache,
        carcasseIds: [carcasse.zacharie_carcasse_id],
        depotType: carcasse.premier_detenteur_depot_type,
        depotEntityId: carcasse.premier_detenteur_depot_entity_id,
        depotDate,
        transportType: carcasse.premier_detenteur_transport_type,
        transportDate,
      });
    }
    return Array.from(parSignature.values());
  }, [carcassesDejaEnvoyees]);

  // Ventes / dons validés (une carte chacun). Vides au départ : le premier détenteur les crée via la modale.
  const [dispatchGroups, setDispatchGroups] = useState<DispatchGroup[]>([]);

  // Brouillon en cours d'édition dans la modale (add = nouveau, edit = carte existante).
  const [draft, setDraft] = useState<DispatchGroup | null>(null);
  const [draftMode, setDraftMode] = useState<'add' | 'edit'>('add');
  const [showModalErrors, setShowModalErrors] = useState(false);
  const [currentStep, setCurrentStep] = useState(1);
  // Étape « Carcasses » : « toutes » ou « une partie ». Le mode ne survit pas à la fermeture de la modale.
  const [draftCarcasseMode, setDraftCarcasseMode] = useState<CarcasseMode>('all');
  // État de la répartition à l'ouverture, restauré quand on change de destinataire.
  const draftInitialCarcasseIds = useRef<Array<string>>([]);

  // Carcasses attribuées à une vente / un don, ou restant à attribuer.
  const assignedCarcasseIds = useMemo(() => {
    const set = new Set<string>();
    for (const group of dispatchGroups) {
      for (const id of group.carcasseIds) set.add(id);
    }
    return set;
  }, [dispatchGroups]);

  const unassignedCarcasses = useMemo(
    () => carcassesRestantes.filter((c) => !assignedCarcasseIds.has(c.zacharie_carcasse_id)),
    [carcassesRestantes, assignedCarcasseIds]
  );

  // Les carcasses qu'un lot peut prendre sans en priver un autre : celles qui ne sont dans aucune
  // autre vente / aucun autre don. Reprendre une carcasse déjà attribuée reste possible, mais c'est
  // un geste explicite dans l'étape « Carcasses ».
  const getCarcassesLibresIds = useCallback(
    (groupId: string | null) => {
      const prisesAilleurs = new Set(
        dispatchGroups.filter((g) => g.id !== groupId).flatMap((g) => g.carcasseIds)
      );
      return carcassesRestantesIds.filter((id) => !prisesAilleurs.has(id));
    },
    [dispatchGroups, carcassesRestantesIds]
  );

  const openAddDispatchGroup = useCallback(() => {
    const isFirst = dispatchGroups.length === 0;
    const libresIds = getCarcassesLibresIds(null);
    // on ne reprend le destinataire d'une fiche précédente que s'il fait partie des destinataires proposés
    // (pas l'association propriétaire initiale par exemple)
    const prefilledRecipientId = prefilledInfos?.premier_detenteur_prochain_detenteur_id_cache;
    const nextDraft: DispatchGroup = {
      id: `group-${Date.now()}`,
      recipientEntityId:
        isFirst &&
        prefilledRecipientId &&
        prochainsDetenteurs.some((entity) => entity.id === prefilledRecipientId)
          ? prefilledRecipientId
          : null,
      // On part de toutes les carcasses encore libres : le chasseur n'a qu'à retirer ce qui ne
      // part pas chez ce destinataire.
      carcasseIds: libresIds,
      depotType:
        isFirst && prefilledInfos?.premier_detenteur_depot_type
          ? prefilledInfos.premier_detenteur_depot_type
          : DepotType.AUCUN,
      depotEntityId:
        isFirst && prefilledInfos?.premier_detenteur_depot_entity_id
          ? prefilledInfos.premier_detenteur_depot_entity_id
          : null,
      depotDate: undefined,
      transportType:
        isFirst && prefilledInfos?.premier_detenteur_transport_type
          ? prefilledInfos.premier_detenteur_transport_type
          : null,
      transportDate: undefined,
    };
    setDraft(nextDraft);
    setDraftMode('add');
    draftInitialCarcasseIds.current = nextDraft.carcasseIds;
    setDraftCarcasseMode(getCarcasseMode(nextDraft.carcasseIds, libresIds.length));
    setShowModalErrors(false);
    setCurrentStep(1);
    dispatchModal.open();
  }, [dispatchGroups.length, prefilledInfos, prochainsDetenteurs, getCarcassesLibresIds]);

  // L'état initial des lots est figé au montage. Une carcasse créée après coup rejoint donc le lot
  // par défaut, sinon elle reste en arrière : la fiche part sans elle et elle devient orpheline,
  // impossible à transmettre comme à clôturer. Symétriquement on retire des lots les carcasses qui
  // ne sont plus à envoyer (supprimées, ou parties dans un autre lot).
  const knownCarcasseIdsRef = useRef<Set<string>>(new Set(carcassesRestantesIds));
  useEffect(() => {
    const restantes = new Set(carcassesRestantesIds);
    const nouvelles = carcassesRestantesIds.filter((id) => !knownCarcasseIdsRef.current.has(id));
    knownCarcasseIdsRef.current = restantes;
    setDispatchGroups((prev) => {
      // Aucune vente / aucun don créé : rien à recaler, la première carte prendra toutes les restantes.
      if (prev.length === 0) {
        return prev;
      }
      const nettoyes = prev.map((group) => ({
        ...group,
        carcasseIds: group.carcasseIds.filter((id) => restantes.has(id)),
      }));
      const aChange =
        nouvelles.length > 0 ||
        nettoyes.some((group, index) => group.carcasseIds.length !== prev[index].carcasseIds.length);
      if (!aChange) {
        return prev;
      }
      nettoyes[0] = { ...nettoyes[0], carcasseIds: [...nettoyes[0].carcasseIds, ...nouvelles] };
      return nettoyes;
    });
  }, [carcassesRestantesIds]);

  const openEditDispatchGroup = useCallback(
    (group: DispatchGroup) => {
      setDraft({ ...group });
      setDraftMode('edit');
      draftInitialCarcasseIds.current = group.carcasseIds;
      setDraftCarcasseMode(getCarcasseMode(group.carcasseIds, getCarcassesLibresIds(group.id).length));
      setShowModalErrors(false);
      setCurrentStep(1);
      dispatchModal.open();
    },
    [getCarcassesLibresIds]
  );

  const onChangeDraft = useCallback(
    (updates: Partial<DispatchGroup>) => {
      // Changer de destinataire remet la répartition des carcasses dans l'état où elle était à l'ouverture.
      const resetCarcasses =
        updates.recipientEntityId !== undefined &&
        !!draft &&
        updates.recipientEntityId !== draft.recipientEntityId;
      if (resetCarcasses) {
        setDraftCarcasseMode(
          getCarcasseMode(draftInitialCarcasseIds.current, getCarcassesLibresIds(draft.id).length)
        );
      }
      setDraft((prev) => {
        if (!prev) return prev;
        const next = { ...prev, ...updates };
        return resetCarcasses ? { ...next, carcasseIds: draftInitialCarcasseIds.current } : next;
      });
    },
    [draft, getCarcassesLibresIds]
  );

  // « Toutes » comme « une partie » démarrent sur « tout retenu » : la seconde ne fait que
  // dérouler les carcasses pour en retirer.
  const onChangeCarcasseMode = useCallback(
    (mode: CarcasseMode) => {
      setDraftCarcasseMode(mode);
      setDraft((prev) => (prev ? { ...prev, carcasseIds: getCarcassesLibresIds(prev.id) } : prev));
    },
    [getCarcassesLibresIds]
  );

  const onToggleDraftCarcasse = useCallback((carcasseId: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const isIn = prev.carcasseIds.includes(carcasseId);
      return {
        ...prev,
        carcasseIds: isIn
          ? prev.carcasseIds.filter((id) => id !== carcasseId)
          : [...prev.carcasseIds, carcasseId],
      };
    });
  }, []);

  const otherGroups = useMemo(
    () => dispatchGroups.filter((g) => g.id !== draft?.id),
    [dispatchGroups, draft?.id]
  );

  // Étape « Carcasses » seulement s'il y a de quoi répartir : avec une seule carcasse
  // elle n'apporte rien, la carcasse part avec la vente / le don.
  const showCarcasseSelector = carcassesRestantes.length > 1;

  const draftCarcasseToGroupLabel = useMemo(() => {
    const map: Record<string, string> = {};
    otherGroups.forEach((g, i) => {
      const label = g.recipientEntityId
        ? (entities[g.recipientEntityId]?.nom_d_usage ?? `Destinataire ${i + 1}`)
        : `Destinataire ${i + 1}`;
      for (const cId of g.carcasseIds) {
        map[cId] = label;
      }
    });
    return map;
  }, [otherGroups, entities]);

  const draftFieldErrors = useMemo(
    () => (draft ? getGroupFieldErrors(draft, entities) : {}),
    [draft, entities]
  );

  const draftRecipientName = draft?.recipientEntityId
    ? (entities[draft.recipientEntityId]?.nom_d_usage ?? null)
    : null;

  // Étapes de la modale : le transport n'existe que si le premier détenteur doit l'organiser.
  const draftUsageDomestique = !!draft && isUsageDomestique(draft);
  const draftNeedTransport =
    !!draft &&
    !draftUsageDomestique &&
    needTransportForType(draft.recipientEntityId ? entities[draft.recipientEntityId]?.type : null);
  const steps = useMemo(() => {
    const nextSteps = ['Destinataire'];
    if (showCarcasseSelector) nextSteps.push('Carcasses');
    // Rien ne quitte le chasseur : ni stockage ni transport à renseigner.
    if (draftUsageDomestique) return nextSteps;
    nextSteps.push('Stockage');
    if (draftNeedTransport) nextSteps.push('Transport');
    return nextSteps;
  }, [showCarcasseSelector, draftNeedTransport, draftUsageDomestique]);
  // Le nombre d'étapes peut diminuer (ex : passage ETG → collecteur) ; on borne l'étape courante.
  const boundedStep = Math.min(currentStep, steps.length);

  const currentStepValid = !(STEP_FIELDS[steps[boundedStep - 1]] ?? []).some((f) => draftFieldErrors[f]);

  const trackBlockedStep = useCallback(() => {
    track('vente-don', 'bloquer', STEP_TRACKING_NAME[steps[boundedStep - 1]]);
  }, [steps, boundedStep]);

  const goToNextStep = useCallback(() => {
    if (!currentStepValid) {
      trackBlockedStep();
      setShowModalErrors(true);
      return;
    }
    setShowModalErrors(false);
    setCurrentStep((s) => s + 1);
  }, [currentStepValid, trackBlockedStep]);

  const goToPrevStep = useCallback(() => {
    setShowModalErrors(false);
    setCurrentStep((s) => Math.max(1, s - 1));
  }, []);

  const saveDraft = useCallback(() => {
    if (!draft) return;
    // « Toutes mes carcasses » n'est pas un drapeau : on fige la liste des ids au moment de la validation.
    const finalDraft: DispatchGroup =
      draftCarcasseMode === 'all' || !showCarcasseSelector
        ? { ...draft, carcasseIds: getCarcassesLibresIds(draft.id) }
        : draft;
    if (getGroupValidationError(finalDraft, entities)) {
      trackBlockedStep();
      setShowModalErrors(true);
      return;
    }
    track('vente-don', 'enregistrer', isUsageDomestique(finalDraft) ? 'usage-domestique' : 'destinataire');
    setDispatchGroups((prev) => {
      // Exclusivité : les carcasses de cette vente / ce don quittent les autres.
      const claimed = new Set(finalDraft.carcasseIds);
      const others = prev
        .filter((g) => g.id !== finalDraft.id)
        .map((g) => ({ ...g, carcasseIds: g.carcasseIds.filter((id) => !claimed.has(id)) }));
      return [...others, finalDraft];
    });
    setDraft(null);
    dispatchModal.close();
  }, [draft, draftCarcasseMode, showCarcasseSelector, getCarcassesLibresIds, entities, trackBlockedStep]);

  const removeGroup = useCallback((groupId: string) => {
    setDispatchGroups((prev) => prev.filter((g) => g.id !== groupId));
  }, []);

  const confirmRemoveDraft = useCallback(() => {
    if (draft) {
      removeGroup(draft.id);
      track('vente-don', 'supprimer');
    }
    setDraft(null);
    confirmDeleteDispatchModal.close();
  }, [draft, removeGroup]);

  // Trichine : au moins une vente / un don vers du circuit court avec du sanglier.
  const hasSanglier = useMemo(
    () => carcassesRestantes.some((carcasse) => carcasse.espece === 'Sanglier'),
    [carcassesRestantes]
  );

  const trichineMessage = useMemo(() => {
    for (const group of dispatchGroups) {
      if (!group.recipientEntityId) continue;
      const type = entities[group.recipientEntityId]?.type;
      if (
        type === EntityTypes.COMMERCE_DE_DETAIL ||
        type === EntityTypes.REPAS_DE_CHASSE_OU_ASSOCIATIF ||
        type === EntityTypes.CANTINE_OU_RESTAURATION_COLLECTIVE ||
        type === EntityTypes.ASSOCIATION_CARITATIVE ||
        type === EntityTypes.CIRCUIT_COURT
      ) {
        return {
          title: 'Rappel : test trichine obligatoire',
          content: (
            <>
              <p className="mb-3">
                <strong>
                  Les carcasses de sanglier transmises nécessitent un test trichine obligatoire.
                </strong>
              </p>
              <p>
                Conformément à la réglementation, vous devez vous assurer que le test trichine a été réalisé
                avant toute mise sur le marché ou consommation de ces carcasses.
              </p>
            </>
          ),
        };
      }
      if (isUsageDomestique(group) || type === EntityTypes.CONSOMMATEUR_FINAL) {
        return {
          title: 'Rappel : test trichine recommande',
          content: (
            <>
              <p className="mb-3">
                <strong>Les carcasses de sanglier transmises nécessitent un test trichine recommandé.</strong>
              </p>
              <p className="mb-3">
                Si le test trichine n'a pas été réalisé, vous devez impérativement informer le consommateur du
                risque trichine et de l'obligation de cuisson complète de la viande avant consommation.
              </p>
              <p className="text-sm text-gray-600">
                <strong>Important :</strong> La cuisson doit être complète (cœur de la viande à 70°C minimum)
                pour éliminer tout risque de contamination.
              </p>
            </>
          ),
        };
      }
    }
    return null;
  }, [dispatchGroups, entities]);

  const shouldShowTrichineModal = useMemo(() => {
    if (!hasSanglier || !trichineMessage) return false;
    return localStorage.getItem('trichine-modal-dont-show-again') !== 'true';
  }, [hasSanglier, trichineMessage]);

  const revealErrorsAndScroll = useCallback(() => {
    setShowErrors(true);
    requestAnimationFrame(() => {
      const firstError = document.querySelector('.fr-error-text, .fr-alert--error');
      firstError?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }, []);

  // Une vente / un don peut se retrouver sans carcasse après coup : une autre vente les a reprises,
  // ou elles ont été supprimées du bloc carcasses. On bloque alors la transmission — sinon la fiche
  // part avec un destinataire qui ne reçoit rien.
  const emptyDispatchGroups = useMemo(
    () => dispatchGroups.filter((group) => group.carcasseIds.length === 0),
    [dispatchGroups]
  );

  // Les carcasses non attribuées, elles, ne bloquent pas : on peut ne transmettre qu'une partie de
  // la fiche, le reste est simplement signalé par une alerte.
  const globalValidationError = useMemo(() => {
    if (dispatchGroups.length === 0) {
      return 'Veuillez ajouter au moins un destinataire';
    }
    if (emptyDispatchGroups.length > 0) {
      return 'Un destinataire n’a plus aucune carcasse : attribuez-lui des carcasses ou supprimez-le';
    }
    return null;
  }, [dispatchGroups.length, emptyDispatchGroups.length]);

  const totalCarcassesToSend = assignedCarcasseIds.size;

  const carcassesToSend = useMemo(
    () => allCarcasses.filter((c) => assignedCarcasseIds.has(c.zacharie_carcasse_id)),
    [allCarcasses, assignedCarcasseIds]
  );

  const cloture =
    dispatchGroups.length > 0 &&
    dispatchGroups.every(
      (group) => isUsageDomestique(group) || group.recipientEntityId === repasDeChasseEntityId
    );
  useEffect(() => {
    onClotureChange?.(cloture);
    return () => onClotureChange?.(false);
  }, [cloture, onClotureChange]);

  const submitLabel = useMemo(() => {
    if (cloture) return 'Clôturer la fiche';
    if (carcassesDejaEnvoyees.length === 0 && totalCarcassesToSend === allCarcasses.length) {
      return 'Transmettre la fiche';
    }
    return `Transmettre ${formatCarcasseLotCount(carcassesToSend)} sur ${formatCarcasseLotCount(allCarcasses)}`;
  }, [cloture, carcassesDejaEnvoyees.length, totalCarcassesToSend, allCarcasses, carcassesToSend]);

  const notActivated = !user.activated;

  const handleSubmit = () => {
    // Compte pas encore activé (CFEI non validé) : préparation autorisée, transmission bloquée.
    if (notActivated) {
      return;
    }
    for (const group of dispatchGroups) {
      if (!group.recipientEntityId) continue;
      // Garde-fou : un groupe vidé entre-temps n'a rien à transmettre ni à journaliser.
      if (group.carcasseIds.length === 0) continue;
      if (isUsageDomestique(group)) {
        const nextUsageDomestique: CarcasseTransmission = {
          consommateur_final_usage_domestique: dayjs().toDate(),
        };
        const carcasseRef = allCarcasses.find((c) => c.zacharie_carcasse_id === group.carcasseIds[0]);
        updateCarcassesTransmission(group.carcasseIds, nextUsageDomestique);
        addLog({
          user_id: user.id,
          user_role: UserRoles.CHASSEUR,
          action: 'premier-detenteur-usage-domestique',
          fei_numero: fei.numero,
          history: createHistoryInput(
            carcasseRef ? getCarcasseTransmission(carcasseRef) : null,
            nextUsageDomestique
          ),
          entity_id: fei.premier_detenteur_entity_id,
          zacharie_carcasse_id: null,
          carcasse_intermediaire_id: null,
          intermediaire_id: null,
        });
        continue;
      }
      const prochainDetenteurType = entities[group.recipientEntityId]?.type;
      const needTransport = needTransportForType(prochainDetenteurType);
      const nextDepotEntityId = group.depotType === DepotType.AUCUN ? null : group.depotEntityId;
      const nextDepotDate = group.depotDate ? dayjs(group.depotDate).toDate() : null;
      const nextTransportType = needTransport ? group.transportType : null;
      const nextTransportDate = nextTransportType
        ? group.transportDate
          ? dayjs(group.transportDate).toDate()
          : null
        : null;

      const nextTransmission: CarcasseTransmission = {
        // le membre de l'association qui transmet devient le détenteur courant
        current_owner_user_id: user.id,
        current_owner_user_name_cache: `${user.prenom} ${user.nom_de_famille}`,
        // le destinataire est une entité : on efface le premier détenteur posé comme next_owner_user_id
        // à la désignation, sinon la fiche reste « À compléter » chez lui
        next_owner_user_id: null,
        next_owner_user_name_cache: null,
        next_owner_entity_id: group.recipientEntityId,
        next_owner_entity_name_cache: entities[group.recipientEntityId]?.nom_d_usage ?? null,
        next_owner_role: entities[group.recipientEntityId]?.type as FeiOwnerRole,
        premier_detenteur_prochain_detenteur_role_cache: entities[group.recipientEntityId]
          ?.type as FeiOwnerRole,
        premier_detenteur_prochain_detenteur_id_cache: group.recipientEntityId,
        premier_detenteur_depot_type: group.depotType,
        premier_detenteur_depot_entity_id: nextDepotEntityId,
        premier_detenteur_depot_entity_name_cache: nextDepotEntityId
          ? entities[nextDepotEntityId]?.nom_d_usage
          : null,
        premier_detenteur_depot_ccg_at: nextDepotDate,
        premier_detenteur_transport_type: nextTransportType,
        premier_detenteur_transport_date: nextTransportDate,
      };
      // une carcasse du groupe sert de référence pour l'état avant transmission :
      // toutes les carcasses du groupe partagent les mêmes champs de transmission.
      const carcasseRef = allCarcasses.find((c) => c.zacharie_carcasse_id === group.carcasseIds[0]);
      updateCarcassesTransmission(group.carcasseIds, nextTransmission);
      addLog({
        user_id: user.id,
        user_role: UserRoles.CHASSEUR,
        action: 'premier-detenteur-need-select-next-select-destinataire',
        fei_numero: fei.numero,
        history: createHistoryInput(
          carcasseRef ? getCarcasseTransmission(carcasseRef) : null,
          nextTransmission
        ),
        entity_id: fei.premier_detenteur_entity_id,
        zacharie_carcasse_id: null,
        carcasse_intermediaire_id: null,
        intermediaire_id: null,
      });
    }

    track(
      'fiche',
      'transmettre',
      'destinataire',
      dispatchGroups.reduce((total, group) => total + group.carcasseIds.length, 0)
    );
    syncData('premier-detenteur-need-select-next-select-destinataire');
    navigate(`/app/chasseur/fei/${fei.numero}/envoyée`);
  };

  if (submitRef) {
    submitRef.current = {
      validate: () => {
        if (globalValidationError) {
          revealErrorsAndScroll();
        }
        return globalValidationError;
      },
      submit: () => {
        if (shouldShowTrichineModal) {
          trichineModal.open();
          return;
        }
        handleSubmit();
      },
    };
  }

  // On peut ajouter une vente / un don tant qu'il reste des carcasses à répartir
  // (la 1re prend toutes les carcasses ; les suivantes en récupèrent une partie).
  const canAddDispatchGroup =
    canEdit &&
    carcassesRestantes.length > 0 &&
    (dispatchGroups.length === 0 ||
      (carcassesRestantes.length > 1 && dispatchGroups.length < carcassesRestantes.length));

  if (!fei.premier_detenteur_user_id) {
    return "Il n'y a pas encore de propriétaire initial pour cette fiche";
  }

  // Sans carcasse retenue il n'y a rien à envoyer : on bloque l'étape plutôt que d'afficher une erreur.
  const noCarcasseSelected = steps[boundedStep - 1] === 'Carcasses' && (draft?.carcasseIds.length ?? 0) === 0;
  // Le titre de la modale porte le fil d'étapes : « Étape 2 sur 4 · suivant : stockage » / « Carcasses ».
  const modalTitle =
    canEdit && !disabled ? (
      <>
        <div className="flex w-full items-center justify-between gap-2">
          <span className="block text-sm font-normal text-gray-600">
            Étape {boundedStep} sur {steps.length}
          </span>
        </div>
        <span id="vente-don-etape-courante">{steps[boundedStep - 1]}</span>
      </>
    ) : draftMode === 'add' ? (
      'Ajouter un destinataire'
    ) : (
      'Modifier'
    );

  const modalMainButton: ModalProps.ActionAreaButtonProps =
    boundedStep < steps.length
      ? {
          children: 'Suivant',
          doClosesModal: false,
          disabled: noCarcasseSelected,
          nativeButtonProps: { onClick: goToNextStep },
        }
      : {
          children: 'Enregistrer',
          doClosesModal: false,
          nativeButtonProps: { onClick: () => saveDraft() },
        };
  // Sur la première étape, une vente / un don déjà enregistré (donc pas encore transmis) se supprime
  // depuis la modale. À la création il n'y a rien à supprimer : on ferme avec la croix.
  const modalSecondaryButton: ModalProps.ActionAreaButtonProps | null =
    boundedStep > 1
      ? {
          children: 'Précédent',
          priority: 'secondary',
          doClosesModal: false,
          nativeButtonProps: { onClick: goToPrevStep },
        }
      : draftMode === 'edit'
        ? {
            children: 'Supprimer',
            priority: 'tertiary no outline',
            iconId: 'fr-icon-delete-bin-line',
            className: 'text-error-main-525',
            doClosesModal: false,
            // On ferme la modale d'édition avant d'ouvrir la confirmation :
            // les modales DSFR ne s'empilent pas proprement (verrou de scroll booléen).
            onClick: () => {
              dispatchModal.close();
              confirmDeleteDispatchModal.open();
            },
          }
        : null;

  return (
    <>
      <div
        className={[
          className,
          disabled ? 'cursor-not-allowed opacity-50' : '',
          canEdit ? '' : 'cursor-not-allowed',
          'space-y-4',
        ].join(' ')}
      >
        {/* Grille unique : ventes / dons transmis, puis en préparation, puis la carte d'ajout. */}
        {(ventesDonsDejaEnvoyes.length > 0 || dispatchGroups.length > 0 || canAddDispatchGroup) && (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {ventesDonsDejaEnvoyes.map((group, index) => (
              <DispatchGroupCard
                key={group.id}
                group={group}
                index={index}
                variant="sent"
                entities={entities}
                groupCarcasses={allCarcasses.filter((c) =>
                  group.carcasseIds.includes(c.zacharie_carcasse_id)
                )}
                canEdit={false}
                onEdit={() => {}}
              />
            ))}
            {carcassesRestantes.length > 0 &&
              dispatchGroups.map((group, index) => (
                <DispatchGroupCard
                  key={group.id}
                  group={group}
                  index={index}
                  variant="draft"
                  entities={entities}
                  groupCarcasses={allCarcasses.filter((c) =>
                    group.carcasseIds.includes(c.zacharie_carcasse_id)
                  )}
                  canEdit={canEdit && !disabled}
                  onEdit={() => openEditDispatchGroup(group)}
                />
              ))}
            {canAddDispatchGroup && (
              <AddDispatchGroupCard
                disabled={!!disabled}
                onClick={openAddDispatchGroup}
              />
            )}
          </div>
        )}

        {carcassesRestantes.length === 0 && carcassesDejaEnvoyees.length > 0 && (
          <Alert
            severity="info"
            title="Toutes les carcasses ont été attribuées"
            description="Il n'y a plus de carcasses à envoyer."
          />
        )}

        {carcassesRestantes.length > 0 && (
          <>
            {/* Carcasses non attribuées */}
            {dispatchGroups.length > 0 && unassignedCarcasses.length > 0 && (
              <Alert
                severity="warning"
                title={`Il reste ${formatCarcasseLotCount(unassignedCarcasses)}`}
                description={
                  <>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {unassignedCarcasses.map((c) => (
                        <Tag
                          key={c.zacharie_carcasse_id}
                          small
                        >
                          {c.numero_bracelet} - {c.espece}
                        </Tag>
                      ))}
                    </div>
                  </>
                }
              />
            )}

            {showErrors && globalValidationError && (
              <Alert
                severity="error"
                title={globalValidationError}
                small
                description=""
              />
            )}

            {/* Bouton de transmission (mode premier détenteur autonome) */}
            {canEdit && !hideSubmitButton && (
              <div className="mt-4">
                <Button
                  type="submit"
                  iconId="fr-icon-send-plane-line"
                  disabled={disabled || totalCarcassesToSend === 0 || notActivated}
                  nativeButtonProps={{
                    onClick: (event) => {
                      event.preventDefault();
                      if (globalValidationError) {
                        track('fiche', 'bloquer', 'vente-don');
                        revealErrorsAndScroll();
                        return;
                      }
                      if (shouldShowTrichineModal) {
                        trichineModal.open();
                        return;
                      }
                      handleSubmit();
                    },
                  }}
                >
                  {submitLabel}
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      <dispatchModal.Component
        size="large"
        title={modalTitle}
        buttons={
          !canEdit
            ? [{ children: 'Fermer' }]
            : creatingPartenaire || creatingCcg
              ? [
                  {
                    children: 'Annuler',
                    priority: 'secondary',
                    doClosesModal: false,
                    nativeButtonProps: {
                      onClick: () => {
                        setCreatingPartenaire(false);
                        setCreatingCcg(false);
                      },
                    },
                  },
                ]
              : modalSecondaryButton
                ? [modalSecondaryButton, modalMainButton]
                : [modalMainButton]
        }
      >
        {isDispatchModalOpen && draft && (
          <DispatchGroupForm
            group={draft}
            canEdit={canEdit && !disabled}
            showCarcasseSelector={showCarcasseSelector}
            carcasseMode={draftCarcasseMode}
            currentStep={boundedStep}
            steps={steps}
            entities={entities}
            prochainsDetenteursOptions={prochainsDetenteursOptions}
            destinatairesEnregistres={destinatairesEnregistres}
            destinataireDuPremierDetenteur={destinataireDuPremierDetenteur}
            ccgsOptions={ccgsOptions}
            ccgsWorkingWith={ccgsWorkingWith}
            allCarcassesRestantes={carcassesRestantes}
            carcasseToGroupLabel={draftCarcasseToGroupLabel}
            fieldErrors={draftFieldErrors}
            showErrors={showModalErrors}
            creatingPartenaire={creatingPartenaire}
            creatingCcg={creatingCcg}
            onCreatingPartenaireChange={setCreatingPartenaire}
            onCreatingCcgChange={setCreatingCcg}
            onChangeCarcasseMode={onChangeCarcasseMode}
            onToggleCarcasse={onToggleDraftCarcasse}
            onChange={onChangeDraft}
          />
        )}
      </dispatchModal.Component>

      <confirmDeleteDispatchModal.Component
        title="Supprimer le destinataire"
        buttons={[
          { children: 'Annuler', priority: 'secondary', doClosesModal: true },
          {
            children: 'Supprimer',
            priority: 'tertiary',
            iconId: 'fr-icon-delete-bin-line',
            className: 'bg-error-main-525 text-white',
            doClosesModal: false,
            onClick: confirmRemoveDraft,
          },
        ]}
      >
        <p className="mb-0">
          Voulez-vous supprimer ce destinataire
          {draftRecipientName ? (
            <>
              {' '}
              à destination de <strong>{draftRecipientName}</strong>
            </>
          ) : null}
          &nbsp;? Les carcasses concernées seront de nouveau à attribuer.
        </p>
      </confirmDeleteDispatchModal.Component>

      <trichineModal.Component
        title={trichineMessage?.title || 'Rappel trichine'}
        buttons={[
          {
            children: "J'ai compris",
            onClick: () => {
              if (dontShowTrichineAgain) {
                localStorage.setItem('trichine-modal-dont-show-again', 'true');
              }
              trichineModal.close();
              setDontShowTrichineAgain(false);
              handleSubmit();
            },
          },
        ]}
      >
        {isTrichineModalOpen && trichineMessage && (
          <div className="space-y-4">
            <div className="text-base leading-relaxed">{trichineMessage.content}</div>
            <Checkbox
              options={[
                {
                  label: "J'ai compris, ne plus afficher ce message",
                  nativeInputProps: {
                    checked: dontShowTrichineAgain,
                    onChange: (e) => setDontShowTrichineAgain(e.target.checked),
                  },
                },
              ]}
            />
          </div>
        )}
      </trichineModal.Component>
    </>
  );
}
