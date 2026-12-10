import express from 'express';
import passport from 'passport';
import { catchErrors } from '~/middlewares/errors';
import validateUser from '~/middlewares/validateUser';
import type { RequestWithUser } from '~/types/request';
import type {
  EntitiesWorkingForResponse,
  EtgParametresResponse,
  EtgUserInteractedResponse,
  EtgUsersInteractedResponse,
  PartenairesResponse,
  UserEntityResponse,
} from '~/types/responses';
const router: express.Router = express.Router();
import prisma from '~/prisma';
import {
  EntityRelationStatus,
  EntityRelationType,
  EntityTypes,
  FeiOwnerRole,
  Prisma,
  User,
  UserRoles,
} from '@prisma/client';
import { userFeiSelect } from '~/types/user';
import {
  sortEntitiesByTypeAndId,
  sortEntitiesRelationsByTypeAndId,
} from '~/utils/sort-things-by-type-and-id.server';
import {
  createBrevoContact,
  linkBrevoCompanyToContact,
  sendEmail,
  updateOrCreateBrevoCompany,
} from '~/third-parties/brevo';
import {
  EntitiesById,
  entityAdminInclude,
  entityFicheSelect,
  entityMembersRelationsSelect,
  pickEntityFiche,
  type EntityWithUserRelations,
} from '~/types/entity';
import { sanitize } from '~/utils/sanitize';
import { z } from 'zod';
import createUserId from '~/utils/createUserId';
import { inviteUser } from '~/utils/invite-user';
import {
  chasseurDestinataireSchema,
  chasseurDestinataireToInput,
  createDestinataire,
} from '~/utils/create-destinataire';
import {
  hasReachedMaxAssociationsDeChasse,
  MAX_ASSOCIATIONS_DE_CHASSE_ERROR,
} from '~/utils/associations-de-chasse-limit';

// les types circuit court dont le nom est aussi un rôle utilisateur
const CIRCUIT_COURT_ENTITY_TYPES = [
  EntityTypes.COMMERCE_DE_DETAIL,
  EntityTypes.CANTINE_OU_RESTAURATION_COLLECTIVE,
  EntityTypes.ASSOCIATION_CARITATIVE,
  EntityTypes.REPAS_DE_CHASSE_OU_ASSOCIATIF,
  EntityTypes.CIRCUIT_COURT,
] as const;

router.get(
  '/working-for',
  passport.authenticate('user', { session: false }),
  catchErrors(
    async (
      req: RequestWithUser,
      res: express.Response<EntitiesWorkingForResponse>,
      next: express.NextFunction
    ) => {
      const user = req.user!;

      // les CCG et les particuliers (consommateurs finaux) ne sont jamais listés ;
      // un type circuit court n'est listé que pour un compte activé de ce type, qui cherche son entreprise
      const hiddenTypes: Array<EntityTypes> = [
        EntityTypes.CCG,
        EntityTypes.CONSOMMATEUR_FINAL,
        ...CIRCUIT_COURT_ENTITY_TYPES.filter((type) => !(user.activated && user.roles.includes(type))),
      ];

      const allEntities = await prisma.entity
        .findMany({
          where: {
            deleted_at: null,
            type: { notIn: hiddenTypes },
            ...(user.isZacharieAdmin ? {} : { for_testing: false }),
          },
          // seulement ce qu'affichent les listes « Cherchez un(e) autre … » : ni adresse, ni SIRET, ni responsable
          select: {
            id: true,
            type: true,
            nom_d_usage: true,
            code_postal: true,
            ville: true,
          },
          orderBy: {
            nom_d_usage: 'asc',
          },
        })
        .then((entities) =>
          entities.map(
            (entity) => ({ ...entity, EntityRelationsWithUsers: [] }) as unknown as EntityWithUserRelations
          )
        );

      // Entités dont j'ai le droit (relation validée) → relations complètes, PII des membres autorisée
      const authorizedEntities = await prisma.entity.findMany({
        where: {
          deleted_at: null,
          EntityRelationsWithUsers: {
            some: {
              owner_id: user.id,
              relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
              status: { in: [EntityRelationStatus.MEMBER, EntityRelationStatus.ADMIN] },
              deleted_at: null,
            },
          },
        },
        select: {
          ...entityFicheSelect,
          EntityRelationsWithUsers: {
            select: entityMembersRelationsSelect,
            // seulement les membres (et demandes d'accès) : un chasseur qui a seulement enregistré
            // l'entité comme destinataire (CAN_TRANSMIT) n'en fait pas partie.
            // les admins Zacharie rattachés à une entité (support, tests) n'apparaissent pas parmi ses membres
            where: {
              relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
              deleted_at: null,
              OR: [{ owner_id: user.id }, { UserRelatedWithEntity: { isZacharieAdmin: false } }],
            },
          },
        },
        orderBy: {
          nom_d_usage: 'asc',
        },
      });

      // Entités dont je n'ai pas (encore) le droit (demande en attente) → ma seule relation, aucune PII tierce
      const pendingEntities = await prisma.entity.findMany({
        where: {
          deleted_at: null,
          EntityRelationsWithUsers: {
            some: {
              owner_id: user.id,
              relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
              status: EntityRelationStatus.REQUESTED,
              deleted_at: null,
            },
          },
        },
        // demande pas encore acceptée : l'entité telle qu'affichée sur une fiche, sans son responsable
        select: {
          ...entityFicheSelect,
          EntityRelationsWithUsers: {
            where: { owner_id: user.id },
            select: {
              id: true,
              relation: true,
              status: true,
              owner_id: true,
              entity_id: true,
            },
          },
        },
        orderBy: {
          nom_d_usage: 'asc',
        },
      });

      const entitiesUserCanHandleOnBehalf = [
        ...authorizedEntities,
        ...pendingEntities,
      ] as unknown as Array<EntityWithUserRelations>;

      const allEntitiesByTypeAndId = sortEntitiesByTypeAndId(allEntities);
      const userEntitiesByTypeAndId = sortEntitiesRelationsByTypeAndId(entitiesUserCanHandleOnBehalf);

      res.status(200).send({
        ok: true,
        data: {
          allEntitiesByTypeAndId,
          userEntitiesByTypeAndId,
        },
        error: '',
      });
    }
  )
);

// les types de partenaires "circuit court" qu'un chasseur peut enregistrer et livrer
const PARTENAIRE_TYPES = [
  EntityTypes.COMMERCE_DE_DETAIL,
  EntityTypes.CANTINE_OU_RESTAURATION_COLLECTIVE,
  EntityTypes.ASSOCIATION_CARITATIVE,
  EntityTypes.REPAS_DE_CHASSE_OU_ASSOCIATIF,
  EntityTypes.CONSOMMATEUR_FINAL,
  EntityTypes.CIRCUIT_COURT,
];

router.get(
  '/partenaires',
  passport.authenticate('user', { session: false }),
  catchErrors(
    async (req: RequestWithUser, res: express.Response<PartenairesResponse>, next: express.NextFunction) => {
      const user = req.user!;

      // On ne renvoie que MES partenaires. Les autres partenaires enregistrés sur Zacharie restent
      // confidentiels : un commerce ne veut pas que ses concurrents sachent qu'il est livré via Zacharie.
      // Le statut de la relation CAN_TRANSMIT n'a pas de rôle fonctionnel : toute relation active compte.
      // On ne renvoie jamais les autres relations du partenaire (contact administrateur, autres chasseurs).
      const myPartenaires = await prisma.entity.findMany({
        where: {
          deleted_at: null,
          type: { in: PARTENAIRE_TYPES },
          EntityRelationsWithUsers: {
            some: {
              owner_id: user.id,
              relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
              deleted_at: null,
            },
          },
        },
        include: {
          EntityRelationsWithUsers: {
            where: {
              owner_id: user.id,
              relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
              deleted_at: null,
            },
            select: {
              id: true,
              relation: true,
              status: true,
              owner_id: true,
              entity_id: true,
            },
          },
        } as unknown as typeof entityAdminInclude,
        orderBy: {
          nom_d_usage: 'asc',
        },
      });

      const userEntitiesById: EntitiesById = {};
      for (const entity of myPartenaires) {
        userEntitiesById[entity.id] = {
          id: entity.id,
          raison_sociale: entity.raison_sociale,
          nom_d_usage: entity.nom_d_usage,
          address_ligne_1: entity.address_ligne_1,
          address_ligne_2: entity.address_ligne_2,
          code_postal: entity.code_postal,
          ville: entity.ville,
          siret: entity.siret,
          type: entity.type,
          created_at: entity.created_at,
          updated_at: entity.updated_at,
          is_synced: entity.is_synced,
          EntityRelationsWithUsers: entity.EntityRelationsWithUsers,
        } as EntitiesById[string];
      }
      res.status(200).send({
        ok: true,
        data: {
          userEntitiesById,
        },
        error: '',
      });
    }
  )
);

const associationDeChasseSchema = z.object({
  raison_sociale: z.string(),
  address_ligne_1: z.string(),
  address_ligne_2: z.string(),
  code_postal: z.string(),
  ville: z.string(),
  siret: z.string().optional(),
  zacharie_compatible: z.boolean().optional(),
});

router.post(
  '/association-de-chasse',
  passport.authenticate('user', { session: false, failWithError: true }),
  catchErrors(async (req: RequestWithUser, res: express.Response, next: express.NextFunction) => {
    const user = req.user!;
    if (!user.roles.includes(UserRoles.CHASSEUR)) {
      const error = new Error('Seulement un chasseur peut créer une association de chasse');
      res.status(400);
      return next(error);
    }

    const result = associationDeChasseSchema.safeParse(req.body);
    if (!result.success) {
      const error = new Error(result.error.message);
      res.status(406);
      return next(error);
    }
    const body = result.data;

    const data: Prisma.EntityUncheckedCreateInput = {
      raison_sociale: sanitize(body[Prisma.EntityScalarFieldEnum.raison_sociale]),
      nom_d_usage: sanitize(body[Prisma.EntityScalarFieldEnum.raison_sociale]),
      type: EntityTypes.PREMIER_DETENTEUR,
      address_ligne_1: sanitize(body[Prisma.EntityScalarFieldEnum.address_ligne_1]),
      address_ligne_2: sanitize(body[Prisma.EntityScalarFieldEnum.address_ligne_2]),
      code_postal: sanitize(body[Prisma.EntityScalarFieldEnum.code_postal]),
      ville: sanitize(body[Prisma.EntityScalarFieldEnum.ville]),
      siret: sanitize(body[Prisma.EntityScalarFieldEnum.siret]) || null,
      zacharie_compatible: true,
    };

    // filet anti double-submit : si l'utilisateur a déjà cette association, on renvoie l'existante
    const existingRelation = await prisma.entityAndUserRelations.findFirst({
      where: {
        owner_id: user.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        deleted_at: null,
        EntityRelatedWithUser: {
          type: EntityTypes.PREMIER_DETENTEUR,
          raison_sociale: data.raison_sociale,
          code_postal: data.code_postal,
          ville: data.ville,
          deleted_at: null,
        },
      },
      include: { EntityRelatedWithUser: true },
    });
    if (existingRelation) {
      const { EntityRelatedWithUser: existingEntity, ...relation } = existingRelation;
      res.status(200).send({
        ok: true,
        error: '',
        data: { createdEntity: pickEntityFiche(existingEntity), createdEntityRelation: relation },
      });
      return;
    }

    if (await hasReachedMaxAssociationsDeChasse(user.id)) {
      res.status(409).send({ ok: false, error: MAX_ASSOCIATIONS_DE_CHASSE_ERROR, data: null });
      return;
    }

    let createdEntity = await prisma.entity.create({
      data,
    });

    createdEntity = await updateOrCreateBrevoCompany(createdEntity);

    const createdEntityRelation = await prisma.entityAndUserRelations.create({
      data: {
        owner_id: user.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        entity_id: createdEntity.id,
        status: EntityRelationStatus.ADMIN,
      },
    });

    await sendEmail({
      emails: ['contact@zacharie.beta.gouv.fr'],
      subject: `Nouvelle association de chasse pré-enregistrée dans Zacharie`,
      text: `Une nouvelle association de chasse a été pré-enregistrée dans Zacharie\u00A0: ${createdEntity.nom_d_usage}`,
    });

    await linkBrevoCompanyToContact(createdEntity, user);

    res.status(200).send({
      ok: true,
      error: '',
      data: { createdEntity: pickEntityFiche(createdEntity), createdEntityRelation },
    });
  })
);

router.post(
  '/partenaire',
  passport.authenticate('user', { session: false, failWithError: true }),
  catchErrors(
    async (req: RequestWithUser, res: express.Response<UserEntityResponse>, next: express.NextFunction) => {
      const user = req.user!;
      // un destinataire (circuit court ou collecteur pro) n'est ajouté que par le premier détenteur
      // (ou par l'admin, depuis /admin) : l'ETG et le collecteur ne transmettent pas au circuit court
      if (!user.roles.includes(UserRoles.CHASSEUR)) {
        res.status(403);
        return next(new Error('Seulement un chasseur peut ajouter un destinataire'));
      }

      const result = chasseurDestinataireSchema.safeParse(req.body);
      if (!result.success) {
        const champs = result.error.issues.map((issue) => issue.path.join('.')).join(', ');
        res.status(400).send({
          ok: false,
          data: { entity: null, relation: null },
          error: `Le formulaire est incomplet ou invalide. Veuillez vérifier les champs suivants : ${champs}.`,
        });
        return;
      }

      const body = chasseurDestinataireToInput(result.data);
      const created = await createDestinataire(body, user);

      if (created.existingEntity) {
        const existingEntity = created.existingEntity;
        // Le chasseur ne doit pas pouvoir savoir que ce partenaire existait déjà (ni qui le livre,
        // ni qui le représente) : on le rattache et on répond exactement comme pour une création.
        // Le contact saisi est ignoré ; l'équipe Zacharie est prévenue pour arbitrer si besoin.
        const relationWhere: Prisma.EntityAndUserRelationsUncheckedCreateInput = {
          owner_id: user.id,
          entity_id: existingEntity.id,
          relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
          deleted_at: null,
        };
        let relation = await prisma.entityAndUserRelations.findFirst({ where: relationWhere });
        if (!relation) {
          relation = await prisma.entityAndUserRelations.create({
            data: { ...relationWhere, status: EntityRelationStatus.MEMBER },
          });
          const existingAdmins = await prisma.entityAndUserRelations.findMany({
            where: {
              entity_id: existingEntity.id,
              relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
              status: EntityRelationStatus.ADMIN,
              deleted_at: null,
            },
            include: { UserRelatedWithEntity: { select: { email: true } } },
          });
          await sendEmail({
            emails: ['contact@zacharie.beta.gouv.fr'],
            subject: `Partenaire existant rattaché par un chasseur`,
            text: [
              `Un chasseur a rattaché un partenaire déjà enregistré dans Zacharie : ${existingEntity.nom_d_usage} (${existingEntity.type}, SIRET ${existingEntity.siret ?? 'inconnu'}).`,
              `Chasseur : ${user.prenom} ${user.nom_de_famille} (${user.email})`,
              `Contact saisi par le chasseur : ${body.prenom} ${body.nom_de_famille} (${body.email})`,
              `Contact administrateur existant : ${existingAdmins.map((admin) => admin.UserRelatedWithEntity.email).join(', ') || 'aucun'}`,
            ].join('\n\n'),
          });
        }
        res
          .status(200)
          .send({ ok: true, error: '', data: { entity: pickEntityFiche(existingEntity), relation } });
        return;
      }

      if (!created.entity) {
        res
          .status(created.status)
          .send({ ok: false, data: { entity: null, relation: null }, error: created.error });
        return;
      }

      // le destinataire est enregistré par un chasseur ou un ETG : il devient un de ses partenaires
      const createdEntityRelation = await prisma.entityAndUserRelations.create({
        data: {
          owner_id: user.id,
          relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
          status: EntityRelationStatus.MEMBER,
          entity_id: created.entity.id,
        },
      });

      res.status(200).send({
        ok: true,
        error: '',
        data: { entity: pickEntityFiche(created.entity), relation: createdEntityRelation },
      });
    }
  )
);

function ccgNumeroDejaUtiliseMessage(numeroDdecpp: string) {
  return `Le numéro d'identification ${numeroDdecpp} est déjà utilisé par une autre chambre froide. Vérifiez le numéro ou contactez-nous à contact@zacharie.beta.gouv.fr.`;
}

const ccgSchema = z.object({
  nom_d_usage: z.string(),
  address_ligne_1: z.string(),
  address_ligne_2: z.string(),
  code_postal: z.string(),
  ville: z.string(),
  siret: z.string().optional(),
  numero_ddecpp: z.string().optional(),
  zacharie_compatible: z.boolean().optional(),
});

router.post(
  '/ccg',
  passport.authenticate('user', { session: false, failWithError: true }),
  catchErrors(async (req: RequestWithUser, res: express.Response, next: express.NextFunction) => {
    const user = req.user!;
    // une fédération pré-enregistre un CCG pour en voir les fiches (tableau de bord CCG)
    if (!user.roles.includes(UserRoles.CHASSEUR) && !user.roles.includes(UserRoles.FEDERATION)) {
      const error = new Error('Seulement un chasseur ou une fédération peut créer un CCG');
      res.status(400);
      return next(error);
    }

    const result = ccgSchema.safeParse(req.body);
    if (!result.success) {
      const error = new Error(result.error.message);
      res.status(406);
      return next(error);
    }
    const body = result.data;
    const numeroDdecpp = sanitize(body[Prisma.EntityScalarFieldEnum.numero_ddecpp]) || null;

    // numero_ddecpp est unique : si le CCG existe déjà, on y rattache le chasseur au lieu d'en créer un
    const existingEntity = numeroDdecpp
      ? await prisma.entity.findUnique({ where: { numero_ddecpp: numeroDdecpp } })
      : null;
    if (existingEntity) {
      if (existingEntity.deleted_at || existingEntity.type !== EntityTypes.CCG) {
        res.status(409);
        return next(new Error(ccgNumeroDejaUtiliseMessage(numeroDdecpp!)));
      }
      const existingRelation = await prisma.entityAndUserRelations.findFirst({
        where: {
          owner_id: user.id,
          entity_id: existingEntity.id,
          relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
          deleted_at: null,
        },
      });
      const createdEntityRelation =
        existingRelation ??
        (await prisma.entityAndUserRelations.create({
          data: {
            owner_id: user.id,
            relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
            status: EntityRelationStatus.MEMBER,
            entity_id: existingEntity.id,
          },
        }));
      res.status(200).send({
        ok: true,
        error: '',
        data: { createdEntity: pickEntityFiche(existingEntity), createdEntityRelation },
      });
      return;
    }

    const data: Prisma.EntityUncheckedCreateInput = {
      raison_sociale: sanitize(body[Prisma.EntityScalarFieldEnum.nom_d_usage]),
      nom_d_usage: sanitize(body[Prisma.EntityScalarFieldEnum.nom_d_usage]),
      type: EntityTypes.CCG,
      ccg_status: 'Pré-enregistré dans Zacharie',
      address_ligne_1: sanitize(body[Prisma.EntityScalarFieldEnum.address_ligne_1]),
      address_ligne_2: sanitize(body[Prisma.EntityScalarFieldEnum.address_ligne_2]),
      code_postal: sanitize(body[Prisma.EntityScalarFieldEnum.code_postal]),
      ville: sanitize(body[Prisma.EntityScalarFieldEnum.ville]),
      siret: sanitize(body[Prisma.EntityScalarFieldEnum.siret]) || null,
      numero_ddecpp: numeroDdecpp,
      zacharie_compatible: true,
    };

    const createdEntity = await prisma.entity.create({
      data,
    });

    const createdEntityRelation = await prisma.entityAndUserRelations.create({
      data: {
        owner_id: user.id,
        relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        // l'équipe Zacharie nomme les admins du CCG (accès aux fiches qui y transitent)
        status: EntityRelationStatus.MEMBER,
        entity_id: createdEntity.id,
      },
    });

    await sendEmail({
      emails: ['contact@zacharie.beta.gouv.fr'],
      subject: `Nouveau CCG pré-enregistré dans Zacharie`,
      text: `Un nouveau CCG a été pré-enregistré dans Zacharie\u00A0: ${createdEntity.nom_d_usage}`,
    });

    res.status(200).send({
      ok: true,
      error: '',
      data: { createdEntity: pickEntityFiche(createdEntity), createdEntityRelation },
    });
  })
);

// seul l'admin du CCG, nommé par l'équipe Zacharie, le modifie, et tant qu'il est pré-enregistré :
// les autres chasseurs y déposent seulement leurs carcasses. Sert à PUT /ccg/:entityId et au canEdit du GET.
function ccgEditableRelationWhere(userId: string, entityId: string): Prisma.EntityAndUserRelationsWhereInput {
  return {
    owner_id: userId,
    entity_id: entityId,
    relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
    status: EntityRelationStatus.ADMIN,
    deleted_at: null,
    EntityRelatedWithUser: {
      type: EntityTypes.CCG,
      ccg_status: 'Pré-enregistré dans Zacharie',
    },
  };
}

router.get(
  '/ccg/:entityId',
  passport.authenticate('user', { session: false, failWithError: true }),
  catchErrors(async (req: RequestWithUser, res: express.Response, next: express.NextFunction) => {
    const user = req.user!;
    const { entityId } = req.params;

    const relation = await prisma.entityAndUserRelations.findFirst({
      where: {
        owner_id: user.id,
        entity_id: entityId,
        relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        deleted_at: null,
        EntityRelatedWithUser: {
          type: EntityTypes.CCG,
        },
      },
      include: {
        EntityRelatedWithUser: true,
      },
    });

    if (!relation) {
      res.status(403).send({ ok: false, data: null, error: 'Accès non autorisé' });
      return;
    }

    const editableRelation = await prisma.entityAndUserRelations.findFirst({
      where: ccgEditableRelationWhere(user.id, entityId),
      select: { id: true },
    });

    res.status(200).send({
      ok: true,
      data: {
        entity: pickEntityFiche(relation.EntityRelatedWithUser),
        canEdit: !!editableRelation,
      },
      error: '',
    });
  })
);

router.put(
  '/ccg/:entityId',
  passport.authenticate('user', { session: false, failWithError: true }),
  catchErrors(async (req: RequestWithUser, res: express.Response, next: express.NextFunction) => {
    const user = req.user!;
    const { entityId } = req.params;

    const relation = await prisma.entityAndUserRelations.findFirst({
      where: ccgEditableRelationWhere(user.id, entityId),
      include: {
        EntityRelatedWithUser: true,
      },
    });

    if (!relation) {
      res.status(403).send({ ok: false, data: null, error: 'Accès non autorisé ou CCG déjà déclaré' });
      return;
    }

    const result = ccgSchema.safeParse(req.body);
    if (!result.success) {
      const error = new Error(result.error.message);
      res.status(406);
      return next(error);
    }
    const body = result.data;
    const numeroDdecpp = sanitize(body[Prisma.EntityScalarFieldEnum.numero_ddecpp]) || null;

    if (numeroDdecpp) {
      const existingEntity = await prisma.entity.findUnique({ where: { numero_ddecpp: numeroDdecpp } });
      if (existingEntity && existingEntity.id !== entityId) {
        res.status(409);
        return next(new Error(ccgNumeroDejaUtiliseMessage(numeroDdecpp)));
      }
    }

    const updatedEntity = await prisma.entity.update({
      where: { id: entityId },
      data: {
        raison_sociale: sanitize(body[Prisma.EntityScalarFieldEnum.nom_d_usage]),
        nom_d_usage: sanitize(body[Prisma.EntityScalarFieldEnum.nom_d_usage]),
        address_ligne_1: sanitize(body[Prisma.EntityScalarFieldEnum.address_ligne_1]),
        address_ligne_2: sanitize(body[Prisma.EntityScalarFieldEnum.address_ligne_2]),
        code_postal: sanitize(body[Prisma.EntityScalarFieldEnum.code_postal]),
        ville: sanitize(body[Prisma.EntityScalarFieldEnum.ville]),
        siret: sanitize(body[Prisma.EntityScalarFieldEnum.siret]) || null,
        numero_ddecpp: numeroDdecpp,
      },
    });

    res.status(200).send({ ok: true, error: '', data: { entity: pickEntityFiche(updatedEntity) } });
  })
);

const etgParametresSchema = z.object({
  [Prisma.EntityScalarFieldEnum.etg_demande_numero_bon_reception]: z.boolean(),
});

// Réglages de prise en charge d'un ETG : ils valent pour toute l'entreprise,
// n'importe lequel de ses salariés peut les modifier.
router.post(
  '/etg/:entityId/parametres',
  passport.authenticate('user', { session: false, failWithError: true }),
  catchErrors(
    async (
      req: RequestWithUser,
      res: express.Response<EtgParametresResponse>,
      next: express.NextFunction
    ) => {
      const user = req.user!;
      const { entityId } = req.params;

      const relation = await prisma.entityAndUserRelations.findFirst({
        where: {
          owner_id: user.id,
          entity_id: entityId,
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
          status: { in: [EntityRelationStatus.ADMIN, EntityRelationStatus.MEMBER] },
          deleted_at: null,
          EntityRelatedWithUser: { type: EntityTypes.ETG },
        },
      });
      if (!relation) {
        res.status(403).send({ ok: false, data: { entity: null }, error: 'Accès non autorisé' });
        return;
      }

      const result = etgParametresSchema.safeParse(req.body);
      if (!result.success) {
        const error = new Error(result.error.message);
        res.status(406);
        return next(error);
      }
      const body = result.data;

      const updatedEntity = await prisma.entity.update({
        where: { id: entityId },
        data: {
          etg_demande_numero_bon_reception:
            body[Prisma.EntityScalarFieldEnum.etg_demande_numero_bon_reception],
        },
      });

      res.status(200).send({ ok: true, error: '', data: { entity: pickEntityFiche(updatedEntity) } });
    }
  )
);

// Ensemble des utilisateurs ayant interagi avec les entités ETG de l'utilisateur connecté
// (premier détenteur, examinateur, SVI, intermédiaires des carcasses passées par ces ETG),
// hors membres des ETG. Sert de périmètre d'autorisation pour la liste et le détail.
async function getEtgInteractedUserIds(userId: User['id']): Promise<Set<string>> {
  // ETG entities the user can handle carcasses on behalf of
  const userEntityRelations = await prisma.entityAndUserRelations.findMany({
    where: {
      owner_id: userId,
      relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
      status: { in: [EntityRelationStatus.ADMIN, EntityRelationStatus.MEMBER] },
      deleted_at: null,
      EntityRelatedWithUser: { type: EntityTypes.ETG },
    },
    select: { entity_id: true },
  });
  const etgEntityIds = userEntityRelations.map((r) => r.entity_id);

  if (!etgEntityIds.length) {
    return new Set<string>();
  }

  // User IDs from carcasses that passed through these ETG entities
  const carcasses = await prisma.carcasse.findMany({
    where: {
      deleted_at: null,
      OR: [
        { CarcasseIntermediaire: { some: { intermediaire_entity_id: { in: etgEntityIds } } } },
        { next_owner_entity_id: { in: etgEntityIds } },
        { current_owner_entity_id: { in: etgEntityIds } },
      ],
    },
    select: {
      zacharie_carcasse_id: true,
      premier_detenteur_user_id: true,
      examinateur_initial_user_id: true,
      svi_user_id: true,
      svi_ipm1_user_id: true,
      svi_ipm2_user_id: true,
    },
  });

  const intermediaires = await prisma.carcasseIntermediaire.findMany({
    where: {
      intermediaire_entity_id: { in: etgEntityIds },
      deleted_at: null,
    },
    select: { intermediaire_user_id: true },
  });

  // Collecteurs ayant transporté des carcasses passées par l'ETG
  const collecteurs = await prisma.carcasseIntermediaire.findMany({
    where: {
      zacharie_carcasse_id: { in: carcasses.map((c) => c.zacharie_carcasse_id) },
      intermediaire_role: FeiOwnerRole.COLLECTEUR_PRO,
      deleted_at: null,
    },
    select: { intermediaire_user_id: true },
  });

  // Members of the ETG entities (employees) — excluded from the list
  const members = await prisma.entityAndUserRelations.findMany({
    where: {
      entity_id: { in: etgEntityIds },
      relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
      deleted_at: null,
    },
    select: { owner_id: true },
  });
  const memberIds = new Set(members.map((m) => m.owner_id));

  const userIds = new Set<string>();
  const addId = (id: string | null) => {
    if (id && !memberIds.has(id)) userIds.add(id);
  };
  for (const c of carcasses) {
    addId(c.premier_detenteur_user_id);
    addId(c.examinateur_initial_user_id);
    addId(c.svi_user_id);
    addId(c.svi_ipm1_user_id);
    addId(c.svi_ipm2_user_id);
  }
  for (const i of intermediaires) {
    addId(i.intermediaire_user_id);
  }
  for (const c of collecteurs) {
    addId(c.intermediaire_user_id);
  }

  return userIds;
}

router.get(
  '/etg/utilisateurs',
  passport.authenticate('user', { session: false }),
  validateUser([UserRoles.ETG]),
  catchErrors(async (req: RequestWithUser, res: express.Response<EtgUsersInteractedResponse>) => {
    const user = req.user!;

    const userIds = await getEtgInteractedUserIds(user.id);

    if (!userIds.size) {
      res.status(200).send({ ok: true, data: { users: [] }, error: '' });
      return;
    }

    const users = await prisma.user.findMany({
      where: { id: { in: [...userIds] } },
      select: { ...userFeiSelect, roles: true },
      orderBy: [{ nom_de_famille: 'asc' }, { prenom: 'asc' }],
    });

    res.status(200).send({ ok: true, data: { users }, error: '' });
  })
);

router.get(
  '/etg/utilisateurs/:userId',
  passport.authenticate('user', { session: false }),
  validateUser([UserRoles.ETG]),
  catchErrors(async (req: RequestWithUser, res: express.Response<EtgUserInteractedResponse>) => {
    const user = req.user!;
    const userId = req.params.userId;

    const userIds = await getEtgInteractedUserIds(user.id);
    if (!userIds.has(userId)) {
      res.status(404).send({ ok: false, data: null, error: 'Utilisateur introuvable' });
      return;
    }

    const interactedUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { ...userFeiSelect, roles: true },
    });
    if (!interactedUser) {
      res.status(404).send({ ok: false, data: null, error: 'Utilisateur introuvable' });
      return;
    }

    res.status(200).send({ ok: true, data: { user: interactedUser }, error: '' });
  })
);

export default router;
