import { describe, expect, test } from 'vitest';
import type { Carcasse } from '@prisma/client';
import { getRaisonFichePdfIndisponible } from './telecharger-fiche-pdf-indisponible';

const synchronisee = { is_synced: true } as Carcasse;
const enAttente = { is_synced: false } as Carcasse;

describe('getRaisonFichePdfIndisponible', () => {
  test('en ligne, carcasses envoyées au serveur → disponible', () => {
    expect(
      getRaisonFichePdfIndisponible({
        isOnline: true,
        carcasses: [synchronisee, synchronisee],
        carcassesIntermediaires: [{ is_synced: true }],
      })
    ).toBeNull();
  });

  test('hors ligne → indisponible', () => {
    expect(
      getRaisonFichePdfIndisponible({
        isOnline: false,
        carcasses: [synchronisee],
        carcassesIntermediaires: [],
      })
    ).toBe('Disponible uniquement en ligne');
  });

  // le PDF est fait par le serveur : une clôture ou une décision pas encore envoyée donnerait un refus
  // « pas encore clôturée » ou un PDF avec l'ancienne décision
  test('une carcasse pas encore envoyée au serveur → indisponible', () => {
    expect(
      getRaisonFichePdfIndisponible({
        isOnline: true,
        carcasses: [synchronisee, enAttente],
        carcassesIntermediaires: [],
      })
    ).toBe('Disponible une fois les modifications envoyées');
  });

  // la prise en charge (date, animaux acceptés) part après les carcasses : sans elle, le PDF sortirait
  // sans la ligne de l'intermédiaire dans la traçabilité
  test('une prise en charge pas encore envoyée au serveur → indisponible', () => {
    expect(
      getRaisonFichePdfIndisponible({
        isOnline: true,
        carcasses: [synchronisee],
        carcassesIntermediaires: [{ is_synced: true }, { is_synced: false }],
      })
    ).toBe('Disponible une fois les modifications envoyées');
  });
});
