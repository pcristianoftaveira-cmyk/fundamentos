// Recolha de informação de fontes públicas e gratuitas, sem chaves.
// Cada função recebe `fetchFn` para poder ser testada sem rede.
import { dayIso, decodeEntities } from "./util.js";

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

// ───────── Notícias: Google News RSS ─────────
// Edição local por país (nomes como aparecem na app). A edição em inglês é sempre consultada.
const EDITIONS = {
  "Portugal": ["pt-PT", "PT", "PT:pt-150"], "França": ["fr", "FR", "FR:fr"], "Alemanha": ["de", "DE", "DE:de"], "Espanha": ["es", "ES", "ES:es"],
  "Itália": ["it", "IT", "IT:it"], "Países Baixos": ["nl", "NL", "NL:nl"], "Bélgica": ["fr", "BE", "BE:fr"], "Suíça": ["de", "CH", "CH:de"],
  "Suécia": ["sv", "SE", "SE:sv"], "Dinamarca": ["da", "DK", "DK:da"], "Finlândia": ["fi", "FI", "FI:fi"], "Noruega": ["no", "NO", "NO:no"],
  "Reino Unido": ["en-GB", "GB", "GB:en"],
};
const ENGLISH = ["en-US", "US", "US:en"];
export const editionsFor = (country) => (EDITIONS[country] ? [ENGLISH, EDITIONS[country]] : [ENGLISH]);

const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`)); return m ? decodeEntities(m[1].replace(/^<!\[CDATA\[|\]\]>$/g, "").trim()) : ""; };

/** Converte um feed RSS em { title, url, source, published_at }. O Google acrescenta " - Fonte" ao título: é retirado. */
export function parseRss(xml) {
  return [...String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => {
    const source = tag(item, "source");
    let title = tag(item, "title");
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -source.length - 3);
    const date = new Date(tag(item, "pubDate"));
    return { title, url: tag(item, "link"), source, published_at: isNaN(date) ? null : date.toISOString() };
  }).filter((x) => x.title && /^https?:\/\//.test(x.url));
}

export async function googleNews(query, [hl, gl, ceid], fetchFn = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(`"${query}" when:7d`)}&hl=${hl}&gl=${gl}&ceid=${encodeURIComponent(ceid)}`;
  let res = await fetchFn(url, { headers: { "User-Agent": BROWSER_UA } });
  // 429 = demasiados pedidos seguidos: esperar um pouco costuma resolver.
  if (res.status === 429 || res.status >= 500) { await wait(8000); res = await fetchFn(url, { headers: { "User-Agent": BROWSER_UA } }); }
  if (!res.ok) throw new Error(`Google News ${res.status}`);
  return parseRss(await res.text());
}

// ───────── Documentos oficiais: SEC EDGAR (empresas registadas nos EUA) ─────────
const FORMS = {
  "8-K": "Comunicado de facto relevante (8-K)", "10-Q": "Relatório trimestral (10-Q)", "10-K": "Relatório anual (10-K)",
  "20-F": "Relatório anual (20-F)", "6-K": "Comunicado (6-K)",
};
// A SEC exige um User-Agent com um contacto. Vem do segredo SEC_USER_AGENT, ex.: "Fundamentos nome@exemplo.pt".
const secHeaders = (ua) => ({ "User-Agent": ua, Accept: "application/json" });

/** Documentos entregues desde `sinceIso`, já com ligação para o documento original. */
export async function edgarFilings(cik, sinceIso, ua, fetchFn = fetch) {
  const padded = String(cik).replace(/\D/g, "").padStart(10, "0");
  const res = await fetchFn(`https://data.sec.gov/submissions/CIK${padded}.json`, { headers: secHeaders(ua) });
  if (!res.ok) throw new Error(`SEC ${res.status}`);
  const r = (await res.json())?.filings?.recent;
  if (!r?.form) return [];
  const out = [];
  for (let i = 0; i < r.form.length; i++) {
    if (!FORMS[r.form[i]] || r.filingDate[i] < sinceIso) continue;
    const folder = `${+padded}/${r.accessionNumber[i].replace(/-/g, "")}`;
    const items = r.items?.[i] ? ` · itens ${r.items[i]}` : "";
    const desc = r.primaryDocDescription?.[i] && r.primaryDocDescription[i] !== r.form[i] ? `: ${r.primaryDocDescription[i]}` : "";
    out.push({
      title: `${FORMS[r.form[i]]}${desc}${items}`, source: "SEC EDGAR", official: true,
      url: `https://www.sec.gov/Archives/edgar/data/${folder}/${r.primaryDocument[i]}`,
      published_at: new Date(`${r.filingDate[i]}T12:00:00Z`).toISOString(),
    });
  }
  return out;
}

/** Procura o identificador SEC (CIK) de um ticker americano. Devolve null se não existir. */
export async function edgarCik(ticker, ua, fetchFn = fetch) {
  const res = await fetchFn("https://www.sec.gov/files/company_tickers.json", { headers: secHeaders(ua) });
  if (!res.ok) throw new Error(`SEC ${res.status}`);
  const hit = Object.values(await res.json()).find((x) => x.ticker === String(ticker).toUpperCase());
  return hit ? String(hit.cik_str) : null;
}

// ───────── Cotações (informação secundária) ─────────
// Fontes não oficiais: podem falhar ou mudar. Quando falham, a tarefa regista a falha e a app mostra-o.
async function yahoo(symbol, fetchFn) {
  const res = await fetchFn(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1y&interval=1d`, { headers: { "User-Agent": BROWSER_UA } });
  if (!res.ok) throw new Error(`Yahoo ${res.status}`);
  const r = (await res.json())?.chart?.result?.[0];
  const closes = r?.indicators?.adjclose?.[0]?.adjclose ?? r?.indicators?.quote?.[0]?.close;
  if (!r?.timestamp || !closes) throw new Error("Yahoo sem dados");
  return r.timestamp.map((t, i) => ({ day: dayIso(t * 1000), close: closes[i] })).filter((p) => Number.isFinite(p.close));
}

const STOOQ_SUFFIX = { "": ".us", ".DE": ".de", ".L": ".uk" }; // só os mercados em que o símbolo do Stooq é conhecido
async function stooq(symbol, fetchFn) {
  const m = symbol.match(/^([^.]+)(\.[A-Z]+)?$/);
  const suffix = m && STOOQ_SUFFIX[m[2] ?? ""];
  if (!suffix) throw new Error("Stooq não cobre este mercado");
  const res = await fetchFn(`https://stooq.com/q/d/l/?s=${encodeURIComponent(m[1].toLowerCase() + suffix)}&i=d`);
  if (!res.ok) throw new Error(`Stooq ${res.status}`);
  const rows = (await res.text()).trim().split("\n").slice(1).map((l) => l.split(","));
  const series = rows.map((c) => ({ day: c[0], close: +c[4] })).filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.day) && Number.isFinite(p.close));
  if (series.length < 5) throw new Error("Stooq sem dados");
  return series.slice(-260);
}

/** Fechos diários do último ano, do mais antigo para o mais recente. */
export async function priceHistory(symbol, fetchFn = fetch) {
  try { return await yahoo(symbol, fetchFn); } catch (first) {
    try { return await stooq(symbol, fetchFn); } catch { throw first; }
  }
}

/** Variações em % face ao fecho de há 7 dias, há 30 dias e ao último fecho do ano anterior. */
export function priceChanges(series) {
  if (!series?.length) return null;
  const last = series[series.length - 1];
  const before = (iso) => { for (let i = series.length - 1; i >= 0; i--) if (series[i].day <= iso) return series[i]; return null; };
  const back = (days) => dayIso(Date.parse(`${last.day}T12:00:00Z`) - days * 864e5);
  const change = (ref) => (ref && ref.close > 0 ? Math.round((last.close / ref.close - 1) * 1000) / 10 : null);
  return { w: change(before(back(7))), m: change(before(back(30))), ytd: change(before(`${+last.day.slice(0, 4) - 1}-12-31`)), asof: last.day };
}

// ───────── Material para a análise fundamental ─────────
/** HTML → texto simples, com quebras de linha nos blocos. */
export function htmlToText(html) {
  return decodeEntities(String(html ?? "")
    .replace(/<(script|style|head|noscript)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|tr|li|h\d|table|section)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " "))
    .replace(/[ \t ]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
}

/**
 * Extrai uma secção de um documento longo (ex.: "Item 1. Business" de um 10-K).
 * O título da secção aparece primeiro no índice e depois no corpo: fica a ocorrência com mais texto até ao fim da secção.
 * @param start expressão regular GLOBAL do título; @param end expressão do título seguinte.
 */
export function extractSection(text, start, end, max) {
  let best = "";
  for (const m of text.matchAll(start)) {
    const bodyFrom = m.index + m[0].length;
    const stop = text.slice(bodyFrom, bodyFrom + max * 3).search(end);
    const body = text.slice(m.index, stop < 0 ? m.index + max : bodyFrom + stop);
    if (body.length > best.length) best = body;
  }
  return best.slice(0, max).trim();
}

// As partes de cada tipo de relatório que interessam a uma análise qualitativa.
const SECTIONS = {
  "10-K": [
    ["Descrição do negócio", /item\s*1\.?\s*business/gi, /item\s*1a\.?\s*risk/i, 30000],
    ["Fatores de risco", /item\s*1a\.?\s*risk\s*factors/gi, /item\s*1b\.?|item\s*2\.?\s*properties/i, 12000],
    ["Discussão da gestão", /item\s*7\.?\s*management.s\s*discussion/gi, /item\s*7a\.?|item\s*8\.?\s*financial/i, 30000],
  ],
  "20-F": [
    ["Informação sobre a empresa", /item\s*4\.?\s*information\s*on\s*the\s*company/gi, /item\s*4a\.?|item\s*5\.?\s*operating/i, 30000],
    ["Análise operacional e financeira", /item\s*5\.?\s*operating\s*and\s*financial\s*review/gi, /item\s*6\.?\s*directors/i, 30000],
  ],
  "10-Q": [["Discussão da gestão (trimestre)", /item\s*2\.?\s*management.s\s*discussion/gi, /item\s*3\.?\s*quantitative|item\s*4\.?\s*controls/i, 25000]],
};

/** O último relatório anual (10-K ou 20-F) e o último trimestral posterior, com as secções relevantes já extraídas. */
export async function edgarReports(cik, ua, fetchFn = fetch) {
  const padded = String(cik).replace(/\D/g, "").padStart(10, "0");
  const res = await fetchFn(`https://data.sec.gov/submissions/CIK${padded}.json`, { headers: secHeaders(ua) });
  if (!res.ok) throw new Error(`SEC ${res.status}`);
  const r = (await res.json())?.filings?.recent;
  if (!r?.form) return [];
  const pick = (forms, after = "") => { for (let i = 0; i < r.form.length; i++) if (forms.includes(r.form[i]) && r.filingDate[i] > after) return i; return -1; };
  const annual = pick(["10-K", "20-F"]);
  const quarterly = pick(["10-Q"], annual >= 0 ? r.filingDate[annual] : "");
  const out = [];
  for (const i of [annual, quarterly].filter((x) => x >= 0)) {
    const url = `https://www.sec.gov/Archives/edgar/data/${+padded}/${r.accessionNumber[i].replace(/-/g, "")}/${r.primaryDocument[i]}`;
    const doc = await fetchFn(url, { headers: { "User-Agent": ua } });
    if (!doc.ok) continue;
    const text = htmlToText(await doc.text());
    for (const [label, start, end, max] of SECTIONS[r.form[i]]) {
      const body = extractSection(text, start, end, max);
      if (body.length > 1500) out.push({ title: `${FORMS[r.form[i]]}: ${label}`, url, date: r.filingDate[i], text: body });
    }
  }
  return out;
}

/** Introdução do artigo da Wikipédia em inglês, como contexto do negócio. Só é aceite se o artigo for mesmo sobre a empresa. */
export async function wikipediaIntro(name, fetchFn = fetch) {
  const q = encodeURIComponent(`${name} company`);
  const res = await fetchFn(`https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${q}&gsrlimit=1&prop=extracts&exintro=1&explaintext=1&format=json`, { headers: { "User-Agent": "Fundamentos/1.0 (app pessoal)" } });
  if (!res.ok) throw new Error(`Wikipédia ${res.status}`);
  const page = Object.values((await res.json())?.query?.pages ?? {})[0];
  const first = name.split(/\s+/)[0].toLowerCase();
  if (!page?.extract || page.extract.length < 300 || !`${page.title} ${page.extract.slice(0, 400)}`.toLowerCase().includes(first)) return null;
  return { title: `Wikipédia: ${page.title}`, url: `https://en.wikipedia.org/?curid=${page.pageid}`, date: null, text: page.extract.slice(0, 4000) };
}

// O Gemini aceita até ~20 MB por pedido e o anexo vai em base64 (+33%): 10 MB deixa margem para o resto do texto.
const MAX_PDF = 10 * 1024 * 1024;
/** Página ou PDF indicado pelo utilizador (relações com investidores, relatório anual). Um PDF segue em anexo para a IA o ler. */
export async function userDocument(url, fetchFn = fetch) {
  if (!/^https?:\/\//i.test(url ?? "")) return null;
  const res = await fetchFn(url, { headers: { "User-Agent": BROWSER_UA }, signal: AbortSignal.timeout(45000) });
  if (!res.ok) throw new Error(`documento indicado: ${res.status}`);
  const type = res.headers.get("content-type") ?? "";
  if (type.includes("pdf") || /\.pdf($|\?)/i.test(url)) {
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_PDF) throw new Error("o PDF indicado tem mais de 10 MB; indica um relatório mais pequeno ou a página de resultados");
    return { title: "Documento indicado por ti (PDF)", url, date: null, text: "(documento PDF em anexo)", file: { mimeType: "application/pdf", data: bytes.toString("base64") } };
  }
  const text = htmlToText(await res.text());
  if (text.length < 600) throw new Error("a página indicada não tem texto legível (talvez dependa de JavaScript); indica antes o PDF do relatório");
  return { title: "Página indicada por ti", url, date: null, text: text.slice(0, 20000) };
}
