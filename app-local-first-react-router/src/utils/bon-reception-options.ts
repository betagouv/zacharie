export const MAX_BONS_RECEPTION_AFFICHES = 50;

/** Les n° de bon de réception, du plus récent au plus ancien. */
export function sortBonsReceptionByDate(createdAtByNumero: Map<string, number>): Array<string> {
  return [...createdAtByNumero]
    .sort(
      ([numeroA, createdAtA], [numeroB, createdAtB]) =>
        createdAtB - createdAtA || numeroA.localeCompare(numeroB, 'fr', { numeric: true })
    )
    .map(([numero]) => numero);
}

/**
 * On n'affiche que les premiers n° trouvés, car un SVI peut en avoir des milliers.
 * Les n° cochés restent toujours affichés, pour pouvoir les décocher.
 */
export function getVisibleBonsReception(
  numeros: Array<string>,
  checkedNumeros: Array<string>,
  query: string
): { visible: Array<string>; hiddenCount: number } {
  const normalizedQuery = query.trim().toLowerCase();
  const checked = new Set(checkedNumeros);
  const visible: Array<string> = [];
  let uncheckedCount = 0;
  let hiddenCount = 0;
  for (const numero of numeros) {
    if (checked.has(numero)) {
      visible.push(numero);
      continue;
    }
    if (!numero.toLowerCase().includes(normalizedQuery)) continue;
    if (uncheckedCount < MAX_BONS_RECEPTION_AFFICHES) {
      visible.push(numero);
      uncheckedCount++;
    } else {
      hiddenCount++;
    }
  }
  return { visible, hiddenCount };
}
