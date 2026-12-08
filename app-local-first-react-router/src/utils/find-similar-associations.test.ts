import { describe, expect, it } from 'vitest';
import {
  areSimilarAssociationNames,
  findSimilarAssociations,
  getDepartement,
} from './find-similar-associations';

describe('getDepartement', () => {
  it('prend les 2 premiers chiffres en métropole et 3 en outre-mer', () => {
    expect(getDepartement('03200')).toBe('03');
    expect(getDepartement('97400')).toBe('974');
    expect(getDepartement('')).toBeNull();
    expect(getDepartement(null)).toBeNull();
  });
});

describe('areSimilarAssociationNames', () => {
  it('ignore la casse, les accents, la ponctuation et les mots génériques', () => {
    expect(areSimilarAssociationNames('ACCA de Saint-Étienne', 'acca saint etienne')).toBe(true);
    expect(areSimilarAssociationNames('ACCA de Saint-Étienne', 'Société de chasse St Etienne')).toBe(true);
    expect(areSimilarAssociationNames('Association de chasseurs', 'ASSOCIATION DES CHASSEURS')).toBe(true);
  });

  it("détecte un nom contenu dans l'autre", () => {
    expect(areSimilarAssociationNames('ACCA du Vernet', 'ACCA du Vernet et Montaigu')).toBe(true);
  });

  it('ne rapproche pas des noms différents', () => {
    expect(areSimilarAssociationNames('ACCA du Vernet', 'ACCA de Montaigu')).toBe(false);
    expect(areSimilarAssociationNames('ACCA', 'ACCA de Montaigu')).toBe(false);
    expect(areSimilarAssociationNames('Société de Chasse du Test', 'Association de chasseurs')).toBe(false);
  });
});

describe('findSimilarAssociations', () => {
  const entities = [
    { id: '1', nom_d_usage: 'ACCA du Vernet', code_postal: '03200' },
    { id: '2', nom_d_usage: 'ACCA du Vernet', code_postal: '43000' },
    { id: '3', nom_d_usage: 'ACCA de Montaigu', code_postal: '03150' },
    { id: '4', nom_d_usage: 'ACCA du Vernet', code_postal: null },
  ];

  it('garde seulement les associations proches du même département', () => {
    expect(findSimilarAssociations(entities, 'acca vernet', '03000').map((e) => e.id)).toEqual(['1']);
  });

  it('ne renvoie rien sans code postal ou sans nom', () => {
    expect(findSimilarAssociations(entities, 'acca vernet', '')).toEqual([]);
    expect(findSimilarAssociations(entities, ' ', '03000')).toEqual([]);
  });
});
