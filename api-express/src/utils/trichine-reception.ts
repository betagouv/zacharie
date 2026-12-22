import { TrichineStatutLogistiqueFTP } from '@prisma/client';
import prisma from '~/prisma';
import { isFtpPartie, logTrichineStatutChange, TrichineObjetType } from '~/utils/trichine';

/**
 * Réception d'une FTP par son laboratoire destinataire : ENVOYEE → RECUE, changement de statut
 * historisé, date de réception posée sur ses pools qui n'en ont pas encore.
 *
 * Partagé par la réception manuelle et la réception implicite (saisie, import ou refus d'un
 * résultat sur une FTP pas encore réceptionnée). Ne fait rien si la FTP n'est plus ENVOYEE : deux
 * appels simultanés, ou plusieurs pools d'une même FTP dans un import, ne la réceptionnent qu'une
 * fois. Retourne true si la FTP vient d'être réceptionnée.
 */
export async function receptionnerFtp({
  ftpId,
  userId,
  dateReception = new Date(),
  commentaire = 'statut_logistique',
}: {
  ftpId: string;
  userId: string;
  dateReception?: Date;
  commentaire?: string;
}): Promise<boolean> {
  const { count } = await prisma.trichineFTP.updateMany({
    where: { id: ftpId, deleted_at: null, statut_logistique: TrichineStatutLogistiqueFTP.ENVOYEE },
    data: { statut_logistique: TrichineStatutLogistiqueFTP.RECUE },
  });
  if (!count) return false;
  await logTrichineStatutChange({
    objetType: TrichineObjetType.FTP,
    objetId: ftpId,
    ancienStatut: TrichineStatutLogistiqueFTP.ENVOYEE,
    nouveauStatut: TrichineStatutLogistiqueFTP.RECUE,
    userId,
    commentaire,
  });
  const liens = await prisma.trichinePoolFTP.findMany({
    where: { ftp_id: ftpId },
    select: { pool_id: true },
  });
  await prisma.trichinePool.updateMany({
    where: { id: { in: liens.map((lien) => lien.pool_id) }, date_reception: null },
    data: { date_reception: dateReception },
  });
  return true;
}

const COMMENTAIRE_RECEPTION_IMPLICITE =
  'Réception implicite : résultat rendu avant la confirmation de réception du colis';

export const ERREUR_FTP_ANNULEE = 'Cette FTP a été annulée par son émetteur';

/**
 * Réceptionne la FTP d'un pool dont le laboratoire rend le résultat, à appeler avant d'écrire ce
 * résultat. Retourne false si la FTP a été annulée (ou supprimée) depuis sa lecture : le résultat
 * ne doit alors pas être écrit. Une FTP réceptionnée ne peut plus être annulée.
 */
export async function receptionnerFtpImplicitement({
  ftpId,
  userId,
  dateReception,
}: {
  ftpId: string;
  userId: string;
  dateReception?: Date;
}): Promise<boolean> {
  const receptionnee = await receptionnerFtp({
    ftpId,
    userId,
    dateReception,
    commentaire: COMMENTAIRE_RECEPTION_IMPLICITE,
  });
  if (receptionnee) return true;
  const ftp = await prisma.trichineFTP.findUnique({
    where: { id: ftpId },
    select: { deleted_at: true, statut_logistique: true },
  });
  return !!ftp && isFtpPartie(ftp);
}

/**
 * Le colis est arrivé au plus tard à la première date d'analyse connue (maintenant s'il n'y en a
 * pas), et jamais avant son envoi : une date d'analyse mal saisie ne remonte pas plus loin.
 */
export function dateReceptionImplicite({
  dateEnvoi,
  datesAnalyse,
}: {
  dateEnvoi: Date | null;
  datesAnalyse: Array<Date | undefined>;
}): Date {
  const premiereAnalyse = Math.min(...datesAnalyse.filter(Boolean).map((date) => date.getTime()));
  return new Date(Math.min(Date.now(), Math.max(dateEnvoi?.getTime() ?? 0, premiereAnalyse)));
}
