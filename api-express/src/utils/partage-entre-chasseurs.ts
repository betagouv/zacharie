import { z } from 'zod';
import type { PartageChasseur } from '~/types/carcasse';

// Au-delà, ce n'est plus un partage entre les chasseurs de la battue.
export const PARTAGE_ENTRE_CHASSEURS_MAX_EMAILS = 50;

const emailSchema = z.string().email();

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 100) : '';
}

// Les chasseurs saisis par le premier détenteur : email en minuscules, valide, sans doublon. Un
// chasseur sans email valide est écarté plutôt que de rejeter la carcasse, qui ne se synchroniserait
// jamais.
export function normalizePartageDestinataires(value: unknown): Array<PartageChasseur> {
  const raw: Array<unknown> = Array.isArray(value) ? value : [];
  const destinataires = new Map<string, PartageChasseur>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { prenom, nom_de_famille, email } = item as Record<string, unknown>;
    if (typeof email !== 'string') continue;
    const cleanEmail = email.trim().toLowerCase();
    if (!emailSchema.safeParse(cleanEmail).success) continue;
    if (destinataires.has(cleanEmail)) continue;
    destinataires.set(cleanEmail, {
      prenom: cleanText(prenom),
      nom_de_famille: cleanText(nom_de_famille),
      email: cleanEmail,
    });
    if (destinataires.size >= PARTAGE_ENTRE_CHASSEURS_MAX_EMAILS) break;
  }
  return Array.from(destinataires.values());
}

// « Prénom Nom », ou l'email quand le nom manque.
export function getPartageChasseurDisplay(chasseur: PartageChasseur): string {
  const nom = `${chasseur.prenom} ${chasseur.nom_de_famille}`.trim();
  return nom || chasseur.email;
}
