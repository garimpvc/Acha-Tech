import { prepareMercadoLivrePreview, parseMercadoLivrePreviewCommand } from '../src/mercadolivre-preview.ts';

async function main() {
  const input = parseMercadoLivrePreviewCommand('/mlprevia ' + process.argv.slice(2).join(' '));
  const preview = await prepareMercadoLivrePreview(input);
  process.stdout.write([
    'PRÉVIA — NÃO PUBLICADA', '',
    `Produto: ${preview.name}`,
    `Destino conferido: ${preview.productUrl}`,
    `Link de afiliado preservado: ${preview.affiliateUrl}`, '',
    preview.caption, '',
    'Nenhuma mensagem foi enviada ao Telegram.',
  ].join('\\n') + '\\n');
}
if (process.argv[1]?.endsWith('mercadolivre-preview.ts')) {
  main().catch((error: unknown) => {
    process.stderr.write(`Erro: ${error instanceof Error ? error.message : String(error)}\\n`);
    process.exitCode = 1;
  });
}
