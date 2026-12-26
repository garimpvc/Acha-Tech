import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

type OAuthStateNamespace = {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> };
};

const namespace = (env as unknown as { ML_OAUTH_STATE: OAuthStateNamespace }).ML_OAUTH_STATE;

async function requestStateStore(objectName: string, path: "/put" | "/consume", body: Record<string, unknown>): Promise<Response> {
  const stub = namespace.get(namespace.idFromName(objectName));
  return stub.fetch(`https://oauth-state.test${path}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

describe("MercadoLivreOAuthStateStore — SQLite real no runtime Cloudflare", () => {
  it("persiste o state no SQLite e o consome uma única vez", async () => {
    const objectName = `put-consume-${crypto.randomUUID()}`;
    const state = crypto.randomUUID();
    const payload = { ownerId: 123456, codeVerifier: "A".repeat(43) };
    const put = await requestStateStore(objectName, "/put", { state, payload, expiresAt: Date.now() + 600_000 });
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({ ok: true });
    const consume = await requestStateStore(objectName, "/consume", { state, ownerId: 123456, requirePkce: true });
    expect(consume.status).toBe(200);
    expect(await consume.json()).toEqual({ status: "ok", payload });
    const replay = await requestStateStore(objectName, "/consume", { state, ownerId: 123456, requirePkce: true });
    expect(await replay.json()).toEqual({ status: "missing" });
  });

  it("rejeita state expirado", async () => {
    const objectName = `expired-${crypto.randomUUID()}`;
    const state = crypto.randomUUID();
    await requestStateStore(objectName, "/put", { state, payload: { ownerId: 123456 }, expiresAt: Date.now() - 1 });
    const response = await requestStateStore(objectName, "/consume", { state, ownerId: 123456, requirePkce: false });
    expect(await response.json()).toEqual({ status: "missing" });
  });

  it("preserva o state após proprietário incorreto ou PKCE inválido", async () => {
    const objectName = `validation-${crypto.randomUUID()}`;
    const state = crypto.randomUUID();
    const payload = { ownerId: 123456, codeVerifier: "B".repeat(43) };
    await requestStateStore(objectName, "/put", { state, payload, expiresAt: Date.now() + 600_000 });
    const wrongOwner = await requestStateStore(objectName, "/consume", { state, ownerId: 999999, requirePkce: true });
    expect(await wrongOwner.json()).toEqual({ status: "owner" });
    const missingVerifierState = crypto.randomUUID();
    await requestStateStore(objectName, "/put", { state: missingVerifierState, payload: { ownerId: 123456 }, expiresAt: Date.now() + 600_000 });
    const invalidPkce = await requestStateStore(objectName, "/consume", { state: missingVerifierState, ownerId: 123456, requirePkce: true });
    expect(await invalidPkce.json()).toEqual({ status: "pkce" });
    const validOwner = await requestStateStore(objectName, "/consume", { state, ownerId: 123456, requirePkce: true });
    expect(await validOwner.json()).toEqual({ status: "ok", payload });
  });

  it("permite somente um consumo quando dois callbacks concorrem", async () => {
    const objectName = `concurrent-${crypto.randomUUID()}`;
    const state = crypto.randomUUID();
    const payload = { ownerId: 123456, codeVerifier: "C".repeat(43) };
    await requestStateStore(objectName, "/put", { state, payload, expiresAt: Date.now() + 600_000 });
    const consume = () => requestStateStore(objectName, "/consume", { state, ownerId: 123456, requirePkce: true });
    const responses = await Promise.all([consume(), consume()]);
    const bodies = await Promise.all(responses.map(response => response.json()));
    expect(bodies.filter((body: any) => body.status === "ok")).toHaveLength(1);
    expect(bodies.filter((body: any) => body.status === "missing")).toHaveLength(1);
  });
});
