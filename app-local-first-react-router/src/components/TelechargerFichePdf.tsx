import { useMemo, useState } from 'react';
import { Button } from '@codegouvfr/react-dsfr/Button';
import useZustandStore from '@app/zustand/store';
import downloadApiFile from '@app/utils/download-api-file';
import { matomoClickId } from '@app/services/matomo';
import type { Carcasse } from '@prisma/client';
import { getRaisonFichePdfIndisponible } from '@app/utils/telecharger-fiche-pdf-indisponible';

// Extrait PDF d'une transmission de la fiche (SVI et ETG), généré par le serveur : nécessite d'être en ligne
// et que les carcasses de la transmission lui aient été envoyées.
export default function TelechargerFichePdf({
  feiNumero,
  premierDetenteurProchainDetenteurId,
  carcasses,
}: {
  feiNumero: string;
  premierDetenteurProchainDetenteurId: string;
  carcasses: Array<Carcasse>;
}) {
  const isOnline = useZustandStore((state) => state.isOnline);
  const carcassesIntermediaireById = useZustandStore((state) => state.carcassesIntermediaireById);
  // le store peut contenir des dizaines de milliers d'intermédiaires : filtré seulement quand il change
  const carcassesIntermediaires = useMemo(() => {
    const carcasseIds = new Set(carcasses.map((carcasse) => carcasse.zacharie_carcasse_id));
    return Object.values(carcassesIntermediaireById).filter((ci) => carcasseIds.has(ci.zacharie_carcasse_id));
  }, [carcassesIntermediaireById, carcasses]);
  const raisonIndisponible = getRaisonFichePdfIndisponible({ isOnline, carcasses, carcassesIntermediaires });
  const [isDownloading, setIsDownloading] = useState(false);

  return (
    <Button
      type="button"
      priority="secondary"
      iconId="fr-icon-download-line"
      disabled={!!raisonIndisponible || isDownloading}
      nativeButtonProps={{
        ...matomoClickId('fiche-telecharger-pdf'),
        title: raisonIndisponible ?? undefined,
      }}
      onClick={async () => {
        setIsDownloading(true);
        try {
          await downloadApiFile({
            path: `fiche-pdf/${encodeURIComponent(feiNumero)}/${encodeURIComponent(premierDetenteurProchainDetenteurId)}`,
            filename: `fiche-${feiNumero}.pdf`,
            accept: 'application/pdf',
            erreur: 'Impossible de télécharger la fiche',
          });
        } finally {
          setIsDownloading(false);
        }
      }}
    >
      {isDownloading ? 'Téléchargement…' : 'Télécharger la fiche en PDF'}
    </Button>
  );
}
