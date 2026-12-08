import { Paragraph, Table, TableRow, TableCell, TextRun, WidthType } from 'docx';
import type { CarcasseCertificatCarcasse } from '@prisma/client';
import type { CertificatWithCarcasses } from '~/types/certificat';

// Valeurs propres à chaque carcasse, regroupées pour l'en-tête et le pied du certificat
export type CertificatDocxData = CertificatWithCarcasses & {
  date_consigne: string | null;
  numero_decision_ipm1: string | null;
  poids: number | null;
};

function uniqueJoined(values: Array<string | null>): string | null {
  const uniques = Array.from(new Set(values.filter(Boolean)));
  return uniques.length ? uniques.join(', ') : null;
}

export function getCertificatDocxData(certificat: CertificatWithCarcasses): CertificatDocxData {
  const lignes = certificat.CertificatCarcasses;
  const poids = lignes.reduce((total, ligne) => total + (ligne.poids ?? 0), 0);
  return {
    ...certificat,
    date_consigne: uniqueJoined(lignes.map((ligne) => ligne.date_consigne)),
    numero_decision_ipm1: uniqueJoined(lignes.map((ligne) => ligne.numero_decision_ipm1)),
    poids: poids > 0 ? Math.round(poids * 100) / 100 : null,
  };
}

function cell(text: string, columnSpan = 1, bold = false) {
  return new TableCell({
    columnSpan,
    children: [new Paragraph({ children: [new TextRun({ text, font: 'Marianne', bold })] })],
  });
}

function getSignalementUneCarcasse(data: CertificatDocxData, ligne: CarcasseCertificatCarcasse) {
  const avecNombreAnimaux = ligne.nombre_d_animaux! > 0;
  return new Table({
    columnWidths: [4000, 3500, 3000],
    margins: {
      top: 50,
    },
    rows: [
      new TableRow({
        children: [cell(`Numéro de la fiche d’accompagnement du gibier sauvage : ${ligne.fei_numero}`, 3)],
      }),
      ligne.numero_bon_reception
        ? new TableRow({ children: [cell(`N° de bon de réception : ${ligne.numero_bon_reception}`, 3)] })
        : null,
      new TableRow({
        children: [
          cell(`Numéro d'identification : ${ligne.numero_bracelet}`),
          cell(`Espèce : ${ligne.espece}`, avecNombreAnimaux ? 1 : 2),
          avecNombreAnimaux ? cell(`Nombre d’animaux : ${ligne.nombre_d_animaux}`) : null,
        ].filter((c) => c !== null),
      }),
      new TableRow({
        children: [
          cell(`Date de mise à mort : ${ligne.date_mise_a_mort}`),
          cell(`Commune de mise à mort : ${ligne.commune_mise_a_mort}`, 2),
        ],
      }),
      new TableRow({ children: [cell(`Examinateur initial : ${ligne.examinateur_initial}`, 3)] }),
      new TableRow({ children: [cell(`1er détenteur : ${ligne.premier_detenteur}`, 3)] }),
      ligne.collecteur_pro
        ? new TableRow({ children: [cell(`Collecteur professionnel : ${ligne.collecteur_pro}`, 3)] })
        : null,
      new TableRow({ children: [cell(`Destinataire déclaré : ${data.nom_etg_personne_morale}`, 3)] }),
    ].filter((row) => row !== null),
  });
}

// Lot : une ligne par carcasse, pour tenir sur une page portrait
function getSignalementLot(data: CertificatDocxData) {
  const lignes = data.CertificatCarcasses;
  const avecBonReception = lignes.some((ligne) => ligne.numero_bon_reception);
  const avecPoids = lignes.some((ligne) => ligne.poids);
  const headers = [
    'N° d’identification',
    'Espèce',
    'N° de fiche',
    avecBonReception ? 'N° de bon de réception' : null,
    'Mise à mort',
    'Examinateur initial / 1er détenteur',
    avecPoids ? 'Poids (kg)' : null,
  ].filter((header) => header !== null);
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    margins: {
      top: 50,
    },
    rows: [
      new TableRow({
        tableHeader: true,
        children: headers.map((header) => cell(header, 1, true)),
      }),
      ...lignes.map(
        (ligne) =>
          new TableRow({
            cantSplit: true,
            children: [
              cell(ligne.numero_bracelet ?? ''),
              cell(
                ligne.nombre_d_animaux! > 1
                  ? `${ligne.espece} (${ligne.nombre_d_animaux} animaux)`
                  : (ligne.espece ?? '')
              ),
              cell(ligne.fei_numero ?? ''),
              avecBonReception ? cell(ligne.numero_bon_reception ?? '') : null,
              cell(`${ligne.date_mise_a_mort} - ${ligne.commune_mise_a_mort}`),
              cell(
                [ligne.examinateur_initial, ligne.premier_detenteur, ligne.collecteur_pro]
                  .filter(Boolean)
                  .join(' / ')
              ),
              avecPoids ? cell(ligne.poids ? `${ligne.poids}` : '') : null,
            ].filter((c) => c !== null),
          })
      ),
      new TableRow({
        children: [
          cell(`Nombre de carcasses : ${lignes.length}`, 2, true),
          cell(`Destinataire déclaré : ${data.nom_etg_personne_morale}`, headers.length - 2),
        ],
      }),
    ],
  });
}

export function getSignalementTable(data: CertificatDocxData) {
  if (data.CertificatCarcasses.length === 1) {
    return getSignalementUneCarcasse(data, data.CertificatCarcasses[0]);
  }
  return getSignalementLot(data);
}
