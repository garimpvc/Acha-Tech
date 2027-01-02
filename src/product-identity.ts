/** Identifica produtos equivalentes por título, mesmo quando o vendedor muda o ID. */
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
  'loja','vendedor','brinde','produto','melhor','barato','premium',
  'modelo','tipo',
]);

// Normaliza sinônimos e flexões frequentes em títulos de marketplace.
const ALIASES: Record<string, string> = {
  organizadora: 'organizador', organizadores: 'organizador', organizadoras: 'organizador',
  colmeias: 'colmeia', gavetas: 'gaveta', pratos: 'prato', louca: 'prato',
  loucas: 'prato', talheres: 'talher', andares: 'andar', nichos: 'nicho',
  pecas: 'peca', dobraveis: 'dobravel', garrafas: 'garrafa',
  panelas: 'panela', potes: 'pote', caixas: 'caixa', cestos: 'cesto',
  tapetes: 'tapete', luminarias: 'luminaria', brinquedos: 'brinquedo',
  roupas: 'roupa', telefones: 'celular', telefone: 'celular',
  smartphones: 'celular', telemovel: 'celular', escorredores: 'escorredor',
};

function tokensOf(value: string): Set<string> {
  const words = normalize(value).split(' ')
    .filter((word) => word.length > 2 && !STOP.has(word))
    .map((word) => ALIASES[word] ?? word);
  return new Set(words);
}

function numbersOf(value: string): string[] {
  const found = normalize(value).match(/\b\d+(?:x\d+)?\b/g);
  return found ? Array.from(found).sort() : [];
}

function compatibleNumbers(a: string, b: string): boolean {
  const na = numbersOf(a);
  const nb = numbersOf(b);
  return na.length === 0 || nb.length === 0 || (
    na.length === nb.length && na.every((n, index) => n === nb[index])
  );
}

/** Família de produto usada para impedir saturação de itens que dominam o catálogo. */
export function productFamily(name: string): string | null {
  const title = normalize(name);
  if (/\baspirador(?:es)? nasal\b/.test(title)) return 'aspirador-nasal-bebe';
  if (/\bcolmeia\b/.test(title)) return 'colmeia-organizadora';
  if (/\bsapateira\b/.test(title)) return 'sapateira';
  if (/\bporta temperos?\b|\bporta condimentos?\b/.test(title)) return 'porta-temperos';
  if (/\bporta detergente\b|\bdispenser de detergente\b/.test(title)) return 'dispenser-detergente';
  if (/\borganizador de maquiagem\b/.test(title)) return 'organizador-maquiagem';
  if (/\borganizador de geladeira\b/.test(title)) return 'organizador-geladeira';
  if (/\bescorredor\b/.test(title) || /\bporta pratos\b/.test(title)) return 'escorredor-de-louca';
  // Famílias infantis recorrentes: bloqueia variações de título/vendedor por toda a janela antirrepetição.
  if (/\b(brinquedo|jogo|kit)\b.*\b(sensorial|antiestresse|anti stress)\b|\b(sensorial)\b.*\b(brinquedo|jogo|kit)\b/.test(title)) return 'brinquedo-sensorial';
  if (/\b(blocos? de montar|pecas? de encaixe|jogo de encaixe)\b/.test(title)) return 'blocos-e-encaixes';
  if (/\b(quebra cabeca|puzzle)\b/.test(title)) return 'quebra-cabeca';
  if (/\b(massinha|massa de modelar)\b/.test(title)) return 'massinha-infantil';
  if (/\b(mordedor(es)?|chocalho(s)?)\b/.test(title)) return 'mordedor-e-chocalho';
  if (/\b(bonecas?|bonecos? infantil)\b/.test(title)) return 'boneca-e-boneco';
  if (/\b(pelucias?|ursinhos?)\b/.test(title)) return 'pelucia-infantil';
  if (/\b(tapete de atividades|tapete musical)\b/.test(title)) return 'tapete-de-atividades';
  if (/\b(brinquedo(s)? de banho|livro(s)? de banho)\b/.test(title)) return 'brinquedo-de-banho';
  if (/\b(brinquedo(s)? musical|instrumento musical infantil)\b/.test(title)) return 'brinquedo-musical';
  if (/\b(kit pintura infantil|pintura infantil)\b/.test(title)) return 'pintura-infantil';
  return null;
}

export function sameProductIdentity(
  a: { id?: string; name: string },
  b: { id?: string; name: string },
): boolean {
  if (a.id && b.id && a.id === b.id) return true;
  if (!compatibleNumbers(a.name, b.name)) return false;

  const familyA = productFamily(a.name);
  const familyB = productFamily(b.name);
  // Títulos de vendedores diferentes podem compartilhar apenas o nome central do item.
  if (familyA && familyA === familyB) return true;

  const ta = tokensOf(a.name);
  const tb = tokensOf(b.name);
  if (ta.size === 0 || tb.size === 0) return false;

  let overlap = 0;
  for (const token of ta) if (tb.has(token)) overlap++;
  const smaller = Math.min(ta.size, tb.size);
  const containment = overlap / smaller;
  const jaccard = overlap / (ta.size + tb.size - overlap);
  return overlap >= 2 && containment >= 0.75 && jaccard >= 0.5;
}
