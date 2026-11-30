// Relatórios semanal e mensal.
//
// Princípios:
//  - Uma empresa sem notícias no período NÃO passa pela IA: o relatório diz apenas que não houve
//    desenvolvimentos relevantes. Assim é impossível "inventar para preencher espaço".
//  - A IA recebe só as notícias já filtradas e guardadas (com fonte) e o retrato anterior da empresa.
//  - Cada relatório grava um retrato novo (snapshot) das empresas com novidades: é a memória que permite
//    ao relatório seguinte dizer o que mudou, em vez de repetir a mesma análise.
import { dayIso, sleep, zoned } from "./lib/util.js";

const STATES = ["growing", "stable", "deteriorating", "unknown"];
const STATE_PT = { growing: "a crescer", stable: "estável", deteriorating: "a deteriorar-se", unknown: "sem avaliação" };
const KIND_PT = { fact: "facto confirmado", analyst: "opinião de analistas", speculation: "especulação" };
const REL_PT = { high: "relevância elevada", medium: "relevância média", low: "relevância baixa" };
const ORDER = { high: 0, medium: 1, low: 2 };

const clip = (s, max) => String(s ?? "").trim().slice(0, max);
const list = (v, max = 5) => (Array.isArray(v) ? v : []).map((x) => clip(x, 260)).filter(Boolean).slice(0, max);
const addDays = (iso, n) => dayIso(Date.parse(`${iso}T12:00:00Z`) + n * 864e5);

/** O período de um relatório, em dias locais: a semana que acaba hoje, ou o mês anterior completo. */
export function periodFor(kind, todayIso) {
  if (kind === "weekly") return { start: addDays(todayIso, -7), end: todayIso };
  const end = addDays(`${todayIso.slice(0, 8)}01`, -1);
  return { start: `${end.slice(0, 8)}01`, end };
}

const BASE_RULES = `Regras obrigatórias:
1. Usa APENAS as notícias numeradas que recebes. Não acrescentes factos, números, datas ou acontecimentos que lá não estejam.
2. Quando te apoias numa notícia marcada como opinião de analistas ou especulação, di-lo expressamente. Não apresentes opiniões como factos nem previsões como resultados.
3. O foco é o negócio, não a cotação. A variação da cotação é dada só como contexto: não a trates como sinal sobre os fundamentais e não a comentes se não tiver relação com as notícias.
4. overview: duas ou três frases sobre o que aconteceu. positives, negatives e watch: itens curtos, só os que as notícias suportam. Listas vazias são aceitáveis e preferíveis a itens genéricos.
5. state: mantém o estado do retrato anterior, salvo se as notícias justificarem claramente mudá-lo. Usa "unknown" se não houver base.
6. state_summary, strengths e concerns formam o retrato atualizado: parte do retrato anterior e altera só o que as notícias justificam.
7. used: os números das notícias em que te apoiaste.
8. Nunca faças recomendações de compra ou venda. Escreve em português de Portugal, de forma direta.`;

const SYSTEM = {
  weekly: `És um analista que escreve, para um investidor de longo prazo, a parte de uma empresa no relatório semanal.
Recebes as notícias da semana (já filtradas e numeradas) e o retrato anterior da empresa.

${BASE_RULES}
9. changes: o que mudou esta semana face ao retrato anterior. Vazio se nada mudou de fundo.`,
  monthly: `És um analista que escreve, para um investidor de longo prazo, a parte de uma empresa no relatório mensal.
Recebes as notícias do mês (já filtradas e numeradas), as sínteses semanais desse mês, o retrato da empresa no início do mês e o retrato mais recente.

${BASE_RULES}
9. changes: a evolução ao longo do mês face ao retrato do início do mês: melhorias, deteriorações, novos riscos, novas oportunidades e se a avaliação qualitativa mudou. Não repitas o retrato: diz só o que é diferente. Vazio se nada mudou de fundo.
10. overview: os principais acontecimentos do mês e a evolução operacional e estratégica, em três ou quatro frases.`,
};

const SUMMARY_SYSTEM = `Escreves o resumo inicial de um relatório de portefólio para um investidor de longo prazo.
Recebes as sínteses já escritas para cada empresa com novidades no período.

Regras obrigatórias:
1. Usa APENAS o que está nas sínteses. Não acrescentes factos.
2. text: duas a quatro frases com a síntese geral do período.
3. highlights: as empresas com os acontecimentos mais importantes, com o nome EXATAMENTE como te foi dado e uma frase curta.
4. trends: só tendências comuns a duas ou mais empresas. Se não houver, lista vazia.
5. attention: nomes exatos das empresas que merecem especial atenção. Pode ser vazia.
6. Sem recomendações de compra ou venda. Português de Portugal.`;

const strings = { type: "ARRAY", items: { type: "STRING" } };
export const COMPANY_SCHEMA = {
  type: "OBJECT", required: ["overview", "positives", "negatives", "watch", "changes", "state", "state_summary", "strengths", "concerns", "used"],
  properties: { overview: { type: "STRING" }, positives: strings, negatives: strings, watch: strings, changes: strings, state: { type: "STRING", enum: STATES }, state_summary: { type: "STRING" }, strengths: strings, concerns: strings, used: { type: "ARRAY", items: { type: "INTEGER" } } },
};
export const SUMMARY_SCHEMA = {
  type: "OBJECT", required: ["text", "highlights", "trends", "attention"],
  properties: { text: { type: "STRING" }, highlights: { type: "ARRAY", items: { type: "OBJECT", required: ["name", "text"], properties: { name: { type: "STRING" }, text: { type: "STRING" } } } }, trends: strings, attention: strings },
};

const portrait = (s) => (s
  ? `estado: ${STATE_PT[s.state] ?? s.state}. ${s.summary ?? ""}\n  Pontos fortes: ${(s.strengths ?? []).join("; ") || "—"}\n  Preocupações: ${(s.concerns ?? []).join("; ") || "—"}\n  A acompanhar: ${(s.watch ?? []).join("; ") || "—"}`
  : "ainda não existe");
const pct = (v) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v}%`);

export function companyPrompt({ kind, company, period, news, latest, atStart, weeklies }) {
  const meta = [company.ticker, company.exchange, company.country, company.sector].filter(Boolean).join(", ");
  const lines = news.map((n, i) => `[${i + 1}] (${dayIso(n.published_at)}, ${n.source ?? "fonte desconhecida"}, ${KIND_PT[n.kind]}, ${REL_PT[n.relevance]}) ${n.title}${n.summary ? ` — ${n.summary}` : ""}`);
  return [
    `# ${company.name} (${meta})`,
    `Período: ${period.start} a ${period.end}`,
    kind === "monthly" ? `Retrato no início do mês: ${portrait(atStart)}` : null,
    `Retrato ${kind === "monthly" ? "mais recente" : "anterior"}${latest ? ` (${dayIso(latest.created_at)})` : ""}: ${portrait(latest)}`,
    kind === "monthly" && weeklies.length ? `Sínteses semanais do mês:\n${weeklies.map((w) => `- (${w.end}) ${w.overview}`).join("\n")}` : null,
    company.price ? `Variação da cotação (só contexto): semana ${pct(company.price.w)}, mês ${pct(company.price.m)}, ano ${pct(company.price.ytd)}` : null,
    `Notícias do período:\n${lines.join("\n")}`,
  ].filter(Boolean).join("\n\n");
}

/** Aceita a síntese da IA só se estiver bem formada e apoiada em pelo menos uma notícia da lista. */
export function validCompany(out, newsCount) {
  const overview = clip(out?.overview, 900);
  const used = (Array.isArray(out?.used) ? out.used : []).filter((n) => Number.isInteger(n) && n >= 1 && n <= newsCount);
  if (!overview || !used.length) return null;
  return {
    overview, positives: list(out.positives), negatives: list(out.negatives), watch: list(out.watch), changes: list(out.changes),
    state: STATES.includes(out.state) ? out.state : "unknown", state_summary: clip(out.state_summary, 400), strengths: list(out.strengths), concerns: list(out.concerns),
  };
}

export function validSummary(out, names) {
  const text = clip(out?.text, 1200);
  if (!text) return null;
  const known = new Set(names);
  return {
    text, trends: list(out.trends, 4), attention: list(out.attention, 20).filter((n) => known.has(n)),
    highlights: (Array.isArray(out.highlights) ? out.highlights : []).filter((h) => known.has(h?.name) && clip(h.text, 1)).map((h) => ({ name: h.name, text: clip(h.text, 260) })).slice(0, 8),
  };
}

const LABEL = { weekly: "semanal", monthly: "mensal" };

export async function runReport({ kind, userId, db, ask, tz = "Europe/Lisbon", now = Date.now(), pause = sleep }) {
  const period = periodFor(kind, zoned(new Date(now), tz).iso);
  const stamp = { user_id: userId, [kind === "weekly" ? "last_weekly" : "last_monthly"]: zoned(new Date(now), tz).iso };
  const existing = await db.select("reports", `user_id=eq.${userId}&kind=eq.${kind}&period_end=eq.${period.end}&limit=1`);
  if (existing.length) { await db.upsert("settings", [stamp], "user_id"); return { status: "ok", message: `O relatório ${LABEL[kind]} deste período já existia` }; }

  const companies = await db.select("companies", `user_id=eq.${userId}&order=name.asc`);
  if (!companies.length) return { status: "ok", message: "Sem empresas" };
  const from = `${period.start}T00:00:00Z`, to = `${addDays(period.end, 1)}T00:00:00Z`;
  const news = (await db.select("news", `user_id=eq.${userId}&published_at=gte.${from}&order=published_at.desc&limit=2000`))
    .filter((n) => n.published_at >= from && n.published_at < to);
  const snapshots = await db.select("snapshots", `user_id=eq.${userId}&order=created_at.desc&limit=3000`);
  const weeklyReports = kind === "monthly"
    ? (await db.select("reports", `user_id=eq.${userId}&kind=eq.weekly&period_end=gte.${period.start}&order=period_end.asc&limit=10`)).filter((r) => r.period_end >= period.start && r.period_end <= period.end)
    : [];

  const entries = [], newSnapshots = [], problems = [];
  let calls = 0;
  for (const company of companies) {
    const mine = news.filter((n) => n.company_id === company.id).sort((a, b) => ORDER[a.relevance] - ORDER[b.relevance] || b.published_at.localeCompare(a.published_at)).slice(0, 25);
    const price = company.price ? { w: company.price.w, m: company.price.m, ytd: company.price.ytd } : null;
    const entry = { company_id: company.id, name: company.name, status: "none", overview: "", changes: [], positives: [], negatives: [], watch: [], news_ids: mine.map((n) => n.id), price };
    entries.push(entry);
    if (!mine.length) continue; // sem notícias: fica "sem desenvolvimentos relevantes", sem chamar a IA

    entry.status = "events";
    const own = snapshots.filter((s) => s.company_id === company.id);
    const latest = own[0], atStart = own.find((s) => s.created_at < from);
    const weeklies = weeklyReports.map((r) => ({ end: r.period_end, overview: r.content?.companies?.find((c) => c.company_id === company.id && c.status === "events")?.overview })).filter((w) => w.overview);
    try {
      if (calls++) await pause(5000);
      const out = validCompany(await ask({ system: SYSTEM[kind], prompt: companyPrompt({ kind, company, period, news: mine, latest, atStart, weeklies }), schema: COMPANY_SCHEMA }), mine.length);
      if (!out) throw new Error("resposta sem apoio nas notícias");
      Object.assign(entry, { overview: out.overview, changes: out.changes, positives: out.positives, negatives: out.negatives, watch: out.watch });
      newSnapshots.push({ user_id: userId, company_id: company.id, state: out.state, summary: out.state_summary || null, strengths: out.strengths, concerns: out.concerns, watch: out.watch, origin: kind });
    } catch (e) {
      // Sem síntese fiável: o relatório mostra as notícias e di-lo, em vez de improvisar.
      entry.overview = "Não foi possível gerar a síntese desta empresa. As notícias do período estão listadas abaixo.";
      problems.push(`${company.ticker}: ${e.message}`);
    }
  }

  const active = entries.filter((e) => e.status === "events");
  const fallback = active.length ? `Empresas com novidades neste período: ${active.map((e) => e.name).join(", ")}.` : "Não foram identificados desenvolvimentos relevantes em nenhuma empresa neste período.";
  let summary = { text: fallback, highlights: [], trends: [], attention: [] };
  const written = active.filter((e) => e.changes.length || e.positives.length || e.negatives.length || !e.overview.startsWith("Não foi possível"));
  if (written.length) {
    try {
      await pause(5000);
      const prompt = `Período: ${period.start} a ${period.end}\nEmpresas no portefólio: ${companies.length}. Com novidades: ${active.length}.\n\n${written.map((e) => `## ${e.name}\n${e.overview}${e.negatives.length ? `\nNegativo: ${e.negatives.join("; ")}` : ""}${e.positives.length ? `\nPositivo: ${e.positives.join("; ")}` : ""}`).join("\n\n")}`;
      summary = validSummary(await ask({ system: SUMMARY_SYSTEM, prompt, schema: SUMMARY_SCHEMA }), companies.map((c) => c.name)) ?? summary;
    } catch (e) { problems.push(`Resumo: ${e.message}`); }
  }

  await db.insert("reports", [{ user_id: userId, kind, period_start: period.start, period_end: period.end, content: { summary, companies: entries } }], "user_id,kind,period_end");
  if (newSnapshots.length) await db.insert("snapshots", newSnapshots);
  await db.upsert("settings", [stamp], "user_id");

  return {
    status: problems.length ? "partial" : "ok",
    message: [`Relatório ${LABEL[kind]} de ${period.start} a ${period.end}: ${active.length} de ${companies.length} empresas com novidades`, ...problems.slice(0, 3)].join(" · ").slice(0, 300),
  };
}
