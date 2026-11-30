// Testes das tarefas, sem rede: todas as chamadas externas são simuladas.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeGemini } from "../lib/gemini.js";
import { edgarFilings, parseRss, priceChanges, priceHistory } from "../lib/sources.js";
import { cleanName, isDue, slug, zoned, zonedInstant } from "../lib/util.js";
import { buildPrompt, runNews, validate } from "../news.js";
import { runPrices } from "../prices.js";
import { main } from "../run.js";

const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const NOW = Date.parse("2026-11-17T09:30:00Z");
const U = "user-1";
const ACME = { id: "c1", user_id: U, name: "Acme Robotics, Inc.", ticker: "ACME", exchange: "NASDAQ", country: "Estados Unidos", sector: "Indústria", cik: "1234", quote_symbol: "ACME" };
const LUSA = { id: "c2", user_id: U, name: "Lusa Energia, S.A.", ticker: "LUSA", exchange: "Euronext Lisboa", country: "Portugal", quote_symbol: "LUSA.LS" };

const rss = (items) => `<?xml version="1.0"?><rss><channel>${items.map(([title, source, date, link]) =>
  `<item><title>${title} - ${source}</title><link>${link}</link><guid isPermaLink="false">x</guid><pubDate>${new Date(date).toUTCString()}</pubDate><description>&lt;a href="x"&gt;x&lt;/a&gt;</description><source url="https://s.example">${source}</source></item>`).join("")}</channel></rss>`;

test("fusos e horários", () => {
  assert.deepEqual(zoned(new Date("2026-07-01T23:30:00Z"), "Europe/Lisbon"), { iso: "2026-07-02", hour: 0, weekday: 4 });
  assert.equal(zonedInstant("2026-07-02", 8, "Europe/Lisbon").toISOString(), "2026-07-02T07:00:00.000Z");
  assert.equal(zonedInstant("2026-12-02", 8, "Europe/Lisbon").toISOString(), "2026-12-02T08:00:00.000Z");
  const tz = "Europe/Lisbon", at = (h, m = 0) => new Date(Date.UTC(2026, 10, 17, h, m));
  assert.equal(isDue(at(7, 59), tz, [8, 18], null), false, "antes da primeira hora marcada");
  assert.equal(isDue(at(8, 7), tz, [8, 18], null), true);
  assert.equal(isDue(at(9, 7), tz, [8, 18], at(8, 9).toISOString()), false, "já correu nesta janela");
  assert.equal(isDue(at(11, 7), tz, [8, 18], "2026-11-16T18:10:00Z"), true, "recupera uma execução atrasada");
  assert.equal(isDue(at(18, 30), tz, [8, 18], at(8, 9).toISOString()), true);
});

test("nomes e chaves", () => {
  assert.equal(cleanName("EDP Renováveis, S.A."), "EDP Renováveis");
  assert.equal(cleanName("Novo Nordisk A/S"), "Novo Nordisk");
  assert.equal(cleanName("Alphabet Inc."), "Alphabet");
  assert.equal(cleanName("ASML Holding N.V."), "ASML");
  assert.equal(slug("Resultados T3 2026: Aquisição!"), "resultados-t3-2026-aquisicao");
});

test("lê o feed de notícias e retira a fonte do título", () => {
  const items = parseRss(rss([["Acme &amp; Co buys rival", "Reuters", "2026-11-15T10:00:00Z", "https://news.google.com/rss/articles/abc"], ["Sem link", "X", "2026-11-15", "javascript:alert(1)"]]));
  assert.equal(items.length, 1);
  assert.deepEqual(items[0], { title: "Acme & Co buys rival", url: "https://news.google.com/rss/articles/abc", source: "Reuters", published_at: "2026-11-15T10:00:00.000Z" });
});

test("documentos da SEC: só formulários relevantes e recentes, com ligação ao original", async () => {
  const fetchFn = async (url, opts) => {
    assert.equal(url, "https://data.sec.gov/submissions/CIK0000001234.json");
    assert.equal(opts.headers["User-Agent"], "Fundamentos teste@example.com");
    return json({ filings: { recent: { form: ["8-K", "4", "10-Q"], filingDate: ["2026-11-14", "2026-11-13", "2026-08-01"], accessionNumber: ["0001234-26-000010", "x", "y"], primaryDocument: ["a8k.htm", "f4.xml", "q.htm"], primaryDocDescription: ["8-K", "", "10-Q"], items: ["2.02,9.01", "", ""] } } });
  };
  const out = await edgarFilings("1234", "2026-11-10", "Fundamentos teste@example.com", fetchFn);
  assert.equal(out.length, 1);
  assert.equal(out[0].url, "https://www.sec.gov/Archives/edgar/data/1234/000123426000010/a8k.htm");
  assert.match(out[0].title, /8-K.*2\.02/);
  assert.equal(out[0].official, true);
});

test("variações de cotação", () => {
  const s = [{ day: "2025-12-30", close: 80 }, { day: "2025-12-31", close: 100 }, { day: "2026-10-16", close: 110 }, { day: "2026-11-09", close: 120 }, { day: "2026-11-10", close: 125 }, { day: "2026-11-16", close: 132 }];
  assert.deepEqual(priceChanges(s), { w: 10, m: 20, ytd: 32, asof: "2026-11-16" });
  assert.equal(priceChanges([]), null);
});

test("cotações: usa a fonte de reserva quando a principal falha", async () => {
  const csv = "Date,Open,High,Low,Close,Volume\n" + [...Array(10)].map((_, i) => `2026-11-${String(i + 1).padStart(2, "0")},1,1,1,${100 + i},5`).join("\n");
  const calls = [];
  const fetchFn = async (url) => { calls.push(url); return url.includes("yahoo") ? new Response("", { status: 429 }) : new Response(csv); };
  const series = await priceHistory("ACME", fetchFn);
  assert.equal(series.at(-1).close, 109);
  assert.match(calls[1], /stooq\.com.*s=acme\.us/);
  await assert.rejects(priceHistory("LUSA.LS", fetchFn), /Yahoo 429/, "sem reserva conhecida para este mercado");
});

test("Gemini: repete quando atinge o limite e devolve JSON", async () => {
  let n = 0;
  const fetchFn = async (url, opts) => {
    assert.match(url, /models\/modelo-x:generateContent$/);
    assert.equal(opts.headers["x-goog-api-key"], "k");
    assert.equal(JSON.parse(opts.body).generationConfig.responseMimeType, "application/json");
    return ++n === 1 ? new Response("", { status: 429 }) : json({ candidates: [{ content: { parts: [{ text: '{"items":[]}' }] } }] });
  };
  const waits = [];
  const ask = makeGemini({ key: "k", model: "modelo-x", fetchFn, wait: async (ms) => { waits.push(ms); } });
  assert.deepEqual(await ask({ system: "s", prompt: "p", schema: {} }), { items: [] });
  assert.deepEqual(waits, [20000]);
  await assert.rejects(makeGemini({ key: "k", fetchFn: async () => json({ error: { message: "API key not valid" } }, 400) })({ system: "", prompt: "", schema: {} }), /400.*API key/);
});

test("validação: só passa o que é verificável", () => {
  const cands = [
    { title: "Acme compra rival por 2 mil milhões", url: "https://n/1", source: "Reuters", published_at: "2026-11-15T10:00:00.000Z" },
    { title: "Form 8-K", url: "https://sec/8k", source: "SEC EDGAR", published_at: "2026-11-14T12:00:00.000Z", official: true },
    { title: "Acme: como tudo começou em 2019", url: "https://n/3", source: "Blog", published_at: "2026-11-16T10:00:00.000Z" },
    { title: "Rumor de saída do CEO", url: "https://n/4", source: "Jornal", published_at: "2026-11-16T11:00:00.000Z" },
  ];
  const { prompt, index } = buildPrompt([{ company: ACME, candidates: cands, events: ["resultados-t2-2026"] }]);
  assert.match(prompt, /\[1\] Acme compra rival.*\| Reuters \| 2026-11-15/);
  assert.match(prompt, /já registados: resultados-t2-2026/);
  const base = { relevance: "high", kind: "fact", summary: "Resumo.", why: "Pode importar.", impact: "Poderá ter impacto.", event_date: "", event_key: "Aquisição Rival" };
  const rows = validate([
    { ...base, s: 1, kind: "analyst" },                                  // mesmo acontecimento que o documento oficial
    { ...base, s: 2 },                                                   // documento oficial: é este que fica
    { ...base, s: 3, event_key: "historia", event_date: "2019-03-01" },  // republicação de algo antigo
    { ...base, s: 4, event_key: "saida-ceo", kind: "speculation", relevance: "medium", event_date: "2027-01-01" },
    { ...base, s: 99, event_key: "inventado" },                          // número que não existe
    { ...base, s: 1, event_key: "resultados-t2-2026" },                  // já registado
    { ...base, s: 1, event_key: "x", relevance: "urgentíssimo" },        // classificação inválida
    { ...base, s: 1, event_key: "y", summary: "" },                      // sem resumo
    null,
  ], index, { userId: U, knownEvents: new Map([["c1", new Set(["resultados-t2-2026"])]]) });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => [r.event_key, r.url, r.kind, r.event_date]), [["aquisicao-rival", "https://sec/8k", "fact", null], ["saida-ceo", "https://n/4", "speculation", null]]);
  assert.equal(rows[0].title, "Form 8-K", "o título vem da fonte recolhida, não da IA");
  assert.ok(!("_official" in rows[0]));
  assert.deepEqual(validate("lixo", index, { userId: U, knownEvents: new Map() }), []);
});

// Simulação conjunta do Supabase, das fontes e da IA para testar as tarefas de ponta a ponta.
function world({ aiItems = [], aiFails = false, yahooFails = false } = {}) {
  const tables = { companies: [structuredClone(ACME), structuredClone(LUSA)], settings: [], requests: [], analyses: [{ company_id: "c1", user_id: U, created_at: "2026-11-01T00:00:00Z" }, { company_id: "c2", user_id: U, created_at: "2026-11-01T00:00:00Z" }], news: [{ company_id: "c1", user_id: U, url: "https://n/old", title: "Notícia antiga já guardada", event_key: "antiga", created_at: "2026-11-10T00:00:00Z" }], job_runs: [] };
  const log = [];
  const fetchFn = async (url, opts = {}) => {
    log.push(`${opts.method ?? "GET"} ${url}`);
    if (url.includes("/rest/v1/")) {
      const table = url.split("/rest/v1/")[1].split("?")[0];
      if (opts.method === "POST") {
        const rows = JSON.parse(opts.body);
        const fresh = table === "news" ? rows.filter((r) => !tables.news.some((n) => n.company_id === r.company_id && n.event_key === r.event_key)) : rows;
        tables[table].push(...fresh);
        return json(fresh, 201);
      }
      if (opts.method === "PATCH") { Object.assign(tables[table].find((r) => url.includes(`id=eq.${r.id}`)), JSON.parse(opts.body)); return new Response(null, { status: 204 }); }
      let rows = tables[table];
      const eq = [...url.matchAll(/[?&](\w+)=eq\.([^&]+)/g)];
      for (const [, k, v] of eq) rows = rows.filter((r) => String(r[k]) === v);
      if (url.includes("order=started_at.desc")) rows = [...rows].sort((a, b) => b.started_at.localeCompare(a.started_at));
      return json(url.includes("limit=1") && !url.includes("limit=1000") ? rows.slice(0, 1) : rows);
    }
    if (url.includes("data.sec.gov")) return json({ filings: { recent: { form: ["8-K"], filingDate: ["2026-11-14"], accessionNumber: ["0001234-26-000010"], primaryDocument: ["a8k.htm"], primaryDocDescription: ["8-K"], items: ["1.01"] } } });
    if (url.includes("news.google.com")) {
      if (url.includes("Lusa")) return url.includes("hl=pt-PT") ? new Response(rss([["Lusa Energia ganha concurso eólico", "Jornal de Negócios", "2026-11-16T09:00:00Z", "https://n/lusa1"]])) : new Response("", { status: 503 });
      return new Response(rss([["Acme buys rival for $2bn", "Reuters", "2026-11-15T10:00:00Z", "https://n/acme1"], ["Notícia antiga já guardada", "X", "2026-11-15T10:00:00Z", "https://n/old"], ["Old story", "Y", "2026-10-01T10:00:00Z", "https://n/stale"]]));
    }
    if (url.includes("generativelanguage")) return aiFails ? json({ error: { message: "bad" } }, 400) : json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ items: aiItems }) }] } }] });
    if (url.includes("yahoo")) {
      if (yahooFails) return new Response("", { status: 500 });
      const t0 = Date.parse("2025-12-31T16:00:00Z") / 1000, timestamp = [t0, t0 + 300 * 86400, t0 + 313 * 86400, t0 + 320 * 86400];
      return json({ chart: { result: [{ timestamp, indicators: { adjclose: [{ adjclose: [100, 110, null, 121] }] } }] } });
    }
    throw new Error(`pedido inesperado: ${url}`);
  };
  return { tables, log, fetchFn };
}
const item = (s, key, relevance = "high") => ({ s, relevance, kind: "fact", summary: "Resumo do título.", why: "Pode importar.", impact: "Poderá ter impacto.", event_date: "", event_key: key });

test("notícias de ponta a ponta: recolhe, filtra, valida e grava", async () => {
  const w = world({ aiItems: [item(1, "contrato-8k"), item(2, "compra-rival", "medium"), item(3, "concurso-eolico")] });
  const { makeDb } = await import("../lib/db.js");
  const db = makeDb({ url: "https://sb.example", key: "svc", fetchFn: w.fetchFn });
  let prompt;
  const real = makeGemini({ key: "k", fetchFn: w.fetchFn });
  const res = await runNews({ userId: U, db, ask: async (q) => { prompt = q.prompt; return real(q); }, secUa: "ua", fetchFn: w.fetchFn, now: NOW, pause: async () => {} });
  assert.match(prompt, /\[1\] Comunicado de facto relevante \(8-K\).*\n\[2\] Acme buys rival/, "documento oficial primeiro; antigas e já guardadas ficam de fora");
  assert.ok(!/Old story|Notícia antiga/.test(prompt));
  assert.match(prompt, /\[3\] Lusa Energia ganha concurso/);
  const saved = w.tables.news.filter((n) => n.event_key !== "antiga");
  assert.deepEqual(saved.map((n) => [n.company_id, n.event_key, n.relevance, n.url]).sort(), [["c1", "compra-rival", "medium", "https://n/acme1"], ["c1", "contrato-8k", "high", "https://www.sec.gov/Archives/edgar/data/1234/000123426000010/a8k.htm"], ["c2", "concurso-eolico", "high", "https://n/lusa1"]]);
  assert.ok(saved.every((n) => n.user_id === U));
  assert.equal(res.status, "partial", "uma das edições de notícias falhou");
  assert.match(res.message, /3 notícias novas \(2 de relevância elevada\).*LUSA Google News: Google News 503/);
  // Segunda execução: nada de novo, nada duplicado.
  const again = await runNews({ userId: U, db, ask: real, secUa: "ua", fetchFn: w.fetchFn, now: NOW, pause: async () => {} });
  assert.match(again.message, /^0 notícias novas/);
  assert.equal(w.tables.news.length, 4);
});

test("notícias: se o filtro falhar, nada é gravado e fica registado como falha", async () => {
  const w = world({ aiFails: true });
  const { makeDb } = await import("../lib/db.js");
  const db = makeDb({ url: "https://sb.example", key: "svc", fetchFn: w.fetchFn });
  const res = await runNews({ userId: U, db, ask: makeGemini({ key: "k", fetchFn: w.fetchFn }), secUa: "ua", fetchFn: w.fetchFn, now: NOW, pause: async () => {} });
  assert.equal(res.status, "failed");
  assert.equal(w.tables.news.length, 1);
});

test("cotações de ponta a ponta", async () => {
  const w = world();
  const { makeDb } = await import("../lib/db.js");
  const res = await runPrices({ userId: U, db: makeDb({ url: "https://sb.example", key: "svc", fetchFn: w.fetchFn }), fetchFn: w.fetchFn, pause: async () => {} });
  assert.equal(res.status, "ok");
  assert.deepEqual(w.tables.companies[0].price, { w: 10, m: 21, ytd: 21, asof: "2026-11-16" });
});

test("agendador: corre só o que está na hora e regista cada execução", async () => {
  const w = world({ aiItems: [] });
  const env = { SUPABASE_URL: "https://sb.example/", SUPABASE_SERVICE_ROLE_KEY: "svc", GEMINI_API_KEY: "k", SEC_USER_AGENT: "ua" };
  const run = (iso, argv = []) => main({ env, argv, now: new Date(iso), fetchFn: w.fetchFn });
  assert.equal(await run("2026-11-17T06:07:00Z"), 0);
  assert.equal(w.tables.job_runs.length, 0, "às 6h não há nada marcado");
  await run("2026-11-17T07:07:00Z");
  assert.deepEqual(w.tables.job_runs.map((j) => j.task), ["prices"]);
  await assert.rejects(main({ env: {}, argv: [], fetchFn: w.fetchFn }), /SUPABASE_URL/);
  await assert.rejects(run("2026-11-17T07:07:00Z", ["--task=xpto"]), /desconhecida/);
  const w2 = world({ yahooFails: true });
  assert.equal(await main({ env, argv: ["--task=prices"], now: new Date("2026-11-17T03:00:00Z"), fetchFn: w2.fetchFn }), 1, "falha total devolve erro");
  assert.equal(w2.tables.job_runs[0].status, "failed");
});

test("Gemini: passa ao modelo seguinte quando um não existe, não tem quota ou está sobrecarregado, e fixa-se no que respondeu", async () => {
  const calls = [];
  const ok = json({ candidates: [{ content: { parts: [{ text: '{"ok":1}' }] } }] });
  const fetchFn = async (url) => {
    const model = url.match(/models\/([^:]+):/)[1];
    calls.push(model);
    if (model === "inexistente") return json({ error: { message: "not found" } }, 404);
    if (model === "sem-quota") return json({ error: { message: "Quota exceeded ... limit: 0, model: sem-quota" } }, 429);
    if (model === "sobrecarregado") return json({ error: { message: "The model is overloaded" } }, 503);
    return ok.clone();
  };
  const waits = [];
  const ask = makeGemini({ key: "k", model: "inexistente, sem-quota, sobrecarregado, bom", fetchFn, wait: async (ms) => { waits.push(ms); } });
  assert.deepEqual(await ask({ system: "", prompt: "", schema: {} }), { ok: 1 });
  assert.deepEqual(calls, ["inexistente", "sem-quota", "sobrecarregado", "sobrecarregado", "sobrecarregado", "bom"]);
  assert.deepEqual(waits, [20000, 40000], "só espera nos erros passageiros");
  calls.length = 0;
  await ask({ system: "", prompt: "", schema: {} });
  assert.deepEqual(calls, ["bom"], "a chamada seguinte começa pelo modelo que funcionou");
  const none = makeGemini({ key: "k", model: "inexistente", fetchFn });
  await assert.rejects(none({ system: "", prompt: "", schema: {} }), /Gemini indisponível \(inexistente 404\)/);
});

test("Gemini: quota diária esgotada passa logo ao modelo seguinte e sinaliza indisponibilidade", async () => {
  const calls = [];
  const fetchFn = async (url) => { const m = url.match(/models\/([^:]+):/)[1]; calls.push(m); return json({ error: { message: "Quota exceeded for metric: generate_content_free_tier_requests, limit: 20, GenerateRequestsPerDayPerProjectPerModel-FreeTier" } }, 429); };
  const ask = makeGemini({ key: "k", model: "a,b", fetchFn, wait: async () => { throw new Error("não devia esperar"); } });
  const err = await ask({ system: "", prompt: "", schema: {} }).catch((e) => e);
  assert.deepEqual(calls, ["a", "b"]);
  assert.equal(err.code, "GEMINI_UNAVAILABLE");
});
