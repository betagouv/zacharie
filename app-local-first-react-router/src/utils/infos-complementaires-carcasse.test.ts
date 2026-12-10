import { describe, test, expect } from 'vitest';
import {
  INFOS_COMPLEMENTAIRES_BORNES as bornes,
  INFOS_COMPLEMENTAIRES_VIDES as carcasseVide,
  countInfosComplementaires,
  getInfosComplementairesLines,
  parseDecimal,
} from './infos-complementaires-carcasse';

describe('parseDecimal', () => {
  test('accepte la virgule décimale', () => {
    expect(parseDecimal('38,5', bornes.temperature)).toEqual({ value: 38.5 });
  });

  test('saisie vide : pas de valeur', () => {
    expect(parseDecimal('  ', bornes.poids)).toEqual({ value: null });
  });

  test('température négative acceptée', () => {
    expect(parseDecimal('-2', bornes.temperature)).toEqual({ value: -2 });
  });

  test.each([
    ['poids négatif', '-2', bornes.poids],
    ['poids nul (borne min exclue)', '0', bornes.poids],
    ['poids au-delà du max', '1000,5', bornes.poids],
    ['température au-delà du max', '120', bornes.temperature],
    ['température sous le min', '-31', bornes.temperature],
    ['texte', 'abc', bornes.poids],
  ])('%s : erreur', (_nom, saisie, borne) => {
    expect('error' in parseDecimal(saisie, borne)).toBe(true);
  });

  test('poids nul refusé même avec une copie des bornes', () => {
    expect('error' in parseDecimal('0', { ...bornes.poids })).toBe(true);
  });

  test('messages d’erreur', () => {
    expect(parseDecimal('120', bornes.temperature)).toEqual({
      error: 'Saisissez une valeur entre -30 et 50',
    });
    expect(parseDecimal('0', bornes.poids)).toEqual({
      error: "Saisissez une valeur supérieure à 0 et jusqu'à 1000",
    });
  });

  test('bornes max incluses', () => {
    expect(parseDecimal('1000', bornes.poids)).toEqual({ value: 1000 });
    expect(parseDecimal('50', bornes.temperature)).toEqual({ value: 50 });
    expect(parseDecimal('-30', bornes.temperature)).toEqual({ value: -30 });
  });
});

describe('countInfosComplementaires', () => {
  test('compte les infos remplies', () => {
    expect(
      countInfosComplementaires({ ...carcasseVide, examinateur_poids: 52.5, examinateur_sexe: 'MALE' })
    ).toBe(2);
  });

  test('un poids ou une température à 0 compte comme rempli', () => {
    expect(countInfosComplementaires({ ...carcasseVide, examinateur_temperature: 0 })).toBe(1);
  });

  test('aucune info', () => {
    expect(countInfosComplementaires(carcasseVide)).toBe(0);
  });
});

describe('getInfosComplementairesLines', () => {
  test('les 5 infos, dans l’ordre', () => {
    expect(
      getInfosComplementairesLines({
        heure_mise_a_mort: '08:15',
        heure_evisceration: '08:40',
        examinateur_sexe: 'FEMELLE',
        examinateur_poids: 52.5,
        examinateur_temperature: 4,
      })
    ).toEqual([
      'Heure de tir\u00A0: 08:15',
      "Heure d'éviscération\u00A0: 08:40",
      'Sexe\u00A0: femelle',
      'Poids\u00A0: 52,5\u00A0kg',
      'Température\u00A0: 4\u00A0°C',
    ]);
  });

  test('sexe mâle', () => {
    expect(getInfosComplementairesLines({ ...carcasseVide, examinateur_sexe: 'MALE' })).toEqual([
      'Sexe\u00A0: mâle',
    ]);
  });

  test('aucune info', () => {
    expect(getInfosComplementairesLines(carcasseVide)).toEqual([]);
  });
});
