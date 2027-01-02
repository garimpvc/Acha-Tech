import type { Config, Niche, Product } from './types.ts';
import type { RawOffer, ShopeeClient } from './shopee.ts';


const normalizeText = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const PET_TITLE_RE = /\b(gatos?|cachorros?|pets?|felinos?|caninos?)\b/i;
const PET_DIFFERENTIATOR_RE = /\b(interativ[oa]s?|automatic[oa]s?|inteligentes?|sensor(es)?|recarregaveis?|dobraveis?|retrateis?|anti[- ]?puxao|comedouro(s)? lento(s)?|fonte(s)? (de agua|automatica(s)?)|enriquecimento ambiental|comedouro(s)? labirinto|brinquedo(s)? dispensador(es)?|rastreador(es)?|removedor(es)? de pelos|escova(s)? tira pelos|aspirador(es)? de pelos|arranhador(es)?.{0,30}(brinquedo|interativo)|camera(s)? (para|pet)|com movimento)\b/i;

/** Identifica produtos pet para aplicar critérios de diferenciação e limitar a frequência no Geral. */
export function isPetProductTitle(name: string): boolean {
  return PET_TITLE_RE.test(normalizeText(name));
}

function hasPetProductDifferentiator(name: string): boolean {
  return PET_DIFFERENTIATOR_RE.test(normalizeText(name));
}

const NON_TARGET_RE = /\b(pecas? de reposicao|pecas? para reposicao|reparo(s)? de eletrodomestico|componentes? de reposicao|lampadas? (g9 )?[0-9]*w? ?[0-9]*v? para (forno|fogao)|lampadas? .* (forno|fogao)|resistencia(s)? .* (forno|fogao)|botoes? .* (forno|fogao)|termostato(s)? .* (forno|fogao)|enfeite natalino|arvore de natal|arvore natal|guirlanda natalina|papai noel|presepio|pisca pisca natal|luz de natal|decoracao natalina|decoracao de natal|natal|chave de fenda|chave phillips|chave allen|chave inglesa|parafusadeira|furadeira|broca|soquete|catraca|alicate|serra|serrote|martelo|marreta|torquimetro|esmerilhadeira|lixadeira|solda|soldador|compressor|ferramenta|kit ferramentas|jogo de ferramentas|porca sextavada|parafuso|arruela|bits|bit phillips)\b/i;

export type InfantCategory =
  | 'fraldas' | 'higiene' | 'roupas_bebe' | 'alimentacao_bebe' | 'passeio_bebe'
  | 'brinquedos' | 'roupas_crianca' | 'maternidade' | 'enxoval' | 'quarto_infantil';

const INFANT_PATTERNS: Array<[InfantCategory, RegExp]> = [
  ['fraldas', /\b(fraldas?|fralda descartavel|fralda de pano|fralda ecologica|fralda reutilizavel|fralda noturna|absorvente infantil)\b/],
  ['higiene', /\b(escova dental infantil|escova de dentes infantil|pasta de dente infantil|fio dental infantil|kit higiene infantil|kit cuidados recem nascido|lencos? umedecidos?|toalhas umedecidas|higiene (do )?bebe|kit higiene (de )?bebe|pomada(s)? (para )?assadura|creme (para )?assadura|shampoo (infantil|para bebe)|sabonete (infantil|para bebe)|condicionador infantil|oleo (para )?bebe|hidratante infantil|algodao (para )?bebe|cotonetes? (para )?bebe|hastes flexiveis|escova (de cabelo )?infantil|pente infantil|aspirador nasal|termometro infantil|toalha (de banho )?(com capuz )?(para )?bebe|roupao infantil|banho (do )?bebe|kit banho infantil|banheira (de )?bebe|trocador|lixeira para fraldas|porta fraldas)\b/],
  ['roupas_bebe', /\b(body(s)? (de )?bebe|body infantil|roupa(s)? (de )?bebe|macacao(s)? (de )?bebe|pijama(s)? (de )?bebe|meia(s)? (de )?bebe|saida maternidade|conjunto(s)? (de )?bebe|conjunto(s)? de body|vestido (de )?bebe|calca (de )?bebe|casaco (de )?bebe|macaquinho bebe|kit body|kit roupa bebe|enxoval de roupa)\b/],
  ['alimentacao_bebe', /\b(mamadeira(s)?|bico(s)? (de )?mamadeira|chupeta(s)?|prato(s)? infantil|talher(es)? infantil|cadeira(s)? de alimentacao|cadeira alimentacao|babador(es)?|copo(s)? de transicao|copo infantil|garrafa infantil|kit alimentacao infantil|kit papinha|pote para papinha| dosador de leite|porta mamadeira|esterilizador de mamadeira|aquecedor de mamadeira|escorredor de mamadeira|introducao alimentar|alimentacao (do )?bebe)\b/],
  ['enxoval', /\b(kit(s)? (para )?bebe|kit(s)? enxoval|enxoval (de )?bebe|jogo(s)? de berco|jogo de cama infantil|colchao (para )?berco|lencol (de )?berco|lencol infantil|roupa(s)? de cama infantil|edredom infantil|cobertor infantil|manta(s)? (de )?bebe|cueiro(s)?|fronha(s)? infantil|travesseiro infantil|protetor(es)? de berco|saia de berco|mosquiteiro de berco|ninho redutor de berco|trocador de comoda|kit berco|kit cama infantil)\b/],
  ['passeio_bebe', /\b(carrinho(s)? (de )?bebe|organizador de carrinho|berco(s)?|mini berco|berco portatil|mosquiteiro para berco|cadeirinha (de )?carro|bebe conforto|assento de elevacao infantil|banheira (de )?bebe|trocador portatil|canguru (para )?bebe|sling (para )?bebe|mochila (para )?bebe|andador infantil|cercado infantil|grade de protecao infantil|cadeira de descanso bebe)\b/],
  ['brinquedos', /\b(brinquedo(s)? (pedagogico(s)?|educativo(s)?|infantil|para (crianca|bebe)|montessori|sensorial|de montar|musical|de banho)|kit(s)? de brinquedo(s)?|brinquedo(s)? bebe|brinquedo(s)? para presente|lego(s)?|blocos? de montar|jogo(s)? de tabuleiro|brinquedo(s)? crianca|brinquedo(s)? menina|brinquedo(s)? menino|boneca(s)?|boneco(s)? infantil|pelucia(s)?|ursinho(s)?|carrinho(s)? de brinquedo|pista(s)? de carrinho|bloco(s)? de montar|peca(s)? de encaixe|jogo(s)? (educativo(s)?|infantil|de tabuleiro)|quebra cabeca (educativo )?infantil|jogo de encaixe|jogo da memoria infantil|blocos? de montar educativos?|kit coordenacao motora infantil|classificacao de formas|kit pintura infantil|brinquedo stem|jogo educativo alfabetizacao|brinquedo matematica infantil|kit atividades pedagogicas|massinha infantil|livro(s)? infantil|livro(s)? de banho|livro(s)? sensorial|mordedor(es)?|chocalho(s)?|tapete de atividades|tapete musical|piscina de bolinha(s)?|escorregador infantil|gangorra infantil|balanco infantil|cozinha infantil de brinquedo|kit medico infantil|instrumento musical infantil|instrumento musical para crianca|organizador de brinquedos|bau de brinquedos|brinquedoteca)\b/],
  ['roupas_crianca', /\b(roupa(s)? infantil|roupa(s)? (de )?(menina|menino)|conjunto(s)? infantil|pijama(s)? infantil|vestido(s)? infantil|fantasia(s)? infantil|tenis infantil|sapato(s)? infantil|sandalia(s)? infantil|chinelo(s)? infantil|meia(s)? infantil|calcinha(s)? infantil|cueca(s)? infantil|jaqueta(s)? infantil|moletom infantil|uniforme escolar infantil|mochila infantil|lancheira infantil|bone(s)? infantil|chapeu(s)? infantil|oculos infantil|bicicleta infantil|patinete infantil|patins infantil|triciclo infantil)\b/],
  ['maternidade', /\b(bolsa(s)? maternidade|kit (para )?maternidade|almofada(s)? (de )?amamentacao|bomba(s)? tira[- ]?leite|extrator(es)? de leite|extrator(es)? (de )?leite materno|coletor(es)? de leite|coletor(es)? (de )?leite materno|sutia(s)? (de )?amamentacao|sutia(s)? para amamentar|camisola(s)? (de|para )?amamentacao|pijama(s)? (de )?amamentacao|roupa(s)? (de )?amamentacao|vestido(s)? (de )?amamentacao|blusa(s)? (de )?amamentacao|top(s)? (de )?amamentacao|roupa(s)? (para )?gestante(s)?|vestido(s)? gestante(s)?|calca(s)? gestante(s)?|moda gestante|cinta(s)? pos[- ]?parto|absorvente(s)? para seio|concha(s)? de amamentacao|protetor(es)? de mamilo|disco(s)? absorvente(s)? para seio|relactador|armazenador de leite materno|frasco(s)? para leite materno|pote(s)? para leite materno|saco(s)? para leite materno|bolsa termica leite materno)\b/],

  ['quarto_infantil', /\b(decoracao (do )?quarto (de )?bebe|decoracao quarto infantil|quarto (de )?bebe|quarto infantil|papel de parede infantil|luminaria infantil|tapete infantil|quadro infantil|adesivo(s)? (de )?parede infantil|nicho infantil|prateleira infantil|comoda infantil|guarda roupa infantil|armario infantil|cama infantil|cama montessoriana|cama casinha|beliche infantil|colchao infantil|poltrona de amamentacao|abajur infantil|cortina infantil)\b/],
];

/** Classifica produtos de bebê, criança e maternidade; exige contexto infantil para evitar falsos positivos. */
export function classifyInfantProduct(name: string): InfantCategory | null {
  const title = normalizeText(name);
  // Fraldas geriátricas e itens para incontinência não pertencem ao canal Infantil.
  if (/\b(geriatrica|adulto|incontinencia|idoso)\b/.test(title)) return null;
  for (const [category, pattern] of INFANT_PATTERNS) if (pattern.test(title)) return category;
  return null;
}

/** Fraldas só podem ser publicadas com desconto oficial confirmado de pelo menos 5%. */
export function passesDiaperPromotionRule(name: string, confirmedDiscount: number): boolean {
  return classifyInfantProduct(name) !== 'fraldas' || (Number.isFinite(confirmedDiscount) && confirmedDiscount >= 5);
}

/** Mantém itens de bebê/criança/maternidade fora dos demais nichos. */
/** Só classifica como internacional quando o próprio anúncio declara origem/loja/envio internacional de forma explícita. */
function isInternationalListing(title: string): boolean {
  if (/\b(infantil|bebe|crianca|menina|menino|kids)\b/.test(title)) return false;
  if (/\b(creatina|suplementos?|whey|vitaminas?|medicamentos?|remedios?)\b/.test(title)) return false;
  return /\b(importad[oa]s?|loja internacional|envio internacional|global store|loja global|envio do exterior|produto da china|importacao direta)\b/.test(title);
}

const NICHE_TITLE_PATTERNS: Record<string, RegExp> = {
  // Organização doméstica: exige contexto de casa/ambiente ou função concreta. Evita sapateiras e porta-temperos comuns.
  organizacao: /\b((organizad\w*|organizar|organizacao).{0,45}\b(casa|cozinha|geladeira|armario|gaveta|banheiro|lavanderia|pia|despensa|roupas|espacos pequenos|multiuso|multifuncional|compact[oa]|funcional)\b|banheiro inteligente|quarto inteligente|acessorios? inteligentes? (para )?(banheiro|quarto)|caixas? organizadoras? (multiuso|multifuncionais|para (casa|armario|gaveta))|cestos? organizadores? (para (casa|roupas|lavanderia|banheiro))|colmeias? organizadoras?|divisorias? (de )?(gaveta|armario)|porta[- ]?(frios|ovos|mantimentos)|suporte de vassouras?|ganchos? adesivos? multiuso|prateleiras? (para|de) (banheiro|cozinha|lavanderia|armario))\b/,
  // Utensílios e pequenos aparelhos; não aceita "cozinha", fogão, cooktop ou geladeira isoladamente.
  cozinha: /\b(mixers?|batedor(es)?( eletrico(s)?)?|misturador(es)?( eletrico(s)?)?|frigideiras? (multifuncionais?|diferentes?|com [a-z]+)|panelas? (multifuncionais?|de pressao eletrica|eletricas?)|utensilios? (de )?cozinha|espatulas?|colheres? de silicone|formas? (de )?(pao|bolo|gelo|ravioli|pastel)|cafeteiras?|liquidificador(es)?|air fryer(s)?|fatiador(es)?|triturador(es)?|escorredor(es)?|peneiras?|seladoras? (a vacuo|portatil|de alimentos)|borrifador(es)? (de azeite|para oleo)|balancas? (digitais? )?cozinha|termometros? culinarios?|confeitaria|tapioqueiras?|cortadores? de (legumes|verduras)|maquina(s)? de (waffle|crepe|pao)|mini processador(es)?|ralador(es)? multifuncional(is)?)\b/,
  // Decoração com linguagem visual, estilo ou efeito; itens básicos isolados não bastam.
  decoracao: /\b(mesas? de cabeceira (retro|vintage|minimalista|organica|escultural)|luminarias? (de mesa )?(decorativa|criativa|diferente|cogumelo|lua|astronauta|projetor|escultural|organica)|abajur(es)? (vintage|retro|escultural|de design)|quadros? (abstratos?|3d|geometricos?|minimalistas?|vintage|boho|esculturais?)|espelhos? (organicos?|assimetrico(s)?|irregulares?|com led|esculturais?)|vasos? (organicos?|escultural|esculturais|diferentes?|de design)|almofadas? (de no|no decorativo|de design|geometricas?|em formato de [a-z]+)|relogios? de parede (minimalistas?|vintage|geometricos?|de design|diferentes?)|tapetes? (geometricos?|organicos?|assimetrico(s)?|de design)|objetos? decorativos? (diferentes?|de design|criativos?)|enfeites? (esculturais?|geometricos?|minimalistas?|de design)|luz de fada|fio de fada|led decorativo|projetor(es)? (de )?(galaxia|estrelas)|neon decorativo)\b/,
  // Achadinhos: exige produto identificável + diferencial; não basta "USB", Bluetooth, gadget, capa ou suporte comum.
  achadinhos: /\b((tomadas?|interruptores?|lampadas?|fitas? led|fechaduras?|campainhas?|cortinas?|espelhos?|dispensers?|sensores?|hubs?|controles?) (wifi|wi-fi|inteligentes?|com sensor)|dispositivos? (inteligentes? )?(para )?automacao residencial|automacao residencial|eletronicos? inteligentes? para casa|acessorios? inteligentes? para quarto|despertador(es)? inteligentes?|relogios? despertador(es)? inteligentes?|espelhos? com led|espelhos? inteligentes?|dispensers? automaticos? de sabonete|lixeiras? automaticas?|torneiras? com sensor|chuveiros? inteligentes?|luzes? com sensor de presenca|arranhador(es)? .* (interativo|bolinha|girat[oó]rio)|bolinhas? interativas?|brinquedos? interativos?|suportes? .{0,35}(celular|tablet|notebook).{0,35}(articulad[oa]s?|dobraveis?|magneticos?|kawaii|criativ[oa]s?)|suportes? .{0,35}(articulad[oa]s?|dobraveis?|magneticos?|kawaii|criativ[oa]s?).{0,35}(celular|tablet|notebook)|localizador(es)? bluetooth|mini impressoras? termicas?|mini seladoras? (portateis?|a vacuo)|sensores? de movimento|luzes? noturnas? .* (sensor|projetor|lua|galaxia)|acessorios? pet interativ[oa]s?|acessorios? pet .* interativ[oa]s?|brinquedos? pet interativos?|power bank .* (mini|capsula|magnetico|solar|criativ[oa])|carregadores? (portateis? )?.* (wireless|magneticos?|retrateis?|dobraveis?)|carregadores? por inducao|localizador(es)? de objetos)\b/,
  descobertas: /\b(multifuncional|viral|inovador[oa]s?|aesthetic|gadgets?|produto diferente|design criativo|solucao inteligente|aparelho compacto)\b/,
};

const GENERAL_NON_TARGET_RE = /\b(sapateiras?|porta[- ]?temperos?|porta tempero|bandeja coletora de agua do degelo|pecas? para (fogao|cooktop|geladeira|microondas)|acessorios? para (fogao|cooktop|geladeira|microondas)|organizadores? (de )?(maquiagem|cosmeticos|ferramentas|escritorio|carro)|capas? (de )?celular|capinhas?|peliculas? (de )?celular)\b/i;

function matchesGeneralNicheTitle(title: string, nicheId: string): boolean {
  // Busca pet é permitida, mas só passa quando o anúncio identifica uma função ou diferencial concreto.
  if (nicheId === 'achadinhos' && PET_TITLE_RE.test(title)) return hasPetProductDifferentiator(title);
  if (GENERAL_NON_TARGET_RE.test(title)) return false;
  if (nicheId === 'decoracao' && /\bcortinas?\b/.test(title)) {
    return /\b(cortina de luz|cortina led|decoracao|decorativ[oa]|luz de fada|pinterest|design criativo)\b/.test(title);
  }
  return NICHE_TITLE_PATTERNS[nicheId]?.test(title) ?? false;
}

export function matchesNiche(name: string, niche: Niche): boolean {
  const title = normalizeText(name);
  if (NON_TARGET_RE.test(title)) return false;
  const infantCategory = classifyInfantProduct(name);
  if (niche.id === 'infantil') return infantCategory !== null;
  if (niche.id === 'achadinhos' && isPetProductTitle(name)) return hasPetProductDifferentiator(name);
  if (infantCategory !== null) return false;

  // Importado não significa automaticamente relevante: precisa pertencer a um dos nichos do Geral.
  if (niche.id === 'internacionais') {
    return isInternationalListing(title)
      && ['organizacao', 'cozinha', 'decoracao', 'achadinhos'].some((id) => matchesGeneralNicheTitle(title, id));
  }

  if (GENERAL_NON_TARGET_RE.test(title)) return false;
  // Cortina só entra em Decoração quando traz contexto visual realmente diferenciado.
  if (niche.id === 'decoracao' && /\bcortinas?\b/.test(title)) {
    return /\b(cortina de luz|cortina led|decoracao|decorativ[oa]|luz de fada|pinterest|design criativo)\b/.test(title);
  }

  // Evita que um item de categoria clara caia também em Achadinhos ou Descobertas.
  if (niche.id === 'achadinhos' && ['organizacao', 'cozinha', 'decoracao'].some((id) => NICHE_TITLE_PATTERNS[id].test(title))) return false;
  if (niche.id === 'descobertas' && ['organizacao', 'cozinha', 'decoracao', 'achadinhos'].some((id) => NICHE_TITLE_PATTERNS[id].test(title))) return false;

  const keys = niche.palavrasChave.map(normalizeText).filter((k) => k.length >= 4);
  return keys.some((keyword) => title.includes(keyword)) || matchesGeneralNicheTitle(title, niche.id);
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

/** Converte uma oferta crua da API em Product. Nada é inventado: campo ausente vira null/0. */
export function normalizeOffer(o: RawOffer, niche: string, nowIso: string): Product | null {
  const itemId = o.itemId !== undefined && o.itemId !== null ? String(o.itemId) : null;
  const name = (o.productName ?? '').trim();
  const link = o.productLink ?? o.offerLink ?? null;
  if (!itemId || !name || !link) return null;
  const price = num(o.priceMin);
  let rate = num(o.commissionRate) ?? 0;
  if (rate > 1) rate = rate / 100; // aceita "12" ou "0.12"
  let discount = num(o.priceDiscountRate) ?? 0;
  if (discount > 0 && discount <= 1) discount = discount * 100;
  // Não estimamos o preço anterior pelo percentual: a Shopee arredonda o desconto.
  // O preço anterior só será preenchido quando for lido diretamente da página do produto.
  const originalPrice = null;
  const commission = num(o.commission);
  return {
    id: `shopee:${itemId}:${o.shopId !== undefined && o.shopId !== null ? String(o.shopId) : 'unknown'}`,
    marketplace: 'shopee',
    itemId,
    name,
    price,
    priceMax: num(o.priceMax),
    originalPrice,
    discount: Math.max(0, Math.min(100, Math.round(discount))),
    sales: Math.max(0, Math.round(num(o.sales) ?? 0)),
    rating: num(o.ratingStar),
    commissionRate: Math.max(0, rate),
    commissionValue: commission ?? (price !== null ? Math.round(price * rate * 100) / 100 : null),
    image: o.imageUrl ?? null,
    productLink: o.productLink ?? link,
    offerLink: o.offerLink ?? null,
    shop: o.shopName ?? null,
    shopId: o.shopId !== undefined && o.shopId !== null ? String(o.shopId) : null,
    niche,
    index: 0,
    seenAt: nowIso,
  };
}

/** Reclassifica o catálogo persistido com as regras atuais sem consultar a API nem publicar. */
export function reclassifyCachedCatalog(products: Product[], config: Config): Product[] {
  const infant = config.nichos.find((n) => n.id === 'infantil');
  const infantFilters = {
    ...config.filtros,
    precoMinimo: config.filtros.precoMinimoInfantil,
    precoMaximo: config.filtros.precoMaximoInfantil,
  };

  return products.flatMap((product) => {
    const category = classifyInfantProduct(product.name);
    if (category) {
      if (!infant || !infant.ativo || !passesFilters(product, infantFilters)) return [];
      return [{ ...product, niche: 'infantil' }];
    }

    // Um registro já marcado como infantil, mas cujo título não confirma a categoria,
    // não pode migrar para o canal Geral por aproximação.
    if (product.niche === 'infantil') return [];
    return [product];
  });
}

/** Índice de 0 a 100: comissão, vendas, nota e desconto, com pesos configuráveis. */
export function scoreProduct(p: Product, weights: Config['pesosDoIndice']): number {
  const c = Math.min(p.commissionRate / 0.15, 1); // 15%+ = nota máxima
  const s = Math.min(Math.log10(p.sales + 1) / 4, 1); // 10 mil vendas = nota máxima
  const r = p.rating === null ? 0 : Math.max(0, Math.min((p.rating - 4) / 1, 1));
  const d = Math.min(p.discount / 60, 1); // 60%+ = nota máxima
  const total = weights.comissao + weights.vendas + weights.nota + weights.desconto;
  if (total <= 0) return 0;
  const v = (weights.comissao * c + weights.vendas * s + weights.nota * r + weights.desconto * d) / total;
  const normalizedName = normalizeText(p.name);
  const priorityBoost = p.niche === 'infantil'
    ? (/\b(fralda|fraldas)\b/i.test(normalizedName) ? 22
      : /\b(lenco umedecido|pomada|shampoo|sabonete|higiene|escova dental|kit banho|aspirador nasal|termometro)\b/i.test(normalizedName) ? 12
        : /\b(pedagogico|educativo|montessori|sensorial|quebra cabeca|encaixe|coordenacao motora|alfabetizacao|memoria|stem|formas)\b/i.test(normalizedName) ? 10 : 0)
    : 0;
  // No Geral, sinais concretos de função/diferencial ajudam a destacar achadinhos criativos.
  // É um bônus de ordenação, não um filtro: não altera elegibilidade nem os pesos comerciais.
  const discoveryBoost = p.niche === 'infantil' ? 0
    : (/\b(multifuncional|2 em 1|3 em 1|retratil|dobravel|compact[oa]|portatil|recarregavel|automatic[oa]|inteligente|sensor(es)?|magnetico|modular|sem fio|wireless|economiza espaco)\b/i.test(normalizedName) ? 12 : 0)
      + (/\b(criativ[oa]s?|diferente(s)?|inovador[oa]s?|interativ[oa]s?|kawaii|aesthetic|ergonomic[oa]|giratorio|rotativo|articulado|design diferenciado|pinterest|minimalista|vintage|escultural|organico|cogumelo|projetor|neon|luz de fada)\b/i.test(normalizedName) ? 10 : 0);
  return Math.min(100, Math.round(v * 100) + priorityBoost + discoveryBoost);
}

export function passesFilters(p: Product, f: Config['filtros']): boolean {
  if (p.price === null) return false;
  if (p.price < f.precoMinimo || p.price > f.precoMaximo) return false;
  if (p.rating !== null && p.rating < f.notaMinima) return false;
  if (p.rating === null) return false;
  if (p.commissionRate * 100 < f.comissaoMinimaPercentual) return false;
  if (p.sales < f.vendasMinimas) return false;
  return true;
}

/** Mantém estoque suficiente para a janela antirrepetição do Infantil sem alterar os demais nichos. */
export function catalogLimitForNiche(nicheId: string, config: Config): number {
  if (nicheId !== 'infantil') return config.catalogo.maximoPorNicho;
  return Math.max(
    config.catalogo.maximoPorNicho,
    config.disparo.tetoDiarioPorCanal * config.disparo.naoRepetirProdutoPorDias,
  );
}

export interface RefreshResult {
  products: Product[];
  queries: number;
  errors: string[];
  found: number;
}

/** Busca produtos por nicho (mais vendidos + maior comissão), filtra, pontua e mantém os melhores. */
export async function refreshCatalog(
  client: ShopeeClient,
  config: Config,
  now: Date,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<RefreshResult> {
  const nowIso = now.toISOString();
  const byId = new Map<string, Product>();
  const errors: string[] = [];
  let queries = 0;
  let found = 0;
  const allowed = new Set(config.nichos.map((n) => n.id));
  const niches = config.nichos.filter((n: Niche) => n.ativo && allowed.has(n.id));
  for (const niche of niches) {
    for (const keyword of niche.palavrasChave) {
      for (const sortType of [2, 5]) {
        queries++;
        try {
          const offers = await client.productOffers({ keyword, sortType, limit: config.catalogo.produtosPorBusca });
          found += offers.length;
          for (const o of offers) {
            const p = normalizeOffer(o, niche.id, nowIso);
            const filters = niche.id === 'infantil' ? { ...config.filtros, precoMinimo: config.filtros.precoMinimoInfantil, precoMaximo: config.filtros.precoMaximoInfantil } : config.filtros;
            if (!p || !matchesNiche(p.name, niche) || !passesFilters(p, filters)) continue;
            p.index = scoreProduct(p, config.pesosDoIndice);
            const offerKey = `${p.itemId}:${p.shopId ?? 'unknown'}`;
            const prev = byId.get(offerKey);
            if (!prev || prev.index < p.index) byId.set(offerKey, p);
          }
        } catch (e) {
          errors.push(`"${keyword}": ${(e as Error).message}`);
        }
        await sleep(350);
      }
    }
  }
  const products: Product[] = [];
  for (const niche of niches) {
    const list = [...byId.values()]
      .filter((p) => p.niche === niche.id)
      .sort((a, b) => b.index - a.index)
      .slice(0, catalogLimitForNiche(niche.id, config));
    products.push(...list);
  }
  products.sort((a, b) => b.index - a.index);
  return { products, queries, errors, found };
}
