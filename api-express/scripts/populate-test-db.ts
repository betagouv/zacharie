import {
  ApiKeyScope,
  CarcasseStatus,
  CarcasseType,
  DepotType,
  EntityRelationStatus,
  EntityRelationType,
  EntityTypes,
  FeiOwnerRole,
  IPM1Decision,
  Prisma,
  TransportType,
  Fei,
  UserEtgRoles,
  UserRelationType,
  UserRoles,
  Carcasse,
  TrichineAliasObjet,
  TrichineSitePrelevement,
  TrichineStatutAnalyse,
  TrichineStatutLogistiqueFTP,
  TrichineType,
} from '@prisma/client';
import dayjs from 'dayjs';
import prisma from '~/prisma';
import { hashPassword } from '~/service/crypto';
import createUserId from '~/utils/createUserId';
import { getAllFederationEntities } from '~/utils/federation-stats';

// tous les comptes de test ont le même mot de passe : un seul hash bcrypt (~60 ms) par process
let testPasswordHash: Promise<string> | undefined;
function getTestPasswordHash() {
  testPasswordHash ??= hashPassword('secret-secret');
  return testPasswordHash;
}

export async function populateDb(role?: FeiOwnerRole) {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('populateDb: NODE_ENV must be test');
  }
  if (process.env.POSTGRESQL_ADDON_URI !== 'postgres://postgres:postgres@localhost:5432/zacharietest') {
    throw new Error('populateDb: POSTGRESQL_ADDON_URI must be the local zacharietest database');
  }

  // TRUNCATE ne déclenche pas les triggers d'historique (row-level) : les tables History restent vides
  await prisma.$executeRaw`TRUNCATE
    "AdminAuditLog", "SecurityLog", "Log", "CarcasseIntermediaire", "Carcasse", "Fei",
    "EntityAndUserRelations", "UserRelations", "ApiKeyLog", "ApiKeyApprovalByUserOrEntity", "ApiKey",
    "Password", "Entity", "User", "OfficialCfei",
    "FeiHistory", "CarcasseHistory", "CarcasseIntermediaireHistory", "UserHistory", "EntityHistory",
    "EntityAndUserRelationsHistory", "stats_ref_national"
    RESTART IDENTITY CASCADE`;

  /* 
  Martin
Bernard
Dubois
Thomas
Robert
Richard
Petit
Durand
Leroy
Moreau
Simon
Laurent
Lefebvre
Michel
Garcia
  */

  /* 
Marie
Pierre
Sophie
Jean
Catherine
Michel
Claire
Philippe
Anne
François
Isabelle
Nicolas
Julie
Thomas
Christine
*/
  // Liste officielle des CFEI (forme canonique, comme l'import) : Martin et Petit y figurent malgré leur
  // saisie « CFEI-075-… », Moreau (CFEI-075-25-003) non → « CFEI introuvable »
  await prisma.officialCfei.createMany({
    data: [
      { numero_cfei: 'CFEI-75-25-1', nom: 'Martin', prenom: 'Marie', departement: '75' },
      { numero_cfei: 'CFEI-75-25-2', nom: 'Petit', prenom: 'Pierre', departement: '75' },
    ],
  });

  await prisma.user.createMany({
    data: [
      {
        id: 'QZ6E0',
        email: 'examinateur@example.fr',
        roles: [UserRoles.CHASSEUR],
        activated: true,
        activated_at: dayjs().toDate(),
        prenom: 'Marie',
        nom_de_famille: 'Martin',
        addresse_ligne_1: '1 rue de la paix',
        est_forme_a_l_examen_initial: true,
        numero_cfei: 'CFEI-075-25-001',
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060601',
        onboarded_at: dayjs().toDate(),
      },
      {
        id: '0Y545',
        email: 'premier-detenteur@example.fr',
        roles: [UserRoles.CHASSEUR],
        activated: true,
        activated_at: dayjs().toDate(),
        user_entities_vivible_checkbox: true,
        est_forme_a_l_examen_initial: false,
        prenom: 'Pierre',
        nom_de_famille: 'Petit',
        addresse_ligne_1: '2 rue de la paix',
        numero_cfei: null,
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060602',
        onboarded_at: dayjs().toDate(),
      },
      {
        id: await createUserId(),
        email: 'examinateur-premier-detenteur@example.fr',
        roles: [UserRoles.CHASSEUR],
        activated: true,
        activated_at: dayjs().toDate(),
        prenom: 'Pierre',
        nom_de_famille: 'Petit',
        addresse_ligne_1: '3 rue de la paix',
        est_forme_a_l_examen_initial: true,
        numero_cfei: 'CFEI-075-25-002',
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060603',
        onboarded_at: dayjs().toDate(),
      },
      {
        id: await createUserId(),
        email: 'collecteur-pro@example.fr',
        roles: [UserRoles.COLLECTEUR_PRO],
        activated: true,
        activated_at: dayjs().toDate(),
        prenom: 'Sophie',
        nom_de_famille: 'Bernard',
        addresse_ligne_1: '4 rue de la paix',
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060604',
        onboarded_at: dayjs().toDate(),
      },
      {
        id: await createUserId(),
        email: 'collecteur-pro-nouveau@example.fr',
        roles: [UserRoles.COLLECTEUR_PRO],
        activated: true,
        activated_at: dayjs().toDate(),
      },
      {
        id: await createUserId(),
        email: 'etg-1@example.fr',
        roles: [UserRoles.ETG],
        etg_role: UserEtgRoles.RECEPTION,
        activated: true,
        activated_at: dayjs().toDate(),
        prenom: 'Thomas',
        nom_de_famille: 'Robert',
        addresse_ligne_1: '5 rue de la paix',
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060605',
        onboarded_at: dayjs().toDate(),
      },
      {
        id: await createUserId(),
        email: 'etg-2@example.fr',
        roles: [UserRoles.ETG],
        etg_role: UserEtgRoles.RECEPTION,
        activated: true,
        activated_at: dayjs().toDate(),
        prenom: 'Matthias',
        nom_de_famille: 'Michu',
        addresse_ligne_1: '5 rue de la paix',
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060606',
        onboarded_at: dayjs().toDate(),
      },
      {
        id: await createUserId(),
        email: 'collecteur-pro-1-etg-1@example.fr',
        roles: [UserRoles.ETG],
        etg_role: UserEtgRoles.TRANSPORT,
        activated: true,
        activated_at: dayjs().toDate(),
        prenom: 'Nicolas',
        nom_de_famille: 'Richard',
        addresse_ligne_1: '6 rue de la paix',
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060606',
        onboarded_at: dayjs().toDate(),
      },
      {
        id: await createUserId(),
        email: 'etg-nouveau@example.fr',
        roles: [UserRoles.ETG],
        activated: true,
        activated_at: dayjs().toDate(),
      },
      {
        id: await createUserId(),
        email: 'admin@example.fr',
        roles: [UserRoles.CHASSEUR],
        isZacharieAdmin: true,
        activated: true,
        activated_at: dayjs().toDate(),
        prenom: 'Alice',
        nom_de_famille: 'Admin',
        addresse_ligne_1: '1 rue de la paix',
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060600',
        onboarded_at: dayjs().toDate(),
      },
      {
        id: await createUserId(),
        email: 'svi@example.fr',
        roles: [UserRoles.SVI],
        activated: true,
        activated_at: dayjs().toDate(),
        prenom: 'Catherine',
        nom_de_famille: 'Durand',
        addresse_ligne_1: '7 rue de la paix',
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060607',
        onboarded_at: dayjs().toDate(),
      },
      {
        // Second membre de SVI 1 : deux agents du même service sur la même fiche (spec 143).
        id: await createUserId(),
        email: 'svi-1-bis@example.fr',
        roles: [UserRoles.SVI],
        activated: true,
        activated_at: dayjs().toDate(),
        prenom: 'Bernard',
        nom_de_famille: 'Petit',
        addresse_ligne_1: '7 rue de la paix',
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060617',
        onboarded_at: dayjs().toDate(),
      },
      {
        // Second membre de Collecteur Pro 1 : voit la prise en charge et la transmission faites par un collègue (spec 163).
        id: await createUserId(),
        email: 'collecteur-pro-1-bis@example.fr',
        roles: [UserRoles.COLLECTEUR_PRO],
        activated: true,
        activated_at: dayjs().toDate(),
        prenom: 'Julie',
        nom_de_famille: 'Bernard',
        addresse_ligne_1: '4 rue de la paix',
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060618',
        onboarded_at: dayjs().toDate(),
      },
      {
        // Second membre d'ETG 1 (réception) : voit la prise en charge et la transmission faites par un collègue (spec 164).
        id: await createUserId(),
        email: 'etg-1-bis@example.fr',
        roles: [UserRoles.ETG],
        etg_role: UserEtgRoles.RECEPTION,
        activated: true,
        activated_at: dayjs().toDate(),
        prenom: 'Paul',
        nom_de_famille: 'Robert',
        addresse_ligne_1: '5 rue de la paix',
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060619',
        onboarded_at: dayjs().toDate(),
      },
      {
        id: await createUserId(),
        email: 'svi-nouveau@example.fr',
        roles: [UserRoles.SVI],
        activated: true,
        activated_at: dayjs().toDate(),
      },
      {
        id: await createUserId(),
        email: 'commerce-de-detail@example.fr',
        roles: [UserRoles.COMMERCE_DE_DETAIL],
        activated: true,
        activated_at: dayjs().toDate(),
        prenom: 'Julie',
        nom_de_famille: 'Leroy',
        addresse_ligne_1: '10 rue de la paix',
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060608',
        onboarded_at: dayjs().toDate(),
      },
      {
        id: await createUserId(),
        email: 'commerce-de-detail-nouveau@example.fr',
        roles: [UserRoles.COMMERCE_DE_DETAIL],
        activated: true,
        activated_at: dayjs().toDate(),
      },
      {
        id: await createUserId(),
        email: 'examinateur-onboarding@example.fr',
        roles: [UserRoles.CHASSEUR],
        activated: true,
        activated_at: dayjs().toDate(),
        // Intentionally no prenom, nom, address, telephone, est_forme_a_l_examen_initial
        // Used by specs 9/10 to test onboarding-incomplete gate
      },
      {
        id: await createUserId(),
        email: 'examinateur-sans-formation@example.fr',
        roles: [UserRoles.CHASSEUR],
        activated: true,
        activated_at: dayjs().toDate(),
        prenom: 'Anne',
        nom_de_famille: 'Lefebvre',
        addresse_ligne_1: '11 rue de la paix',
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060609',
        // est_forme_a_l_examen_initial is null (default)
        // Used by spec 11: profile complete but formation missing
      },
      {
        id: await createUserId(),
        email: 'premier-detenteur-onboarding@example.fr',
        roles: [UserRoles.CHASSEUR],
        activated: true,
        activated_at: dayjs().toDate(),
        est_forme_a_l_examen_initial: false,
        // No prenom, nom, address — used by spec 31
      },
      {
        id: await createUserId(),
        email: 'examinateur-en-attente-validation@example.fr',
        roles: [UserRoles.CHASSEUR],
        activated: false,
        activated_at: null,
        prenom: 'Lucie',
        nom_de_famille: 'Moreau',
        addresse_ligne_1: '13 rue de la paix',
        est_forme_a_l_examen_initial: true,
        numero_cfei: 'CFEI-075-25-003',
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060611',
        onboarded_at: dayjs().toDate(),
        // Profile complete + formation (numero_cfei) but pending admin activation:
        // sees CompteEnAttenteValidationAlert with the "peut créer et préparer" wording.
      },
      {
        id: await createUserId(),
        email: 'premier-detenteur-en-attente-validation@example.fr',
        roles: [UserRoles.CHASSEUR],
        activated: false,
        activated_at: null,
        prenom: 'Hugo',
        nom_de_famille: 'Girard',
        addresse_ligne_1: '14 rue de la paix',
        est_forme_a_l_examen_initial: false,
        numero_cfei: null,
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060612',
        onboarded_at: dayjs().toDate(),
        // Profile complete but no formation (numero_cfei null) and pending activation:
        // sees CompteEnAttenteValidationAlert with the "ne pourrez transmettre" wording.
      },
      {
        id: await createUserId(),
        email: 'fdc@example.fr',
        roles: [UserRoles.CHASSEUR],
        activated: true,
        activated_at: dayjs().toDate(),
        prenom: 'Paul',
        nom_de_famille: 'Lefebvre',
        addresse_ligne_1: '1 rue de la fédération',
        code_postal: '03000',
        ville: 'Moulins',
        telephone: '0606060620',
        est_forme_a_l_examen_initial: false,
        onboarded_at: dayjs().toDate(),
      },
      {
        id: await createUserId(),
        email: 'fnc@example.fr',
        // membre de fédération sans être chasseur
        roles: [UserRoles.FEDERATION],
        activated: true,
        activated_at: dayjs().toDate(),
        prenom: 'Jacques',
        nom_de_famille: 'Michel',
        addresse_ligne_1: '1 rue de la chasse',
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060621',
        onboarded_at: dayjs().toDate(),
      },
      {
        id: await createUserId(),
        email: 'svi-2@example.fr',
        roles: [UserRoles.SVI],
        activated: true,
        activated_at: dayjs().toDate(),
        prenom: 'François',
        nom_de_famille: 'Garcia',
        addresse_ligne_1: '12 rue de la paix',
        code_postal: '75000',
        ville: 'Paris',
        telephone: '0606060610',
        onboarded_at: dayjs().toDate(),
      },
      {
        id: await createUserId(),
        email: 'frc@example.fr',
        roles: [UserRoles.CHASSEUR],
        activated: true,
        activated_at: dayjs().toDate(),
        prenom: 'Nicolas',
        nom_de_famille: 'Laurent',
        addresse_ligne_1: '1 rue de la région',
        code_postal: '07000',
        ville: 'Privas',
        telephone: '0606060622',
        est_forme_a_l_examen_initial: false,
        onboarded_at: dayjs().toDate(),
      },
    ],
  });

  const users = await prisma.user.findMany();
  console.log('Users created for test', users.length);

  await prisma.password.createMany({
    data: await Promise.all(
      users.map(async (user) => ({
        user_id: user.id,
        password: await getTestPasswordHash(),
      }))
    ),
  });

  await prisma.entity.createMany({
    data: [
      {
        id: '37a59a18-7f29-4177-a019-aafad6c73ee0',
        raison_sociale: 'SVI 1',
        nom_d_usage: 'SVI 1',
        siret: '12345678901234',
        type: EntityTypes.SVI,
        code_trichine: 'SVI01',
        zacharie_compatible: true,
        address_ligne_1: '8 avenue du général de gaulle',
        code_postal: '75000',
        ville: 'Paris',
      },
      {
        id: '04881d2b-9b27-42a1-8092-7080c67e90fe',
        raison_sociale: 'SVI 2',
        nom_d_usage: 'SVI 2',
        siret: '12345678901234',
        type: EntityTypes.SVI,
        code_trichine: 'SVI02',
        zacharie_compatible: true,
        address_ligne_1: '9 avenue du général de gaulle',
        code_postal: '75000',
        ville: 'Paris',
      },
    ],
  });

  await prisma.entity.createMany({
    data: [
      {
        id: '5b916331-632e-4c29-be2e-12a834e92688',
        raison_sociale: 'Association de chasseurs',
        nom_d_usage: 'Association de chasseurs',
        siret: '12345678901234',
        type: EntityTypes.PREMIER_DETENTEUR,
        code_trichine: 'PD01',
        zacharie_compatible: true,
        address_ligne_1: '1 avenue du général de gaulle',
        code_postal: '75000',
        ville: 'Paris',
      },
      {
        id: '4f67364a-8373-49f9-a4f6-31a0d88ba27b',
        raison_sociale: 'CCG Chasseurs',
        nom_d_usage: 'CCG Chasseurs',
        numero_ddecpp: 'CCG-01',
        type: EntityTypes.CCG,
        code_trichine: 'CG01',
        zacharie_compatible: true,
        address_ligne_1: '2 avenue du général de gaulle',
        code_postal: '75000',
        ville: 'Paris',
      },
      {
        id: '6c09e89c-5da7-4864-b3b4-11cc34468745',
        raison_sociale: 'CCG Transporteurs',
        nom_d_usage: 'CCG Transporteurs',
        numero_ddecpp: 'CCG-02',
        type: EntityTypes.CCG,
        code_trichine: 'CG02',
        zacharie_compatible: true,
        address_ligne_1: '3 avenue du général de gaulle',
        code_postal: '75000',
        ville: 'Paris',
      },
      {
        id: 'a447bab1-8796-48a4-b955-3a5466116bca',
        raison_sociale: 'Collecteur Pro 1',
        nom_d_usage: 'Collecteur Pro 1',
        siret: '12345678901234',
        type: EntityTypes.COLLECTEUR_PRO,
        code_trichine: 'CO01',
        zacharie_compatible: true,
        address_ligne_1: '4 avenue du général de gaulle',
        code_postal: '75000',
        ville: 'Paris',
      },
      {
        id: '94684af1-ac01-46eb-8ff4-18dcb7ff560c',
        raison_sociale: 'Collecteur Pro 2',
        nom_d_usage: 'Collecteur Pro 2',
        siret: '12345678901234',
        type: EntityTypes.COLLECTEUR_PRO,
        code_trichine: 'CO02',
        zacharie_compatible: true,
        address_ligne_1: '5 avenue du général de gaulle',
        code_postal: '75000',
        ville: 'Paris',
      },
      {
        id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
        raison_sociale: 'ETG 1',
        nom_d_usage: 'ETG 1',
        siret: '12345678901234',
        type: EntityTypes.ETG,
        code_trichine: 'EG01',
        zacharie_compatible: true,
        code_etbt_certificat: '01',
        address_ligne_1: '6 avenue du général de gaulle',
        code_postal: '75000',
        ville: 'Paris',
        etg_linked_to_svi_id: '37a59a18-7f29-4177-a019-aafad6c73ee0',
        etg_demande_numero_bon_reception: true,
      },
      {
        id: '8cb0e705-6bbe-43b1-af4a-2daa90db92e0',
        raison_sociale: 'ETG 2',
        nom_d_usage: 'ETG 2',
        siret: '12345678901234',
        type: EntityTypes.ETG,
        code_trichine: 'EG02',
        zacharie_compatible: true,
        code_etbt_certificat: '02',
        address_ligne_1: '7 avenue du général de gaulle',
        code_postal: '75000',
        ville: 'Paris',
        etg_linked_to_svi_id: '04881d2b-9b27-42a1-8092-7080c67e90fe',
      },
      {
        id: 'b5d31c7f-5e5a-4c2c-9e37-1e6b2d8c4f10',
        raison_sociale: 'Commerce de Détail 1',
        nom_d_usage: 'Commerce de Détail 1',
        siret: '12345678901234',
        type: EntityTypes.COMMERCE_DE_DETAIL,
        code_trichine: 'CD01',
        zacharie_compatible: true,
        address_ligne_1: '8 avenue du général de gaulle',
        code_postal: '75000',
        ville: 'Paris',
      },
    ],
  });

  // Fédérations pré-créées (en prod par la migration)
  await prisma.entity.createMany({ data: getAllFederationEntities() });

  const entities = await prisma.entity.findMany();
  console.log('Entities created for test', entities.length);

  const userRelations = await prisma.userRelations.createMany({
    data: [
      {
        owner_id: users.find((user) => user.email === 'examinateur@example.fr')?.id,
        related_id: users.find((user) => user.email === 'premier-detenteur@example.fr')?.id,
        relation: UserRelationType.PREMIER_DETENTEUR,
      },
    ],
  });

  console.log('User relations created for test', userRelations.count);

  const entityAndUserRelations = await prisma.entityAndUserRelations.createMany({
    data: [
      // le premier détenteur ne voit que les partenaires circuit court qu'il a lui-même enregistrés
      {
        owner_id: users.find((user) => user.email === 'premier-detenteur@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'Commerce de Détail 1')?.id,
        relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        status: EntityRelationStatus.MEMBER,
      },
      {
        owner_id: users.find((user) => user.email === 'examinateur@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'Association de chasseurs')?.id,
        relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        status: EntityRelationStatus.MEMBER,
      },
      {
        owner_id: users.find((user) => user.email === 'premier-detenteur@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'Association de chasseurs')?.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.ADMIN,
      },
      {
        owner_id: users.find((user) => user.email === 'examinateur-premier-detenteur@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'Association de chasseurs')?.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.ADMIN,
      },
      {
        owner_id: users.find((user) => user.email === 'examinateur-premier-detenteur@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'ETG 1')?.id,
        relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        status: EntityRelationStatus.MEMBER,
      },
      {
        owner_id: users.find((user) => user.email === 'collecteur-pro@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'Collecteur Pro 1')?.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.ADMIN,
      },
      {
        owner_id: users.find((user) => user.email === 'collecteur-pro-nouveau@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'Collecteur Pro 1')?.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.MEMBER,
      },
      {
        owner_id: users.find((user) => user.email === 'etg-1@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'ETG 1')?.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.ADMIN,
      },
      {
        owner_id: users.find((user) => user.email === 'etg-2@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'ETG 2')?.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.ADMIN,
      },
      {
        owner_id: users.find((user) => user.email === 'etg-nouveau@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'ETG 1')?.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.MEMBER,
      },
      {
        owner_id: users.find((user) => user.email === 'collecteur-pro-1-etg-1@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'ETG 1')?.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.MEMBER,
      },
      {
        owner_id: users.find((user) => user.email === 'svi@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'SVI 1')?.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.ADMIN,
      },
      {
        owner_id: users.find((user) => user.email === 'svi-1-bis@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'SVI 1')?.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.MEMBER,
      },
      {
        owner_id: users.find((user) => user.email === 'collecteur-pro-1-bis@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'Collecteur Pro 1')?.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.MEMBER,
      },
      {
        owner_id: users.find((user) => user.email === 'etg-1-bis@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'ETG 1')?.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.MEMBER,
      },
      {
        owner_id: users.find((user) => user.email === 'svi-nouveau@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'SVI 1')?.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.MEMBER,
      },
      {
        owner_id: users.find((user) => user.email === 'commerce-de-detail@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'Commerce de Détail 1')?.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.ADMIN,
      },
      {
        owner_id: users.find((user) => user.email === 'commerce-de-detail-nouveau@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'Commerce de Détail 1')?.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.MEMBER,
      },
      {
        owner_id: users.find((user) => user.email === 'svi-2@example.fr')?.id,
        entity_id: entities.find((entity) => entity.raison_sociale === 'SVI 2')?.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.ADMIN,
      },
      {
        owner_id: users.find((user) => user.email === 'fdc@example.fr')?.id,
        entity_id: 'federation-fdc-03',
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.ADMIN,
      },
      {
        owner_id: users.find((user) => user.email === 'frc@example.fr')?.id,
        entity_id: 'federation-frc-ARA',
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.ADMIN,
      },
      {
        owner_id: users.find((user) => user.email === 'fnc@example.fr')?.id,
        entity_id: 'federation-fnc',
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.ADMIN,
      },
    ],
  });
  console.log('Entity and user relations created for test', entityAndUserRelations.count);

  // API key for partage-de-mes-donnees test
  const apiKeyDedicated = await prisma.apiKey.create({
    data: {
      name: 'Test API Key Dedicated',
      description: 'Clé dédiée pour tests E2E',
      private_key: 'test-private-key-dedicated',
      public_key: 'test-public-key-dedicated',
      active: true,
      dedicated_to_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb', // ETG 1
      scopes: [ApiKeyScope.FEI_READ_FOR_ENTITY, ApiKeyScope.CARCASSE_READ_FOR_ENTITY],
    },
  });
  await prisma.apiKeyApprovalByUserOrEntity.create({
    data: {
      api_key_id: apiKeyDedicated.id,
      entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb', // ETG 1
      status: 'PENDING',
    },
  });

  const apiKeyUser = await prisma.apiKey.create({
    data: {
      name: 'Test API Key User',
      description: 'Clé utilisateur pour tests E2E',
      private_key: 'test-private-key-user',
      public_key: 'test-public-key-user',
      active: true,
      scopes: [ApiKeyScope.FEI_READ_FOR_USER, ApiKeyScope.CARCASSE_READ_FOR_USER],
      // contexte de création des fiches ouvertes par son lien `/app/nouvelle-fiche?contexte=bac-a-sable`
      slug_for_context: 'bac-a-sable',
    },
  });
  const etg1User = users.find((u) => u.email === 'etg-1@example.fr');
  if (etg1User) {
    await prisma.apiKeyApprovalByUserOrEntity.create({
      data: {
        api_key_id: apiKeyUser.id,
        user_id: etg1User.id,
        status: 'PENDING',
      },
    });
  }

  console.log('API keys created for test');

  // bac à sable de l'API (api-playground) : la clé tierce partie lui envoie ses webhooks
  if ((role as string) === 'API_BAC_A_SABLE') {
    await prisma.apiKey.update({
      where: { id: apiKeyUser.id },
      data: { webhook_url: 'http://localhost:3292/api/webhook' },
    });
    console.log('API_BAC_A_SABLE: webhook de la clé tierce partie vers le bac à sable');
  }

  if (role) {
    if (role === FeiOwnerRole.PREMIER_DETENTEUR) {
      const fei = await prisma.fei.create({ data: feiValidatedByExaminateur });
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipValidatedByExaminateur),
      });
      console.log(`Fei ${fei.numero} created with ${carcasses.count} carcasses (for premier détenteur)`);
    }
    // Même fiche que PREMIER_DETENTEUR, mais le premier détenteur est « Association de chasseurs »
    // (dont premier-detenteur@ est admin) : l'association peut garder les carcasses pour un repas de chasse.
    if ((role as string) === 'PREMIER_DETENTEUR_ASSOCIATION') {
      const fei = await prisma.fei.create({
        data: {
          ...feiValidatedByExaminateur,
          premier_detenteur_entity_id: '5b916331-632e-4c29-be2e-12a834e92688',
          premier_detenteur_name_cache: 'Association de chasseurs',
        },
      });
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, {
          ...ownershipValidatedByExaminateur,
          current_owner_entity_id: '5b916331-632e-4c29-be2e-12a834e92688',
          current_owner_entity_name_cache: 'Association de chasseurs',
        }),
      });
      console.log(
        `Fei ${fei.numero} created with ${carcasses.count} carcasses (premier détenteur = association)`
      );
    }
    // Même fiche que PREMIER_DETENTEUR, mais premier-detenteur@ n'a encore enregistré aucun destinataire
    if ((role as string) === 'PREMIER_DETENTEUR_SANS_DESTINATAIRE') {
      const fei = await prisma.fei.create({ data: feiValidatedByExaminateur });
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipValidatedByExaminateur),
      });
      // Fiche précédente dont les carcasses gardent l'association (son propriétaire initial) en
      // prochain détenteur : elle ne doit pas être reprise comme destinataire de la nouvelle vente / don.
      const feiPrecedente = await prisma.fei.create({
        data: { ...feiValidatedByExaminateur, numero: 'ZACH-20250706-QZ6E0-155242' },
      });
      await prisma.carcasse.createMany({
        data: getCarcasses(feiPrecedente, {
          ...ownershipValidatedByExaminateur,
          premier_detenteur_prochain_detenteur_id_cache: '5b916331-632e-4c29-be2e-12a834e92688',
          premier_detenteur_prochain_detenteur_role_cache: FeiOwnerRole.PREMIER_DETENTEUR,
        }),
      });
      await prisma.entityAndUserRelations.deleteMany({
        where: {
          owner_id: users.find((user) => user.email === 'premier-detenteur@example.fr')?.id,
          relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        },
      });
      console.log(
        `Fei ${fei.numero} created with ${carcasses.count} carcasses (premier détenteur sans destinataire)`
      );
    }
    if ((role as string) === 'ETG_PD_EXAMINATEUR') {
      const fei = await prisma.fei.create({ data: feiPremierDetenteurEstExaminateur });
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipPremierDetenteurEstExaminateur),
      });
      console.log(`Fei ${fei.numero} created with ${carcasses.count} carcasses (ETG, PD = examinateur)`);
    }
    if ((role as string) === 'ETG_PD_ASSOCIATION') {
      const fei = await prisma.fei.create({ data: feiPremierDetenteurEstAssociation });
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipPremierDetenteurEstAssociation),
      });
      console.log(`Fei ${fei.numero} created with ${carcasses.count} carcasses (ETG, PD = association)`);
    }
    // Fiche de « Association de chasseurs » où examinateur@ n'apparaît nulle part : elle n'y a accès
    // qu'en devenant membre de l'association.
    if ((role as string) === 'ASSOCIATION_FICHE_EXISTANTE') {
      const membre = users.find((user) => user.email === 'examinateur-premier-detenteur@example.fr')!;
      const fei = await prisma.fei.create({
        data: {
          ...feiPremierDetenteurEstAssociation,
          numero: 'ZACH-20250707-ASSO1-165245',
          created_by_user_id: membre.id,
          examinateur_initial_user_id: membre.id,
          premier_detenteur_user_id: membre.id,
        },
      });
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, {
          ...ownershipValidatedByPremierDetenteur,
          current_owner_user_id: membre.id,
          current_owner_user_name_cache: `${membre.prenom} ${membre.nom_de_famille}`,
          prev_owner_user_id: membre.id,
        }),
      });
      console.log(
        `Fei ${fei.numero} created with ${carcasses.count} carcasses (association, sans examinateur@)`
      );
    }
    // Compte pas encore activé (examinateur-en-attente-validation@), admin de « Association de
    // chasseurs » : il ne lit pas la fiche de l'association, et personne d'autre ne lit la sienne,
    // même transmise à l'association.
    if ((role as string) === 'ASSOCIATION_COMPTE_NON_ACTIVE') {
      const associationId = '5b916331-632e-4c29-be2e-12a834e92688';
      const membre = users.find((user) => user.email === 'examinateur-premier-detenteur@example.fr')!;
      const nonActive = users.find((user) => user.email === 'examinateur-en-attente-validation@example.fr')!;
      await prisma.entityAndUserRelations.create({
        data: {
          owner_id: nonActive.id,
          entity_id: associationId,
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
          status: EntityRelationStatus.ADMIN,
        },
      });
      const feiAssociation = await prisma.fei.create({
        data: {
          ...feiPremierDetenteurEstAssociation,
          numero: 'ZACH-20250707-ASSO1-165245',
          created_by_user_id: membre.id,
          examinateur_initial_user_id: membre.id,
          premier_detenteur_user_id: membre.id,
        },
      });
      await prisma.carcasse.createMany({
        data: getCarcasses(feiAssociation, {
          ...ownershipValidatedByPremierDetenteur,
          current_owner_user_id: membre.id,
          current_owner_user_name_cache: `${membre.prenom} ${membre.nom_de_famille}`,
          prev_owner_user_id: membre.id,
        }),
      });
      // examen certifié, fiche désignée à l'association : elle est chez le premier détenteur
      const feiNonActive = await prisma.fei.create({
        data: {
          ...feiValidatedByExaminateur,
          numero: 'ZACH-20250708-NONAC-165246',
          created_by_user_id: nonActive.id,
          examinateur_initial_user_id: nonActive.id,
          premier_detenteur_user_id: null,
          premier_detenteur_entity_id: associationId,
          premier_detenteur_name_cache: 'Association de chasseurs',
        },
      });
      await prisma.carcasse.createMany({
        data: getCarcasses(feiNonActive, {
          current_owner_user_id: null,
          current_owner_entity_id: associationId,
          current_owner_entity_name_cache: 'Association de chasseurs',
          current_owner_role: FeiOwnerRole.PREMIER_DETENTEUR,
          prev_owner_user_id: nonActive.id,
          prev_owner_role: FeiOwnerRole.EXAMINATEUR_INITIAL,
        }),
      });
      // examinateur@ (activé) a choisi premier-detenteur@ comme premier détenteur, sans certifier l'examen
      const feiNonCertifiee = await prisma.fei.create({
        data: {
          ...feiValidatedByExaminateur,
          numero: 'ZACH-20250709-QZ6E0-165247',
          examinateur_initial_approbation_mise_sur_le_marche: null,
          examinateur_initial_date_approbation_mise_sur_le_marche: null,
        },
      });
      await prisma.carcasse.createMany({
        data: getCarcasses(feiNonCertifiee, {
          current_owner_user_id: 'QZ6E0',
          current_owner_user_name_cache: 'Marie Martin',
          current_owner_role: FeiOwnerRole.EXAMINATEUR_INITIAL,
          next_owner_user_id: '0Y545',
          next_owner_user_name_cache: 'Pierre Petit',
          next_owner_role: FeiOwnerRole.PREMIER_DETENTEUR,
        }),
      });
      console.log(
        'ASSOCIATION_COMPTE_NON_ACTIVE seeded: une fiche de l’asso, une du compte non activé, une non certifiée'
      );
    }
    if (role === FeiOwnerRole.ETG) {
      const fei = await prisma.fei.create({ data: feiValidatedByPremierDetenteur });
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipValidatedByPremierDetenteur),
      });
      // await prisma.carcasseIntermediaire.createMany({
      //   data: getCarcasses(fei).map((c) => ({
      //     fei_numero: fei.numero,
      //     numero_bracelet: c.numero_bracelet,
      //     zacharie_carcasse_id: c.zacharie_carcasse_id!,
      //     intermediaire_id: `${fei.numero}_${'2a8bc866-a709-47d9-aebe-2768fceb2ecb'}_${users.find((u) => u.email === 'etg-1@example.fr')?.id}`,
      //     intermediaire_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
      //     intermediaire_user_id: users.find((u) => u.email === 'etg-1@example.fr')?.id ?? '',
      //     intermediaire_role: FeiOwnerRole.ETG,
      //     prise_en_charge_at: dayjs().subtract(2, 'day').toDate(),
      //   })),
      // });
      console.log(`Fei ${fei.numero} created with ${carcasses.count} carcasses (for etg)`);
    }
    if (role === FeiOwnerRole.COLLECTEUR_PRO) {
      const fei = await prisma.fei.create({ data: feiValidatedByPremierDetenteurToCollecteur });
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipValidatedByPremierDetenteurToCollecteur),
      });
      // await prisma.carcasseIntermediaire.createMany({
      //   data: getCarcasses(fei).map((c) => ({
      //     fei_numero: fei.numero,
      //     numero_bracelet: c.numero_bracelet,
      //     zacharie_carcasse_id: c.zacharie_carcasse_id!,
      //     intermediaire_id: `${fei.numero}_${'a447bab1-8796-48a4-b955-3a5466116bca'}_${users.find((u) => u.email === 'collecteur-pro@example.fr')?.id}`,
      //     intermediaire_entity_id: 'a447bab1-8796-48a4-b955-3a5466116bca',
      //     intermediaire_user_id: users.find((u) => u.email === 'collecteur-pro@example.fr')?.id ?? '',
      //     intermediaire_role: FeiOwnerRole.COLLECTEUR_PRO,
      //     prise_en_charge_at: dayjs().subtract(2, 'day').toDate(),
      //   })),
      // });
      console.log(`Fei ${fei.numero} created with ${carcasses.count} carcasses (for collecteur pro)`);
    }
    if (role === FeiOwnerRole.SVI || (role as string) === 'SVI_CONSIGNE') {
      const fei = await prisma.fei.create({ data: feiTransmittedByEtgToSvi });
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipTransmittedByEtgToSvi),
      });
      // Create CarcasseIntermediaire for ETG 1 so the traçabilité chain is coherent
      await prisma.carcasseIntermediaire.createMany({
        data: getCarcasses(fei).map((c) => ({
          fei_numero: fei.numero,
          numero_bracelet: c.numero_bracelet,
          zacharie_carcasse_id: c.zacharie_carcasse_id!,
          intermediaire_id: `${fei.numero}_${'2a8bc866-a709-47d9-aebe-2768fceb2ecb'}_${users.find((u) => u.email === 'etg-1@example.fr')?.id}`,
          intermediaire_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
          intermediaire_user_id: users.find((u) => u.email === 'etg-1@example.fr')?.id ?? '',
          intermediaire_role: FeiOwnerRole.ETG,
          // commentaire distinctif sur une seule carcasse pour couvrir la recherche locale par commentaire (e2e spec 130)
          commentaire: c.numero_bracelet === 'MM-001-001' ? 'RECHERCHE-COMMENTAIRE-TEST' : null,
          // n° de bon de réception saisis par l'ETG sur deux carcasses (recherche et filtre SVI, e2e spec 80)
          numero_bon_reception:
            c.numero_bracelet === 'MM-001-003'
              ? 'BR-2026-042'
              : c.numero_bracelet === 'MM-001-002'
                ? 'BR-2026-007'
                : null,
          prise_en_charge_at: dayjs().subtract(2, 'day').toDate(),
        })),
      });
      // SVI_CONSIGNE : la carcasse MM-001-001 a une décision IPM1 de mise en consigne signée (certificats SVI, e2e spec 140)
      if ((role as string) === 'SVI_CONSIGNE') {
        const svi = users.find((u) => u.email === 'svi@example.fr');
        await prisma.carcasse.update({
          where: { zacharie_carcasse_id: `${fei.numero}_MM-001-001` },
          data: {
            svi_carcasse_status: CarcasseStatus.CONSIGNE,
            svi_carcasse_status_set_at: dayjs().subtract(1, 'hour').toDate(),
            svi_ipm1_date: dayjs().subtract(1, 'hour').toDate(),
            svi_ipm1_presentee_inspection: true,
            svi_ipm1_user_id: svi?.id,
            svi_ipm1_pieces: ['Carcasse entière'],
            svi_ipm1_lesions_ou_motifs: ['Souillures telluriques'],
            svi_ipm1_decision: IPM1Decision.MISE_EN_CONSIGNE,
            svi_ipm1_duree_consigne: 48,
            svi_ipm1_signed_at: dayjs().subtract(1, 'hour').toDate(),
          },
        });
      }
      console.log(`Fei ${fei.numero} created with ${carcasses.count} carcasses (for svi)`);
    }
    // SVI_SANGLIERS : comme SVI, mais les carcasses de gros gibier sont des sangliers (MM-001-001,
    // MM-001-002, MM-001-004), sans aucun prélèvement trichine ; les deux laboratoires existent.
    // Chemin critique du circuit agréé (e2e chains/166-trichine-circuit-agree-negatif).
    if ((role as string) === 'SVI_SANGLIERS') {
      await createLaboratoiresTrichine();
      const fei = await prisma.fei.create({ data: feiTransmittedByEtgToSvi });
      await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipTransmittedByEtgToSvi).map((carcasse) =>
          carcasse.type === CarcasseType.GROS_GIBIER ? { ...carcasse, espece: 'Sanglier' } : carcasse
        ),
      });
      await prisma.carcasseIntermediaire.createMany({
        data: getCarcasses(fei).map((c) => ({
          fei_numero: fei.numero,
          numero_bracelet: c.numero_bracelet,
          zacharie_carcasse_id: c.zacharie_carcasse_id!,
          intermediaire_id: `${fei.numero}_${'2a8bc866-a709-47d9-aebe-2768fceb2ecb'}_${users.find((u) => u.email === 'etg-1@example.fr')?.id}`,
          intermediaire_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
          intermediaire_user_id: users.find((u) => u.email === 'etg-1@example.fr')?.id ?? '',
          intermediaire_role: FeiOwnerRole.ETG,
          prise_en_charge_at: dayjs().subtract(2, 'day').toDate(),
        })),
      });
      console.log(`Fei ${fei.numero} created with sangliers to sample (for svi)`);
    }
    // LABORATOIRE_FTP_RECUE : un LVD a réceptionné la FTP F-26-SVI01-0001 du SVI 1, avec deux pools sans
    // résultat (P-26-SVI01-0001 : MM-001-001 + MM-001-002, P-26-SVI01-0002 : MM-001-004). Import de
    // résultats côté laboratoire (e2e laboratoire/import-resultats).
    // SVI_TRICHINE_ALIAS : même état, avec les références internes du SVI 1 sur la FTP, le pool
    // P-26-SVI01-0002 et son échantillon E-26-SVI01-0003 (e2e svi/185-trichine-reference-interne).
    if ((role as string) === 'LABORATOIRE_FTP_RECUE' || (role as string) === 'SVI_TRICHINE_ALIAS') {
      const { laboratoire } = await createLaboratoiresTrichine();

      const fei = await prisma.fei.create({ data: feiTransmittedByEtgToSvi });
      await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipTransmittedByEtgToSvi).map((carcasse) =>
          carcasse.type === CarcasseType.GROS_GIBIER ? { ...carcasse, espece: 'Sanglier' } : carcasse
        ),
      });
      const svi = users.find((u) => u.email === 'svi@example.fr')!;
      const sviEntityId = '37a59a18-7f29-4177-a019-aafad6c73ee0'; // SVI 1
      const datePrelevement = dayjs().subtract(3, 'day').startOf('day').toDate();
      const poolsParReference: Record<string, Array<string>> = {
        'P-26-SVI01-0001': ['MM-001-001', 'MM-001-002'],
        'P-26-SVI01-0002': ['MM-001-004'],
      };
      const ftp = await prisma.trichineFTP.create({
        data: {
          numero_fiche: 'F-26-SVI01-0001',
          expediteur_user_id: svi.id,
          expediteur_entity_id: sviEntityId,
          destinataire_entity_id: laboratoire.id,
          statut_logistique: TrichineStatutLogistiqueFTP.RECUE,
          statut_analytique: TrichineStatutAnalyse.EN_COURS_ANALYSES,
          date_envoi: dayjs().subtract(2, 'day').toDate(),
        },
      });
      let sequenceEchantillon = 0;
      for (const [reference_pool, bracelets] of Object.entries(poolsParReference)) {
        const pool = await prisma.trichinePool.create({
          data: {
            reference_pool,
            cree_par_user_id: svi.id,
            cree_par_entity_id: sviEntityId,
            type: TrichineType.INITIAL,
            date_constitution: datePrelevement,
            date_reception: dayjs().subtract(1, 'day').toDate(),
            statut: TrichineStatutAnalyse.EN_COURS_ANALYSES,
          },
        });
        await prisma.trichinePoolFTP.create({ data: { pool_id: pool.id, ftp_id: ftp.id } });
        for (const bracelet of bracelets) {
          sequenceEchantillon++;
          await prisma.trichineEchantillon.create({
            data: {
              reference_echantillon: `E-26-SVI01-000${sequenceEchantillon}`,
              zacharie_carcasse_id: `${fei.numero}_${bracelet}`,
              preleve_par_user_id: svi.id,
              preleve_par_entity_id: sviEntityId,
              type: TrichineType.INITIAL,
              site_prelevement: TrichineSitePrelevement.PILIER_DIAPHRAGME,
              masse_grammes: 5,
              date_prelevement: datePrelevement,
              statut: TrichineStatutAnalyse.EN_COURS_ANALYSES,
              pool_id: pool.id,
            },
          });
        }
      }
      if ((role as string) === 'SVI_TRICHINE_ALIAS') {
        const pool = await prisma.trichinePool.findUniqueOrThrow({
          where: { reference_pool: 'P-26-SVI01-0002' },
        });
        const echantillon = await prisma.trichineEchantillon.findUniqueOrThrow({
          where: { reference_echantillon: 'E-26-SVI01-0003' },
        });
        await prisma.trichineAlias.createMany({
          data: [
            {
              entity_id: sviEntityId,
              objet_type: TrichineAliasObjet.FTP,
              ftp_id: ftp.id,
              reference: 'SVI-FTP-1',
            },
            {
              entity_id: sviEntityId,
              objet_type: TrichineAliasObjet.POOL,
              pool_id: pool.id,
              reference: 'SVI-POOL-2',
            },
            {
              entity_id: sviEntityId,
              objet_type: TrichineAliasObjet.ECHANTILLON,
              echantillon_id: echantillon.id,
              reference: 'SVI-ECH-3',
            },
          ],
        });
      }
      console.log(`FTP ${ftp.numero_fiche} reçue par ${laboratoire.nom_d_usage} (fei ${fei.numero})`);
    }
    if (role === FeiOwnerRole.COMMERCE_DE_DETAIL) {
      const fei = await prisma.fei.create({ data: feiTransmittedByPremierDetenteurToCommerceDeDetail });
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipTransmittedByPremierDetenteurToCommerceDeDetail),
      });
      console.log(`Fei ${fei.numero} created with ${carcasses.count} carcasses (for commerce de détail)`);
    }
    // Not a FeiOwnerRole value — special "SVI already closed" seed for testing read-only downstream views.
    if ((role as string) === 'SVI_CLOSED') {
      const fei = await prisma.fei.create({ data: feiClosedBySvi });
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipClosedBySvi),
      });
      // Create CarcasseIntermediaire for ETG 1 so the traçabilité chain is coherent
      await prisma.carcasseIntermediaire.createMany({
        data: getCarcasses(fei).map((c) => ({
          fei_numero: fei.numero,
          numero_bracelet: c.numero_bracelet,
          zacharie_carcasse_id: c.zacharie_carcasse_id!,
          intermediaire_id: `${fei.numero}_${'2a8bc866-a709-47d9-aebe-2768fceb2ecb'}_${users.find((u) => u.email === 'etg-1@example.fr')?.id}`,
          intermediaire_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
          intermediaire_user_id: users.find((u) => u.email === 'etg-1@example.fr')?.id ?? '',
          intermediaire_role: FeiOwnerRole.ETG,
          prise_en_charge: true,
          prise_en_charge_at: dayjs().subtract(2, 'day').toDate(),
        })),
      });
      // Set per-carcasse SVI decisions so downstream views show real decisions
      await prisma.carcasse.updateMany({
        where: { fei_numero: fei.numero },
        data: {
          svi_carcasse_status: CarcasseStatus.ACCEPTE,
          svi_carcasse_status_set_at: dayjs().subtract(2, 'day').toDate(),
          // date sans heure, le même jour que la prise en charge ETG
          svi_ipm2_date: dayjs().subtract(2, 'day').startOf('day').toDate(),
        },
      });
      console.log(`Fei ${fei.numero} created with ${carcasses.count} carcasses (SVI closed)`);
    }
    if ((role as string) === 'ETG_REFUSED') {
      const etg1User = users.find((u) => u.email === 'etg-1@example.fr');
      const etg1UserId = etg1User?.id ?? '';
      const fei = await prisma.fei.create({ data: feiRefusedByEtg });
      // Set latest_intermediaire_user_id + intermediaire_closed_by_user_id on the carcasses now
      // that we have the dynamic ETG user id (owned by entity, no specific current owner user).
      const refusedOwnership: CarcasseOwnership = {
        ...ownershipRefusedByEtg,
        latest_intermediaire_user_id: etg1UserId,
        intermediaire_closed_by_user_id: etg1UserId,
        current_owner_user_id: null,
      };
      // The carcasse refus_intermediaire_id must match the CarcasseIntermediaire.intermediaire_id
      // we create below. Format mirrors prod: "{user_id}_{fei_numero}_reception".
      const intermediaireId = `${etg1UserId}_${fei.numero}_reception`;
      const refusedAt = dayjs().subtract(1, 'day').toDate();
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, refusedOwnership).map((c) => ({
          ...c,
          svi_carcasse_status: CarcasseStatus.REFUS_ETG_COLLECTEUR,
          svi_carcasse_status_set_at: refusedAt,
          intermediaire_carcasse_refus_intermediaire_id: intermediaireId,
          intermediaire_carcasse_refus_motif: 'Présence de souillures',
          latest_intermediaire_signed_at: refusedAt,
        })),
      });
      // Create the matching CarcasseIntermediaire record (one per carcasse) for the ETG reception.
      await prisma.carcasseIntermediaire.createMany({
        data: getCarcasses(fei).map((c) => ({
          fei_numero: fei.numero,
          numero_bracelet: c.numero_bracelet,
          zacharie_carcasse_id: c.zacharie_carcasse_id!,
          intermediaire_id: intermediaireId,
          intermediaire_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
          intermediaire_user_id: etg1UserId,
          intermediaire_role: FeiOwnerRole.ETG,
          prise_en_charge: false,
          refus: 'Présence de souillures',
          decision_at: refusedAt,
          prise_en_charge_at: dayjs().subtract(1, 'day').toDate(),
        })),
      });
      console.log(`Fei ${fei.numero} created with ${carcasses.count} carcasses (ETG refused)`);
    }
    if ((role as string) === 'COMMERCE_DE_DETAIL_DELIVERED') {
      const fei = await prisma.fei.create({ data: feiDeliveredToCommerceDeDetail });
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipDeliveredToCommerceDeDetail),
      });
      console.log(
        `Fei ${fei.numero} created with ${carcasses.count} carcasses (delivered to commerce de détail)`
      );
    }
    if ((role as string) === 'ETG_TAKEN_CHARGE' || (role as string) === 'ETG_TAKEN_CHARGE_PD_HORS_LIGNE') {
      // variante hors ligne : l'examinateur a désigné le premier détenteur sans réseau
      const fei = await prisma.fei.create({
        data: {
          ...feiTakenChargeByEtg,
          ...((role as string) === 'ETG_TAKEN_CHARGE_PD_HORS_LIGNE'
            ? { premier_detenteur_offline: true }
            : {}),
        },
      });
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, {
          ...ownershipTakenChargeByEtg,
          // en prod, une carcasse prise en charge par l'ETG vaut `false`, comme une carcasse ajoutée
          ...((role as string) === 'ETG_TAKEN_CHARGE_PD_HORS_LIGNE'
            ? { intermediaire_carcasse_manquante: false }
            : {}),
        }),
      });
      await prisma.carcasseIntermediaire.createMany({
        data: getCarcasses(fei).map((c) => ({
          fei_numero: fei.numero,
          numero_bracelet: c.numero_bracelet,
          zacharie_carcasse_id: c.zacharie_carcasse_id!,
          intermediaire_id: `${fei.numero}_${'2a8bc866-a709-47d9-aebe-2768fceb2ecb'}_${users.find((u) => u.email === 'etg-1@example.fr')?.id}`,
          intermediaire_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
          intermediaire_user_id: users.find((u) => u.email === 'etg-1@example.fr')?.id ?? '',
          intermediaire_role: FeiOwnerRole.ETG,
          prise_en_charge_at: dayjs().subtract(1, 'day').toDate(),
        })),
      });
      console.log(`Fei ${fei.numero} created with ${carcasses.count} carcasses (ETG taken charge)`);
    }
    if ((role as string) === 'ETG_TAKEN_CHARGE_AND_ASSIGNED_TO_SVI') {
      const fei = await prisma.fei.create({ data: feiTakenChargeByEtgAndAssignedToSvi });
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipTakenChargeByEtgAndAssignedToSvi),
      });
      await prisma.carcasseIntermediaire.createMany({
        data: getCarcasses(fei).map((c) => ({
          fei_numero: fei.numero,
          numero_bracelet: c.numero_bracelet,
          zacharie_carcasse_id: c.zacharie_carcasse_id!,
          intermediaire_id: `${fei.numero}_${'2a8bc866-a709-47d9-aebe-2768fceb2ecb'}_${users.find((u) => u.email === 'etg-1@example.fr')?.id}`,
          intermediaire_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
          intermediaire_user_id: users.find((u) => u.email === 'etg-1@example.fr')?.id ?? '',
          intermediaire_role: FeiOwnerRole.ETG,
          prise_en_charge_at: dayjs().subtract(1, 'day').toDate(),
        })),
      });
      console.log(`Fei ${fei.numero} created with ${carcasses.count} carcasses (ETG taken charge)`);
    }
    // Propriétaires du « CCG Chasseurs » : fnc@example.fr (rôle FEDERATION) et fdc@example.fr (chasseur).
    // Une fiche y a été déposée par le premier détenteur puis sortie par l'ETG 1, qui a refusé MM-001-002 ;
    // le SVI a saisi MM-001-001. Les deux voient la fiche, sans le refus ni la saisie (« Collectées »).
    // Une seconde fiche y est encore déposée (« En cours »).
    if ((role as string) === 'FEDERATION_CCG') {
      await prisma.entityAndUserRelations.createMany({
        data: ['fnc@example.fr', 'fdc@example.fr'].map((email) => ({
          owner_id: users.find((u) => u.email === email)?.id ?? '',
          entity_id: '4f67364a-8373-49f9-a4f6-31a0d88ba27b',
          relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
          status: EntityRelationStatus.ADMIN,
        })),
      });
      // fiche de la saison en cours : la liste des fiches du chasseur n'affiche que celle-ci par défaut
      const today = dayjs().startOf('day').toDate();
      const fei = await prisma.fei.create({
        data: {
          ...feiTakenChargeByEtgAndAssignedToSvi,
          numero: 'ZACH-20250707-QZ6E0-245242',
          date_mise_a_mort: today,
        },
      });
      const devenir: Record<string, Partial<Prisma.CarcasseUncheckedCreateInput>> = {
        'MM-001-001': {
          svi_carcasse_status: CarcasseStatus.SAISIE_TOTALE,
          svi_ipm2_lesions_ou_motifs: ['Tuberculose'],
        },
        'MM-001-002': {
          svi_carcasse_status: CarcasseStatus.REFUS_ETG_COLLECTEUR,
          intermediaire_carcasse_refus_motif: 'Carcasse avariée',
        },
      };
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipTakenChargeByEtgAndAssignedToSvi).map((c) => ({
          ...c,
          date_mise_a_mort: today,
          ...devenir[c.numero_bracelet],
        })),
      });
      const etg1UserId = users.find((u) => u.email === 'etg-1@example.fr')?.id ?? '';
      await prisma.carcasseIntermediaire.createMany({
        data: getCarcasses(fei).map((c) => ({
          fei_numero: fei.numero,
          numero_bracelet: c.numero_bracelet,
          zacharie_carcasse_id: c.zacharie_carcasse_id!,
          intermediaire_id: `${fei.numero}_2a8bc866-a709-47d9-aebe-2768fceb2ecb_${etg1UserId}`,
          intermediaire_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
          intermediaire_user_id: etg1UserId,
          intermediaire_role: FeiOwnerRole.ETG,
          prise_en_charge: c.numero_bracelet !== 'MM-001-002',
          refus: c.numero_bracelet === 'MM-001-002' ? 'Carcasse avariée' : null,
          prise_en_charge_at: '2025-07-08T09:30:00.000Z',
        })),
      });
      console.log(`Fei ${fei.numero} created with ${carcasses.count} carcasses (déposées au CCG de la FDC)`);
      // seconde fiche, encore dans la chambre froide : aucun détenteur suivant ne l'a prise en charge
      const feiEnCours = await prisma.fei.create({
        data: {
          ...feiValidatedByPremierDetenteur,
          numero: 'ZACH-20250707-QZ6E0-245243',
          date_mise_a_mort: today,
        },
      });
      const carcassesEnCours = await prisma.carcasse.createMany({
        data: getCarcasses(feiEnCours, ownershipValidatedByPremierDetenteur).map((c) => ({
          ...c,
          date_mise_a_mort: today,
        })),
      });
      console.log(
        `Fei ${feiEnCours.numero} created with ${carcassesEnCours.count} carcasses (encore au CCG)`
      );
    }
    // Tableau de bord ETG 1 : une fiche du jour (saison en cours), 3 daims + 1 lot de 10 pigeons.
    //   - MM-001-001 : acceptée, saisie totale pour balle d'abdomen (motif BPH et disqualifiant)
    //   - MM-001-002 : refusée par l'ETG
    //   - MM-001-003 : lot de 10 pigeons, 8 acceptés, 2 saisis par le SVI
    //   - MM-001-004 : acceptée, acceptée par le SVI
    if ((role as string) === 'ETG_TABLEAU_DE_BORD') {
      const etgUserId = users.find((u) => u.email === 'etg-1@example.fr')?.id ?? '';
      const fei = await prisma.fei.create({
        data: { ...feiTakenChargeByEtg, numero: 'ZACH-20250707-QZ6E0-235244' },
      });
      const today = dayjs().startOf('day').toDate();
      const svi: Record<string, Partial<Prisma.CarcasseUncheckedCreateInput>> = {
        'MM-001-001': {
          svi_carcasse_status: CarcasseStatus.SAISIE_TOTALE,
          svi_ipm2_lesions_ou_motifs: ["Souillures d'origine digestive liées à une balle d'abdomen"],
        },
        'MM-001-002': {
          svi_carcasse_status: CarcasseStatus.REFUS_ETG_COLLECTEUR,
          intermediaire_carcasse_refus_motif: 'Carcasse avariée',
        },
        'MM-001-003': {
          svi_carcasse_status: CarcasseStatus.SAISIE_PARTIELLE,
          svi_ipm2_nombre_animaux: 2,
          svi_ipm2_lesions_ou_motifs: ['Odeur anormale'],
        },
        'MM-001-004': { svi_carcasse_status: CarcasseStatus.ACCEPTE },
      };
      const carcasses = getCarcasses(fei, ownershipTakenChargeByEtg).map((c) => ({
        ...c,
        date_mise_a_mort: today,
        ...svi[c.numero_bracelet],
      }));
      await prisma.carcasse.createMany({ data: carcasses });
      await prisma.carcasseIntermediaire.createMany({
        data: carcasses.map((c) => ({
          fei_numero: fei.numero,
          numero_bracelet: c.numero_bracelet,
          zacharie_carcasse_id: c.zacharie_carcasse_id!,
          intermediaire_id: `${fei.numero}_${'2a8bc866-a709-47d9-aebe-2768fceb2ecb'}_${etgUserId}`,
          intermediaire_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
          intermediaire_user_id: etgUserId,
          intermediaire_role: FeiOwnerRole.ETG,
          prise_en_charge_at: dayjs().subtract(1, 'day').toDate(),
          ...(c.numero_bracelet === 'MM-001-002'
            ? { refus: 'Carcasse avariée', prise_en_charge: false }
            : { prise_en_charge: true }),
          ...(c.numero_bracelet === 'MM-001-003' ? { check_manuel: true, nombre_d_animaux_acceptes: 8 } : {}),
        })),
      });
      console.log(`Fei ${fei.numero} created with ${carcasses.length} carcasses (ETG tableau de bord)`);
    }
    if ((role as string) === 'COLLECTEUR_TAKEN_CHARGE') {
      const fei = await prisma.fei.create({ data: feiTakenChargeByCollecteur });
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipTakenChargeByCollecteur),
      });
      await prisma.carcasseIntermediaire.createMany({
        data: getCarcasses(fei).map((c) => ({
          fei_numero: fei.numero,
          numero_bracelet: c.numero_bracelet,
          zacharie_carcasse_id: c.zacharie_carcasse_id!,
          intermediaire_id: `${fei.numero}_${'a447bab1-8796-48a4-b955-3a5466116bca'}_${users.find((u) => u.email === 'collecteur-pro@example.fr')?.id}`,
          intermediaire_entity_id: 'a447bab1-8796-48a4-b955-3a5466116bca',
          intermediaire_user_id: users.find((u) => u.email === 'collecteur-pro@example.fr')?.id ?? '',
          intermediaire_role: FeiOwnerRole.COLLECTEUR_PRO,
          prise_en_charge_at: dayjs().subtract(1, 'day').toDate(),
        })),
      });
      console.log(`Fei ${fei.numero} created with ${carcasses.count} carcasses (Collecteur taken charge)`);
    }
    // 3 fiches prises en charge par ETG 1, pour les filtres rapides de sa liste de carcasses :
    //   - 600001 : Pierre Petit, via Collecteur Pro 1
    //   - 600002 : Marie Martin, en direct (sans collecteur)
    //   - 600003 : Marie Martin, via Collecteur Pro 2
    if ((role as string) === 'ETG_FILTRES_RAPIDES') {
      const etgUserId = users.find((u) => u.email === 'etg-1@example.fr')?.id ?? '';
      const collecteurUserId = users.find((u) => u.email === 'collecteur-pro@example.fr')?.id ?? '';
      const fiches = [
        {
          numero: 'ZACH-20250707-QZ6E0-600001',
          pd: 'Pierre Petit',
          collecteurEntityId: 'a447bab1-8796-48a4-b955-3a5466116bca',
        },
        { numero: 'ZACH-20250707-QZ6E0-600002', pd: 'Marie Martin', collecteurEntityId: null },
        {
          numero: 'ZACH-20250707-QZ6E0-600003',
          pd: 'Marie Martin',
          collecteurEntityId: '94684af1-ac01-46eb-8ff4-18dcb7ff560c',
        },
      ];
      for (const fiche of fiches) {
        const fei = await prisma.fei.create({
          data: { ...feiTakenChargeByEtg, numero: fiche.numero, premier_detenteur_name_cache: fiche.pd },
        });
        await prisma.carcasse.createMany({ data: getCarcasses(fei, ownershipTakenChargeByEtg) });
        const intermediaires: Array<{
          entityId: string;
          userId: string;
          role: FeiOwnerRole;
          daysAgo: number;
        }> = [
          {
            entityId: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
            userId: etgUserId,
            role: FeiOwnerRole.ETG,
            daysAgo: 1,
          },
        ];
        if (fiche.collecteurEntityId) {
          intermediaires.push({
            entityId: fiche.collecteurEntityId,
            userId: collecteurUserId,
            role: FeiOwnerRole.COLLECTEUR_PRO,
            daysAgo: 2,
          });
        }
        for (const intermediaire of intermediaires) {
          await prisma.carcasseIntermediaire.createMany({
            data: getCarcasses(fei).map((c) => ({
              fei_numero: fei.numero,
              numero_bracelet: c.numero_bracelet,
              zacharie_carcasse_id: c.zacharie_carcasse_id!,
              intermediaire_id: `${fei.numero}_${intermediaire.entityId}_${intermediaire.userId}`,
              intermediaire_entity_id: intermediaire.entityId,
              intermediaire_user_id: intermediaire.userId,
              intermediaire_role: intermediaire.role,
              prise_en_charge_at: dayjs().subtract(intermediaire.daysAgo, 'day').toDate(),
              created_at: dayjs().subtract(intermediaire.daysAgo, 'day').toDate(),
            })),
          });
        }
      }
      console.log('ETG_FILTRES_RAPIDES seeded: 3 fiches prises en charge par ETG 1');
    }
    if ((role as string) === 'PREMIER_DETENTEUR_WITH_PARTAGE') {
      const fei = await prisma.fei.create({ data: feiValidatedByExaminateur });
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipValidatedByExaminateur),
      });
      const pdUser = users.find((u) => u.email === 'premier-detenteur@example.fr');
      if (pdUser) {
        const apiKeyPd = await prisma.apiKey.create({
          data: {
            name: 'Test API Key Partage PD',
            description: 'Clé pour test partage-de-mes-donnees PD',
            private_key: 'test-private-key-partage-pd',
            public_key: 'test-public-key-partage-pd',
            active: true,
            scopes: [ApiKeyScope.FEI_READ_FOR_USER, ApiKeyScope.CARCASSE_READ_FOR_USER],
          },
        });
        await prisma.apiKeyApprovalByUserOrEntity.create({
          data: {
            api_key_id: apiKeyPd.id,
            user_id: pdUser.id,
            status: 'PENDING',
          },
        });
      }
      console.log(`Fei ${fei.numero} created with ${carcasses.count} carcasses (PD with partage approval)`);
    }
    // Seeds three fei in the three chasseur-visible states (À compléter / En cours / Clôturée)
    // all involving the same chasseur (Pierre Petit, premier-detenteur@example.fr).
    // Used by the fiches-list sorting test to assert the implicit order
    // `feisAssigned ++ feisOngoing ++ feisDone` in chasseur-fiches.tsx.
    if ((role as string) === 'CHASSEUR_MULTI_STATUS') {
      // 1. À compléter — fiche validée par l'examinateur, en attente du PD.
      //    For Pierre, fei.fei_next_owner_user_id === user.id → "feisToTake" → simpleStatus "À compléter".
      const feiACompleter = await prisma.fei.create({ data: feiValidatedByExaminateur });
      await prisma.carcasse.createMany({
        data: getCarcasses(feiACompleter, ownershipValidatedByExaminateur),
      });

      // 2. En cours — fiche transmise par PD et déjà reçue par l'ETG.
      //    For Pierre, carcasse.current_owner_role === ETG (downstream) → simpleStatus default "En cours".
      const feiEnCours = await prisma.fei.create({ data: feiTakenChargeByEtg });
      await prisma.carcasse.createMany({ data: getCarcasses(feiEnCours, ownershipTakenChargeByEtg) });
      await prisma.carcasseIntermediaire.createMany({
        data: getCarcasses(feiEnCours).map((c) => ({
          fei_numero: feiEnCours.numero,
          numero_bracelet: c.numero_bracelet,
          zacharie_carcasse_id: c.zacharie_carcasse_id!,
          intermediaire_id: `${feiEnCours.numero}_${'2a8bc866-a709-47d9-aebe-2768fceb2ecb'}_${users.find((u) => u.email === 'etg-1@example.fr')?.id}`,
          intermediaire_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
          intermediaire_user_id: users.find((u) => u.email === 'etg-1@example.fr')?.id ?? '',
          intermediaire_role: FeiOwnerRole.ETG,
          prise_en_charge_at: dayjs().subtract(1, 'day').toDate(),
        })),
      });

      // 3. Clôturée — fiche fermée par SVI.
      const feiCloturee = await prisma.fei.create({ data: feiClosedBySvi });
      await prisma.carcasse.createMany({ data: getCarcasses(feiCloturee, ownershipClosedBySvi) });
      await prisma.carcasseIntermediaire.createMany({
        data: getCarcasses(feiCloturee).map((c) => ({
          fei_numero: feiCloturee.numero,
          numero_bracelet: c.numero_bracelet,
          zacharie_carcasse_id: c.zacharie_carcasse_id!,
          intermediaire_id: `${feiCloturee.numero}_${'2a8bc866-a709-47d9-aebe-2768fceb2ecb'}_${users.find((u) => u.email === 'etg-1@example.fr')?.id}`,
          intermediaire_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
          intermediaire_user_id: users.find((u) => u.email === 'etg-1@example.fr')?.id ?? '',
          intermediaire_role: FeiOwnerRole.ETG,
          prise_en_charge_at: dayjs().subtract(11, 'day').toDate(),
        })),
      });

      console.log(
        `CHASSEUR_MULTI_STATUS seeded: ${feiACompleter.numero}, ${feiEnCours.numero}, ${feiCloturee.numero}`
      );
    }
    // Seeds several fiches in the same "À compléter" state for the same chasseur
    // (Pierre Petit, premier-detenteur@example.fr) so the chasseur fiches list spans
    // multiple pages once ITEMS_PER_PAGE is lowered in test mode. Used by the pagination test.
    if ((role as string) === 'CHASSEUR_MANY_FICHES') {
      const count = 5;
      for (let i = 1; i <= count; i++) {
        const fei = await prisma.fei.create({
          data: { ...feiValidatedByExaminateur, numero: `ZACH-20250707-QZ6E0-30000${i}` },
        });
        await prisma.carcasse.createMany({ data: getCarcasses(fei, ownershipValidatedByExaminateur) });
      }
      console.log(`CHASSEUR_MANY_FICHES seeded: ${count} fiches À compléter`);
    }
    // examinateur@example.fr est rattaché au maximum d'associations de chasse (10, dont une demande en attente)
    if ((role as string) === 'CHASSEUR_10_ASSOCIATIONS') {
      const examinateur = users.find((u) => u.email === 'examinateur@example.fr')!;
      for (let i = 1; i <= 10; i++) {
        const association = await prisma.entity.create({
          data: {
            raison_sociale: `Association limite ${i}`,
            nom_d_usage: `Association limite ${i}`,
            type: EntityTypes.PREMIER_DETENTEUR,
            zacharie_compatible: true,
            address_ligne_1: `${i} rue des Chasseurs`,
            code_postal: '75000',
            ville: 'Paris',
          },
        });
        await prisma.entityAndUserRelations.create({
          data: {
            owner_id: examinateur.id,
            entity_id: association.id,
            relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
            status: i === 10 ? EntityRelationStatus.REQUESTED : EntityRelationStatus.ADMIN,
          },
        });
      }
      console.log('CHASSEUR_10_ASSOCIATIONS seeded: examinateur rattaché à 10 associations');
    }
    if ((role as string) === 'ETG_ALL_REFUSED_TO_SVI') {
      const fei = await prisma.fei.create({ data: feiAllRefusedByEtgToSvi });
      const carcasses = await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipAllRefusedByEtgToSvi),
      });
      await prisma.carcasseIntermediaire.createMany({
        data: getCarcasses(fei).map((c) => ({
          fei_numero: fei.numero,
          numero_bracelet: c.numero_bracelet,
          zacharie_carcasse_id: c.zacharie_carcasse_id!,
          intermediaire_id: `${fei.numero}_${'2a8bc866-a709-47d9-aebe-2768fceb2ecb'}_${users.find((u) => u.email === 'etg-1@example.fr')?.id}`,
          intermediaire_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
          intermediaire_user_id: users.find((u) => u.email === 'etg-1@example.fr')?.id ?? '',
          intermediaire_role: FeiOwnerRole.ETG,
          prise_en_charge_at: dayjs().subtract(2, 'day').toDate(),
        })),
      });
      await prisma.carcasse.updateMany({
        where: { fei_numero: fei.numero },
        data: {
          intermediaire_carcasse_refus_intermediaire_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
          intermediaire_carcasse_refus_motif: 'Présence de souillures',
        },
      });
      console.log(`Fei ${fei.numero} created with ${carcasses.count} carcasses (ETG all refused to SVI)`);
    }
    // Tableau de bord des fédérations : trois fiches de la saison en cours, toutes prises en
    // charge par l'ETG (circuit agréé), chacune avec 3 carcasses grand gibier et 1 lot de
    // 10 pigeons.
    //   - Allier (03) et Ardèche (07) par Marie Martin → comptées
    //   - Allier (03) par le compte admin Zacharie → exclue (fiche de test / tuto vidéo)
    //   - Ain (01) par Pierre Petit, signée par l'examinateur mais jamais transmise → Pierre Petit
    //     n'est pas un examinateur actif
    // La fiche admin a exactement la même forme que celle de l'Allier : si l'exclusion des
    // comptes admin régresse, les chiffres de l'Allier doublent.
    if ((role as string) === 'FEDERATION_STATS') {
      const adminUserId = users.find((u) => u.email === 'admin@example.fr')?.id ?? '';

      const feiAllier = await prisma.fei.create({ data: feiFederationAllier });
      await prisma.carcasse.createMany({ data: getCarcasses(feiAllier, ownershipTakenChargeByEtg) });
      // Une carcasse grand gibier saisie pour un motif BPH → taux de saisie GG 33,3 % sur l'Allier.
      await prisma.carcasse.update({
        where: { zacharie_carcasse_id: `${feiAllier.numero}_MM-001-001` },
        data: {
          svi_carcasse_status: CarcasseStatus.SAISIE_TOTALE,
          svi_carcasse_status_set_at: dayjs().toDate(),
          svi_ipm2_lesions_ou_motifs: ['Souillures telluriques'],
        },
      });

      const feiArdeche = await prisma.fei.create({ data: feiFederationArdeche });
      await prisma.carcasse.createMany({ data: getCarcasses(feiArdeche, ownershipTakenChargeByEtg) });

      const feiAdmin = await prisma.fei.create({
        data: {
          ...feiFederationAllier,
          numero: 'ZACH-20250707-QZ6E0-400003',
          created_by_user_id: adminUserId,
          examinateur_initial_user_id: adminUserId,
          premier_detenteur_user_id: adminUserId,
          premier_detenteur_name_cache: 'Alice Admin',
        },
      });
      await prisma.carcasse.createMany({ data: getCarcasses(feiAdmin, ownershipTakenChargeByEtg) });
      await prisma.carcasse.updateMany({
        where: { fei_numero: feiAdmin.numero, type: CarcasseType.GROS_GIBIER },
        data: {
          svi_carcasse_status: CarcasseStatus.SAISIE_TOTALE,
          svi_carcasse_status_set_at: dayjs().toDate(),
          svi_ipm2_lesions_ou_motifs: ['Souillures telluriques'],
        },
      });

      // Sans carcasse : les chiffres de valorisation et sanitaires restent ceux de l'Allier et de l'Ardèche.
      const feiAinNonTransmise = await prisma.fei.create({ data: feiFederationAinNonTransmise });

      console.log(
        `FEDERATION_STATS seeded: ${feiAllier.numero} (03), ${feiArdeche.numero} (07), ${feiAdmin.numero} (03, admin, exclue), ${feiAinNonTransmise.numero} (01, non transmise)`
      );
    }

    // Une fiche de l'Allier transmise par le premier détenteur à un commerce de détail (circuit
    // non agréé) : le commerce ne prend jamais en charge, le premier détenteur reste propriétaire courant.
    if ((role as string) === 'FEDERATION_STATS_CIRCUIT_COURT') {
      const fei = await prisma.fei.create({
        data: { ...feiFederationAllier, numero: 'ZACH-20250707-QZ6E0-400005' },
      });
      await prisma.carcasse.createMany({
        data: getCarcasses(fei, ownershipTransmittedByPremierDetenteurToCommerceDeDetail),
      });
      console.log(`FEDERATION_STATS_CIRCUIT_COURT seeded: ${fei.numero} (03, commerce de détail)`);
    }
  }

  console.log('Database populated successfully');
}

// lancé en CLI (`tsx ./scripts/populate-test-db.ts --role=ETG`) ; importé par l'API de test, il ne fait rien
if (process.argv[1]?.endsWith('populate-test-db.ts')) {
  const roleArg = process.argv.find((arg) => arg.includes('--role'))?.split('=')[1];
  console.log('Populate db with role', roleArg);
  populateDb(roleArg as FeiOwnerRole);
}

// Les champs de propriété / transmission ont été retirés de la Fei : ils vivent désormais
// sur la Carcasse. Chaque fixture de Fei ne porte donc plus que les champs valides de Fei
// (métadonnées + examinateur initial + identité du premier détenteur), et les champs de
// propriété sont définis dans des objets `ownership...` appliqués à chaque carcasse.
type CarcasseOwnership = Partial<Prisma.CarcasseUncheckedCreateInput>;

// L'examinateur désigne directement le premier détenteur (examinateur-select-next) : il n'y a plus
// d'étape « prendre en charge ». À ce stade la carcasse appartient donc DÉJÀ au premier détenteur
// (current_owner = PREMIER_DETENTEUR), sans next_owner ni prev_owner — c'est l'état « à compléter »
// côté PD, qui débloque canEditAsPremierDetenteur.
const feiValidatedByExaminateur: Prisma.FeiUncheckedCreateInput = {
  numero: 'ZACH-20250707-QZ6E0-155242',
  date_mise_a_mort: '2025-07-07T00:00:00.000Z',
  commune_mise_a_mort: '03510 CHASSENARD',
  created_by_user_id: 'QZ6E0',
  examinateur_initial_user_id: 'QZ6E0',
  examinateur_initial_approbation_mise_sur_le_marche: true,
  examinateur_initial_date_approbation_mise_sur_le_marche: '2025-07-07T13:52:52.026Z',
  heure_mise_a_mort_premiere_carcasse: '12:12',
  heure_evisceration_derniere_carcasse: '12:14',
  premier_detenteur_user_id: '0Y545',
  premier_detenteur_name_cache: 'Pierre Petit',
};

const ownershipValidatedByExaminateur: CarcasseOwnership = {
  current_owner_user_id: '0Y545',
  current_owner_user_name_cache: 'Pierre Petit',
  current_owner_role: FeiOwnerRole.PREMIER_DETENTEUR,
};

const feiValidatedByPremierDetenteur: Prisma.FeiUncheckedCreateInput = {
  ...feiValidatedByExaminateur,
  numero: 'ZACH-20250707-QZ6E0-165242',
  premier_detenteur_user_id: '0Y545',
};

const ownershipValidatedByPremierDetenteur: CarcasseOwnership = {
  ...ownershipValidatedByExaminateur,
  current_owner_user_id: '0Y545',
  current_owner_user_name_cache: 'Pierre Petit',
  current_owner_role: FeiOwnerRole.PREMIER_DETENTEUR,
  next_owner_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
  next_owner_role: FeiOwnerRole.ETG,
  prev_owner_user_id: 'QZ6E0',
  prev_owner_entity_id: null,
  prev_owner_role: FeiOwnerRole.EXAMINATEUR_INITIAL,
  premier_detenteur_depot_entity_id: '4f67364a-8373-49f9-a4f6-31a0d88ba27b',
  premier_detenteur_depot_entity_name_cache: 'CCG Chasseurs',
  premier_detenteur_prochain_detenteur_id_cache: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
  premier_detenteur_prochain_detenteur_role_cache: FeiOwnerRole.ETG,
  premier_detenteur_depot_type: DepotType.CCG,
  premier_detenteur_transport_type: TransportType.COLLECTEUR_PRO,
  premier_detenteur_depot_ccg_at: '2025-07-07T15:47:00.000Z',
};

const feiValidatedByPremierDetenteurToCollecteur: Prisma.FeiUncheckedCreateInput = {
  ...feiValidatedByPremierDetenteur,
  numero: 'ZACH-20250707-QZ6E0-175242',
};

const ownershipValidatedByPremierDetenteurToCollecteur: CarcasseOwnership = {
  ...ownershipValidatedByPremierDetenteur,
  next_owner_entity_id: 'a447bab1-8796-48a4-b955-3a5466116bca',
  next_owner_role: FeiOwnerRole.COLLECTEUR_PRO,
  premier_detenteur_prochain_detenteur_id_cache: 'a447bab1-8796-48a4-b955-3a5466116bca',
  premier_detenteur_prochain_detenteur_role_cache: FeiOwnerRole.COLLECTEUR_PRO,
};

// Le premier détenteur est l'examinateur initial lui-même (Marie Martin / QZ6E0) :
// côté ETG, le bloc « Premier Détenteur » doit montrer le nom + contact de l'examinateur.
const feiPremierDetenteurEstExaminateur: Prisma.FeiUncheckedCreateInput = {
  ...feiValidatedByPremierDetenteur,
  numero: 'ZACH-20250707-QZ6E0-165243',
  premier_detenteur_user_id: 'QZ6E0',
  premier_detenteur_name_cache: 'Marie Martin',
};

const ownershipPremierDetenteurEstExaminateur: CarcasseOwnership = {
  ...ownershipValidatedByPremierDetenteur,
  current_owner_user_id: 'QZ6E0',
  current_owner_user_name_cache: 'Marie Martin',
};

// Le premier détenteur est une association de chasse (entité) : côté ETG, le bloc
// « Premier Détenteur » doit montrer les infos de l'association, pas celles d'un individu.
const feiPremierDetenteurEstAssociation: Prisma.FeiUncheckedCreateInput = {
  ...feiValidatedByPremierDetenteur,
  numero: 'ZACH-20250707-QZ6E0-165244',
  premier_detenteur_entity_id: '5b916331-632e-4c29-be2e-12a834e92688',
  premier_detenteur_user_id: 'QZ6E0',
  premier_detenteur_name_cache: 'Association de chasseurs',
};

const ownershipPremierDetenteurEstAssociation: CarcasseOwnership = {
  ...ownershipValidatedByPremierDetenteur,
};

const feiTransmittedByEtgToSvi: Prisma.FeiUncheckedCreateInput = {
  ...feiValidatedByPremierDetenteur,
  numero: 'ZACH-20250707-QZ6E0-185242',
};

const ownershipTransmittedByEtgToSvi: CarcasseOwnership = {
  ...ownershipValidatedByPremierDetenteur,
  current_owner_entity_id: '37a59a18-7f29-4177-a019-aafad6c73ee0',
  current_owner_entity_name_cache: 'SVI 1',
  current_owner_role: FeiOwnerRole.SVI,
  current_owner_user_id: null,
  current_owner_user_name_cache: null,
  prev_owner_user_id: null,
  prev_owner_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
  prev_owner_role: FeiOwnerRole.ETG,
  next_owner_entity_id: null,
  next_owner_role: null,
  svi_assigned_at: dayjs().subtract(1, 'day').toDate(),
  svi_entity_id: '37a59a18-7f29-4177-a019-aafad6c73ee0',
  latest_intermediaire_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
  latest_intermediaire_name_cache: 'ETG 1',
};

const feiTransmittedByPremierDetenteurToCommerceDeDetail: Prisma.FeiUncheckedCreateInput = {
  ...feiValidatedByPremierDetenteur,
  numero: 'ZACH-20250707-QZ6E0-195242',
};

const ownershipTransmittedByPremierDetenteurToCommerceDeDetail: CarcasseOwnership = {
  ...ownershipValidatedByPremierDetenteur,
  next_owner_entity_id: 'b5d31c7f-5e5a-4c2c-9e37-1e6b2d8c4f10',
  next_owner_role: FeiOwnerRole.COMMERCE_DE_DETAIL,
  premier_detenteur_prochain_detenteur_id_cache: 'b5d31c7f-5e5a-4c2c-9e37-1e6b2d8c4f10',
  premier_detenteur_prochain_detenteur_role_cache: FeiOwnerRole.COMMERCE_DE_DETAIL,
};

const feiDeliveredToCommerceDeDetail: Prisma.FeiUncheckedCreateInput = {
  ...feiTransmittedByPremierDetenteurToCommerceDeDetail,
  numero: 'ZACH-20250707-QZ6E0-255242',
  consommateur_final_usage_domestique: dayjs().subtract(1, 'day').toDate(),
};

const ownershipDeliveredToCommerceDeDetail: CarcasseOwnership = {
  ...ownershipTransmittedByPremierDetenteurToCommerceDeDetail,
  consommateur_final_usage_domestique: dayjs().subtract(1, 'day').toDate(),
  current_owner_user_id: null,
  current_owner_user_name_cache: null,
  current_owner_entity_id: 'b5d31c7f-5e5a-4c2c-9e37-1e6b2d8c4f10',
  current_owner_entity_name_cache: 'Commerce de Détail 1',
  current_owner_role: FeiOwnerRole.COMMERCE_DE_DETAIL,
  prev_owner_user_id: '0Y545',
  prev_owner_role: FeiOwnerRole.PREMIER_DETENTEUR,
  next_owner_entity_id: null,
  next_owner_role: null,
};

const feiTakenChargeByEtg: Prisma.FeiUncheckedCreateInput = {
  ...feiValidatedByPremierDetenteur,
  numero: 'ZACH-20250707-QZ6E0-235242',
};

const ownershipTakenChargeByEtg: CarcasseOwnership = {
  ...ownershipValidatedByPremierDetenteur,
  current_owner_user_id: null,
  current_owner_user_name_cache: null,
  current_owner_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
  current_owner_entity_name_cache: 'ETG 1',
  current_owner_role: FeiOwnerRole.ETG,
  prev_owner_user_id: '0Y545',
  prev_owner_role: FeiOwnerRole.PREMIER_DETENTEUR,
  next_owner_entity_id: null,
  next_owner_role: null,
  latest_intermediaire_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
  latest_intermediaire_name_cache: 'ETG 1',
};

const feiTakenChargeByEtgAndAssignedToSvi: Prisma.FeiUncheckedCreateInput = {
  ...feiTakenChargeByEtg,
  numero: 'ZACH-20250707-QZ6E0-235243',
};

const ownershipTakenChargeByEtgAndAssignedToSvi: CarcasseOwnership = {
  ...ownershipTakenChargeByEtg,
  svi_assigned_at: dayjs().subtract(1, 'day').toDate(),
  svi_entity_id: '37a59a18-7f29-4177-a019-aafad6c73ee0',
  next_owner_entity_id: '37a59a18-7f29-4177-a019-aafad6c73ee0',
  next_owner_role: FeiOwnerRole.SVI,
  latest_intermediaire_entity_id: '37a59a18-7f29-4177-a019-aafad6c73ee0',
  latest_intermediaire_name_cache: 'SVI 1',
};

const feiTakenChargeByCollecteur: Prisma.FeiUncheckedCreateInput = {
  ...feiValidatedByPremierDetenteurToCollecteur,
  numero: 'ZACH-20250707-QZ6E0-245242',
};

const ownershipTakenChargeByCollecteur: CarcasseOwnership = {
  ...ownershipValidatedByPremierDetenteurToCollecteur,
  current_owner_user_id: null,
  current_owner_user_name_cache: null,
  current_owner_entity_id: 'a447bab1-8796-48a4-b955-3a5466116bca',
  current_owner_entity_name_cache: 'Collecteur Pro 1',
  current_owner_role: FeiOwnerRole.COLLECTEUR_PRO,
  prev_owner_user_id: '0Y545',
  prev_owner_role: FeiOwnerRole.PREMIER_DETENTEUR,
  next_owner_entity_id: null,
  next_owner_role: null,
  latest_intermediaire_entity_id: 'a447bab1-8796-48a4-b955-3a5466116bca',
  latest_intermediaire_name_cache: 'Collecteur Pro 1',
};

const feiClosedBySvi: Prisma.FeiUncheckedCreateInput = {
  ...feiTransmittedByEtgToSvi,
  numero: 'ZACH-20250707-QZ6E0-205242',
};

const ownershipClosedBySvi: CarcasseOwnership = {
  ...ownershipTransmittedByEtgToSvi,
  svi_assigned_at: dayjs().subtract(12, 'day').toDate(),
  svi_closed_at: dayjs().subtract(2, 'day').toDate(),
  // SVI users created via createUserId are dynamic; real closure would set svi_closed_by_user_id.
  // For fixture simplicity we leave it null; assert on svi_closed_at in tests.
};

const feiAllRefusedByEtgToSvi: Prisma.FeiUncheckedCreateInput = {
  ...feiTransmittedByEtgToSvi,
  numero: 'ZACH-20250707-QZ6E0-225242',
};

const ownershipAllRefusedByEtgToSvi: CarcasseOwnership = {
  ...ownershipTransmittedByEtgToSvi,
};

const feiRefusedByEtg: Prisma.FeiUncheckedCreateInput = {
  ...feiValidatedByPremierDetenteur,
  numero: 'ZACH-20250707-QZ6E0-215242',
};

// When ETG refuses all carcasses, the fiche STAYS at the ETG (terminal state with
// intermediaire_closed_at set) — it does NOT get sent back to the PD.
const ownershipRefusedByEtg: CarcasseOwnership = {
  ...ownershipValidatedByPremierDetenteur,
  current_owner_role: FeiOwnerRole.ETG,
  current_owner_user_id: null,
  current_owner_user_name_cache: null,
  current_owner_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
  current_owner_entity_name_cache: 'ETG 1',
  prev_owner_user_id: '0Y545',
  prev_owner_entity_id: null,
  prev_owner_role: FeiOwnerRole.PREMIER_DETENTEUR,
  next_owner_user_id: null,
  next_owner_user_name_cache: null,
  next_owner_entity_id: null,
  next_owner_role: null,
  intermediaire_closed_at: dayjs().subtract(1, 'day').toDate(),
  intermediaire_closed_by_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
  latest_intermediaire_entity_id: '2a8bc866-a709-47d9-aebe-2768fceb2ecb',
  latest_intermediaire_name_cache: 'ETG 1',
};

// Tableau de bord des fédérations (FDC / FRC / FNC) : les statistiques ne portent que sur la
// saison de chasse en cours. Les autres fixtures sont datées du 07/07/2025 et n'y apparaissent
// donc jamais — d'où ces fiches datées d'aujourd'hui. Le segment date du numéro de fiche est
// inerte (rien ne le parse), seul `date_mise_a_mort` compte pour les statistiques.
const feiFederationAllier: Prisma.FeiUncheckedCreateInput = {
  numero: 'ZACH-20250707-QZ6E0-400001',
  date_mise_a_mort: dayjs().toDate(),
  commune_mise_a_mort: '03510 CHASSENARD',
  created_by_user_id: 'QZ6E0',
  examinateur_initial_user_id: 'QZ6E0',
  examinateur_initial_approbation_mise_sur_le_marche: true,
  examinateur_initial_date_approbation_mise_sur_le_marche: dayjs().toDate(),
  heure_mise_a_mort_premiere_carcasse: '12:12',
  heure_evisceration_derniere_carcasse: '12:14',
  premier_detenteur_user_id: '0Y545',
  premier_detenteur_name_cache: 'Pierre Petit',
};

const feiFederationArdeche: Prisma.FeiUncheckedCreateInput = {
  ...feiFederationAllier,
  numero: 'ZACH-20250707-QZ6E0-400002',
  commune_mise_a_mort: '07430 DAVEZIEUX',
};

const feiFederationAinNonTransmise: Prisma.FeiUncheckedCreateInput = {
  ...feiFederationAllier,
  numero: 'ZACH-20250707-0Y545-400004',
  commune_mise_a_mort: '01000 BOURG-EN-BRESSE',
  created_by_user_id: '0Y545',
  examinateur_initial_user_id: '0Y545',
};

// Laboratoires de la recherche de trichine : « Laboratoire 1 » (LVD, laboratoire@example.fr) et
// « LNR Parasites » (LNR, lnr@example.fr), destinataire des FTP de confirmation.
async function createLaboratoiresTrichine() {
  const laboratoire = await prisma.entity.create({
    data: {
      raison_sociale: 'Laboratoire 1',
      nom_d_usage: 'Laboratoire 1',
      siret: '12345678901234',
      type: EntityTypes.LABORATOIRE,
      is_lnr: false,
      code_trichine: 'LV01',
      zacharie_compatible: true,
      address_ligne_1: '12 rue des analyses',
      code_postal: '03000',
      ville: 'Moulins',
    },
  });
  const laborantin = await prisma.user.create({
    data: {
      id: await createUserId(),
      email: 'laboratoire@example.fr',
      roles: [UserRoles.LABORATOIRE],
      activated: true,
      activated_at: dayjs().toDate(),
      prenom: 'Claire',
      nom_de_famille: 'Garcia',
      addresse_ligne_1: '12 rue des analyses',
      code_postal: '03000',
      ville: 'Moulins',
      telephone: '0606060630',
      onboarded_at: dayjs().toDate(),
    },
  });
  await prisma.password.create({
    data: { user_id: laborantin.id, password: await getTestPasswordHash() },
  });
  await prisma.entityAndUserRelations.create({
    data: {
      owner_id: laborantin.id,
      entity_id: laboratoire.id,
      relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
      status: EntityRelationStatus.ADMIN,
    },
  });
  // LNR : destinataire de la FTP de confirmation générée sur un non négatif
  const lnr = await prisma.entity.create({
    data: {
      raison_sociale: 'LNR Parasites',
      nom_d_usage: 'LNR Parasites',
      siret: '12345678901235',
      type: EntityTypes.LABORATOIRE,
      is_lnr: true,
      code_trichine: 'LN01',
      zacharie_compatible: true,
      address_ligne_1: '14 rue Pierre et Marie Curie',
      code_postal: '94700',
      ville: 'Maisons-Alfort',
    },
  });
  const laborantinLnr = await prisma.user.create({
    data: {
      id: await createUserId(),
      email: 'lnr@example.fr',
      roles: [UserRoles.LABORATOIRE],
      activated: true,
      activated_at: dayjs().toDate(),
      prenom: 'Louis',
      nom_de_famille: 'Martin',
      addresse_ligne_1: '14 rue Pierre et Marie Curie',
      code_postal: '94700',
      ville: 'Maisons-Alfort',
      telephone: '0606060631',
      onboarded_at: dayjs().toDate(),
    },
  });
  await prisma.password.create({
    data: { user_id: laborantinLnr.id, password: await getTestPasswordHash() },
  });
  await prisma.entityAndUserRelations.create({
    data: {
      owner_id: laborantinLnr.id,
      entity_id: lnr.id,
      relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
      status: EntityRelationStatus.ADMIN,
    },
  });
  return { laboratoire, lnr };
}

function getCarcasses(
  fei: Fei,
  ownership: CarcasseOwnership = {}
): Array<Prisma.CarcasseUncheckedCreateInput> {
  const feiNumero = fei.numero;
  return [
    {
      fei_numero: feiNumero,
      date_mise_a_mort: '2025-07-07T00:00:00.000Z',
      numero_bracelet: 'MM-001-001',
      espece: 'Daim',
      examinateur_signed_at: '2025-07-07T14:30:00.000Z',
      examinateur_anomalies_abats: ['Abcès - Système respiratoire (trachée, poumons)'],
      nombre_d_animaux: 1,
      type: CarcasseType.GROS_GIBIER,
      zacharie_carcasse_id: `${feiNumero}_MM-001-001`,
      svi_carcasse_status: CarcasseStatus.SANS_DECISION,
      created_at: '2025-07-07T14:24:19.272Z',
    },
    {
      fei_numero: feiNumero,
      date_mise_a_mort: '2025-07-07T00:00:00.000Z',
      numero_bracelet: 'MM-001-002',
      espece: 'Daim',
      examinateur_anomalies_carcasse: ['Abcès unique - Externe'],
      examinateur_signed_at: '2025-07-07T14:30:00.000Z',
      nombre_d_animaux: 1,
      type: CarcasseType.GROS_GIBIER,
      zacharie_carcasse_id: `${feiNumero}_MM-001-002`,
      svi_carcasse_status: CarcasseStatus.SANS_DECISION,
      created_at: '2025-07-07T14:24:20.272Z',
    },
    {
      fei_numero: feiNumero,
      date_mise_a_mort: '2025-07-07T00:00:00.000Z',
      numero_bracelet: 'MM-001-003',
      espece: 'Pigeons',
      examinateur_signed_at: '2025-07-07T14:30:00.000Z',
      nombre_d_animaux: 10,
      type: CarcasseType.PETIT_GIBIER,
      zacharie_carcasse_id: `${feiNumero}_MM-001-003`,
      svi_carcasse_status: CarcasseStatus.SANS_DECISION,
      created_at: '2025-07-07T14:24:21.272Z',
    },
    {
      fei_numero: feiNumero,
      date_mise_a_mort: '2025-07-07T00:00:00.000Z',
      numero_bracelet: 'MM-001-004',
      espece: 'Daim',
      examinateur_signed_at: '2025-07-07T14:30:00.000Z',
      nombre_d_animaux: 1,
      type: CarcasseType.GROS_GIBIER,
      zacharie_carcasse_id: `${feiNumero}_MM-001-004`,
      svi_carcasse_status: CarcasseStatus.SANS_DECISION,
      created_at: '2025-07-07T14:24:22.256Z',
    },
  ].map((carcasse) => {
    return {
      ...carcasse,
      ...mapFeiFieldsToCarcasse(fei, carcasse as unknown as Carcasse),
      // Champs de propriété / transmission : désormais portés par la carcasse.
      ...ownership,
    };
  });
}

// Recopie sur la carcasse les seuls champs encore présents sur la Fei (métadonnées,
// examinateur initial, identité du premier détenteur). Les champs de propriété /
// transmission viennent de l'objet `ownership` (cf getCarcasses).
function mapFeiFieldsToCarcasse(fei: Fei, carcasse: Prisma.CarcasseUncheckedCreateInput) {
  return {
    date_mise_a_mort: fei.date_mise_a_mort,
    consommateur_final_usage_domestique: fei.consommateur_final_usage_domestique,
    heure_mise_a_mort_premiere_carcasse_fei: fei.heure_mise_a_mort_premiere_carcasse,
    heure_evisceration_derniere_carcasse_fei: fei.heure_evisceration_derniere_carcasse,
    heure_mise_a_mort: carcasse.heure_mise_a_mort,
    heure_evisceration: carcasse.heure_evisceration,
    examinateur_initial_offline: fei.examinateur_initial_offline,
    examinateur_initial_user_id: fei.examinateur_initial_user_id,
    examinateur_initial_approbation_mise_sur_le_marche:
      fei.examinateur_initial_approbation_mise_sur_le_marche,
    examinateur_initial_date_approbation_mise_sur_le_marche:
      fei.examinateur_initial_date_approbation_mise_sur_le_marche,
    premier_detenteur_offline: fei.premier_detenteur_offline,
    premier_detenteur_user_id: fei.premier_detenteur_user_id,
    premier_detenteur_entity_id: fei.premier_detenteur_entity_id,
    premier_detenteur_name_cache: fei.premier_detenteur_name_cache,
  };
}
