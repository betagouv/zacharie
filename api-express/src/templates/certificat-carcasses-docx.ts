import { Paragraph, Table, TableRow, TableCell, TextRun } from 'docx';
import type { CarcasseCertificatCarcasse } from '@prisma/client';
import type { CertificatWithCarcasses } from '~/types/certificat';

// Valeurs propres à chaque carcasse, regroupées pour l'en-tête et le pied du certificat
export type CertificatDocxData = CertificatWithCarcasses & {
  date_consigne: string | null;
  numero_decision_ipm1: string | null;
  duree_consigne: string | null;
};

export type Denrees = {
  pieces: Array<string>;
  motifs: Array<string>;
  commentaire: string | null;
  poids: number | null;
  poidsLabel: string;
};

function uniqueJoined(values: Array<string | number | null>): string | null {
  const uniques = Array.from(new Set(values.filter((value) => value !== null && value !== '')));
  return uniques.length ? uniques.join(', ') : null;
}

export function getCertificatDocxData(certificat: CertificatWithCarcasses): CertificatDocxData {
  const lignes = certificat.CertificatCarcasses;
  return {
    ...certificat,
    date_consigne: uniqueJoined(lignes.map((ligne) => ligne.date_consigne)),
    numero_decision_ipm1: uniqueJoined(lignes.map((ligne) => ligne.numero_decision_ipm1)),
    duree_consigne: uniqueJoined(lignes.map((ligne) => ligne.duree_consigne)),
  };
}

function textParagraph(text: string, options: { bold?: boolean; break?: number } = {}) {
  return new Paragraph({ children: [new TextRun({ text, font: 'Marianne', ...options })] });
}

// Désignation des denrées : un tableau pour une carcasse seule, un tableau par carcasse pour un certificat
// groupé (chaque carcasse a ses pièces, motifs et poids), suivi du poids total.
export function getDenrees(
  data: CertificatDocxData,
  buildTable: (denrees: Denrees) => Table
): Array<Paragraph | Table> {
  const lignes = data.CertificatCarcasses;
  const denrees = (ligne: CarcasseCertificatCarcasse, poidsLabel: string): Denrees => ({
    pieces: ligne.pieces,
    motifs: ligne.motifs,
    commentaire: ligne.commentaire,
    poids: ligne.poids,
    poidsLabel,
  });
  if (lignes.length === 1) {
    return [buildTable(denrees(lignes[0], 'Poids total'))];
  }
  const poidsTotal = lignes.reduce((total, ligne) => total + (ligne.poids ?? 0), 0);
  return [
    ...lignes.flatMap((ligne) => [
      textParagraph(`Carcasse n° ${ligne.numero_bracelet} (${ligne.espece})`, { bold: true, break: 1 }),
      buildTable(denrees(ligne, 'Poids')),
    ]),
    ...(poidsTotal > 0
      ? [
          textParagraph(`Poids total (en kg) : ${Math.round(poidsTotal * 100) / 100}`, {
            bold: true,
            break: 1,
          }),
        ]
      : []),
  ];
}

function cell(text: string, columnSpan = 1, bold = false) {
  return new TableCell({
    columnSpan,
    children: [textParagraph(text, { bold })],
  });
}

// Signalement : un certificat ne concerne qu'une fiche, les données de la fiche sont donc communes à toutes
// ses carcasses ; chaque carcasse a sa ligne (identification, espèce, nombre d'animaux)
export function getSignalementTable(data: CertificatDocxData) {
  const lignes = data.CertificatCarcasses;
  const premiere = lignes[0];
  const groupe = lignes.length > 1;
  const avecNombreAnimaux = lignes.some((ligne) => ligne.nombre_d_animaux! > (groupe ? 1 : 0));
  const bonsReception = Array.from(
    new Set(lignes.map((ligne) => ligne.numero_bon_reception).filter(Boolean))
  );
  return new Table({
    columnWidths: [4000, 3500, 3000],
    margins: {
      top: 50,
    },
    rows: [
      new TableRow({
        children: [cell(`Numéro de la fiche d’accompagnement du gibier sauvage : ${data.fei_numero}`, 3)],
      }),
      bonsReception.length
        ? new TableRow({ children: [cell(`N° de bon de réception : ${bonsReception.join(', ')}`, 3)] })
        : null,
      groupe ? new TableRow({ children: [cell(`Nombre de carcasses : ${lignes.length}`, 3, true)] }) : null,
      ...lignes.map(
        (ligne) =>
          new TableRow({
            cantSplit: true,
            children: [
              cell(`Numéro d'identification : ${ligne.numero_bracelet}`),
              cell(`Espèce : ${ligne.espece}`, avecNombreAnimaux ? 1 : 2),
              avecNombreAnimaux ? cell(`Nombre d’animaux : ${ligne.nombre_d_animaux}`) : null,
            ].filter((c) => c !== null),
          })
      ),
      new TableRow({
        children: [
          cell(`Date de mise à mort : ${premiere.date_mise_a_mort}`),
          cell(`Commune de mise à mort : ${premiere.commune_mise_a_mort}`, 2),
        ],
      }),
      new TableRow({ children: [cell(`Examinateur initial : ${premiere.examinateur_initial}`, 3)] }),
      new TableRow({ children: [cell(`1er détenteur : ${premiere.premier_detenteur}`, 3)] }),
      premiere.collecteur_pro
        ? new TableRow({ children: [cell(`Collecteur professionnel : ${premiere.collecteur_pro}`, 3)] })
        : null,
      new TableRow({ children: [cell(`Destinataire déclaré : ${data.nom_etg_personne_morale}`, 3)] }),
    ].filter((row) => row !== null),
  });
}
