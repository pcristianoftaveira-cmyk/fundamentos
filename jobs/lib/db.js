// Acesso à base de dados pela API REST do Supabase, com a chave de serviço.
// A chave de serviço ignora as regras RLS: por isso este código só corre nas GitHub Actions, nunca no browser,
// e todas as leituras e escritas levam sempre o user_id.
export function makeDb({ url, key, fetchFn = fetch }) {
  const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  async function call(method, path, body, prefer) {
    const res = await fetchFn(`${url}/rest/v1/${path}`, { method, headers: prefer ? { ...headers, Prefer: prefer } : headers, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    if (!res.ok) throw new Error(`Supabase ${method} ${path.split("?")[0]}: ${res.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  }
  return {
    /** query no formato PostgREST, ex.: "user_id=eq.123&order=name.asc&limit=10" */
    select: (table, query = "") => call("GET", `${table}?select=*${query ? `&${query}` : ""}`),
    /** Com `conflict`, as linhas que já existem são ignoradas em vez de darem erro. Devolve as linhas inseridas. */
    insert: (table, rows, conflict) => call("POST", `${table}${conflict ? `?on_conflict=${conflict}` : ""}`, rows, `return=representation${conflict ? ",resolution=ignore-duplicates" : ""}`),
    /** Insere ou atualiza pela chave indicada (ex.: uma linha de definições por utilizador). */
    upsert: (table, rows, conflict) => call("POST", `${table}?on_conflict=${conflict}`, rows, "return=minimal,resolution=merge-duplicates"),
    remove: (table, filter) => call("DELETE", `${table}?${filter}`, null, "return=minimal"),
    update: (table, filter, changes) => call("PATCH", `${table}?${filter}`, changes, "return=minimal"),
  };
}
