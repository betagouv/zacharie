import { describe, expect, it } from 'vitest';
import { TrichineResultatAnalyse } from '@prisma/client';
import { laboratoireDuResultat } from '@app/utils/trichine';

// Un pool douteux porte deux FTP : celle du SVI vers le laboratoire agréé, puis celle de confirmation
// que le laboratoire envoie au LNR.
const ftp = (
  numero_fiche: string,
  nom_d_usage: string | null,
  is_lnr: boolean,
  deleted_at: Date | null = null
) => ({
  TrichineFTP: {
    numero_fiche,
    deleted_at,
    DestinataireEntity: { nom_d_usage, raison_sociale: `${numero_fiche} SA`, is_lnr },
  },
});
const versLvd = ftp('F-26-SVI01-0001', 'Laboratoire 1', false);
const versLnr = ftp('F-26-LV01-0001', 'LNR Parasites', true);

describe('laboratoireDuResultat', () => {
  it.each([
    [null, 'Laboratoire 1'],
    [TrichineResultatAnalyse.DOUTEUX, 'Laboratoire 1'],
    [TrichineResultatAnalyse.POSITIF, 'LNR Parasites'],
    [TrichineResultatAnalyse.NON_NEGATIF, 'LNR Parasites'],
    [TrichineResultatAnalyse.PRESENCE_PARASITE_NON_IDENTIFIE, 'LNR Parasites'],
    [TrichineResultatAnalyse.ANALYSE_IMPOSSIBLE, 'LNR Parasites'],
  ])('pool transmis au LNR, résultat %s : %s', (resultat_analyse, attendu) => {
    expect(laboratoireDuResultat({ resultat_analyse, TrichinePoolFTPs: [versLvd, versLnr] })).toBe(attendu);
  });

  it('garde le laboratoire agréé quand le pool n’est pas parti au LNR', () => {
    const pool = (resultat_analyse: TrichineResultatAnalyse) => ({
      resultat_analyse,
      TrichinePoolFTPs: [versLvd],
    });
    expect(laboratoireDuResultat(pool(TrichineResultatAnalyse.NEGATIF))).toBe('Laboratoire 1');
    expect(laboratoireDuResultat(pool(TrichineResultatAnalyse.ANALYSE_IMPOSSIBLE))).toBe('Laboratoire 1');
  });

  it('prend la dernière FTP non supprimée, et la raison sociale à défaut de nom d’usage', () => {
    const TrichinePoolFTPs = [versLvd, ftp('F-2', null, false), ftp('F-3', 'Supprimé', false, new Date())];
    expect(laboratoireDuResultat({ resultat_analyse: null, TrichinePoolFTPs })).toBe('F-2 SA');
    expect(laboratoireDuResultat({ resultat_analyse: null, TrichinePoolFTPs: [] })).toBeNull();
  });
});
