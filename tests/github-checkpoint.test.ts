import { describe, expect, it, vi } from 'vitest';
import { persistGitHubCheckpoint } from '../src/github-checkpoint.ts';

describe('persistGitHubCheckpoint', () => {
  it('confirma a gravação remota do arquivo criptografado antes de retornar', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ sha: 'old-blob-sha' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ commit: { sha: 'new-commit-sha' } }), { status: 200 }));

    const commit = await persistGitHubCheckpoint({
      token: 'test-token',
      repository: 'owner/repo',
      branch: 'gh-pages',
      path: 'data.enc.json',
      content: '{"ciphertext":"opaque"}',
      fetcher,
    });

    expect(commit).toBe('new-commit-sha');
    expect(fetcher).toHaveBeenCalledTimes(2);
    const [url, options] = fetcher.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toContain('/contents/data.enc.json');
    expect(options.method).toBe('PUT');
    const body = JSON.parse(String(options.body));
    expect(body.sha).toBe('old-blob-sha');
    expect(body.branch).toBe('gh-pages');
    expect(Buffer.from(body.content, 'base64').toString('utf8')).toBe('{"ciphertext":"opaque"}');
  });

  it('falha fechado se o arquivo remoto não puder ser lido', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response('branch not found', { status: 404 }),
    );

    await expect(persistGitHubCheckpoint({
      token: 'test-token',
      repository: 'owner/repo',
      branch: 'gh-pages',
      path: 'data.enc.json',
      content: 'encrypted',
      fetcher,
    })).rejects.toThrow('Não consegui ler o checkpoint remoto (404)');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('falha fechado se o GitHub não confirmar o commit', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ sha: 'old-blob-sha' }), { status: 200 }))
      .mockResolvedValueOnce(new Response('write rejected', { status: 403 }));

    await expect(persistGitHubCheckpoint({
      token: 'test-token',
      repository: 'owner/repo',
      branch: 'gh-pages',
      path: 'data.enc.json',
      content: 'encrypted',
      fetcher,
    })).rejects.toThrow('Não consegui confirmar o checkpoint remoto (403)');
  });

  it('rejeita ausência de token antes de fazer qualquer requisição', async () => {
    const fetcher = vi.fn();
    await expect(persistGitHubCheckpoint({
      token: '',
      repository: 'owner/repo',
      branch: 'gh-pages',
      path: 'data.enc.json',
      content: 'encrypted',
      fetcher,
    })).rejects.toThrow('GITHUB_TOKEN ausente');
    expect(fetcher).not.toHaveBeenCalled();
  });
});
