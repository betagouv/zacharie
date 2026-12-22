import { describe, expect, test } from 'vitest';
import {
  getVisibleBonsReception,
  MAX_BONS_RECEPTION_AFFICHES,
  sortBonsReceptionByDate,
} from './bon-reception-options';

const numeros = Array.from({ length: 60 }, (_, index) => `BR-${index + 1}`);

describe('sortBonsReceptionByDate', () => {
  test('met les plus récents en premier, puis trie par n° à date égale', () => {
    const createdAtByNumero = new Map([
      ['BR-10', 1],
      ['BR-3', 2],
      ['BR-2', 1],
    ]);
    expect(sortBonsReceptionByDate(createdAtByNumero)).toEqual(['BR-3', 'BR-2', 'BR-10']);
  });
});

describe('getVisibleBonsReception', () => {
  test('affiche les 50 premiers n° et compte les autres', () => {
    const { visible, hiddenCount } = getVisibleBonsReception(numeros, [], '');
    expect(MAX_BONS_RECEPTION_AFFICHES).toBe(50);
    expect(visible).toEqual(numeros.slice(0, 50));
    expect(hiddenCount).toBe(10);
  });

  test('ne masque rien quand il y a exactement 50 n°', () => {
    const { visible, hiddenCount } = getVisibleBonsReception(numeros.slice(0, 50), [], '');
    expect(visible).toHaveLength(50);
    expect(hiddenCount).toBe(0);
  });

  test('cherche aussi parmi les n° masqués, sans tenir compte de la casse ni des espaces autour', () => {
    expect(getVisibleBonsReception(numeros, [], ' br-60 ')).toEqual({ visible: ['BR-60'], hiddenCount: 0 });
  });

  test('garde un n° coché affiché au-delà de la limite et hors de la recherche', () => {
    const { visible, hiddenCount } = getVisibleBonsReception(numeros, ['BR-60'], '');
    expect(visible).toEqual([...numeros.slice(0, 50), 'BR-60']);
    expect(hiddenCount).toBe(9);
    expect(getVisibleBonsReception(numeros, ['BR-60'], 'BR-59').visible).toEqual(['BR-59', 'BR-60']);
  });
});
