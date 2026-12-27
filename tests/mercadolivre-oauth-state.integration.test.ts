import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

type OAuthStateNamespace = {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> };
};

const namespace = (env as unknown as { ML_OAUTH_STATE: OAuthStateNamespace }).ML_OAUTH_STATE;

async function requestStateStore(objectName: string, path: "/put" | "/consume" | "/refresh/acquire" | "/refresh/release", body: Record<string, unknown>): Promise<Response> {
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

  it("serializa a renovação de tokens com trava SQLite, lease e proprietário", async () => {
    const objectName = `refresh-lock-${crypto.randomUUID()}`;
    const first = await requestStateStore(objectName, "/refresh/acquire", {
      name: "mercadolivre-token-refresh", owner: "owner-a", now: 100, expiresAt: 200,
    });
    expect(await first.json()).toEqual({ acquired: true });
    const blocked = await requestStateStore(objectName, "/refresh/acquire", {
      name: "mercadolivre-token-refresh", owner: "owner-b", now: 150, expiresAt: 250,
    });
    expect(await blocked.json()).toEqual({ acquired: false });
    const wrongRelease = await requestStateStore(objectName, "/refresh/release", {
      name: "mercadolivre-token-refresh", owner: "owner-b",
    });
    expect(await wrongRelease.json()).toEqual({ released: false });
    const correctRelease = await requestStateStore(objectName, "/refresh/release", {
      name: "mercadolivre-token-refresh", owner: "owner-a",
    });
    expect(await correctRelease.json()).toEqual({ released: true });
    const second = await requestStateStore(objectName, "/refresh/acquire", {
      name: "mercadolivre-token-refresh", owner: "owner-b", now: 160, expiresAt: 260,
    });
    expect(await second.json()).toEqual({ acquired: true });
  });

  it("recupera trava abandonada quando o lease expira", async () => {
    const objectName = `refresh-expiry-${crypto.randomUUID()}`;
    await requestStateStore(objectName, "/refresh/acquire", {
      name: "mercadolivre-token-refresh", owner: "owner-a", now: 100, expiresAt: 200,
    });
    const recovered = await requestStateStore(objectName, "/refresh/acquire", {
      name: "mercadolivre-token-refresh", owner: "owner-b", now: 200, expiresAt: 300,
    });
    expect(await recovered.json()).toEqual({ acquired: true });
  });

  it("rejeita trava com nome ou proprietário inválido", async () => {
    const objectName = `refresh-invalid-${crypto.randomUUID()}`;
    const response = await requestStateStore(objectName, "/refresh/acquire", {
      name: "wrong-lock", owner: "owner-a", now: 100, expiresAt: 200,
    });
    expect(response.status).toBe(400);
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
