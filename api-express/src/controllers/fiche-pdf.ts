import express from 'express';
import passport from 'passport';
import { CarcasseStatus, CarcasseType, FeiOwnerRole, Prisma, UserRoles } from '@prisma/client';
import type { Carcasse, CarcasseIntermediaire } from '@prisma/client';
import { catchErrors } from '~/middlewares/errors';
import prisma from '~/prisma';
import { RequestWithUser } from '~/types/request';
import { getCarcasseAccessWhere } from '~/utils/carcasse-access';
import { getCarcasseStatusLabelForEmail } from '~/utils/get-carcasse-status';
import { isCarcasseDone } from '~/utils/is-carcasse-done';
import { getFicheExtraitPdfBuffer } from '~/templates/get-fiche-extrait-pdf';
import { fichePdfRateLimit } from '~/middlewares/fiche-pdf-rate-limit';

const router: express.Router = express.Router();

// Le rendu bloque le serveur d'un seul tenant, et sa durée croît plus vite que le nombre de lignes
// (environ 0,5 s de calcul pour 200 carcasses, 1 s si tous les textes sont longs) : au-delà, pas de PDF.
export const MAX_CARCASSES_FICHE_PDF = 200;
// Un seul rendu à la fois sur le serveur : les autres demandes reçoivent un 429 au lieu d'attendre
// à la file en bloquant la synchronisation de tous les utilisateurs.
let renduEnCours = false;

// Les textes sont saisis librement, sans limite de longueur, et la durée du rendu suit le nombre de lignes
// du PDF : on les tronque (les motifs de refus prédéfinis font au plus 48 caractères).
export const LONGUEUR_MAX_TEXTE_FICHE_PDF = 60;
// Les motifs de saisie ou de consigne sont une liste de lésions : plus de place, toujours bornée.
export const LONGUEUR_MAX_MOTIF_FICHE_PDF = 150;

// « Pièces : … . » puis les lésions, pour une saisie partielle, une consigne ou un traitement assainissant.
// Pièces et lésions partagent la place du motif. Les lésions sont gardées entières tant qu'elles tiennent,
// la première toujours (tronquée s'il le faut) : celles qui ne tiennent pas sont comptées, pour qu'aucune
// ne disparaisse sans que le lecteur le sache.
function getMotifSvi(pieces: Array<string>, lesions: Array<string>) {
  const piecesTexte = pieces.length ? `Pièces : ${tronquer(pieces.join(', '))}. ` : '';
  const place = LONGUEUR_MAX_MOTIF_FICHE_PDF - Array.from(piecesTexte).length;
  const gardees: Array<string> = [];
  let longueur = 0;
  for (const lesion of lesions) {
    const longueurAvecSeparateur = longueur + (gardees.length ? 2 : 0) + Array.from(lesion).length;
    if (gardees.length && longueurAvecSeparateur > place) break;
    gardees.push(tronquer(lesion, place));
    longueur = longueurAvecSeparateur;
  }
  const autres = lesions.length - gardees.length;
  const compte = autres ? ` (+ ${autres} ${autres > 1 ? 'autres motifs' : 'autre motif'})` : '';
  return `${piecesTexte}${gardees.join(', ')}`.trim().concat(compte) || null;
}
export function tronquer<T extends string | null>(texte: T, longueurMax = LONGUEUR_MAX_TEXTE_FICHE_PDF): T {
  if (!texte) return texte;
  // par caractère complet : couper un emoji en deux fait planter le rendu du titre du PDF
  const caracteres = Array.from(texte);
  if (caracteres.length <= longueurMax) return texte;
  return `${caracteres.slice(0, longueurMax - 1).join('')}…` as T;
}

type IntermediairePdf = Pick<
  CarcasseIntermediaire,
  | 'intermediaire_id'
  | 'zacharie_carcasse_id'
  | 'intermediaire_entity_id'
  | 'intermediaire_role'
  | 'prise_en_charge_at'
  | 'nombre_d_animaux_acceptes'
>;

// Décision finale de la carcasse (la transmission est clôturée) : refus ou manquante chez un
// intermédiaire, avec son nom comme sur la carte carcasse de l'écran ; sinon la décision du SVI.
function getDecisionLabel(carcasse: Carcasse, nomIntermediaire: string | null) {
  const isPetitGibier = carcasse.type === CarcasseType.PETIT_GIBIER;
  if (carcasse.svi_carcasse_status === CarcasseStatus.REFUS_ETG_COLLECTEUR) {
    return `${isPetitGibier ? 'Refusé' : 'Refusée'}${nomIntermediaire ? ` par ${nomIntermediaire}` : ''}`;
  }
  if (carcasse.svi_carcasse_status === CarcasseStatus.MANQUANTE_ETG_COLLECTEUR) {
    return `${isPetitGibier ? 'Manquant' : 'Manquante'}${nomIntermediaire ? ` pour ${nomIntermediaire}` : ''}`;
  }
  return getCarcasseStatusLabelForEmail(carcasse);
}

// Motif du refus de l'intermédiaire, ou de la saisie, du traitement assainissant ou de la consigne du SVI
// (avec les pièces concernées)
function getMotif(carcasse: Carcasse) {
  switch (carcasse.svi_carcasse_status) {
    case CarcasseStatus.REFUS_ETG_COLLECTEUR:
      return tronquer(carcasse.intermediaire_carcasse_refus_motif, LONGUEUR_MAX_MOTIF_FICHE_PDF);
    case CarcasseStatus.SAISIE_TOTALE:
      return getMotifSvi([], carcasse.svi_ipm2_lesions_ou_motifs);
    case CarcasseStatus.SAISIE_PARTIELLE:
    case CarcasseStatus.TRAITEMENT_ASSAINISSANT:
      return getMotifSvi(carcasse.svi_ipm2_pieces, carcasse.svi_ipm2_lesions_ou_motifs);
    case CarcasseStatus.CONSIGNE:
      return getMotifSvi(carcasse.svi_ipm1_pieces, carcasse.svi_ipm1_lesions_ou_motifs);
    default:
      return null;
  }
}

// Lot de petit gibier partiellement accepté par le dernier intermédiaire : « 7 sur 10 », comme à l'écran
function getNombreAnimaux(carcasse: Carcasse, dernierIntermediaire: IntermediairePdf | undefined) {
  const total = carcasse.nombre_d_animaux;
  if (total === null) return null;
  const acceptes = dernierIntermediaire?.nombre_d_animaux_acceptes ?? 0;
  if (carcasse.type === CarcasseType.PETIT_GIBIER && total > 1 && acceptes > 0) {
    return `${acceptes} sur ${total}`;
  }
  return `${total}`;
}

export function getFichePdfFilename(numero: string) {
  return `fiche-${numero.replace(/[^\w-]/g, '_')}.pdf`;
}

function getIntermediaireRoleLabel(role: FeiOwnerRole | null) {
  return role === FeiOwnerRole.COLLECTEUR_PRO ? 'Collecteur' : 'ETG';
}

// Extrait PDF d'une transmission de la fiche (premier détenteur → prochain détenteur) pour le SVI et
// l'ETG, une fois la transmission clôturée (toutes ses carcasses ont une décision). Il reprend les
// carcasses que montre la page : celles du périmètre de lecture, plus celles refusées ou manquantes chez
// un intermédiaire, sorties de ce périmètre au moment du refus (même règle que
// GET /carcasse/refusees/:fei_numero).
router.get(
  '/:fei_numero/:premier_detenteur_prochain_detenteur_id_cache',
  passport.authenticate('user', { session: false }),
  fichePdfRateLimit,
  catchErrors(async (req: RequestWithUser, res: express.Response) => {
    if (!req.user.activated) {
      res.status(400).send({ ok: false, data: null, error: "Le compte n'est pas activé" });
      return;
    }
    if (!req.user.roles.includes(UserRoles.SVI) && !req.user.roles.includes(UserRoles.ETG)) {
      res.status(403).send({
        ok: false,
        data: null,
        error: 'Seuls les services vétérinaires et les ETG peuvent télécharger cette fiche',
      });
      return;
    }
    const accessWhere = await getCarcasseAccessWhere(req.user);
    if (!accessWhere) {
      res.status(403).send({ ok: false, data: null, error: "Vous n'avez pas les permissions." });
      return;
    }
    const feiNumero = req.params.fei_numero;
    const transmissionWhere: Prisma.CarcasseWhereInput = {
      fei_numero: feiNumero,
      premier_detenteur_prochain_detenteur_id_cache: req.params.premier_detenteur_prochain_detenteur_id_cache,
      deleted_at: null,
    };
    // Autorisation : au moins une carcasse de la transmission dans le périmètre de lecture
    const carcassesDansLePerimetre = await prisma.carcasse.count({
      where: { ...transmissionWhere, ...accessWhere },
    });
    const fei = carcassesDansLePerimetre
      ? await prisma.fei.findFirst({ where: { numero: feiNumero, deleted_at: null } })
      : null;
    if (!fei) {
      res.status(404).send({ ok: false, data: null, error: 'Fiche introuvable' });
      return;
    }

    const carcasses = await prisma.carcasse.findMany({
      where: {
        ...transmissionWhere,
        OR: [
          accessWhere,
          { intermediaire_carcasse_refus_intermediaire_id: { not: null } },
          { intermediaire_carcasse_manquante: true },
        ],
      },
      orderBy: { numero_bracelet: 'asc' },
      take: MAX_CARCASSES_FICHE_PDF + 1,
    });
    if (carcasses.length > MAX_CARCASSES_FICHE_PDF) {
      res.status(413).send({
        ok: false,
        data: null,
        error: `Fiche trop volumineuse pour l'extrait PDF (plus de ${MAX_CARCASSES_FICHE_PDF} carcasses)`,
      });
      return;
    }
    if (!carcasses.every(isCarcasseDone)) {
      res.status(409).send({
        ok: false,
        data: null,
        error:
          "La fiche n'est pas encore clôturée : l'extrait PDF sera disponible une fois chaque carcasse décidée",
      });
      return;
    }

    const carcassesIntermediaires = await prisma.carcasseIntermediaire.findMany({
      where: {
        zacharie_carcasse_id: { in: carcasses.map((carcasse) => carcasse.zacharie_carcasse_id) },
        deleted_at: null,
      },
      orderBy: { created_at: 'asc' },
      select: {
        intermediaire_id: true,
        zacharie_carcasse_id: true,
        intermediaire_entity_id: true,
        intermediaire_role: true,
        prise_en_charge_at: true,
        nombre_d_animaux_acceptes: true,
      },
    });
    // Dernier intermédiaire de chaque carcasse (le plus récent), comme la carte carcasse à l'écran
    const dernierIntermediaireParCarcasse = new Map<string, IntermediairePdf>();
    for (const ci of carcassesIntermediaires) {
      dernierIntermediaireParCarcasse.set(ci.zacharie_carcasse_id, ci);
    }
    // Une ligne de traçabilité par intermédiaire, dans l'ordre de passage (created_at), comme à l'écran :
    // la date de prise en charge est saisie à la main et peut être antérieure à celle du précédent
    const intermediaires: Array<IntermediairePdf> = [];
    const intermediaireIdsVus = new Set<string>();
    for (const ci of carcassesIntermediaires) {
      if (intermediaireIdsVus.has(ci.intermediaire_id)) continue;
      intermediaireIdsVus.add(ci.intermediaire_id);
      intermediaires.push(ci);
    }

    const sviEntityId = carcasses.find((carcasse) => carcasse.svi_entity_id)?.svi_entity_id ?? null;
    const entityIds = [...new Set(carcassesIntermediaires.map((ci) => ci.intermediaire_entity_id))];
    if (sviEntityId) entityIds.push(sviEntityId);
    const entities = await prisma.entity.findMany({
      where: { id: { in: entityIds } },
      select: { id: true, nom_d_usage: true },
    });
    const entityName = (id: string) =>
      tronquer(entities.find((entity) => entity.id === id)?.nom_d_usage ?? null);
    const examinateur = fei.examinateur_initial_user_id
      ? await prisma.user.findUnique({
          where: { id: fei.examinateur_initial_user_id },
          select: { prenom: true, nom_de_famille: true },
        })
      : null;

    if (renduEnCours) {
      res.status(429).send({
        ok: false,
        data: null,
        error: 'Un autre extrait PDF est en cours de génération, réessayez dans quelques secondes.',
      });
      return;
    }
    renduEnCours = true;
    let pdf: Buffer;
    try {
      pdf = await getFicheExtraitPdfBuffer({
        numero: tronquer(fei.numero),
        dateMiseAMort: fei.date_mise_a_mort,
        communeMiseAMort: tronquer(fei.commune_mise_a_mort),
        examinateur: examinateur
          ? tronquer([examinateur.prenom, examinateur.nom_de_famille].filter(Boolean).join(' ') || null)
          : null,
        premierDetenteur: tronquer(carcasses[0].premier_detenteur_name_cache),
        intermediaires: intermediaires.map((intermediaire) => ({
          nom: entityName(intermediaire.intermediaire_entity_id) ?? '-',
          role: getIntermediaireRoleLabel(intermediaire.intermediaire_role),
          priseEnChargeAt: intermediaire.prise_en_charge_at,
        })),
        svi: sviEntityId ? entityName(sviEntityId) : null,
        carcasses: carcasses.map((carcasse) => {
          const dernierIntermediaire = dernierIntermediaireParCarcasse.get(carcasse.zacharie_carcasse_id);
          const nomIntermediaire = dernierIntermediaire
            ? entityName(dernierIntermediaire.intermediaire_entity_id)
            : null;
          return {
            numeroBracelet: tronquer(carcasse.numero_bracelet),
            espece: tronquer(carcasse.espece),
            nombreAnimaux: getNombreAnimaux(carcasse, dernierIntermediaire),
            decision: getDecisionLabel(carcasse, nomIntermediaire),
            motif: getMotif(carcasse),
          };
        }),
        genereLe: new Date(),
      });
    } finally {
      renduEnCours = false;
    }
    res.setHeader('Content-Type', 'application/pdf');
    // le numéro de fiche est créé par le client : on n'en garde que des caractères sûrs pour l'en-tête
    res.setHeader('Content-Disposition', `attachment; filename="${getFichePdfFilename(fei.numero)}"`);
    res.status(200).send(pdf);
  })
);

export default router;
