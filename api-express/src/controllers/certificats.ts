import express from 'express';
import passport from 'passport';
import JSZip from 'jszip';
import { catchErrors } from '~/middlewares/errors';
import type { CertificatResponse, CarcassesGetResponse } from '~/types/responses';
const router: express.Router = express.Router();
import prisma from '~/prisma';
import dayjs from 'dayjs';
import {
  CarcasseCertificatType,
  EntityRelationStatus,
  EntityRelationType,
  EntityTypes,
  IPM1Decision,
  Prisma,
  User,
  UserRoles,
} from '@prisma/client';
import { capture } from '~/third-parties/sentry';
import { generateConsigneDocx } from '~/templates/get-consigne-docx';
import { generateCertificatGroupe, generateDBCertificat } from '~/utils/generate-certificats';
import type { CertificatWithCarcasses } from '~/types/certificat';
import { generateSaisieDocx } from '~/templates/get-saisie-docx';
import { generateLeveeSaisieDocx } from '~/templates/get-levee-saisie-docx';
import { generateLaissezPasserSanitaireDocx } from '~/templates/get-laissez-passer-sanitaire';

// Une carcasse est dans le périmètre de l'utilisateur SVI si elle est assignée (ou en cours d'assignation)
// à une entité pour laquelle il travaille.
async function getUserCarcasseScope(user: User): Promise<Prisma.CarcasseWhereInput> {
  const userEntityRelations = await prisma.entityAndUserRelations.findMany({
    where: {
      owner_id: user.id,
      relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
      status: { in: [EntityRelationStatus.ADMIN, EntityRelationStatus.MEMBER] },
    },
    select: { entity_id: true },
  });
  const userEntityIds = userEntityRelations.map((relation) => relation.entity_id);
  return {
    OR: [{ svi_entity_id: { in: userEntityIds } }, { next_owner_entity_id: { in: userEntityIds } }],
  };
}

async function isCarcasseInUserScope(user: User, zacharie_carcasse_id: string): Promise<boolean> {
  const carcasse = await prisma.carcasse.findFirst({
    where: { zacharie_carcasse_id, ...(await getUserCarcasseScope(user)) },
    select: { zacharie_carcasse_id: true },
  });
  return !!carcasse;
}

// Génère le .docx d'un certificat + son nom de fichier, selon son type.
async function generateDocxForCertificat(
  certificat: CertificatWithCarcasses,
  user: User
): Promise<{ buffer: Buffer; filename: string }> {
  switch (certificat.type) {
    case CarcasseCertificatType.CC:
      return {
        buffer: await generateConsigneDocx(certificat, user),
        filename: `consigne-${certificat.certificat_id}.docx`,
      };
    case CarcasseCertificatType.CSP:
      return {
        buffer: await generateSaisieDocx(certificat, user),
        filename: `saisie-partielle-${certificat.certificat_id}.docx`,
      };
    case CarcasseCertificatType.CST:
      return {
        buffer: await generateSaisieDocx(certificat, user),
        filename: `saisie-totale-${certificat.certificat_id}.docx`,
      };
    case CarcasseCertificatType.LC:
      return {
        buffer: await generateLeveeSaisieDocx(certificat, user),
        filename: `levee-consigne-${certificat.certificat_id}.docx`,
      };
    case CarcasseCertificatType.LPS:
      return {
        buffer: await generateLaissezPasserSanitaireDocx(certificat, user),
        filename: `laissez-passer-sanitaire-${certificat.certificat_id}.docx`,
      };
    default:
      throw new Error(`Type de certificat inconnu : ${certificat.type}`);
  }
}

router.get(
  '/:zacharie_carcasse_id/all',
  passport.authenticate('user', { session: false }),
  catchErrors(async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!req.user.activated) {
      res.status(400).send({
        ok: false,
        data: null,
        error: "Le compte n'est pas activé",
      });
      return;
    }
    if (!req.user.roles.includes(UserRoles.SVI)) {
      res.status(403).send({
        ok: false,
        data: null,
        error: 'Seul un service vétérinaire peut accéder à cette ressource',
      });
      return;
    }
    const { zacharie_carcasse_id } = req.params;
    if (!(await isCarcasseInUserScope(req.user, zacharie_carcasse_id))) {
      res.status(404).send({ ok: false, data: null, error: 'Carcasse non trouvée' });
      return;
    }
    // tous les certificats qui concernent la carcasse, qu'ils portent sur elle seule ou sur un lot
    const certificats = await prisma.carcasseCertificat
      .findMany({
        where: {
          CertificatCarcasses: { some: { zacharie_carcasse_id } },
        },
        include: {
          CertificatCarcasses: {
            select: { zacharie_carcasse_id: true, numero_bracelet: true },
            orderBy: { numero_bracelet: 'asc' },
          },
        },
        orderBy: {
          created_at: 'desc',
        },
      })
      .then((certificats) => {
        const replacedIds: Record<string, string> = {};
        for (const certificat of certificats) {
          if (certificat.remplace_certificat_id) {
            replacedIds[certificat.remplace_certificat_id] = certificat.certificat_id;
          }
        }
        return certificats.map((certificat) => {
          return { ...certificat, remplace_par_certificat_id: replacedIds[certificat.certificat_id] };
        });
      });
    res.status(200).send({ ok: true, data: certificats });
  })
);

router.get(
  '/carcasse/:zacharie_carcasse_id/:certificat',
  passport.authenticate('user', { session: false }),
  catchErrors(async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const { zacharie_carcasse_id } = req.params;
    const certificatType = req.params.certificat as CarcasseCertificatType;
    const user = req.user;
    if (!user.activated) {
      res.status(400).send({
        ok: false,
        data: null,
        error: "Le compte n'est pas activé",
      });
      return;
    }
    if (!user.roles.includes(UserRoles.SVI)) {
      res.status(403).send({
        ok: false,
        data: null,
        error: 'Seul un service vétérinaire peut accéder à cette ressource',
      });
      return;
    }
    if (!Object.values(CarcasseCertificatType).includes(certificatType)) {
      res.status(400).send({ ok: false, data: null, error: 'Type de certificat inconnu' });
      return;
    }
    if (!(await isCarcasseInUserScope(user, zacharie_carcasse_id))) {
      res.status(404).send({ ok: false, data: null, error: 'Carcasse non trouvée' });
      return;
    }

    const certificatResponse = await generateDBCertificat(certificatType, zacharie_carcasse_id);
    if (!certificatResponse.ok) {
      res.status(400).send(certificatResponse);
      return;
    }

    if (req.query.download !== 'true') {
      res.status(200).send(certificatResponse);
      return;
    }

    const { buffer } = await generateDocxForCertificat(certificatResponse.data.certificat!, user);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', 'attachment; filename=consigne.docx');
    res.send(buffer);
  })
);

router.get(
  '/:certificat_id',
  passport.authenticate('user', { session: false }),
  catchErrors(async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const { certificat_id } = req.params;
    const user = req.user;
    if (!user.activated) {
      res.status(400).send({
        ok: false,
        data: null,
        error: "Le compte n'est pas activé",
      });
      return;
    }
    if (!user.roles.includes(UserRoles.SVI)) {
      res.status(403).send({
        ok: false,
        data: null,
        error: 'Seul un service vétérinaire peut accéder à cette ressource',
      });
      return;
    }

    const certificat = await prisma.carcasseCertificat.findFirst({
      where: {
        certificat_id: certificat_id,
        CertificatCarcasses: { some: { Carcasse: await getUserCarcasseScope(user) } },
      },
      include: { CertificatCarcasses: { orderBy: { numero_bracelet: 'asc' } } },
    });

    if (!certificat) {
      res.status(404).send({
        ok: false,
        data: null,
        error: 'Certificat non trouvé',
      });
      return;
    }

    const { buffer } = await generateDocxForCertificat(certificat, user);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', 'attachment; filename=consigne.docx');
    res.send(buffer);
  })
);

// Certificat émis par le SVI pour plusieurs carcasses d'une même fiche (consigne, saisie totale ou partielle)
router.post(
  '/groupe',
  passport.authenticate('user', { session: false }),
  catchErrors(async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const user = req.user;
    if (!user.activated) {
      res.status(400).send({ ok: false, data: null, error: "Le compte n'est pas activé" });
      return;
    }
    if (!user.roles.includes(UserRoles.SVI)) {
      res.status(403).send({
        ok: false,
        data: null,
        error: 'Seul un service vétérinaire peut accéder à cette ressource',
      });
      return;
    }
    const certificatType = req.body?.type as CarcasseCertificatType;
    const zacharie_carcasse_ids: Array<string> = Array.isArray(req.body?.zacharie_carcasse_ids)
      ? Array.from(new Set(req.body.zacharie_carcasse_ids.filter((id: unknown) => typeof id === 'string')))
      : [];
    if (!Object.values(CarcasseCertificatType).includes(certificatType)) {
      res.status(400).send({ ok: false, data: null, error: 'Type de certificat inconnu' });
      return;
    }
    const carcassesInScope = await prisma.carcasse.count({
      where: { zacharie_carcasse_id: { in: zacharie_carcasse_ids }, ...(await getUserCarcasseScope(user)) },
    });
    if (zacharie_carcasse_ids.length === 0 || carcassesInScope !== zacharie_carcasse_ids.length) {
      res.status(404).send({ ok: false, data: null, error: 'Carcasse non trouvée' });
      return;
    }
    const certificatResponse = await generateCertificatGroupe(certificatType, zacharie_carcasse_ids);
    res.status(certificatResponse.ok ? 200 : 400).send(certificatResponse);
  })
);

// Au-delà, la génération des .docx et le zip en mémoire bloquent trop longtemps le serveur.
const MAX_CARCASSES_PAR_ZIP = 200;

// Regroupe dans un seul .zip les certificats actifs des carcasses sélectionnées (registre SVI).
router.post(
  '/bulk-zip',
  passport.authenticate('user', { session: false }),
  catchErrors(async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const user = req.user;
    if (!user.activated) {
      res.status(400).send({ ok: false, data: null, error: "Le compte n'est pas activé" });
      return;
    }
    if (!user.roles.includes(UserRoles.SVI)) {
      res.status(403).send({
        ok: false,
        data: null,
        error: 'Seul un service vétérinaire peut accéder à cette ressource',
      });
      return;
    }

    const zacharie_carcasse_ids: Array<string> = Array.isArray(req.body?.zacharie_carcasse_ids)
      ? req.body.zacharie_carcasse_ids
      : [];
    if (zacharie_carcasse_ids.length === 0) {
      res.status(400).send({ ok: false, data: null, error: 'Aucune carcasse sélectionnée' });
      return;
    }
    if (zacharie_carcasse_ids.length > MAX_CARCASSES_PAR_ZIP) {
      res.status(413).send({
        ok: false,
        data: null,
        error: `Trop de carcasses sélectionnées (${zacharie_carcasse_ids.length}). Le téléchargement est limité à ${MAX_CARCASSES_PAR_ZIP} carcasses à la fois.`,
      });
      return;
    }

    // un certificat de lot n'est mis qu'une fois dans le zip, même si plusieurs de ses carcasses sont sélectionnées
    const certificats = await prisma.carcasseCertificat.findMany({
      where: {
        CertificatCarcasses: {
          some: {
            zacharie_carcasse_id: { in: zacharie_carcasse_ids },
            Carcasse: await getUserCarcasseScope(user),
          },
        },
      },
      include: { CertificatCarcasses: { orderBy: { numero_bracelet: 'asc' } } },
      orderBy: { created_at: 'desc' },
    });
    // on ne garde que les certificats actifs (non remplacés par un autre) et générables
    const replacedIds = new Set(
      certificats.map((certificat) => certificat.remplace_certificat_id).filter(Boolean) as Array<string>
    );
    const activeCertificats = certificats.filter(
      (certificat) => !replacedIds.has(certificat.certificat_id) && certificat.type !== null
    );

    const zip = new JSZip();
    let filesCount = 0;
    for (const certificat of activeCertificats) {
      // un certificat qui ne peut pas être généré ne doit pas faire échouer tout le zip
      try {
        const { buffer, filename } = await generateDocxForCertificat(certificat, user);
        zip.file(filename, buffer);
        filesCount++;
      } catch (error) {
        capture(error as Error, { extra: { certificat_id: certificat.certificat_id } });
      }
    }

    if (filesCount === 0) {
      res
        .status(200)
        .send({ ok: false, data: null, error: 'Aucun certificat à télécharger pour cette sélection' });
      return;
    }

    const zipBuffer = await zip.generateAsync({ type: 'nodebuffer' });

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="certificats-svi-${dayjs().format('YYYY-MM-DD')}.zip"`
    );
    res.send(zipBuffer);
  })
);

export default router;
