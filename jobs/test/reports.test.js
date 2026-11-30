// Testes dos relatórios, sem rede.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeDb } from "../lib/db.js";
import { companyPrompt, periodFor, runReport, validCompany, validSummary } from "../reports.js";
import { main, reportDue } from "../run.js";

const U = "user-1";
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const company = (id, name, ticker, extra = {}) => ({ id, user_id: U, name, ticker, exchange: "NASDAQ", country: "Estados Unidos", ...extra });
const newsRow = (id, company_id, published_at, relevance = "high", extra = {}) => ({ id, user_id: U, company_id, title: `Título ${id}`, url: `https://n/${id}`, source: "Reuters", published_at, relevance, kind: "fact", summary: `Resumo ${id}.`, event_key: id, ...extra });
const goodCompany = { overview: "A empresa anunciou uma aquisição.", positives: ["Mais escala"], negatives: [], watch: ["Aprovação regulatória"], changes: ["Passa a ter presença na Ásia"], state: "growing", state_summary: "Negócio em expansão.", strengths: ["Escala"], concerns: ["Integração"], used: [1] };

/** Resposta da IA para um pedido com várias empresas: uma síntese por bloco, apoiada na primeira notícia de cada bloco. */
const groupReply = (prompt, override = {}) => ({
  companies: prompt.split("\n\n---\n\n").map((block) => {
    const key = block.match(/^# \[(E\d+)\]/)[1], first = +block.match(/\n\[(\d+)\] \(/)[1];
    return { key, ...goodCompany, used: [first], ...(override[key] ?? {}) };
  }),
});

/** Supabase simulado em memória: o suficiente para select com eq, insert e upsert. */
function fakeDb(tables) {
  const fetchFn = async (url, opts = {}) => {
    const [table, qs = ""] = url.split("/rest/v1/")[1].split("?");
    tables[table] ??= [];
    if (opts.method === "POST") {
      const rows = JSON.parse(opts.body), prefer = opts.headers.Prefer ?? "";
      const keys = (qs.match(/on_conflict=([^&]+)/)?.[1] ?? "").split(",").filter(Boolean);
      const out = [];
      for (const row of rows) {
        const hit = keys.length ? tables[table].find((r) => keys.every((k) => r[k] === row[k])) : null;
        if (hit && prefer.includes("merge-duplicates")) Object.assign(hit, row);
        else if (!hit) { const full = { id: `${table}-${tables[table].length + 1}`, created_at: new Date().toISOString(), ...row }; tables[table].push(full); out.push(full); }
      }
      return prefer.includes("return=minimal") ? new Response(null, { status: 201 }) : json(out, 201);
    }
    let rows = tables[table];
    for (const [, k, v] of qs.matchAll(/(?:^|&)(\w+)=eq\.([^&]+)/g)) rows = rows.filter((r) => String(r[k]) === v);
    if (qs.includes("order=created_at.desc")) rows = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
    if (qs.includes("order=started_at.desc")) rows = [...rows].sort((a, b) => b.started_at.localeCompare(a.started_at));
    return json(/limit=1(&|$)/.test(qs) ? rows.slice(0, 1) : rows);
  };
  return { db: makeDb({ url: "https://sb.example", key: "svc", fetchFn }), fetchFn };
}

test("períodos", () => {
  assert.deepEqual(periodFor("weekly", "2026-11-21"), { start: "2026-11-14", end: "2026-11-21" });
  assert.deepEqual(periodFor("monthly", "2026-12-01"), { start: "2026-11-01", end: "2026-11-30" });
  assert.deepEqual(periodFor("monthly", "2027-01-02"), { start: "2026-12-01", end: "2026-12-31" });
  assert.deepEqual(periodFor("monthly", "2028-03-01"), { start: "2028-02-01", end: "2028-02-29" });
});

test("quando é que os relatórios estão na hora", () => {
  const tz = "Europe/Lisbon", sat = (h) => new Date(Date.UTC(2026, 10, 21, h, 7)); // sábado
  assert.equal(reportDue("weekly", sat(8), tz, {}), false, "antes da hora");
  assert.equal(reportDue("weekly", sat(9), tz, {}), true, "sábado às 9h é o valor por omissão");
  assert.equal(reportDue("weekly", sat(15), tz, {}), true, "recupera um atraso no mesmo dia");
  assert.equal(reportDue("weekly", sat(15), tz, { last_weekly: "2026-11-21" }), false, "já foi gerado hoje");
  assert.equal(reportDue("weekly", sat(15), tz, { weekly_enabled: false }), false);
  assert.equal(reportDue("weekly", sat(20), tz, { weekly_day: 1, weekly_hour: 20 }), false, "dia errado");
  assert.equal(reportDue("weekly", new Date(Date.UTC(2026, 10, 23, 20, 7)), tz, { weekly_day: 1, weekly_hour: 20 }), true);
  const day = (d, h = 10) => new Date(Date.UTC(2026, 11, d, h, 7));
  assert.equal(reportDue("monthly", day(1), tz, {}), true);
  assert.equal(reportDue("monthly", day(1, 7), tz, {}), false);
  assert.equal(reportDue("monthly", day(2), tz, { last_monthly: "2026-12-01" }), false, "o de novembro já foi gerado");
  assert.equal(reportDue("monthly", day(3), tz, { last_monthly: "2026-11-01" }), true, "recupera até ao dia 3");
  assert.equal(reportDue("monthly", day(4), tz, {}), false);
  assert.equal(reportDue("monthly", day(1), tz, { monthly_enabled: false }), false);
});

test("validação das sínteses", () => {
  assert.equal(validCompany({ ...goodCompany, used: [7] }, 2), null, "apoia-se numa notícia que não existe");
  assert.equal(validCompany({ ...goodCompany, used: [] }, 2), null, "não se apoia em nenhuma notícia");
  assert.equal(validCompany({ ...goodCompany, overview: " " }, 2), null);
  assert.equal(validCompany(null, 2), null);
  const ok = validCompany({ ...goodCompany, state: "a voar", positives: ["a", "", 3, "b", "c", "d", "e", "f"], changes: "texto" }, 2);
  assert.equal(ok.state, "unknown");
  assert.deepEqual(ok.positives, ["a", "3", "b", "c", "d"]);
  assert.deepEqual(ok.changes, []);
  const s = validSummary({ text: "Semana calma.", highlights: [{ name: "Acme", text: "Aquisição" }, { name: "Empresa Inventada", text: "x" }], trends: [], attention: ["Acme", "Outra Inventada"] }, ["Acme", "Beta"]);
  assert.deepEqual(s.highlights, [{ name: "Acme", text: "Aquisição" }]);
  assert.deepEqual(s.attention, ["Acme"]);
  assert.equal(validSummary({ text: "" }, []), null);
});

test("o pedido à IA leva as notícias numeradas, o retrato anterior e a cotação como contexto", () => {
  const p = companyPrompt({ kind: "weekly", company: company("c1", "Acme", "ACME", { price: { w: -4.2, m: 1, ytd: null } }), period: { start: "2026-11-14", end: "2026-11-21" },
    news: [newsRow("n1", "c1", "2026-11-18T10:00:00Z", "high", { kind: "analyst" })], latest: { state: "stable", summary: "Negócio estável.", strengths: ["Marca"], concerns: [], watch: [], created_at: "2026-11-14T09:00:00Z" }, weeklies: [] });
  assert.match(p, /\[1\] \(2026-11-18, Reuters, opinião de analistas, relevância elevada\) Título n1 — Resumo n1\./);
  assert.match(p, /Retrato anterior \(2026-11-14\): estado: estável\. Negócio estável\./);
  assert.match(p, /só contexto\): semana -4\.2%, mês \+1%, ano —/);
});

test("relatório semanal de ponta a ponta", async () => {
  const now = Date.parse("2026-11-21T09:07:00Z");
  const tables = {
    companies: [company("c1", "Acme", "ACME", { price: { w: 2, m: 5, ytd: 9, asof: "2026-11-20" } }), company("c2", "Beta", "BETA"), company("c3", "Gama", "GAMA")],
    news: [newsRow("n1", "c1", "2026-11-18T10:00:00Z", "medium"), newsRow("n2", "c1", "2026-11-19T10:00:00Z", "high"), newsRow("n3", "c3", "2026-11-20T10:00:00Z"), newsRow("antiga", "c2", "2026-11-01T10:00:00Z")],
    snapshots: [{ id: "s0", user_id: U, company_id: "c1", state: "stable", summary: "Antes.", strengths: [], concerns: [], watch: [], origin: "analysis", created_at: "2026-11-01T00:00:00Z" }],
    reports: [], settings: [],
  };
  const { db } = fakeDb(tables);
  const prompts = [];
  const ask = async ({ prompt, schema }) => {
    prompts.push(prompt);
    if (schema.properties.highlights) return { text: "Semana marcada pela aquisição da Acme.", highlights: [{ name: "Acme", text: "Aquisição" }], trends: [], attention: ["Acme", "Fantasma"] };
    // A Gama (E2) devolve uma síntese apoiada numa notícia da Acme: tem de ser rejeitada.
    return groupReply(prompt, { E2: { used: [1] } });
    return goodCompany;
  };
  const res = await runReport({ kind: "weekly", userId: U, db, ask, now, pause: async () => {} });

  assert.equal(prompts.length, 2, "Acme e Gama no mesmo pedido, e o resumo. A Beta, sem notícias na semana, não passa pela IA");
  assert.match(prompts[0], /^# \[E1\] Acme[\s\S]*\[1\] .*Título n2[\s\S]*\[2\] .*Título n1[\s\S]*---\n\n# \[E2\] Gama[\s\S]*\[3\] .*Título n3/, "relevância elevada primeiro; numeração contínua entre empresas");
  assert.ok(!prompts.some((p) => p.includes("antiga")), "notícias fora do período não entram");
  const report = tables.reports[0];
  assert.deepEqual([report.kind, report.period_start, report.period_end, report.user_id], ["weekly", "2026-11-14", "2026-11-21", U]);
  const [acme, beta, gama] = report.content.companies;
  assert.deepEqual([acme.status, acme.overview, acme.news_ids, acme.price], ["events", goodCompany.overview, ["n2", "n1"], { w: 2, m: 5, ytd: 9 }]);
  assert.deepEqual([beta.status, beta.overview, beta.news_ids], ["none", "", []]);
  assert.equal(gama.status, "events");
  assert.match(gama.overview, /Não foi possível gerar a síntese/);
  assert.deepEqual(gama.news_ids, ["n3"], "mesmo sem síntese, as notícias ficam no relatório");
  assert.deepEqual(report.content.summary.attention, ["Acme"]);
  assert.match(prompts[1], /## Acme/);
  assert.ok(!prompts[1].includes("## Gama"), "o resumo só usa sínteses que foram mesmo escritas");
  const snap = tables.snapshots.find((s) => s.origin === "weekly");
  assert.deepEqual([snap.company_id, snap.state, snap.summary, snap.user_id], ["c1", "growing", "Negócio em expansão.", U]);
  assert.equal(tables.snapshots.length, 2, "só as empresas com síntese ganham retrato novo");
  assert.equal(tables.settings[0].last_weekly, "2026-11-21");
  assert.equal(res.status, "partial");
  assert.match(res.message, /2 de 3 empresas com novidades · GAMA: resposta sem apoio nas notícias/);

  const again = await runReport({ kind: "weekly", userId: U, db, ask, now, pause: async () => {} });
  assert.match(again.message, /já existia/);
  assert.equal(tables.reports.length, 1);
  assert.equal(prompts.length, 2);
});

test("semana sem notícias: relatório curto, sem nenhuma chamada à IA", async () => {
  const tables = { companies: [company("c1", "Acme", "ACME")], news: [], snapshots: [], reports: [], settings: [{ user_id: U, weekly_day: 2 }] };
  const { db } = fakeDb(tables);
  const res = await runReport({ kind: "weekly", userId: U, db, ask: async () => { throw new Error("não devia ser chamada"); }, now: Date.parse("2026-11-21T09:07:00Z"), pause: async () => {} });
  assert.equal(res.status, "ok");
  assert.match(tables.reports[0].content.summary.text, /Não foram identificados desenvolvimentos relevantes/);
  assert.equal(tables.reports[0].content.companies[0].status, "none");
  assert.deepEqual(tables.settings, [{ user_id: U, weekly_day: 2, last_weekly: "2026-11-21" }], "as outras definições mantêm-se");
});

test("relatório mensal: compara com o início do mês e usa as sínteses semanais", async () => {
  const tables = {
    companies: [company("c1", "Acme", "ACME")],
    news: [newsRow("n1", "c1", "2026-11-18T10:00:00Z"), newsRow("dez", "c1", "2026-12-01T08:00:00Z"), newsRow("out", "c1", "2026-10-31T23:00:00Z")],
    snapshots: [
      { id: "s1", user_id: U, company_id: "c1", state: "stable", summary: "Retrato de outubro.", strengths: [], concerns: [], watch: [], origin: "weekly", created_at: "2026-10-25T00:00:00Z" },
      { id: "s2", user_id: U, company_id: "c1", state: "growing", summary: "Retrato de novembro.", strengths: [], concerns: [], watch: [], origin: "weekly", created_at: "2026-11-21T00:00:00Z" },
    ],
    reports: [
      { id: "r1", user_id: U, kind: "weekly", period_start: "2026-11-14", period_end: "2026-11-21", content: { companies: [{ company_id: "c1", status: "events", overview: "Síntese da semana 3." }] } },
      { id: "r0", user_id: U, kind: "weekly", period_start: "2026-10-17", period_end: "2026-10-24", content: { companies: [{ company_id: "c1", status: "events", overview: "Síntese de outubro." }] } },
    ],
    settings: [],
  };
  const { db } = fakeDb(tables);
  let first;
  const ask = async ({ prompt, schema }) => { first ??= prompt; return schema.properties.highlights ? { text: "Mês positivo.", highlights: [], trends: [], attention: [] } : groupReply(prompt); };
  const res = await runReport({ kind: "monthly", userId: U, db, ask, now: Date.parse("2026-12-01T09:07:00Z"), pause: async () => {} });
  assert.equal(res.status, "ok");
  assert.match(first, /^# \[E1\] Acme/);
  assert.match(first, /Período: 2026-11-01 a 2026-11-30/);
  assert.match(first, /Retrato no início do mês: estado: estável\. Retrato de outubro\./);
  assert.match(first, /Retrato mais recente \(2026-11-21\): estado: a crescer\. Retrato de novembro\./);
  assert.match(first, /Sínteses semanais do mês:\n- \(2026-11-21\) Síntese da semana 3\./);
  assert.ok(!first.includes("Síntese de outubro") && !first.includes("Título dez") && !first.includes("Título out"), "só entra o que é do mês");
  const monthly = tables.reports.find((r) => r.kind === "monthly");
  assert.deepEqual([monthly.period_start, monthly.period_end, monthly.content.companies[0].changes], ["2026-11-01", "2026-11-30", goodCompany.changes]);
  assert.equal(tables.settings[0].last_monthly, "2026-12-01");
  assert.equal(tables.snapshots.at(-1).origin, "monthly");
});

test("agendador: no dia do relatório recolhe notícias primeiro e depois gera o relatório", async () => {
  const tables = { companies: [company("c1", "Acme", "ACME")], news: [], snapshots: [], reports: [], settings: [], requests: [], analyses: [{ company_id: "c1", user_id: U, created_at: "2026-11-01T00:00:00Z" }], job_runs: [{ user_id: U, task: "prices", status: "ok", started_at: "2026-11-21T07:08:00Z" }, { user_id: U, task: "news", status: "ok", started_at: "2026-11-20T18:08:00Z" }] };
  const { fetchFn: dbFetch } = fakeDb(tables);
  const fetchFn = async (url, opts) => {
    if (url.includes("/rest/v1/")) return dbFetch(url, opts);
    if (url.includes("news.google.com")) return new Response("<rss><channel></channel></rss>");
    if (url.includes("sec.gov")) return json({});
    throw new Error(`pedido inesperado: ${url}`);
  };
  const env = { SUPABASE_URL: "https://sb.example", SUPABASE_SERVICE_ROLE_KEY: "svc", GEMINI_API_KEY: "k" };
  assert.equal(await main({ env, argv: [], now: new Date("2026-11-21T09:07:00Z"), fetchFn }), 0);
  assert.deepEqual(tables.job_runs.slice(2).map((j) => [j.task, j.status]), [["news", "ok"], ["weekly", "ok"]]);
  assert.equal(tables.reports.length, 1);
  // As execuções ficam registadas com a hora real do relógio; acerta-as com a hora simulada do teste.
  for (const j of tables.job_runs.slice(2)) j.started_at = "2026-11-21T09:08:00Z";
  await main({ env, argv: [], now: new Date("2026-11-21T10:07:00Z"), fetchFn });
  assert.equal(tables.job_runs.length, 4, "uma hora depois não repete nada");
});

test("relatório com muitas empresas: 4 por pedido, e um pedido falhado não apaga as notícias", async () => {
  const cs = [...Array(9)].map((_, i) => company(`c${i}`, `Empresa ${i}`, `E${i}`));
  const tables = { companies: cs, news: cs.map((c, i) => newsRow(`n${i}`, c.id, "2026-11-18T10:00:00Z")), snapshots: [], reports: [], settings: [] };
  const { db } = fakeDb(tables);
  const sizes = [];
  const ask = async ({ prompt, schema }) => {
    if (schema.properties.highlights) return { text: "Resumo.", highlights: [], trends: [], attention: [] };
    sizes.push(prompt.split("\n\n---\n\n").length);
    if (sizes.length === 2) throw Object.assign(new Error("Gemini indisponível (gemini-3.8-flash 429)"), { code: "GEMINI_UNAVAILABLE" });
    return groupReply(prompt);
  };
  const res = await runReport({ kind: "weekly", userId: U, db, ask, now: Date.parse("2026-11-21T09:07:00Z"), pause: async () => {} });
  assert.deepEqual(sizes, [4, 4, 1], "9 empresas = 3 pedidos em vez de 9");
  const out = tables.reports[0].content.companies;
  assert.equal(out.filter((c) => c.overview === goodCompany.overview).length, 5);
  assert.ok(out.slice(4, 8).every((c) => c.overview.startsWith("Não foi possível") && c.news_ids.length === 1));
  assert.equal(res.status, "partial");
});
