/**
 * Criptografia do arquivo de dados (AES-256-GCM, chave derivada da senha com PBKDF2-SHA256).
 * Implementada somente com Web Crypto para funcionar em Node.js e Cloudflare Workers.
 * O formato permanece compatível com o painel e com os arquivos já existentes.
 */
const ITERATIONS = 210_000;
const enc = new TextEncoder();
const dec = new TextDecoder();

export interface Sealed {
  v: 1;
  kdf: 'PBKDF2-SHA256';
  iter: number;
  salt: string;
  iv: string;
  ct: string;
}

const b64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
};

const unb64 = (value: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(value);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
};

async function deriveKey(password: string, salt: Uint8Array, iter: number): Promise<CryptoKey> {
  const saltBytes = new Uint8Array(salt);
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations: iter, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function seal(data: unknown, password: string): Promise<Sealed> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, ITERATIONS);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(data))));
  return { v: 1, kdf: 'PBKDF2-SHA256', iter: ITERATIONS, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}

export async function open<T>(sealed: Sealed, password: string): Promise<T> {
  if (sealed?.v !== 1) throw new Error('Formato de dados desconhecido');
  const key = await deriveKey(password, unb64(sealed.salt), sealed.iter);
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(sealed.iv) }, key, unb64(sealed.ct));
    return JSON.parse(dec.decode(pt)) as T;
  } catch {
    throw new Error('Senha do painel incorreta ou dados corrompidos');
  }
}
