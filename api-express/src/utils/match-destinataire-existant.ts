import type { Entity } from '@prisma/client';
import { ALBERT_API_KEY } from '~/config';
import { albertChatCompletion } from '~/third-parties/albert';
import { capture } from '~/third-parties/sentry';

// le chasseur attend la réponse : au-delà, on considère qu'Albert ne sait pas
const ALBERT_TIMEOUT_MS = 10 * 1000;

const SYSTEM_PROMPT = `Tu aides l'application Zacharie (traçabilité de la venaison) à éviter les doublons d'établissements.
Un chasseur vient de saisir un destinataire de son gibier (boucherie, restaurant, etc.). L'adresse email saisie est celle d'un compte qui représente déjà un ou plusieurs établissements, listés et numérotés.
Dis si l'établissement saisi est l'un des établissements listés : même commerce, malgré une faute de frappe, une abréviation, une enseigne ajoutée ou une adresse écrite autrement.
Un même gérant peut avoir plusieurs boutiques dans la même ville : deux adresses différentes sont deux établissements différents.
Réponds par UN SEUL mot : le numéro de l'établissement identique, ou AUCUN si aucun ne correspond ou si tu as un doute.
Ne réponds rien d'autre.`;

export type DestinataireSaisi = {
  raison_sociale: string;
  address_ligne_1: string;
  code_postal: string;
  ville: string;
  siret: string | null;
  qualite_du_destinataire: string | null;
};

function describe(
  entity: Pick<Entity, 'raison_sociale' | 'address_ligne_1' | 'code_postal' | 'ville' | 'siret'>
) {
  return [
    `Raison sociale : ${entity.raison_sociale ?? ''}`,
    `Adresse : ${entity.address_ligne_1 ?? ''}, ${entity.code_postal ?? ''} ${entity.ville ?? ''}`,
    `SIRET : ${entity.siret || 'inconnu'}`,
  ].join(' | ');
}

// on ne retient la réponse d'Albert que si elle est exactement un numéro de la liste
export function parseMatch(content: string | null | undefined, candidatsCount: number): number | null {
  const answer = (content ?? '').trim().replace(/[`"'.*]/g, '');
  if (!/^\d+$/.test(answer)) return null;
  const index = Number(answer) - 1;
  return index >= 0 && index < candidatsCount ? index : null;
}

// renvoie l'établissement identique à la saisie, ou null (pas de correspondance, doute, ou Albert indisponible)
export async function findSameDestinataire(
  saisie: DestinataireSaisi,
  candidats: Array<Entity>
): Promise<Entity | null> {
  if (!ALBERT_API_KEY || candidats.length === 0) return null;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const { message } = await Promise.race([
      albertChatCompletion({
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              `Établissement saisi par le chasseur : ${describe(saisie)} | Qualité : ${saisie.qualite_du_destinataire ?? ''}`,
              `Établissements déjà représentés par ce compte :`,
              ...candidats.map((candidat, index) => `${index + 1}. ${describe(candidat)}`),
            ].join('\n'),
          },
        ],
      }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Albert : pas de réponse en 10 s')), ALBERT_TIMEOUT_MS);
      }),
    ]);
    const index = parseMatch(message.content, candidats.length);
    return index === null ? null : candidats[index];
  } catch (error) {
    capture(error as Error, { extra: { raisonSociale: saisie.raison_sociale } });
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
