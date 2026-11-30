// Função opcional do Supabase: permite à app pedir que as tarefas corram já (ex.: "Pedir análise"),
// em vez de esperar pela execução de hora a hora.
//
// Segredos (Supabase → Edge Functions → Secrets):
//   GH_TOKEN  token do GitHub com permissão "Actions: Read and write" só neste repositório
//   GH_REPO   "utilizador/repositorio"
// O token fica no Supabase e nunca chega ao browser.
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info" };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  // Só um utilizador com sessão iniciada pode disparar as tarefas.
  const who = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, {
    headers: { Authorization: req.headers.get("Authorization") ?? "", apikey: Deno.env.get("SUPABASE_ANON_KEY") ?? "" },
  });
  if (!who.ok) return reply(401, { error: "sessão inválida" });

  const token = Deno.env.get("GH_TOKEN"), repo = Deno.env.get("GH_REPO");
  if (!token || !repo) return reply(500, { error: "faltam os segredos GH_TOKEN e GH_REPO" });

  const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/scheduler.yml/dispatches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "fundamentos" },
    body: JSON.stringify({ ref: "main", inputs: { task: "analysis" } }),
  });
  return res.ok ? reply(200, { started: true }) : reply(502, { error: `GitHub ${res.status}` });
});
