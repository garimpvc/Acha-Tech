const OWNER = "garimpvc";
const REPOSITORY = "Acha-Tech";
const WORKFLOW_FILE = "acha-tech.yml";
const REF = "main";

async function dispatchWorkflow(env) {
  if (!env.GITHUB_TOKEN) {
    throw new Error("Secret GITHUB_TOKEN não configurado.");
  }

  const endpoint =
    `https://api.github.com/repos/${OWNER}/${REPOSITORY}/actions/workflows/${WORKFLOW_FILE}/dispatches`;

  let lastError = "Falha desconhecida";

  for (let attempt = 1; attempt <= 3; attempt++) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
        "User-Agent": "GarimpeiPraVoce-Scheduler",
      },
      body: JSON.stringify({ ref: REF }),
    });

    if (response.status === 204) {
      console.log("Workflow de automação acionado com sucesso.");
      return;
    }

    const details = (await response.text()).slice(0, 500);
    lastError = `GitHub respondeu HTTP ${response.status}: ${details}`;

    // Erros de autenticação/permissão/configuração não melhoram com retry.
    if (![429, 500, 502, 503, 504].includes(response.status)) {
      throw new Error(lastError);
    }

    if (attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    }
  }

  throw new Error(lastError);
}

export default {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      dispatchWorkflow(env).catch((error) => {
        console.error("Não foi possível acionar a automação:", error.message);
      }),
    );
  },
};
