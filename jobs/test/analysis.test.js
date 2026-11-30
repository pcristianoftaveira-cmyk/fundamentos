// Testes da análise fundamental, sem rede.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPrompt, pendingWork, runAnalysis, validAnalysis } from "../analysis.js";
import { makeDb } from "../lib/db.js";
import { makeGemini } from "../lib/gemini.js";
import { edgarReports, extractSection, htmlToText, userDocument, wikipediaIntro } from "../lib/sources.js";
import { main } from "../run.js";

const U = "user-1";
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const filler = (word, n) => Array(n).fill(`${word} cresceu e investiu em novos mercados.`).join(" ");
const TENK = `<html><head><style>p{}</style></head><body><p>Item 1. Business 3</p><p>Item 1A. Risk Factors 9</p><p>Item 7. Management&#8217;s Discussion 20</p>
<h2>Item&nbsp;1. Business</h2><p>${filler("Acme", 60)}</p><h2>Item 1A. Risk Factors</h2><p>${filler("Risco", 60)}</p><h2>Item 1B. Unresolved</h2>
<h2>Item 7. Management's Discussion and Analysis</h2><p>${filler("Receita", 60)}</p><h2>Item 7A. Quantitative</h2><script>x()</script></body></html>`;

test("texto e secções de um relatório", () => {
  assert.equal(htmlToText("<p>A &amp; B</p><script>x</script><div>C<br>D</div>"), "A & B\nC\nD");
  const text = htmlToText(TENK);
  const business = extractSection(text, /item\s*1\.?\s*business/gi, /item\s*1a\.?\s*risk/i, 30000);
  assert.ok(business.startsWith("Item 1. Business\nAcme cresceu"), "escolhe o corpo e não a linha do índice");
  assert.ok(!business.includes("Risco"));
  assert.equal(extractSection(text, /item\s*9\.?\s*nada/gi, /x/i, 100), "");
});

test("relatórios da SEC: anual e trimestral posterior, por secções", async () => {
  const fetchFn = async (url) => url.includes("submissions")
    ? json({ filings: { recent: { form: ["10-Q", "8-K", "10-K", "10-Q"], filingDate: ["2026-10-30", "2026-09-01", "2026-02-10", "2025-10-30"], accessionNumber: ["0001-26-000003", "x", "0001-26-000001", "y"], primaryDocument: ["q3.htm", "e.htm", "k.htm", "old.htm"] } } })
    : new Response(url.endsWith("k.htm") ? TENK : `<p>Item 2. Management's Discussion</p><p>${filler("Trimestre", 80)}</p><p>Item 3. Quantitative</p>`);
  const out = await edgarReports("1234", "ua", fetchFn);
  assert.deepEqual(out.map((s) => [s.title, s.date]), [
    ["Relatório anual (10-K): Descrição do negócio", "2026-02-10"], ["Relatório anual (10-K): Fatores de risco", "2026-02-10"],
    ["Relatório anual (10-K): Discussão da gestão", "2026-02-10"], ["Relatório trimestral (10-Q): Discussão da gestão (trimestre)", "2026-10-30"],
  ]);
  assert.equal(out[0].url, "https://www.sec.gov/Archives/edgar/data/1234/000126000001/k.htm");
});

test("Wikipédia só entra se o artigo for sobre a empresa", async () => {
  const page = (title, extract) => async () => json({ query: { pages: { 7: { pageid: 7, title, extract } } } });
  assert.equal((await wikipediaIntro("Acme Robotics", page("Acme Robotics", `Acme Robotics is a company. ${filler("It", 10)}`))).url, "https://en.wikipedia.org/?curid=7");
  assert.equal(await wikipediaIntro("Acme Robotics", page("Road Runner", filler("Cartoon", 10))), null);
  assert.equal(await wikipediaIntro("Acme", async () => json({})), null);
});

test("documento indicado pelo utilizador: PDF em anexo, página em texto, erros claros", async () => {
  const pdf = await userDocument("https://x.example/relatorio.pdf", async () => new Response(new Uint8Array([37, 80, 68, 70]), { headers: { "content-type": "application/pdf" } }));
  assert.deepEqual(pdf.file, { mimeType: "application/pdf", data: "JVBERg==" });
  const page = await userDocument("https://x.example/ir", async () => new Response(`<p>${filler("Empresa", 30)}</p>`, { headers: { "content-type": "text/html" } }));
  assert.ok(page.text.startsWith("Empresa cresceu") && !page.file);
  await assert.rejects(userDocument("https://x.example/app", async () => new Response("<div id=root></div>")), /não tem texto legível/);
  await assert.rejects(userDocument("https://x.example/nada", async () => new Response("", { status: 404 })), /404/);
  assert.equal(await userDocument("javascript:alert(1)", async () => { throw new Error("não devia pedir"); }), null);
});

const SOURCES = [{ n: 1, title: "Relatório anual", url: "https://sec/k", date: "2026-02-10", text: "…" }, { n: 2, title: "Notícia: X", url: "https://n/1", date: "2026-11-10", text: "…" }];
const good = {
  state: "growing", insufficient: false,
  sections: [
    { key: "B", points: [{ text: "Vende robôs industriais.", kind: "fact", sources: [1] }] },
    { key: "A", points: [{ text: "As receitas cresceram 9%.", kind: "fact", sources: [1, 1, 9] }, { text: "O crescimento parece sustentado.", kind: "interpretation", sources: [] }, { text: "Vai duplicar as vendas.", kind: "fact", sources: [] }, { text: "Tem 500 fábricas.", kind: "fact", sources: [42] }] },
    { key: "Z", points: [{ text: "Secção inventada.", kind: "fact", sources: [1] }] },
    { key: "C", points: [{ text: "Tem contratos longos.", kind: "fact", sources: [2] }] }, { key: "D", points: [{ text: "Nova fábrica.", kind: "fact", sources: [2] }] },
    { key: "E", points: [{ text: "Dívida baixa.", kind: "fact", sources: [1] }] }, { key: "F", points: [] },
  ],
  conclusion: { summary: "Empresa em crescimento.", positives: ["Crescimento"], concerns: ["Concentração"], watch: ["Nova fábrica"] },
};

test("validação da análise: factos sem fonte não passam", () => {
  const a = validAnalysis(good, SOURCES);
  assert.deepEqual(a.sections.map((s) => [s.key, s.title, s.points.length]), [["A", "Estado geral", 2], ["B", "Modelo de negócio", 1], ["C", "Vantagens competitivas", 1], ["D", "Gestão e estratégia", 1], ["E", "Saúde financeira e operacional", 1], ["F", "Riscos e oportunidades", 0]]);
  assert.deepEqual(a.sections[0].points, [{ text: "As receitas cresceram 9%.", kind: "fact", sources: [1] }, { text: "O crescimento parece sustentado.", kind: "interpretation", sources: [] }]);
  assert.deepEqual(a.sources, [{ n: 1, title: "Relatório anual", url: "https://sec/k", date: "2026-02-10" }, { n: 2, title: "Notícia: X", url: "https://n/1", date: "2026-11-10" }]);
  assert.equal(a.insufficient, false);
  assert.equal(validAnalysis({ ...good, sections: good.sections.slice(0, 2) }, SOURCES).insufficient, true, "várias secções vazias");
  assert.equal(validAnalysis({ ...good, sections: [{ key: "A", points: [{ text: "Só opinião.", kind: "interpretation", sources: [] }] }] }, SOURCES), null, "sem nenhum facto com fonte");
  assert.equal(validAnalysis({ ...good, conclusion: { summary: "" } }, SOURCES), null);
  assert.equal(validAnalysis(null, SOURCES), null);
});

/** Supabase simulado em memória. */
function fakeDb(tables) {
  const fetchFn = async (url, opts = {}) => {
    const [table, qs = ""] = url.split("/rest/v1/")[1].split("?");
    tables[table] ??= [];
    const match = (r) => [...qs.matchAll(/(?:^|&)(\w+)=eq\.([^&]+)/g)].every(([, k, v]) => String(r[k]) === v);
    if (opts.method === "POST") { const rows = JSON.parse(opts.body).map((r, i) => ({ id: `${table}-${tables[table].length + i + 1}`, created_at: new Date().toISOString(), ...r })); tables[table].push(...rows); return json(rows, 201); }
    if (opts.method === "PATCH") { tables[table].filter(match).forEach((r) => Object.assign(r, JSON.parse(opts.body))); return new Response(null, { status: 204 }); }
    let rows = tables[table].filter(match);
    if (qs.includes("order=created_at.desc")) rows = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
    return json(/limit=1(&|$)/.test(qs) ? rows.slice(0, 1) : rows);
  };
  return fetchFn;
}

const ACME = { id: "c1", user_id: U, name: "Acme Robotics, Inc.", ticker: "ACME", exchange: "NASDAQ", country: "Estados Unidos", cik: "1234", created_at: "2026-01-01T00:00:00Z" };
const LUSA = { id: "c2", user_id: U, name: "Lusa Energia, S.A.", ticker: "LUSA", exchange: "Euronext Lisboa", country: "Portugal", ir_url: "https://lusa.example/relatorio.pdf", created_at: "2026-01-02T00:00:00Z" };
const NOVA = { id: "c3", user_id: U, name: "Nova Têxtil", ticker: "NVT", exchange: "Euronext Lisboa", country: "Portugal", created_at: "2026-01-03T00:00:00Z" };

function world(tables) {
  const dbFetch = fakeDb(tables), ai = [];
  const fetchFn = async (url, opts = {}) => {
    if (url.includes("/rest/v1/")) return dbFetch(url, opts);
    if (url.includes("submissions")) return json({ filings: { recent: { form: ["10-K"], filingDate: ["2026-02-10"], accessionNumber: ["0001-26-000001"], primaryDocument: ["k.htm"] } } });
    if (url.includes("sec.gov/Archives")) return new Response(TENK);
    if (url.includes("wikipedia")) return json({});
    if (url.includes("lusa.example")) return new Response(new Uint8Array([37, 80, 68, 70]), { headers: { "content-type": "application/pdf" } });
    if (url.includes("generativelanguage")) { ai.push(JSON.parse(opts.body)); return json({ candidates: [{ content: { parts: [{ text: JSON.stringify(good) }] } }] }); }
    if (url.includes("news.google.com")) return new Response("<rss></rss>");
    throw new Error(`pedido inesperado: ${url}`);
  };
  return { fetchFn, ai, db: makeDb({ url: "https://sb.example", key: "svc", fetchFn }) };
}

test("o que há para analisar: pedidos da app e empresas sem análise", async () => {
  const tables = { companies: [ACME, LUSA, NOVA], analyses: [{ company_id: "c1", user_id: U, created_at: "2026-05-01T00:00:00Z" }, { company_id: "c2", user_id: U, created_at: "2026-05-01T00:00:00Z" }],
    requests: [{ id: "r1", user_id: U, company_id: "c1", status: "pending", created_at: "2026-11-17T00:00:00Z" }, { id: "r2", user_id: U, company_id: "c1", status: "pending", created_at: "2026-11-17T00:01:00Z" }, { id: "r3", user_id: U, company_id: "c2", status: "done", created_at: "2026-11-01T00:00:00Z" }] };
  const work = await pendingWork(world(tables).db, U);
  assert.deepEqual(work.map((w) => [w.company.ticker, w.requests]), [["ACME", ["r1", "r2"]], ["NVT", []]]);
});

test("análise de ponta a ponta: relatório da SEC, PDF em anexo, e empresa sem documentos", async () => {
  const tables = { companies: [ACME, LUSA, NOVA], analyses: [], snapshots: [], news: [{ id: "n1", user_id: U, company_id: "c1", title: "Acme abre fábrica", url: "https://n/1", source: "Reuters", published_at: "2026-11-10T10:00:00Z", relevance: "high", kind: "fact", summary: "Nova fábrica." }],
    requests: [{ id: "r1", user_id: U, company_id: "c2", status: "pending", created_at: "2026-11-17T00:00:00Z" }] };
  const w = world(tables);
  const res = await runAnalysis({ userId: U, db: w.db, ask: makeGemini({ key: "k", fetchFn: w.fetchFn }), secUa: "ua", fetchFn: w.fetchFn, now: Date.parse("2026-11-17T09:00:00Z"), pause: async () => {} });

  assert.equal(w.ai.length, 2, "a empresa sem documentos não chega à IA");
  const [lusaCall, acmeCall] = w.ai; // o pedido feito na app é tratado primeiro
  assert.deepEqual(lusaCall.contents[0].parts[0], { inlineData: { mimeType: "application/pdf", data: "JVBERg==" } });
  assert.match(lusaCall.contents[0].parts[1].text, /\[1\] Documento indicado por ti \(PDF\)/);
  assert.match(acmeCall.contents[0].parts[0].text, /\[1\] Relatório anual \(10-K\): Descrição do negócio \(2026-02-10\)[\s\S]*\[4\] Notícia: Acme abre fábrica \(2026-11-10\)/);
  assert.deepEqual(tables.analyses.map((a) => [a.company_id, a.user_id, a.content.state]), [["c2", U, "growing"], ["c1", U, "growing"]]);
  assert.equal(tables.analyses[1].content.sources[0].url, "https://www.sec.gov/Archives/edgar/data/1234/000126000001/k.htm");
  assert.deepEqual(tables.snapshots.map((s) => [s.company_id, s.origin, s.summary]), [["c2", "analysis", "Empresa em crescimento."], ["c1", "analysis", "Empresa em crescimento."]]);
  assert.deepEqual([tables.requests[0].status, tables.requests[0].message], ["done", null]);
  const auto = tables.requests[1];
  assert.deepEqual([auto.company_id, auto.status], ["c3", "failed"]);
  assert.match(auto.message, /Sem documentos da empresa.*Indica nos dados da empresa o PDF/);
  assert.equal(res.status, "partial");
  assert.match(res.message, /^2 análises feitas · NVT: Sem documentos/);

  const again = await runAnalysis({ userId: U, db: w.db, ask: async () => { throw new Error("não devia ser chamada"); }, secUa: "ua", fetchFn: w.fetchFn, pause: async () => {} });
  assert.match(again.message, /Nada para analisar/, "a empresa sem documentos não é tentada de hora a hora");
});

test("análise rejeitada pela validação fica como pedido falhado, sem gravar nada", async () => {
  const tables = { companies: [ACME], analyses: [], snapshots: [], news: [], requests: [{ id: "r1", user_id: U, company_id: "c1", status: "pending", created_at: "2026-11-17T00:00:00Z" }] };
  const w = world(tables);
  const res = await runAnalysis({ userId: U, db: w.db, ask: async () => ({ ...good, sections: [] }), secUa: "ua", fetchFn: w.fetchFn, pause: async () => {} });
  assert.equal(res.status, "failed");
  assert.equal(tables.analyses.length, 0);
  assert.match(tables.requests[0].message, /foi rejeitada/);
});

test("relatório trimestral novo na SEC pede uma análise atualizada, uma só vez", async () => {
  const { runNews } = await import("../news.js");
  const tables = { companies: [ACME, NOVA], news: [], requests: [], analyses: [{ company_id: "c1", user_id: U, created_at: "2026-08-01T00:00:00Z" }] };
  const dbFetch = fakeDb(tables);
  const fetchFn = async (url, opts = {}) => {
    if (url.includes("/rest/v1/")) return dbFetch(url, opts);
    if (url.includes("submissions")) return json({ filings: { recent: { form: ["10-Q", "8-K"], filingDate: ["2026-11-14", "2026-11-15"], accessionNumber: ["0001-26-000009", "0001-26-000010"], primaryDocument: ["q.htm", "e.htm"], primaryDocDescription: ["10-Q", "8-K"], items: ["", "2.02"] } } });
    if (url.includes("news.google.com")) return new Response("<rss></rss>");
    throw new Error(`pedido inesperado: ${url}`);
  };
  const db = makeDb({ url: "https://sb.example", key: "svc", fetchFn });
  const run = () => runNews({ userId: U, db, ask: async () => ({ items: [] }), secUa: "ua", fetchFn, now: Date.parse("2026-11-17T09:00:00Z"), pause: async () => {} });
  const res = await run();
  assert.deepEqual(tables.requests.map((r) => [r.company_id, r.status]), [["c1", "pending"]]);
  assert.match(tables.requests[0].message, /10-Q/);
  assert.match(res.message, /1 análise pedida por relatório novo na SEC/);
  await run();
  assert.equal(tables.requests.length, 1, "não volta a pedir pelo mesmo relatório");
});

test("agendador: trata das análises quando há trabalho, e só nesse caso", async () => {
  const tables = { companies: [ACME], analyses: [], snapshots: [], news: [], requests: [], settings: [], job_runs: [{ user_id: U, task: "news", status: "ok", started_at: "2099-01-01T00:00:00Z" }, { user_id: U, task: "prices", status: "ok", started_at: "2099-01-01T00:00:00Z" }] };
  const w = world(tables);
  const env = { SUPABASE_URL: "https://sb.example", SUPABASE_SERVICE_ROLE_KEY: "svc", GEMINI_API_KEY: "k", SEC_USER_AGENT: "ua" };
  const run = () => main({ env, argv: [], now: new Date("2026-11-17T12:07:00Z"), fetchFn: w.fetchFn }); // terça-feira, sem relatórios marcados
  assert.equal(await run(), 0);
  assert.deepEqual(tables.job_runs.slice(2).map((j) => [j.task, j.status]), [["analysis", "ok"]]);
  await run();
  assert.equal(tables.job_runs.length, 3, "sem trabalho novo, não corre nem regista nada");
});

test("sem quota do Gemini, as análises ficam em espera em vez de falhar", async () => {
  const tables = { companies: [ACME, LUSA], analyses: [], snapshots: [], news: [], requests: [{ id: "r1", user_id: U, company_id: "c2", status: "pending", created_at: "2026-11-17T00:00:00Z" }] };
  const w = world(tables);
  let calls = 0;
  const ask = async () => { calls++; throw Object.assign(new Error("Gemini indisponível (gemini-3.8-flash 429)"), { code: "GEMINI_UNAVAILABLE" }); };
  const res = await runAnalysis({ userId: U, db: w.db, ask, secUa: "ua", fetchFn: w.fetchFn, pause: async () => {} });
  assert.equal(calls, 1, "depois da primeira recusa não tenta as restantes");
  assert.deepEqual(tables.requests.map((r) => [r.id ?? r.company_id, r.status]), [["r1", "pending"]], "o pedido continua pendente e a empresa nova não fica marcada como falhada");
  assert.equal(res.status, "partial");
  assert.match(res.message, /0 análises feitas, 2 em fila · Gemini sem quota de momento/);
  assert.equal((await pendingWork(w.db, U)).length, 2, "na próxima execução volta a tentar as duas");
});
