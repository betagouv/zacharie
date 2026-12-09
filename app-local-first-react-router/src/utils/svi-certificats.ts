import {
  CarcasseCertificatType,
  IPM1Decision,
  IPM2Decision,
  type Carcasse,
  type CarcasseCertificat,
} from '@prisma/client';
import API from '@app/services/api';

export function mapCertificatTypeToDocName(certificat: Pick<CarcasseCertificat, 'type' | 'certificat_id'>) {
  switch (certificat.type) {
    case CarcasseCertificatType.CC:
      return `consigne-${certificat.certificat_id}.docx`;
    case CarcasseCertificatType.CSP:
      return `saisie-partielle-${certificat.certificat_id}.docx`;
    case CarcasseCertificatType.CST:
      return `saisie-totale-${certificat.certificat_id}.docx`;
    case CarcasseCertificatType.LC:
      return `levée-consigne-${certificat.certificat_id}.docx`;
    case CarcasseCertificatType.LPS:
      return `laissez-passer-sanitaire-${certificat.certificat_id}.docx`;
  }
}

// Télécharge le .docx d'un certificat (nécessite d'être en ligne)
export async function downloadCertificat(certificat: Pick<CarcasseCertificat, 'type' | 'certificat_id'>) {
  const res = await API.get({
    path: `/certificat/${certificat.certificat_id}`,
    headers: {
      Accept: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    },
  });
  if (!(res instanceof Response)) return;
  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = mapCertificatTypeToDocName(certificat)!;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
}

// Certificats que le SVI peut émettre pour plusieurs carcasses d'une même fiche
export const certificatsGroupes = [
  { type: CarcasseCertificatType.CC, label: 'Carcasses consignées' },
  { type: CarcasseCertificatType.CST, label: 'Carcasses en saisie totale' },
  { type: CarcasseCertificatType.CSP, label: 'Carcasses en saisie partielle' },
] as const;

export type CertificatGroupeType = (typeof certificatsGroupes)[number]['type'];

// La carcasse a la décision IPM signée qui donne ce certificat
export function isCarcasseEligibleCertificatGroupe(carcasse: Carcasse, type: CertificatGroupeType) {
  if (type === CarcasseCertificatType.CC) {
    return !!carcasse.svi_ipm1_signed_at && carcasse.svi_ipm1_decision === IPM1Decision.MISE_EN_CONSIGNE;
  }
  const decision =
    type === CarcasseCertificatType.CST ? IPM2Decision.SAISIE_TOTALE : IPM2Decision.SAISIE_PARTIELLE;
  return !!carcasse.svi_ipm2_signed_at && carcasse.svi_ipm2_decision === decision;
}
