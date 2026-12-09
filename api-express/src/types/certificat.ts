import type { CarcasseCertificat, CarcasseCertificatCarcasse } from '@prisma/client';

// Un certificat et le signalement de chacune de ses carcasses (une seule, ou toutes celles d'un lot)
export type CertificatWithCarcasses = CarcasseCertificat & {
  CertificatCarcasses: Array<CarcasseCertificatCarcasse>;
};
