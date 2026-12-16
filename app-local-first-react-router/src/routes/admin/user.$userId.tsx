import {
  useState,
  type RefObject,
  type ReactNode,
  useRef,
  useMemo,
  useEffect,
  useDeferredValue,
} from 'react';
import dayjs from 'dayjs';
import { ButtonsGroup } from '@codegouvfr/react-dsfr/ButtonsGroup';
import { Button } from '@codegouvfr/react-dsfr/Button';
import { Badge } from '@codegouvfr/react-dsfr/Badge';
import { Input } from '@app/components/Input';
import { Select } from '@codegouvfr/react-dsfr/Select';
import { Checkbox } from '@codegouvfr/react-dsfr/Checkbox';
import {
  Entity,
  EntityRelationStatus,
  EntityRelationType,
  UserRoles,
  Prisma,
  UserNotifications,
  EntityTypes,
  UserEtgRoles,
} from '@prisma/client';
import InputCodePostalEtVille from '@app/components/InputCodePostalEtVille';
import { Tabs, type TabsProps } from '@codegouvfr/react-dsfr/Tabs';
import type {
  AdminUserDataResponse,
  AdminUserFeisResponse,
  AdminCarcassesResponse,
  AdminUserNotificationsResponse,
} from '@api/src/types/responses';
import { Link, useParams } from 'react-router';
import { AdminHistoryTimeline } from './history-timeline';
import Chargement from '@app/components/Chargement';
import { Highlight } from '@codegouvfr/react-dsfr/Highlight';
import { Alert } from '@codegouvfr/react-dsfr/Alert';
import API from '@app/services/api';
import RelationEntityUser from '@app/components/RelationEntityUser';
import { EntityWithUserRelations } from '@api/src/types/entity';
import { toast } from 'react-toastify';
import ConnexionButton from '@app/components/ConnexionButton';
import AdminDeletedBanner from '@app/components/AdminDeletedBanner';
import { isNumeroCfeiHorsFormat, NUMERO_CFEI_FORMAT_MESSAGE } from '@app/utils/numero-cfei';

const loadData = (userId: string): Promise<AdminUserDataResponse> =>
  API.get({ path: `admin/user/${userId}` }).then((res) => res as AdminUserDataResponse);

// Rôles assignables par un admin (ADMIN est géré à part via la case Administrateur).
const ROLE_OPTIONS: Array<{ value: UserRoles; label: string }> = [
  { value: UserRoles.CHASSEUR, label: 'Chasseur / Examinateur Initial' },
  { value: UserRoles.COLLECTEUR_PRO, label: 'Collecteur Pro Indépendant' },
  { value: UserRoles.ETG, label: 'ETG' },
  { value: UserRoles.SVI, label: 'SVI' },
  { value: UserRoles.COMMERCE_DE_DETAIL, label: 'Commerce de détail' },
  { value: UserRoles.CANTINE_OU_RESTAURATION_COLLECTIVE, label: 'Cantine / restauration collective' },
  { value: UserRoles.ASSOCIATION_CARITATIVE, label: 'Association caritative' },
  { value: UserRoles.REPAS_DE_CHASSE_OU_ASSOCIATIF, label: 'Repas de chasse ou associatif' },
  { value: UserRoles.CONSOMMATEUR_FINAL, label: 'Consommateur final' },
  { value: UserRoles.CIRCUIT_COURT, label: 'Circuit court (non classé)' },
  { value: UserRoles.LABORATOIRE, label: 'Laboratoire' },
  { value: UserRoles.FEDERATION, label: 'Fédération (sans être chasseur)' },
];

const FEDERATION_TYPES: EntityTypes[] = [EntityTypes.FDC, EntityTypes.FRC, EntityTypes.FNC];

// Sous-bloc encadré et titré, pour structurer l'onglet Identité.
function Section({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-gray-200 bg-white p-4 ${className ?? ''}`}>
      <h2 className="m-0 mb-3 text-sm font-semibold tracking-wide text-gray-700 uppercase">{title}</h2>
      {children}
    </section>
  );
}

type State = NonNullable<AdminUserDataResponse['data']>;

const initialState: State = {
  user: {
    id: '',
    email: '',
    nom_de_famille: '',
    prenom: '',
    telephone: '',
    addresse_ligne_1: '',
    checked_has_asso_de_chasse: null,
    checked_has_ccg: null,
    checked_has_partenaires: null,
    addresse_ligne_2: '',
    code_postal: '',
    ville: '',
    activated: true,
    roles: [],
    role: null,
    isZacharieAdmin: false,
    exclude_from_stats: false,
    etg_role: UserEtgRoles.RECEPTION,
    est_forme_a_l_examen_initial: false,
    numero_cfei: '',
    at_least_one_fei_treated: null,
    user_entities_vivible_checkbox: false,
    prochain_bracelet_a_utiliser: 1,
    created_at: new Date(),
    updated_at: new Date(),
    activated_at: null,
    last_login_at: null,
    last_app_version: null,
    last_platform: null,
    last_app_version_at: null,
    deleted_at: null,
    carcasses_reload_version: 0,
    onboarded_at: null,
    notifications: [UserNotifications.EMAIL, UserNotifications.PUSH],
    web_push_tokens: [],
    native_push_tokens: [],
    brevo_contact_id: null,
    prefilled: false,
    is_synced: true,
    onboarding_chasse_info_done_at: null,
  },
  identityDone: false,
  examinateurDone: false,
  allEntities: [],
  userEntitiesRelations: [],
  officialCfei: null,
  lockout: {
    is_locked: false,
    recent_failures: 0,
    lockout_expires_at: null,
    last_failure_action: null,
    last_failure_at: null,
  },
  has_password: true,
};

// Champ non lié à l'état de la page : sa valeur part dans le FormData lu au blur du formulaire.
// Il garde sa propre saisie pour afficher l'avertissement de format pendant la frappe.
function NumeroCfeiInput({ defaultValue, disabled }: { defaultValue: string; disabled: boolean }) {
  const [numeroCfei, setNumeroCfei] = useState(defaultValue);
  return (
    <Input
      label="Numéro d'attestation de Chasseur Formé à l'Examen Initial"
      hintText="De la forme CFEI-DEP-AA-123 ou DEP-FREI-AA-123"
      disabled={disabled}
      state={!disabled && isNumeroCfeiHorsFormat(numeroCfei) ? 'info' : 'default'}
      stateRelatedMessage={NUMERO_CFEI_FORMAT_MESSAGE}
      nativeInputProps={{
        id: Prisma.UserScalarFieldEnum.numero_cfei,
        name: Prisma.UserScalarFieldEnum.numero_cfei,
        autoComplete: 'off',
        value: numeroCfei,
        onChange: (e) => setNumeroCfei(e.currentTarget.value),
      }}
    />
  );
}

export default function AdminUser() {
  const params = useParams();
  const [userResponseData, setUserResponseData] = useState<State>(initialState);
  const { user, userEntitiesRelations, officialCfei, lockout, has_password } = userResponseData;

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    loadData(params.userId!).then((res) => {
      if (res.ok && res.data) {
        setUserResponseData(res.data as State);
      }
    });
  }, [params.userId]);

  const idFormRef = useRef<HTMLFormElement>(null);
  const handleUserFormBlur = (formRef: RefObject<HTMLFormElement>) => () => {
    const formData = new FormData(formRef.current!);

    let body =
      formRef.current!.id === 'user_roles_form'
        ? {
            roles: formData.getAll('roles'),
            isZacharieAdmin: formData.get(Prisma.UserScalarFieldEnum.isZacharieAdmin) === 'on',
          }
        : Object.fromEntries(formData);

    API.post({
      path: `admin/user/${params.userId}`,
      body,
    }).then((res) => {
      if (!res.ok) {
        return toast.error(res.error || "Une erreur est survenue lors de la mise à jour de l'utilisateur");
      }

      loadData(params.userId!).then((res) => {
        if (res.ok && res.data) {
          setUserResponseData(res.data as State);
        }
        if (!res.ok) {
          return toast.error(res.error);
        }
        toast.success("L'utilisateur a été mis à jour avec succès");
      });
    });
  };

  const handleToggleSoftDelete = () => {
    const isDeleted = !!user.deleted_at;
    const confirmMessage = isDeleted
      ? `Restaurer le compte de ${user.email} ?`
      : `Supprimer le compte de ${user.email} ? L'utilisateur ne pourra plus se connecter. Cette action est réversible (restauration possible).`;
    if (!window.confirm(confirmMessage)) return;
    API.post({
      path: `admin/user/${params.userId}/${isDeleted ? 'restore' : 'soft-delete'}`,
    }).then((res) => {
      if (!res.ok) {
        return toast.error("Une erreur est survenue lors de la suppression de l'utilisateur");
      }
      loadData(params.userId!).then((res) => {
        if (res.ok && res.data) {
          setUserResponseData(res.data as State);
        }
      });
      toast.success(isDeleted ? "L'utilisateur a été restauré" : "L'utilisateur a été supprimé");
    });
  };

  const handleCarcassesReload = () => {
    if (
      !window.confirm(
        `Tous les appareils de ${user.email} re-téléchargeront leurs fiches et carcasses à leur prochaine synchronisation. Continuer ?`
      )
    ) {
      return;
    }
    API.post({ path: `admin/user/${params.userId}/carcasses-reload` }).then((res) => {
      if (!res.ok) {
        return toast.error('Une erreur est survenue lors de la demande de rechargement');
      }
      loadData(params.userId!).then((res) => {
        if (res.ok && res.data) {
          setUserResponseData(res.data as State);
        }
      });
      toast.success('Rechargement demandé : il aura lieu à la prochaine synchronisation de chaque appareil');
    });
  };

  const handleToggleFormeExamenInitial = () => {
    API.post({
      path: `admin/user/${params.userId}`,
      body: { est_forme_a_l_examen_initial: user.est_forme_a_l_examen_initial ? 'false' : 'true' },
    }).then((res) => {
      if (!res.ok) {
        return toast.error("Une erreur est survenue lors de la mise à jour de l'utilisateur");
      }
      loadData(params.userId!).then((res) => {
        if (res.ok && res.data) {
          setUserResponseData(res.data as State);
        }
      });
      toast.success(
        user.est_forme_a_l_examen_initial
          ? "Marqué comme non formé à l'examen initial"
          : "Marqué comme formé à l'examen initial"
      );
    });
  };

  const handleToggleExcludeFromStats = () => {
    API.post({
      path: `admin/user/${params.userId}`,
      body: { exclude_from_stats: user.exclude_from_stats ? 'false' : 'true' },
    }).then((res) => {
      if (!res.ok) {
        return toast.error("Une erreur est survenue lors de la mise à jour de l'utilisateur");
      }
      loadData(params.userId!).then((res) => {
        if (res.ok && res.data) {
          setUserResponseData(res.data as State);
        }
      });
      toast.success(user.exclude_from_stats ? 'Réintégré dans les statistiques' : 'Exclu des statistiques');
    });
  };

  const handleToggleActivated = () => {
    API.post({
      path: `admin/user/${params.userId}`,
      body: { activated: user.activated ? 'false' : 'true' },
    }).then((res) => {
      if (!res.ok) {
        return toast.error("Une erreur est survenue lors de la mise à jour de l'utilisateur");
      }
      loadData(params.userId!).then((res) => {
        if (res.ok && res.data) {
          setUserResponseData(res.data as State);
        }
      });
      toast.success(user.activated ? 'Utilisateur désactivé' : 'Utilisateur activé');
    });
  };

  const handleChangeRole = (role: UserRoles) => {
    API.post({
      path: `admin/user/${params.userId}`,
      body: { roles: [role] },
    }).then((res) => {
      if (!res.ok) {
        return toast.error("Une erreur est survenue lors de la mise à jour de l'utilisateur");
      }
      loadData(params.userId!).then((res) => {
        if (res.ok && res.data) {
          setUserResponseData(res.data as State);
        }
      });
      toast.success('Rôle mis à jour');
    });
  };

  const handleToggleAdmin = () => {
    API.post({
      path: `admin/user/${params.userId}`,
      body: { isZacharieAdmin: !user.isZacharieAdmin },
    }).then((res) => {
      if (!res.ok) {
        return toast.error("Une erreur est survenue lors de la mise à jour de l'utilisateur");
      }
      loadData(params.userId!).then((res) => {
        if (res.ok && res.data) {
          setUserResponseData(res.data as State);
        }
      });
      toast.success(user.isZacharieAdmin ? 'Droits admin retirés' : 'Droits admin accordés');
    });
  };

  const handleUnblock = () => {
    API.post({ path: `admin/user/${params.userId}/unblock` }).then((res) => {
      if (!res.ok) {
        return toast.error('Une erreur est survenue lors du déblocage');
      }
      loadData(params.userId!).then((res) => {
        if (res.ok && res.data) {
          setUserResponseData(res.data as State);
        }
      });
      toast.success('Utilisateur débloqué');
    });
  };

  const [sendingResetPassword, setSendingResetPassword] = useState(false);
  const handleSendResetPassword = () => {
    setSendingResetPassword(true);
    API.post({ path: `admin/user/${params.userId}/send-reset-password` })
      .then((res) => {
        if (!res.ok) {
          const error = (res as { error?: string }).error;
          return toast.error(error || "Une erreur est survenue lors de l'envoi du lien");
        }
        toast.success(`Lien de réinitialisation envoyé à ${user.email}`);
      })
      .finally(() => setSendingResetPassword(false));
  };

  const [invitationLink, setInvitationLink] = useState<string | null>(null);
  const handleCopyInvitationLink = () => {
    API.post({ path: `admin/user/${params.userId}/invitation-link` }).then((res) => {
      const response = res as { ok: boolean; data: { url: string } | null; error: string };
      if (!response.ok || !response.data) {
        return toast.error(response.error || 'Une erreur est survenue lors de la création du lien');
      }
      const url = response.data.url;
      setInvitationLink(url);
      navigator.clipboard
        .writeText(url)
        .then(() => toast.success("Lien d'invitation copié, valable 7 jours"))
        .catch(() => toast.info('Copie impossible, sélectionnez le lien affiché pour le copier'));
    });
  };

  const fullName = [user.nom_de_famille, user.prenom].filter(Boolean).join(' ');

  const [selectedTabId, setSelectedTabId] = useState('Identité');
  const tabs: TabsProps['tabs'] = [
    {
      tabId: 'Identité',
      label: 'Identité',
    },
    {
      tabId: 'Peut traiter des fiches au nom de',
      label: `Peut traiter des fiches au nom de (${userEntitiesRelations.filter((rel) => !FEDERATION_TYPES.includes(rel.type) && rel.EntityRelationsWithUsers.find((r) => r.relation === EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY && r.owner_id === user.id)).length})`,
    },
  ];

  if (user.roles.includes(UserRoles.CHASSEUR) || user.roles.includes(UserRoles.FEDERATION)) {
    tabs.push({
      tabId: 'Fédération',
      label: `Fédération (${userEntitiesRelations.filter((rel) => FEDERATION_TYPES.includes(rel.type)).length})`,
    });
  }

  if (user.roles.includes(UserRoles.CHASSEUR) || user.roles.includes(UserRoles.FEDERATION)) {
    tabs.push({
      tabId: 'CCGs',
      label: `CCGs (${userEntitiesRelations.filter((rel) => rel.type === EntityTypes.CCG).length})`,
    });
  }

  if (!user.roles.includes(UserRoles.SVI)) {
    let numberOfWOrkingWith = userEntitiesRelations.filter(
      (rel) =>
        rel.EntityRelationsWithUsers.some(
          (r) => r.relation === EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY
        ) && rel.type !== EntityTypes.CCG
    ).length;
    if (user.roles.includes(UserRoles.ETG)) {
      numberOfWOrkingWith += 1;
    }
    tabs.push({
      tabId: 'Peut envoyer des fiches à',
      label: `Peut envoyer des fiches à (${numberOfWOrkingWith})`,
    });
  }

  tabs.push({
    tabId: 'Fiches',
    label: 'Fiches',
  });
  tabs.push({
    tabId: 'Carcasses',
    label: 'Carcasses',
  });
  tabs.push({
    tabId: 'Notifications',
    label: 'Notifications',
  });
  tabs.push({
    tabId: 'Historique',
    label: 'Historique',
  });

  if (!user.id) {
    return <Chargement />;
  }

  return (
    <>
      <title>
        {`${user.prenom ? `${user.prenom} ${user.nom_de_famille}` : user.email} | Admin | Zacharie | Ministère de l'Agriculture et de la Souveraineté Alimentaire`}
      </title>
      {user.deleted_at && (
        <AdminDeletedBanner
          label="Compte supprimé"
          deletedAt={user.deleted_at}
        />
      )}
      <header className="rounded-lg border border-gray-200 bg-white p-3 md:p-4">
        {/* Ligne 1 : identité + actions */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="m-0 text-xl font-bold break-words">
              {fullName || user.email || 'Utilisateur sans nom'}
            </h1>
            {fullName && user.email && <p className="m-0 text-sm break-words text-gray-500">{user.email}</p>}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <ConnexionButton
              user={user}
              type="tertiary no outline"
            />
            {!user.deleted_at && (
              <Button
                type="button"
                priority="secondary"
                size="small"
                iconId={user.activated ? 'fr-icon-pause-circle-line' : 'fr-icon-play-circle-line'}
                onClick={handleToggleActivated}
              >
                {user.activated ? 'Désactiver' : 'Activer'}
              </Button>
            )}
            {!user.deleted_at && (
              <Button
                type="button"
                priority="tertiary"
                size="small"
                iconId="fr-icon-refresh-line"
                onClick={handleCarcassesReload}
              >
                Recharger ses données
              </Button>
            )}
            <Button
              type="button"
              priority={user.deleted_at ? 'secondary' : 'tertiary'}
              size="small"
              iconId={user.deleted_at ? 'fr-icon-arrow-go-back-line' : 'fr-icon-delete-line'}
              className={
                user.deleted_at ? undefined : 'text-red-600! [&_*]:text-red-600! [&:hover]:bg-red-50!'
              }
              onClick={handleToggleSoftDelete}
            >
              {user.deleted_at ? 'Restaurer' : 'Supprimer'}
            </Button>
          </div>
        </div>

        {/* Ligne 2 : état en un coup d'œil */}
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {!user.deleted_at && (
            <Badge
              severity={user.activated ? 'success' : 'warning'}
              small
            >
              {user.activated ? 'Activé' : 'Inactif'}
            </Badge>
          )}
          <Badge
            severity={user.onboarded_at ? 'success' : 'new'}
            small
          >
            {user.onboarded_at ? 'Onboardé' : 'Onboarding incomplet'}
          </Badge>
          {user.isZacharieAdmin && (
            <Badge
              severity="info"
              small
            >
              Admin
            </Badge>
          )}
          {lockout.is_locked && (
            <Badge
              severity="error"
              small
            >
              Bloqué
            </Badge>
          )}
          {user.roles.includes(UserRoles.CHASSEUR) && (
            <Badge
              severity={user.est_forme_a_l_examen_initial ? 'success' : 'warning'}
              small
            >
              {user.est_forme_a_l_examen_initial ? 'Formé EI' : 'Non formé EI'}
            </Badge>
          )}
        </div>

        {/* Ligne 3 : méta */}
        <p className="mt-2 mb-0 text-xs text-gray-500">
          {user.telephone && <>{user.telephone} · </>}
          Créé le {dayjs(user.created_at).format('DD/MM/YYYY')}
          {user.last_login_at && <> · Dernière connexion {dayjs(user.last_login_at).format('DD/MM/YYYY')}</>}
          {user.onboarded_at && <> · Onboardé le {dayjs(user.onboarded_at).format('DD/MM/YYYY')}</>}
        </p>
      </header>
      {!has_password && (
        <div className="mt-4 rounded-lg border border-blue-300 bg-blue-50 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="m-0 text-base font-bold">Pas encore de mot de passe</h2>
              <p className="mt-1 mb-0 text-sm">
                Transmettez-lui le lien d'invitation pour qu'il choisisse son mot de passe. Le lien est
                valable 7 jours.
              </p>
              {invitationLink && <p className="mt-1 mb-0 text-xs break-all select-all">{invitationLink}</p>}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button
                type="button"
                priority="secondary"
                size="small"
                iconId="fr-icon-clipboard-line"
                onClick={handleCopyInvitationLink}
              >
                Copier le lien d'invitation
              </Button>
            </div>
          </div>
        </div>
      )}
      {(lockout.is_locked || lockout.recent_failures > 0) && (
        <div
          className={`mt-4 rounded-lg border p-4 ${
            lockout.is_locked ? 'border-red-300 bg-red-50' : 'border-orange-300 bg-orange-50'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="m-0 text-base font-bold">
                {lockout.is_locked ? 'Connexion bloquée' : 'Tentatives de connexion échouées'}
              </h2>
              <p className="mt-1 mb-0 text-sm">
                {lockout.is_locked ? (
                  <>
                    Cet utilisateur est bloqué suite à 5 tentatives échouées en moins de 15 minutes.
                    {lockout.lockout_expires_at && (
                      <>
                        {' '}
                        Le blocage expire le {dayjs(lockout.lockout_expires_at).format('DD/MM/YYYY à HH:mm')}.
                      </>
                    )}
                    {lockout.last_failure_at && (
                      <>
                        {' '}
                        Dernière tentative le {dayjs(lockout.last_failure_at).format('DD/MM/YYYY à HH:mm')}.
                      </>
                    )}
                  </>
                ) : (
                  <>
                    {lockout.recent_failures} tentative(s) échouée(s) récente(s).
                    {lockout.last_failure_at && (
                      <>
                        {' '}
                        Dernière tentative le {dayjs(lockout.last_failure_at).format('DD/MM/YYYY à HH:mm')}.
                      </>
                    )}
                  </>
                )}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {lockout.is_locked && (
                <Button
                  type="button"
                  priority="primary"
                  size="small"
                  iconId="fr-icon-lock-unlock-line"
                  onClick={handleUnblock}
                >
                  Débloquer
                </Button>
              )}
              <Button
                type="button"
                priority="secondary"
                size="small"
                iconId="fr-icon-mail-line"
                disabled={sendingResetPassword}
                onClick={handleSendResetPassword}
              >
                {sendingResetPassword
                  ? 'Envoi en cours…'
                  : 'Envoyer un lien de réinitialisation du mot de passe'}
              </Button>
            </div>
          </div>
        </div>
      )}
      <Tabs
        selectedTabId={selectedTabId}
        tabs={tabs}
        onTabChange={setSelectedTabId}
        className="mt-4"
      >
        {selectedTabId === 'Identité' && (
          <div className="flex flex-col gap-4">
            {/* Rôle & accès — enregistrement direct au changement */}
            <Checkbox
              className="m-0"
              options={[
                {
                  label: 'Administrateur Zacharie',
                  nativeInputProps: {
                    checked: user.isZacharieAdmin,
                    onChange: handleToggleAdmin,
                  },
                },
                {
                  label: 'Exclure des statistiques',
                  hintText:
                    "Compte de test ou de démo : les fiches où il apparaît sont exclues des vues Metabase. N'a aucun effet dans l'application.",
                  nativeInputProps: {
                    checked: user.exclude_from_stats,
                    onChange: handleToggleExcludeFromStats,
                  },
                },
              ]}
            />
            <Section title="Rôle">
              <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
                <Select
                  label="Rôle"
                  className="m-0 min-w-72"
                  nativeSelectProps={{
                    value: user.roles[0] ?? '',
                    onChange: (e) => handleChangeRole(e.target.value as UserRoles),
                  }}
                >
                  {ROLE_OPTIONS.map((option) => (
                    <option
                      key={option.value}
                      value={option.value}
                    >
                      {option.label}
                    </option>
                  ))}
                </Select>
                {user.roles.includes(UserRoles.ETG) && (
                  <Select
                    label="Fonction ETG"
                    className="m-0 min-w-72"
                    nativeSelectProps={{
                      value: user.etg_role,
                      onChange: (e) => {
                        API.post({
                          path: `admin/user/${params.userId}`,
                          body: { etg_role: e.target.value },
                        }).then((res) => {
                          if (!res.ok) {
                            return toast.error('Une erreur est survenue lors de la mise à jour');
                          }
                          loadData(params.userId!).then((res) => {
                            if (res.ok && res.data) {
                              setUserResponseData(res.data as State);
                            }
                          });
                          toast.success('Fonction ETG mise à jour');
                        });
                      },
                    }}
                  >
                    <option value={UserEtgRoles.TRANSPORT}>Transport</option>
                    <option value={UserEtgRoles.RECEPTION}>Réception et gestion</option>
                  </Select>
                )}
              </div>
            </Section>

            {/* Coordonnées + examen initial — enregistrement par le bouton */}
            <form
              id="user_data_form"
              method="POST"
              ref={idFormRef}
              onBlur={handleUserFormBlur(idFormRef)}
              onSubmit={(event) => event.preventDefault()}
              className="flex flex-col gap-4"
            >
              <input
                type="hidden"
                name={Prisma.UserScalarFieldEnum.prefilled}
                value="true"
              />
              <Section title="Coordonnées">
                <div className="grid grid-cols-1 gap-x-4 md:grid-cols-2">
                  <Input
                    label="Nom"
                    nativeInputProps={{
                      id: Prisma.UserScalarFieldEnum.nom_de_famille,
                      name: Prisma.UserScalarFieldEnum.nom_de_famille,
                      autoComplete: 'off',
                      defaultValue: user.nom_de_famille ?? '',
                    }}
                  />
                  <Input
                    label="Prénom"
                    nativeInputProps={{
                      id: Prisma.UserScalarFieldEnum.prenom,
                      name: Prisma.UserScalarFieldEnum.prenom,
                      autoComplete: 'off',
                      defaultValue: user.prenom ?? '',
                    }}
                  />
                  <Input
                    label="Email"
                    nativeInputProps={{
                      id: Prisma.UserScalarFieldEnum.email,
                      name: Prisma.UserScalarFieldEnum.email,
                      autoComplete: 'off',
                      defaultValue: user.email ?? '',
                    }}
                  />
                  <Input
                    label="Téléphone"
                    hintText="Format attendu : 01 22 33 44 55"
                    nativeInputProps={{
                      id: Prisma.UserScalarFieldEnum.telephone,
                      name: Prisma.UserScalarFieldEnum.telephone,
                      autoComplete: 'off',
                      defaultValue: user.telephone ?? '',
                    }}
                  />
                  <Input
                    label="Adresse"
                    hintText="Indication : numéro et voie"
                    nativeInputProps={{
                      id: Prisma.UserScalarFieldEnum.addresse_ligne_1,
                      name: Prisma.UserScalarFieldEnum.addresse_ligne_1,
                      autoComplete: 'off',
                      defaultValue: user.addresse_ligne_1 ?? '',
                    }}
                  />
                  <Input
                    label="Complément d'adresse (optionnel)"
                    hintText="Indication : bâtiment, immeuble, escalier et numéro d'appartement"
                    nativeInputProps={{
                      id: Prisma.UserScalarFieldEnum.addresse_ligne_2,
                      name: Prisma.UserScalarFieldEnum.addresse_ligne_2,
                      autoComplete: 'off',
                      defaultValue: user.addresse_ligne_2 ?? '',
                    }}
                  />
                  <div className="md:col-span-2">
                    <InputCodePostalEtVille
                      defaultCodePostal={user.code_postal ?? ''}
                      defaultVille={user.ville ?? ''}
                    />
                  </div>
                </div>
              </Section>
              {user.roles.includes(UserRoles.CHASSEUR) && (
                <Section title="Examen initial">
                  <Checkbox
                    className="mb-2!"
                    options={[
                      {
                        label: "Formé à l'examen initial",
                        nativeInputProps: {
                          checked: !!user.est_forme_a_l_examen_initial,
                          onChange: handleToggleFormeExamenInitial,
                        },
                      },
                    ]}
                  />
                  <NumeroCfeiInput
                    key={user.id}
                    defaultValue={user.numero_cfei ?? ''}
                    disabled={!user.est_forme_a_l_examen_initial}
                  />
                  {!user.est_forme_a_l_examen_initial ? null : user.numero_cfei ? (
                    officialCfei ? (
                      <Alert
                        severity="success"
                        small
                        className="mb-0"
                        description={`CFEI trouvé dans la liste officielle : ${officialCfei.nom ?? ''} ${officialCfei.prenom ?? ''}${officialCfei.departement ? ` — Département ${officialCfei.departement}` : ''}`}
                      />
                    ) : (
                      <Alert
                        severity="error"
                        small
                        className="mb-0"
                        description="CFEI non trouvé dans la liste officielle"
                      />
                    )
                  ) : (
                    <Alert
                      severity="warning"
                      small
                      className="mb-0"
                      description="Numéro CFEI non renseigné"
                    />
                  )}
                </Section>
              )}
              <div className="fixed bottom-16 left-0 z-50 flex w-full flex-col bg-white p-6 pb-2 shadow-2xl md:relative md:bottom-0 md:w-auto md:items-start md:shadow-none">
                <ButtonsGroup
                  buttons={[
                    {
                      children: 'Enregistrer',
                      type: 'submit',
                      nativeButtonProps: {
                        form: 'user_data_form',
                      },
                    },
                  ]}
                />
              </div>
            </form>
          </div>
        )}
        {selectedTabId === 'Peut traiter des fiches au nom de' && (
          <PeutEnvoyerDesFichesAOuTraiterAuNomDe
            relationType={EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY}
            userResponseData={userResponseData}
            setUserResponseData={setUserResponseData}
          />
        )}
        {selectedTabId === 'Fédération' && (
          <PeutEnvoyerDesFichesAOuTraiterAuNomDe
            relationType={EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY}
            userResponseData={userResponseData}
            setUserResponseData={setUserResponseData}
            forFederation
          />
        )}
        {selectedTabId === 'CCGs' && (
          <PeutEnvoyerDesFichesAOuTraiterAuNomDe
            relationType={EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY}
            userResponseData={userResponseData}
            setUserResponseData={setUserResponseData}
            forCCG
          />
        )}
        {selectedTabId === 'Peut envoyer des fiches à' && (
          <PeutEnvoyerDesFichesAOuTraiterAuNomDe
            relationType={EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY}
            userResponseData={userResponseData}
            setUserResponseData={setUserResponseData}
          />
        )}
        {selectedTabId === 'Fiches' && <UserFeis userId={user.id} />}
        {selectedTabId === 'Carcasses' && <UserCarcasses userId={user.id} />}
        {selectedTabId === 'Notifications' && <UserNotificationsLogs userId={user.id} />}
        {selectedTabId === 'Historique' && (
          <AdminHistoryTimeline
            type="user"
            id={user.id}
          />
        )}
        <div className="mt-6 mb-16 ml-6">
          <a
            className="fr-link fr-icon-arrow-up-fill fr-link--icon-left"
            href="#top"
          >
            Haut de page
          </a>
        </div>
      </Tabs>
    </>
  );
}

function formatDate(d: Date | string | null): string {
  if (!d) return '—';
  return dayjs(d).format('DD/MM/YYYY HH:mm');
}

function formatDateOnly(d: Date | string | null): string {
  if (!d) return '—';
  return dayjs(d).format('DD/MM/YYYY');
}

type UserFeiRow = AdminUserFeisResponse['data']['feis'][number];

function UserFeis({ userId }: { userId: string }) {
  const [rows, setRows] = useState<UserFeiRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    API.get({ path: `admin/user/${userId}/feis` })
      .then((res) => res as AdminUserFeisResponse)
      .then((res) => {
        if (res.ok) {
          setRows(res.data.feis);
          setTotal(res.data.total);
        }
      })
      .finally(() => setLoading(false));
  }, [userId]);

  if (loading && rows.length === 0) {
    return <Chargement />;
  }

  return (
    <div className="py-4">
      <h3 className="mb-4 text-lg font-bold">Fiches ({total})</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-gray-500">Aucune fiche pour cet utilisateur.</p>
      ) : (
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b bg-gray-100 text-left">
              <th className="p-1">numéro</th>
              <th className="p-1">date mise à mort</th>
              <th className="p-1">commune</th>
              <th className="p-1">examinateur</th>
              <th className="p-1">premier détenteur</th>
              <th className="p-1">nb carcasses</th>
              {/* <th className="p-1">SVI</th> */}
              <th className="p-1">created_at</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.numero}
                className="border-b hover:bg-blue-50"
              >
                <td className="p-1">
                  <Link
                    to={`/app/admin/fei/${encodeURIComponent(row.numero)}`}
                    className="text-blue-600 underline"
                  >
                    {row.numero}
                  </Link>
                </td>
                <td className="p-1">{formatDateOnly(row.date_mise_a_mort)}</td>
                <td className="p-1">{row.commune_mise_a_mort ?? '—'}</td>
                <td
                  className="max-w-[160px] truncate p-1"
                  title={row.FeiExaminateurInitialUser?.email ?? ''}
                >
                  {row.FeiExaminateurInitialUser?.email ?? '—'}
                </td>
                <td
                  className="max-w-[160px] truncate p-1"
                  title={
                    row.FeiPremierDetenteurEntity?.nom_d_usage ?? row.FeiPremierDetenteurUser?.email ?? ''
                  }
                >
                  {row.FeiPremierDetenteurEntity?.nom_d_usage ?? row.FeiPremierDetenteurUser?.email ?? '—'}
                </td>
                <td className="p-1">{row._count.Carcasses}</td>
                {/* <td
                  className="max-w-[160px] truncate p-1"
                  title={row.FeiSviEntity?.nom_d_usage ?? ''}
                >
                  {row.FeiSviEntity?.nom_d_usage ?? '—'}
                </td> */}
                <td className="p-1">{formatDate(row.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

type UserCarcasseRow = AdminCarcassesResponse['data']['carcasses'][number];

function UserCarcasses({ userId }: { userId: string }) {
  const [rows, setRows] = useState<UserCarcasseRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    API.get({ path: `admin/user/${userId}/carcasses` })
      .then((res) => res as AdminCarcassesResponse)
      .then((res) => {
        if (res.ok) {
          setRows(res.data.carcasses);
          setTotal(res.data.total);
        }
      })
      .finally(() => setLoading(false));
  }, [userId]);

  if (loading && rows.length === 0) {
    return <Chargement />;
  }

  return (
    <div className="py-4">
      <h3 className="mb-4 text-lg font-bold">Carcasses ({total})</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-gray-500">Aucune carcasse pour cet utilisateur.</p>
      ) : (
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b bg-gray-100 text-left">
              <th className="p-1">marquage</th>
              <th className="p-1">espèce</th>
              <th className="p-1">type</th>
              <th className="p-1">fei_numero</th>
              <th className="p-1">nb intermédiaires</th>
              <th className="p-1">created_at</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.zacharie_carcasse_id}
                className="border-b hover:bg-blue-50"
              >
                <td className="p-1">
                  <Link
                    to={`/app/admin/carcasse/${encodeURIComponent(row.zacharie_carcasse_id)}`}
                    className="text-blue-600 underline"
                  >
                    {row.numero_bracelet}
                  </Link>
                </td>
                <td className="p-1">{row.espece}</td>
                <td className="p-1">{row.type}</td>
                <td
                  className="max-w-[120px] truncate p-1"
                  title={row.fei_numero}
                >
                  {row.fei_numero}
                </td>
                <td className="p-1">{row._count.CarcasseIntermediaire}</td>
                <td className="p-1">{formatDate(row.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

type UserNotificationRow = AdminUserNotificationsResponse['data']['notifications'][number];

function UserNotificationsLogs({ userId }: { userId: string }) {
  const [rows, setRows] = useState<UserNotificationRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    API.get({ path: `admin/user/${userId}/notifications` })
      .then((res) => res as AdminUserNotificationsResponse)
      .then((res) => {
        if (res.ok) {
          setRows(res.data.notifications);
          setTotal(res.data.total);
        }
      })
      .finally(() => setLoading(false));
  }, [userId]);

  if (loading && rows.length === 0) {
    return <Chargement />;
  }

  return (
    <div className="py-4">
      <h3 className="mb-4 text-lg font-bold">Notifications ({total})</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-gray-500">Aucune notification envoyée à cet utilisateur.</p>
      ) : (
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b bg-gray-100 text-left">
              <th className="p-1">date</th>
              <th className="p-1">canal</th>
              <th className="p-1">titre</th>
              <th className="p-1">message</th>
              <th className="p-1">destinataire</th>
              <th className="p-1">action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.id}
                className="border-b hover:bg-blue-50"
              >
                <td className="p-1 whitespace-nowrap">{formatDate(row.created_at)}</td>
                <td className="p-1">
                  <Badge
                    small
                    noIcon
                    severity={row.type === UserNotifications.EMAIL ? 'info' : 'new'}
                  >
                    {row.type}
                  </Badge>
                </td>
                <td
                  className="max-w-[220px] truncate p-1"
                  title={row.title ?? ''}
                >
                  {row.title || '—'}
                </td>
                <td
                  className="max-w-[320px] truncate p-1"
                  title={row.body ?? ''}
                >
                  {row.body || '—'}
                </td>
                <td
                  className="max-w-[180px] truncate p-1"
                  title={row.email ?? row.web_push_token ?? ''}
                >
                  {row.email ?? (row.web_push_token ? 'push token' : '—')}
                </td>
                <td
                  className="max-w-[220px] truncate p-1"
                  title={row.action}
                >
                  {row.action}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

interface PeutEnvoyerDesFichesAOuTraiterAuNomDeProps {
  relationType: EntityRelationType;
  userResponseData: State;
  setUserResponseData: (data: State) => void;
  forCCG?: boolean;
  forFederation?: boolean;
}

function PeutEnvoyerDesFichesAOuTraiterAuNomDe({
  relationType,
  userResponseData,
  setUserResponseData,
  forCCG,
  forFederation = false,
}: PeutEnvoyerDesFichesAOuTraiterAuNomDeProps) {
  const { user, userEntitiesRelations, allEntities } = userResponseData;

  const shouldHaveAssociatedSvi = useMemo(() => {
    if (!user.roles.includes(UserRoles.ETG)) return false;
    if (relationType !== EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY) return false;
    return true;
  }, [user.roles, relationType]);

  const associatedSvi = useMemo(() => {
    if (!shouldHaveAssociatedSvi) return null;
    const etgId = userEntitiesRelations.find((entity) => {
      return (
        entity.type === EntityTypes.ETG &&
        entity.EntityRelationsWithUsers.some(
          (r) => r.relation === EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY
        )
      );
    })?.id;
    if (!etgId) return null;
    const sviId = allEntities.find((entity) => entity.id === etgId)?.etg_linked_to_svi_id;
    if (!sviId) return null;
    const svi = allEntities.find((entity) => entity.id === sviId);
    if (!svi) return null;
    return {
      ...svi,
      type: EntityTypes.SVI,
      relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
    };
  }, [allEntities, userEntitiesRelations, shouldHaveAssociatedSvi]);

  const potentialEntities = useMemo(() => {
    const userEntityIds: Record<Entity['id'], boolean> = {};
    for (const userEntityRelation of userEntitiesRelations) {
      if (userEntityRelation.EntityRelationsWithUsers.some((r) => r.relation === relationType)) {
        userEntityIds[userEntityRelation.id] = forCCG
          ? userEntityRelation.type === EntityTypes.CCG
          : userEntityRelation.type !== EntityTypes.CCG;
      }
    }
    const entities = [];
    // un utilisateur n'est membre que d'une seule fédération
    const hasFederation = userEntitiesRelations.some((entity) => FEDERATION_TYPES.includes(entity.type));
    for (const entity of allEntities) {
      if (FEDERATION_TYPES.includes(entity.type) !== forFederation) continue;
      if (forFederation) {
        if (!hasFederation && !userEntityIds[entity.id]) entities.push(entity);
        continue;
      }
      if (entity.type === EntityTypes.SVI) {
        if (relationType === EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY) {
          // cette relation est définie dans l'ETG:
          // si un user a un rôle ETG, alors il peut envoyer une fiche
          // au SVI auquel est rattaché l'ETG via etg_linked_to_svi_id
          // donc on ne doit pas afficher cette relation dans la liste des entités potentielles
          // en revanche elle doit être affichée dans la liste des entités, et disabled
          continue;
        }
      }
      if (userEntityIds[entity.id]) continue;
      if (forCCG && entity.type !== EntityTypes.CCG) {
        continue;
      }
      if (!forCCG && entity.type === EntityTypes.CCG) {
        continue;
      }
      if (relationType === EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY) {
        if (user.roles.includes(UserRoles.CHASSEUR)) {
          if (
            entity.type === EntityTypes.ETG ||
            entity.type === EntityTypes.COLLECTEUR_PRO ||
            entity.type === EntityTypes.CCG
          ) {
            entities.push(entity);
          }
        } else if (user.roles.includes(UserRoles.ETG)) {
          if (entity.type === EntityTypes.SVI) {
            entities.push(entity);
          }
        } else if (user.roles.includes(UserRoles.FEDERATION)) {
          if (entity.type === EntityTypes.CCG) {
            entities.push(entity);
          }
        }
      } else if (relationType === EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY) {
        if (user.roles.includes(UserRoles.CHASSEUR)) {
          if (entity.type === EntityTypes.PREMIER_DETENTEUR) {
            entities.push(entity);
          }
        } else if (user.roles.includes(UserRoles.ETG)) {
          if (entity.type === EntityTypes.ETG) {
            entities.push(entity);
          }
        } else if (user.roles.includes(UserRoles.COLLECTEUR_PRO)) {
          if (entity.type === EntityTypes.COLLECTEUR_PRO) {
            entities.push(entity);
          }
        } else if (user.roles.includes(UserRoles.SVI)) {
          if (entity.type === EntityTypes.SVI) {
            entities.push(entity);
          }
        }
      }
    }
    return entities;
  }, [allEntities, userEntitiesRelations, forCCG, forFederation, relationType, user.roles]);

  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);

  // Texte de recherche fabriqué une fois par entité, pas à chaque frappe.
  const searchableTextByEntityId = useMemo(() => {
    const map = new Map<string, string>();
    potentialEntities.forEach((entity) => {
      map.set(
        entity.id,
        [
          entity.nom_d_usage,
          entity.raison_sociale,
          entity.numero_ddecpp,
          entity.siret,
          entity.code_postal,
          entity.ville,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
      );
    });
    return map;
  }, [potentialEntities]);

  const shownEntities = useMemo(() => {
    const query = deferredSearchQuery.trim().toLowerCase();
    const matching = query
      ? potentialEntities.filter((entity) => searchableTextByEntityId.get(entity.id)?.includes(query))
      : potentialEntities;
    // CCG : plusieurs milliers, on n'affiche que ceux qui correspondent à la recherche
    if (forCCG) return query.length < 2 ? [] : matching.slice(0, 20);
    return matching;
  }, [forCCG, deferredSearchQuery, potentialEntities, searchableTextByEntityId]);

  const addEntity = (entityId: string) => {
    API.post({
      path: 'admin/user-entity',
      body: {
        [Prisma.EntityAndUserRelationsScalarFieldEnum.owner_id]: user.id,
        relation: relationType,
        [Prisma.EntityAndUserRelationsScalarFieldEnum.entity_id]: entityId,
        // ajout par un admin Zacharie : validé d'office (le premier devient admin de l'entité)
        ...(relationType === EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY
          ? { [Prisma.EntityAndUserRelationsScalarFieldEnum.status]: EntityRelationStatus.MEMBER }
          : {}),
      },
    }).then(() => {
      loadData(user.id).then((response) => {
        if (response.data) setUserResponseData(response.data!);
      });
    });
  };

  return (
    <>
      {shouldHaveAssociatedSvi && (
        <Highlight
          className="m-0 mb-8"
          classes={{
            root: 'fr-highlight--green-emeraude',
          }}
        >
          {associatedSvi
            ? "Un utilisateur associé à un SVI ne peut pas envoyer de fiche à un autre SVI que celui auquel est rattaché l'ETG. Conernant l'envoi à d'autres types d'entités (ETG, Collecteur Pro), à l'avenir il pourra le faire."
            : "Veuillez associer un SVI à l'ETG, il sera automatiquement ajouté à la liste des entités auxquelles l'utilisateur peut envoyer des fiches"}
        </Highlight>
      )}
      {associatedSvi && (
        <RelationEntityUser
          key={associatedSvi.id}
          relationType={EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY}
          entity={associatedSvi as unknown as EntityWithUserRelations}
          user={user}
          displayEntity
        />
      )}
      {userEntitiesRelations
        .filter((entity) => {
          if (!entity) return false;
          // if (!entity.EntityRelationsWithUsers.some((r) => r.relation === relation)) return false;
          if (forCCG && entity.type !== EntityTypes.CCG) return false;
          if (!forCCG && entity.type === EntityTypes.CCG) return false;
          // les fédérations ont leur propre onglet
          if (FEDERATION_TYPES.includes(entity.type) !== forFederation) return false;
          return true;
        })
        .map((entity) => {
          if (!entity) return null;
          if (!entity?.EntityRelationsWithUsers) return null;
          const relation = entity.EntityRelationsWithUsers.find(
            (relation) => relation.owner_id === user.id && relation.relation === relationType
          );
          if (!relation) return null;
          const isSviLinkedToEtg = associatedSvi?.id === entity.id;

          try {
            return (
              <RelationEntityUser
                key={entity.id}
                relationType={relationType}
                entity={entity}
                user={user}
                displayEntity
                entityLink={`/app/admin/entity/${entity.id}`}
                canApproveRelation={
                  relationType === EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY || forCCG
                }
                canDelete={!isSviLinkedToEtg}
                userEntityPath="admin/user-entity"
                onChange={() => {
                  loadData(user.id).then((response) => {
                    if (response.data) setUserResponseData(response.data!);
                  });
                }}
              />
            );
          } catch (error) {
            console.error(error);
            return null;
          }
        })}
      {relationType === EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY &&
        user.roles.includes(UserRoles.COLLECTEUR_PRO) && (
          <Highlight
            className="m-0 mt-8"
            // classes={{
            //   root: 'fr-highlight--green-emeraude',
            // }}
          >
            Un collecteur indépendant ne peut pas gérer de fiches pour un ETG. <br />
            Si un ETG a un besoin de transport, c'est dans le profil de l'utilisateur que ça se gère : cet
            utilisateur n'a que le rôle ETG mais peut cocher la case "Gérer le transport dans l'ETG"
          </Highlight>
        )}
      {!!potentialEntities.length && (
        <div className="p-4 md:p-8 md:pb-0">
          <div className="relative mb-4">
            <span
              className="fr-icon--sm fr-icon-search-line absolute top-1/2 left-3 -translate-y-1/2 text-gray-400"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Rechercher (nom, SIRET, DDECPP, ville)"
              placeholder={
                forCCG
                  ? 'Rechercher un CCG (nom, numéro, SIRET, ville), 2 caractères minimum'
                  : 'Rechercher (nom, SIRET, DDECPP, ville)'
              }
              autoComplete="off"
              data-1p-ignore
              data-lpignore="true"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded border border-gray-300 py-2 pr-3 pl-10 text-sm transition-colors outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
            />
          </div>
          {shownEntities.length === 0 && (!forCCG || deferredSearchQuery.trim().length >= 2) && (
            <p className="text-sm text-gray-500">Aucune entité ne correspond à la recherche.</p>
          )}
          <ul
            aria-label="Entités à ajouter"
            className="m-0 list-none divide-y divide-gray-200 p-0"
          >
            {shownEntities.map((entity) => (
              <li
                key={entity.id}
                className="p-0"
              >
                <form
                  className="flex items-center gap-3 py-2"
                  method="POST"
                  onSubmit={(event) => {
                    event.preventDefault();
                    addEntity(entity.id);
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/app/admin/entity/${entity.id}`}
                      className="font-medium"
                    >
                      {entity.nom_d_usage || entity.raison_sociale || entity.id}
                    </Link>
                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-gray-500">
                      <span>{entity.type}</span>
                      {(entity.siret || entity.numero_ddecpp) && (
                        <span>· {[entity.siret, entity.numero_ddecpp].filter(Boolean).join(' ')}</span>
                      )}
                      {(entity.code_postal || entity.ville) && (
                        <span>· {[entity.code_postal, entity.ville].filter(Boolean).join(' ')}</span>
                      )}
                    </div>
                  </div>
                  <Button
                    type="submit"
                    size="small"
                  >
                    Ajouter
                  </Button>
                </form>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
