import type { Carcasse, CarcasseIntermediaire } from '@prisma/client';

// Le PDF est fait par le serveur, à partir de ce qu'il a reçu : il faut être en ligne, et que les
// carcasses de la transmission (clôture, décisions) et leurs prises en charge lui aient été envoyées.
export function getRaisonFichePdfIndisponible({
  isOnline,
  carcasses,
  carcassesIntermediaires,
}: {
  isOnline: boolean;
  carcasses: Array<Pick<Carcasse, 'is_synced'>>;
  carcassesIntermediaires: Array<Pick<CarcasseIntermediaire, 'is_synced'>>;
}) {
  if (!isOnline) return 'Disponible uniquement en ligne';
  const enAttente = [...carcasses, ...carcassesIntermediaires].some((item) => !item.is_synced);
  if (enAttente) return 'Disponible une fois les modifications envoyées';
  return null;
}
