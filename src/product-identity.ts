/** Identifica produtos equivalentes por título, mesmo quando o vendedor muda o ID. */
const normalize = (value: string): string => value
  .normalize('NFD')
  .replace(/[\\u0300-\\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ')
  .trim()
  .replace(/\\s+/g, ' ');

const STOP = new Set<string>([
  'de','da','do','das','dos','para','com','em','no','na','nos','nas','e',
  'kit','jogo','peca','pecas','unidade','unidades','novo','novidade',
  'oficial','original','promocao','oferta','frete','gratis','shopee',
  'loja','vendedor','brinde','produto','melhor','barato','premium',
]);

// Sinônimos e flexões comuns em anúncios de marketplaces.
const ALIASES: Record<string, string> = {
  organizador: 'organizador', organizadora: 'organizador', organizadores: 'organizador',
  colmeias: 'colmeia', gavetas: 'gaveta', pratos: 'prato', louca: 'prato',
  loucas: 'prato', talheres: 'talher', andares: 'andar', nichos: 'nicho',
  pecas: 'peca', dobraveis: 'dobravel', garrafas: 'garrafa',
  panelas: 'panela', potes: 'pote', caixas: 'caixa', cestos: 'cesto',
  tapetes: 'tapete', luminarias: 'luminaria', brinquedos: 'brinquedo',
  roupas: 'roupa', infantil: 'infantil', bebe: 'bebe',
};

function tokensOf(value: string): Set<string> {
  const words = normalize(value).split(' ')
    .filter((word) => word.length > 2 && !STOP.has(word))
    .map((word) => ALIASES[word] ?? word);
  return new Set(words);
}

function numbersOf(value: string): string[] {
  const found = normalize(value).match(/\\b\\d+(?:x\\d+)?\\b/g);
  return found ? Array.from(found) : [];
}

function compatibleNumbers(a: string, b: string): boolean {
  const na: string[] = numbersOf(a);
  const nb: string[] = numbersOf(b);
  // Quando ambos os anúncios informam especificações numéricas, exige ao menos
  // um valor coincidente para não confundir tamanhos/capacidades diferentes.
  return na.length === 0 || nb.length === 0 || na.some((n: string) => nb.includes(n));
}

/**
 * Mesmo ID sempre é duplicado. Para IDs diferentes, compara o conteúdo dos títulos
 * em todo o catálogo: exige forte sobreposição e similaridade global, não apenas
 * que os itens pertençam à mesma categoria.
 */
export function sameProductIdentity(
  a: { id?: string; name: string },
  b: { id?: string; name: string },
): boolean {
  if (a.id && b.id && a.id === b.id) return true;
  if (!compatibleNumbers(a.name, b.name)) return false;

  const ta = tokensOf(a.name);
  const tb = tokensOf(b.name);
  if (ta.size === 0 || tb.size === 0) return false;

  let overlap = 0;
  for (const token of ta) if (tb.has(token)) overlap++;
  const smaller = Math.min(ta.size, tb.size);
  const larger = Math.max(ta.size, tb.size);
  const containment = overlap / smaller;
  const jaccard = overlap / (ta.size + tb.size - overlap);

  // Títulos com descrições extras podem variar bastante de tamanho; por isso
  // usamos contenção + Jaccard e exigimos ao menos dois termos identificadores.
  if (overlap < 2) return false;
  return containment >= 0.75 && jaccard >= 0.5;
}
