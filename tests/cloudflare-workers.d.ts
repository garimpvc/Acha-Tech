declare module "cloudflare:workers" {
  export const env: {
    ML_OAUTH_STATE: {
      idFromName(name: string): unknown;
      get(id: unknown): { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> };
    };
  };
}
