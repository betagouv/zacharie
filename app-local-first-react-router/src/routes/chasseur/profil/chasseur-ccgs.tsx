import { useState, useCallback, useEffect, useRef } from 'react';

import { Button } from '@codegouvfr/react-dsfr/Button';
import { Input } from '@app/components/Input';
import { EntityTypes, EntityRelationType, EntityRelationStatus, Prisma, Entity, User } from '@prisma/client';
import type { EntityForFiche, EntityWithUserRelations } from '@api/src/types/entity';
import { createModal } from '@app/components/Modal';
import { useIsModalOpen } from '@codegouvfr/react-dsfr/Modal/useIsModalOpen';
import RelationEntityUsersList from '@app/components/RelationEntityUsersList';
import InputCodePostalEtVille from '@app/components/InputCodePostalEtVille';
import type { UserConnexionResponse } from '@api/src/types/responses';
import useUser from '@app/zustand/user';
import API from '@app/services/api';
import { RadioButtons } from '@codegouvfr/react-dsfr/RadioButtons';
import { Badge } from '@codegouvfr/react-dsfr/Badge';
import { Alert } from '@codegouvfr/react-dsfr/Alert';
import { useNavigate } from 'react-router';
import type { UserCCGsResponse, UserEntityResponse } from '@api/src/types/responses';

export default function MesCCGs({ editBasePath = '/app/chasseur/profil/ccgs' }: { editBasePath?: string }) {
  const [userCCGs, setUserCCGs] = useState<Array<EntityWithUserRelations>>([]);
  const user = useUser((state) => state.user)!;

  // Add this handler for CCG radio buttons
  const handleUserSubmit = useCallback(
    async (checked_has_ccg: boolean) => {
      const body: Record<string, string | null> = {};
      body.checked_has_ccg = checked_has_ccg ? 'true' : 'false';
      const response = await API.post({
        path: `/user/${user.id}`,
        body,
      }).then((data) => data as UserConnexionResponse);
      if (response.ok && response.data?.user?.id) {
        useUser.setState({ user: response.data.user });
      }
    },
    [user.id]
  );

  function refreshUserCCGs() {
    API.get({ path: 'user/my-ccgs' })
      .then((res) => res as UserCCGsResponse)
      .then((res) => {
        if (res.ok && res.data) {
          setUserCCGs(res.data.userCCGs);
        }
      });
  }

  useEffect(() => {
    window.scrollTo(0, 0);
    refreshUserCCGs();
  }, []);

  // aucune option n'est cochée tant que l'utilisateur n'a pas répondu
  // `checked_has_ccg` renseigné sans CCG enregistré = l'utilisateur a répondu "Non"
  const [ccgAnswer, setCCGAnswer] = useState<'oui' | 'non' | null>(user.checked_has_ccg ? 'non' : null);
  const [newCCGExpanded, setNewCCGExpanded] = useState(false);
  const [registerOneMoreCCG, setRegisterOneMoreCCG] = useState(false);
  const handleNewCCGSubmit = useCallback(async (event: React.FocusEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const body: Partial<Entity> = Object.fromEntries(formData.entries());
    const response = await API.post({
      path: 'entite/ccg',
      body,
    }).then((response) => response as UserConnexionResponse);
    if (response.ok) {
      refreshUserCCGs();
      setNewCCGExpanded(false);
      setRegisterOneMoreCCG(false);
      document.getElementById('onboarding-etape-2-ccgs-data')?.scrollIntoView({ behavior: 'smooth' });
    }
  }, []);

  const navigate = useNavigate();
  const hasPreregisteredCCG = userCCGs.some((ccg) => ccg.ccg_status === 'Pré-enregistré dans Zacharie');

  return (
    <div
      className="mb-6 bg-white md:shadow-sm"
      id="onboarding-etape-2-ccgs-data"
    >
      <div className="p-4 md:p-8">
        <h3 className="inline-flex items-center text-lg font-semibold text-gray-900">
          <span>Chambres froides (Centres de Collecte du Gibier sauvage)</span>
        </h3>
        {hasPreregisteredCCG && (
          <p className="mb-4 text-sm text-gray-600">
            Une chambre froide en cours de déclaration peut apparaître à déclarer. Dans ce cas, ignorer le
            message.
          </p>
        )}
        {!userCCGs.length && (
          <RadioButtons
            legend="Utilisez-vous une ou plusieurs chambres froides pour entreposer votre gibier avant son transport ?"
            hintText="Une chambre froide est aussi appelée Centre de Collecte du Gibier sauvage (CCG)."
            orientation="vertical"
            options={[
              {
                nativeInputProps: {
                  required: true,
                  checked: ccgAnswer === 'oui' && !newCCGExpanded,
                  name: Prisma.UserScalarFieldEnum.checked_has_ccg,
                  onClick: () => {
                    handleUserSubmit(true);
                    setNewCCGExpanded(false);
                    setRegisterOneMoreCCG(true);
                    setCCGAnswer('oui');
                  },
                },
                label: 'Oui et la chambre froide a un numéro d’identification',
              },
              {
                nativeInputProps: {
                  required: true,
                  checked: ccgAnswer === 'oui' && newCCGExpanded,
                  name: Prisma.UserScalarFieldEnum.checked_has_ccg,
                  onClick: () => {
                    handleUserSubmit(true);
                    setNewCCGExpanded(true);
                    setRegisterOneMoreCCG(true);
                    setCCGAnswer('oui');
                  },
                },
                label: 'Oui mais la chambre froide n’a pas de numéro d’identification',
              },
              {
                nativeInputProps: {
                  required: true,
                  checked: ccgAnswer === 'non',
                  name: 'not_checked_has_ccg',
                  onClick: () => {
                    // on enregistre que l'utilisateur a répondu, même s'il n'a pas de chambre froide
                    handleUserSubmit(true);
                    setNewCCGExpanded(false);
                    setRegisterOneMoreCCG(false);
                    setCCGAnswer('non');
                  },
                },
                label: 'Non, pas d’utilisation de chambre froide',
              },
            ]}
          />
        )}

        {/* Only show CCG list and add buttons if user has CCGs or checked_has_ccg is true */}
        {(userCCGs.length > 0 || user.checked_has_ccg) && (
          <>
            {userCCGs.map((entity) => {
              const isPreregistered = entity.ccg_status === 'Pré-enregistré dans Zacharie';
              // seul l'admin du CCG, nommé par l'équipe Zacharie, peut le modifier
              const isAdmin = entity.EntityRelationsWithUsers.some(
                (relation) => relation.owner_id === user.id && relation.status === EntityRelationStatus.ADMIN
              );
              return (
                <div
                  key={entity.id}
                  className="fr-text-default--grey fr-background-contrast--grey mb-4 rounded p-4"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      {isPreregistered ? (
                        <Badge
                          severity="warning"
                          small
                        >
                          À DÉCLARER
                        </Badge>
                      ) : (
                        <Badge
                          severity="success"
                          small
                        >
                          DÉCLARÉ
                        </Badge>
                      )}
                      {entity.numero_ddecpp && (
                        <p className="mt-2 text-sm font-bold">{entity.numero_ddecpp}</p>
                      )}
                      <p className="mt-1 text-sm">{entity.nom_d_usage}</p>
                      <p className="text-sm">
                        {entity.code_postal} {entity.ville}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <CcgUsersButton
                        entity={entity}
                        user={user}
                        onChange={refreshUserCCGs}
                      />
                      {isPreregistered && (
                        <a
                          href="https://scribehow.com/shared/Declarer_un_centre_de_collecte_de_gibier_CCG__f9XrNsQYQx68Mk-WDBJr0w"
                          target="_blank"
                          rel="noreferrer noopener"
                          className="text-action-high-blue-france-light text-sm"
                        >
                          Démarrer la déclaration
                        </a>
                      )}
                      {isPreregistered && isAdmin && (
                        <Button
                          type="button"
                          priority="tertiary no outline"
                          size="small"
                          iconId="fr-icon-pencil-line"
                          title="Éditer"
                          nativeButtonProps={{
                            onClick: () => navigate(`${editBasePath}/${entity.id}`),
                          }}
                        />
                      )}
                      <Button
                        type="button"
                        priority="tertiary no outline"
                        size="small"
                        iconId="fr-icon-delete-bin-line"
                        title="Supprimer"
                        nativeButtonProps={{
                          onClick: () => {
                            if (
                              !window.confirm('Êtes-vous sûr de vouloir supprimer cette chambre froide ?')
                            ) {
                              return;
                            }
                            API.delete({
                              path: '/user-entity',
                              body: {
                                [Prisma.EntityAndUserRelationsScalarFieldEnum.owner_id]: user.id,
                                [Prisma.EntityAndUserRelationsScalarFieldEnum.entity_id]: entity.id,
                                relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
                              },
                            }).then((res) => {
                              if (res.ok) {
                                const nextCCGs = userCCGs.filter((ccg) => ccg.id !== entity.id);
                                if (nextCCGs.length === 0) {
                                  handleUserSubmit(false);
                                  setNewCCGExpanded(false);
                                  setRegisterOneMoreCCG(false);
                                }
                                setUserCCGs(nextCCGs);
                              }
                            });
                          },
                        }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
            <div className="mt-8">
              {!registerOneMoreCCG && userCCGs?.length > 0 && (
                <Button
                  type="button"
                  priority="primary"
                  className="mt-4"
                  nativeButtonProps={{
                    onClick: () => setRegisterOneMoreCCG(true),
                  }}
                >
                  Ajouter une chambre froide
                </Button>
              )}
              {!!registerOneMoreCCG && userCCGs?.length > 0 && (
                <RadioButtons
                  legend=""
                  hintText=""
                  orientation="vertical"
                  options={[
                    {
                      nativeInputProps: {
                        required: true,
                        checked: !!user.checked_has_ccg && !newCCGExpanded,
                        name: Prisma.UserScalarFieldEnum.checked_has_ccg,
                        onClick: () => {
                          setNewCCGExpanded(false);
                        },
                      },
                      label: 'Ma chambre froide a un numéro d’identification',
                    },
                    {
                      nativeInputProps: {
                        required: true,
                        checked: !!user.checked_has_ccg && newCCGExpanded,
                        name: Prisma.UserScalarFieldEnum.checked_has_ccg,
                        onClick: () => {
                          setNewCCGExpanded(true);
                        },
                      },
                      label: 'Ma chambre froide n’a pas de numéro d’identification',
                    },
                  ]}
                />
              )}
              {!newCCGExpanded && !!registerOneMoreCCG && (
                <InputCCG
                  key={userCCGs.length}
                  addCCG={() => {
                    refreshUserCCGs();
                    setRegisterOneMoreCCG(false);
                  }}
                />
              )}
              {!!newCCGExpanded && !!registerOneMoreCCG && (
                <div className="rounded-lg border border-gray-300 px-8 py-6">
                  <p className="font-semibold">Pré-enregistrer une nouvelle chambre froide (CCG)</p>
                  <p className="mb-5 text-sm text-gray-500">
                    * Les champs marqués d'un astérisque (*) sont obligatoires.
                  </p>
                  <form
                    id="association_data_form"
                    method="POST"
                    onSubmit={handleNewCCGSubmit}
                  >
                    <Input
                      label="Nom usuel *"
                      nativeInputProps={{
                        id: Prisma.EntityScalarFieldEnum.nom_d_usage,
                        name: Prisma.EntityScalarFieldEnum.nom_d_usage,
                        autoComplete: 'off',
                        required: true,
                        defaultValue: '',
                      }}
                    />
                    <Input
                      label="SIRET"
                      hintText="Si vous n'en n'avez pas, laissez vide."
                      nativeInputProps={{
                        id: Prisma.EntityScalarFieldEnum.siret,
                        name: Prisma.EntityScalarFieldEnum.siret,
                        autoComplete: 'off',
                        defaultValue: '',
                      }}
                    />
                    <Input
                      label="Numéro d'identification du CCG"
                      hintText="De la forme 03-CCG-123, ou encore 03.564.345. Remplissez-le si vous le connaissez."
                      nativeInputProps={{
                        id: Prisma.EntityScalarFieldEnum.numero_ddecpp,
                        name: Prisma.EntityScalarFieldEnum.numero_ddecpp,
                        autoComplete: 'off',
                        defaultValue: '',
                      }}
                    />
                    <Input
                      label="Adresse *"
                      hintText="Indication : numéro et voie"
                      nativeInputProps={{
                        id: Prisma.EntityScalarFieldEnum.address_ligne_1,
                        name: Prisma.EntityScalarFieldEnum.address_ligne_1,
                        autoComplete: 'off',
                        required: true,
                        defaultValue: '',
                      }}
                    />
                    <Input
                      label="Complément d'adresse (optionnel)"
                      hintText="Indication : bâtiment, immeuble, escalier et numéro d'appartement"
                      nativeInputProps={{
                        id: Prisma.EntityScalarFieldEnum.address_ligne_2,
                        name: Prisma.EntityScalarFieldEnum.address_ligne_2,
                        autoComplete: 'off',
                        defaultValue: '',
                      }}
                    />

                    <InputCodePostalEtVille required />
                    <Alert
                      severity="warning"
                      small
                      className="my-4"
                      description={
                        <>
                          Cette étape ne remplace pas l'enregistrement officiel du CCG : elle sert seulement à
                          le renseigner dans Zacharie. Pour être reconnu, le CCG doit être enregistré auprès
                          de la DDPP/DDETSPP de votre département. Pour déclarer votre CCG,{' '}
                          <a
                            href="https://scribehow.com/shared/Declarer_un_centre_de_collecte_de_gibier_CCG__f9XrNsQYQx68Mk-WDBJr0w"
                            target="_blank"
                            rel="noreferrer noopener"
                          >
                            consultez notre tutoriel.
                          </a>
                        </>
                      }
                    />
                    <Button
                      type="submit"
                      nativeButtonProps={{ form: 'association_data_form' }}
                    >
                      Enregistrer ma chambre froide (CCG)
                    </Button>
                  </form>
                  <Button
                    type="button"
                    priority="tertiary no outline"
                    className="mt-4"
                    nativeButtonProps={{
                      onClick: () => {
                        setNewCCGExpanded(false);
                        handleUserSubmit(false);
                        setRegisterOneMoreCCG(false);
                        setCCGAnswer(null);
                        setTimeout(() => {
                          document
                            .getElementById('onboarding-etape-2-ccgs-data')
                            ?.scrollIntoView({ behavior: 'smooth' });
                        }, 100);
                      },
                    }}
                  >
                    Annuler
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function InputCCG({ addCCG }: { addCCG: (ccg: EntityForFiche) => void }) {
  const user = useUser((state) => state.user)!;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  return (
    <form
      method="POST"
      className="w-full gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setIsSubmitting(true);
        const formData = new FormData(e.currentTarget);
        API.post({
          path: '/user-entity',
          body: {
            [Prisma.EntityAndUserRelationsScalarFieldEnum.owner_id]: user.id,
            relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
            [Prisma.EntityScalarFieldEnum.numero_ddecpp]: formData.get(
              Prisma.EntityScalarFieldEnum.numero_ddecpp
            ),
            [Prisma.EntityScalarFieldEnum.type]: EntityTypes.CCG,
          },
        })
          .then((res) => res as UserEntityResponse)
          .then((res) => {
            setIsSubmitting(false);
            if (res.ok && res.data.entity) {
              setError('');
              addCCG(res.data.entity);
            }
            if (res.error) {
              setError(res.error);
            }
          });
      }}
    >
      <Input
        label="Numéro d'identification"
        state={error ? 'error' : 'default'}
        stateRelatedMessage={error}
        nativeInputProps={{
          type: 'text',
          placeholder: 'Exemples : 03-CCG-123, ou encore 03.564.345',
          id: Prisma.EntityScalarFieldEnum.numero_ddecpp,
          required: true,
          name: Prisma.EntityScalarFieldEnum.numero_ddecpp,
        }}
      />
      <Button
        type="submit"
        disabled={isSubmitting}
      >
        {!isSubmitting ? 'Ajouter cette chambre froide' : 'Recherche en cours...'}
      </Button>
    </form>
  );
}

// comme pour les associations de chasse : seul le propriétaire (ADMIN) du CCG voit ses utilisateurs
function CcgUsersButton({
  entity,
  user,
  onChange,
}: {
  entity: EntityWithUserRelations;
  user: User;
  onChange: () => void;
}) {
  const modal = useRef(createModal({ id: `ccg-users-modal-${entity.id}`, isOpenedByDefault: false })).current;
  const isOpen = useIsModalOpen(modal);
  const isAdmin = entity.EntityRelationsWithUsers.some(
    (relation) => relation.owner_id === user.id && relation.status === EntityRelationStatus.ADMIN
  );
  if (!isAdmin) return null;
  return (
    <>
      <Button
        type="button"
        iconId="fr-icon-user-setting-fill"
        onClick={() => modal.open()}
        title="Voir les utilisateurs"
        priority="tertiary no outline"
        size="small"
      >
        Voir les utilisateurs
      </Button>
      <modal.Component
        size="large"
        title={`${entity.nom_d_usage} - Liste des utilisateurs`}
        buttons={[{ children: 'Fermer', onClick: () => modal.close() }]}
      >
        {isOpen && (
          <RelationEntityUsersList
            entity={entity}
            user={user}
            relationType={EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY}
            readOnly
            onChange={onChange}
          />
        )}
      </modal.Component>
    </>
  );
}
