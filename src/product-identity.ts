/** Identidade conservadora de produto: não confunde apenas por categoria. */
const normalize = (value: string): string => value
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ')
  .trim()
  .replace(/\s+/g, ' ');

const STOP = new Set<string>([
  'de','da','do','das','dos','para','com','em','no','na','nos','nas','e',
  'kit','jogo','peca','pecas','unidade','unidades','novo','novidade',
  'oficial','original','promocao','oferta','frete','gratis','shopee',
  'loja','vendedor','brinde',
]);

const FAMILY_PATTERNS: Array<[string, RegExp]> = [
  ['colmeia-organizadora', /\b(colmeia|colmeias)\b/],
  ['escorredor-pratos', /\b(escorredor|secador)\b.*\b(prato|pratos|louca|loucas|talheres)\b|\b(prato|pratos|louca|loucas|talheres)\b.*\b(escorredor|secador)\b/],
  ['organizador-gaveta', /\b(organizador|organizadora)\b.*\b(gaveta|gavetas)\b|\b(gaveta|gavetas)\b.*\b(organizador|organizadora)\b/],
  ['organizador-geladeira', /\b(organizador|organizadora)\b.*\b(geladeira|refrigerador)\b|\b(geladeira|refrigerador)\b.*\b(organizador|organizadora)\b/],
  ['organizador-armario', /\b(organizador|organizadora)\b.*\b(armario|roupeiro)\b|\b(armario|roupeiro)\b.*\b(organizador|organizadora)\b/],
];

function familyOf(value: string): string | null {
  const text = normalize(value);
  for (const [family, pattern] of FAMILY_PATTERNS) if (pattern.test(text)) return family;
  return null;
}

function tokensOf(value: string): Set<string> {
  const words = normalize(value).split(' ').filter((word) => word.length > 2 && !STOP.has(word));
  return new Set(words.map((word) => word.endsWith('s') && word.length > 4 ? word.slice(0, -1) : word));
}

/** Mesmo ID sempre é duplicado; títulos equivalentes exigem família e atributos compatíveis. */
export function sameProductIdentity(a: { id?: string; name: string }, b: { id?: string; name: string }): boolean {
  if (a.id && b.id && a.id === b.id) return true;
  const familyA = familyOf(a.name);
  const familyB = familyOf(b.name);
  if (familyA && familyA === familyB) {
    const numsA = normalize(a.name).match(/\b\d+(?:x\d+)?\b/g) ?? [];
    const numsB = normalize(b.name).match(/\b\d+(?:x\d+)?\b/g) ?? [];
    // Quantidades/dimensões explícitas incompatíveis indicam variantes diferentes.
    if (numsA.length && numsB.length && !numsA.some((n) => numsB.includes(n))) return false;
    const ta = tokensOf(a.name);
    const tb = tokensOf(b.name);
    const overlap = [...ta].filter((token) => tb.has(token)).length;
    const smaller = Math.min(ta.size, tb.size);
    return smaller === 0 || overlap / smaller >= 0.5;
  }
  // Para famílias não catalogadas, só bloqueia título normalizado praticamente idêntico.
  const ta = tokensOf(a.name);
  const tb = tokensOf(b.name);
  if (!ta.size || !tb.size) return false;
  const overlap = [...ta].filter((token) => tb.has(token)).length;
  return overlap / Math.max(ta.size, tb.size) >= 0.9;
}
