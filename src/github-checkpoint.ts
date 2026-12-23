export interface GitHubCheckpointOptions {
  token: string;
  repository: string;
  branch: string;
  path: string;
  content: string;
  fetcher?: typeof fetch;
}

/**
 * Persiste um arquivo já criptografado pela Contents API do GitHub.
 * A gravação só retorna após o commit remoto ser confirmado.
 */
export async function persistGitHubCheckpoint(options: GitHubCheckpointOptions): Promise<string> {
  const { token, repository, branch, path, content } = options;
  const fetcher = options.fetcher ?? fetch;

  if (!token) throw new Error('GITHUB_TOKEN ausente; checkpoint remoto não foi gravado.');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('GITHUB_REPOSITORY inválido.');
  if (!/^[\w./-]+$/.test(path) || path.startsWith('/') || path.split('/').includes('..')) {
    throw new Error('Caminho do checkpoint inválido.');
  }
  if (!/^[\w.-]+$/.test(branch)) throw new Error('Branch do checkpoint inválida.');

  const apiUrl = `https://api.github.com/repos/${repository}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };

  const current = await fetcher(`${apiUrl}?ref=${encodeURIComponent(branch)}`, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(10_000),
  });
  if (!current.ok) {
    const detail = await current.text().catch(() => '');
    throw new Error(`Não consegui ler o checkpoint remoto (${current.status}): ${detail.slice(0, 300)}`);
  }
  const currentFile = await current.json() as { sha?: string };
  if (!currentFile.sha) throw new Error('GitHub não retornou o SHA do checkpoint atual.');

  const updated = await fetcher(apiUrl, {
    method: 'PUT',
    headers,
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({
      message: 'Checkpoint seguro antes da publicação Mercado Livre',
      content: Buffer.from(content, 'utf8').toString('base64'),
      sha: currentFile.sha,
      branch,
    }),
  });
  if (!updated.ok) {
    const detail = await updated.text().catch(() => '');
    throw new Error(`Não consegui confirmar o checkpoint remoto (${updated.status}): ${detail.slice(0, 300)}`);
  }

  const result = await updated.json() as { commit?: { sha?: string } };
  if (!result.commit?.sha) throw new Error('GitHub não confirmou o commit do checkpoint remoto.');
  return result.commit.sha;
}
