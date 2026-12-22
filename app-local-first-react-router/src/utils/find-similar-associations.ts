// mots qui ne distinguent pas une association d'une autre
const GENERIC_WORDS = new Set([
  'acca',
  'aicca',
  'association',
  'asso',
  'societe',
  'communale',
  'intercommunale',
  'agreee',
  'chasse',
  'chasseurs',
]);

// mots de liaison, toujours ignorés
const STOP_WORDS = new Set(['de', 'd', 'la', 'le', 'les', 'l', 'du', 'des', 'et']);

function normalizeWords(name: string): Array<string> {
  return name
    .normalize('NFD')
    .replace(new RegExp('[\\u0300-\\u036f]', 'g'), '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((word) => word && !STOP_WORDS.has(word))
    .map((word) => {
      if (word === 'saint') return 'st';
      if (word === 'sainte') return 'ste';
      return word;
    });
}

// si le nom ne contient que des mots génériques (« ACCA », « Association de chasseurs »), on les garde
function significantWords(name: string): Array<string> {
  const words = normalizeWords(name);
  const significant = words.filter((word) => !GENERIC_WORDS.has(word));
  return significant.length ? significant : words;
}

export function getDepartement(codePostal: string | null | undefined): string | null {
  const cp = codePostal?.trim();
  if (!cp || cp.length < 2) return null;
  if (cp.startsWith('97') || cp.startsWith('98')) return cp.slice(0, 3);
  return cp.slice(0, 2);
}

export function areSimilarAssociationNames(a: string, b: string): boolean {
  const wordsA = significantWords(a);
  const wordsB = significantWords(b);
  if (!wordsA.length || !wordsB.length) return false;
  const [shorter, longer] = wordsA.length <= wordsB.length ? [wordsA, wordsB] : [wordsB, wordsA];
  const longerSet = new Set(longer);
  return shorter.every((word) => longerSet.has(word));
}

// associations du même département dont le nom est égal ou contenu dans le nom saisi (ou l'inverse)
export function findSimilarAssociations<T extends { nom_d_usage: string | null; code_postal: string | null }>(
  entities: Array<T>,
  nom: string,
  codePostal: string
): Array<T> {
  const departement = getDepartement(codePostal);
  if (!departement || !nom.trim()) return [];
  return entities.filter(
    (entity) =>
      !!entity.nom_d_usage &&
      getDepartement(entity.code_postal) === departement &&
      areSimilarAssociationNames(entity.nom_d_usage, nom)
  );
}
