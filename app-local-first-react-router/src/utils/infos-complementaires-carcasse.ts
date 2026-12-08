import { CarcasseSexe, type Carcasse } from '@prisma/client';

type InfosComplementaires = Pick<
  Carcasse,
  | 'heure_mise_a_mort'
  | 'heure_evisceration'
  | 'examinateur_sexe'
  | 'examinateur_poids'
  | 'examinateur_temperature'
>;

type Bornes = { min: number; max: number; minExclusif?: boolean };

export const INFOS_COMPLEMENTAIRES_BORNES = {
  poids: { min: 0, max: 1000, minExclusif: true },
  temperature: { min: -30, max: 50 },
} as const satisfies Record<string, Bornes>;

export const INFOS_COMPLEMENTAIRES_VIDES: InfosComplementaires = {
  heure_mise_a_mort: null,
  heure_evisceration: null,
  examinateur_sexe: null,
  examinateur_poids: null,
  examinateur_temperature: null,
};

const SEXE_LABEL: Record<CarcasseSexe, string> = {
  MALE: 'mâle',
  FEMELLE: 'femelle',
};

// accepte la virgule ou le point comme séparateur décimal ; une saisie vide donne `null`
export function parseDecimal(value: string, bornes: Bornes): { value: number | null } | { error: string } {
  const saisie = value.trim().replace(',', '.');
  if (saisie === '') return { value: null };
  if (!/^-?\d+(\.\d+)?$/.test(saisie)) return { error: 'Saisissez un nombre' };
  const nombre = Number(saisie);
  const sousLeMin = bornes.minExclusif ? nombre <= bornes.min : nombre < bornes.min;
  if (sousLeMin || nombre > bornes.max) {
    const { min, max } = bornes;
    return {
      error: bornes.minExclusif
        ? `Saisissez une valeur supérieure à ${min} et jusqu'à ${max}`
        : `Saisissez une valeur entre ${min} et ${max}`,
    };
  }
  return { value: nombre };
}

export function getInfosComplementairesLines(carcasse: InfosComplementaires): string[] {
  const lines: string[] = [];
  if (carcasse.heure_mise_a_mort) lines.push(`Heure de tir\u00A0: ${carcasse.heure_mise_a_mort}`);
  if (carcasse.heure_evisceration) lines.push(`Heure d'éviscération\u00A0: ${carcasse.heure_evisceration}`);
  if (carcasse.examinateur_sexe) lines.push(`Sexe\u00A0: ${SEXE_LABEL[carcasse.examinateur_sexe]}`);
  if (carcasse.examinateur_poids != null) {
    lines.push(`Poids\u00A0: ${carcasse.examinateur_poids.toLocaleString('fr-FR')}\u00A0kg`);
  }
  if (carcasse.examinateur_temperature != null) {
    lines.push(`Température\u00A0: ${carcasse.examinateur_temperature.toLocaleString('fr-FR')}\u00A0°C`);
  }
  return lines;
}

export function countInfosComplementaires(carcasse: InfosComplementaires): number {
  return getInfosComplementairesLines(carcasse).length;
}
