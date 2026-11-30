// Ponto de entrada das tarefas automáticas. Corre nas GitHub Actions de hora a hora e decide o que há a fazer.
//   node jobs/run.js               → só o que estiver na hora ("auto")
//   node jobs/run.js --task=news   → força uma tarefa (news | prices | weekly | monthly | analysis | notify)
import { makeDb } from "./lib/db.js";
import { makeGemini } from "./lib/gemini.js";
import { pendingWork, runAnalysis } from "./analysis.js";
import { isDue, zoned } from "./lib/util.js";
import { hasPending, makeEmailSender, makePushSender, runNotify } from "./notify.js";
import { runNews } from "./news.js";
import { runPrices } from "./prices.js";
import { periodFor, runReport } from "./reports.js";

// Horas locais (fuso das definições do utilizador) a que cada tarefa corre.
// Os relatórios seguem o dia e a hora escolhidos na app.
export const SCHEDULE = { prices: [7], news: [8, 18] };

/** Os relatórios estão na hora? Semanal: no dia e a partir da hora escolhidos. Mensal: nos primeiros 3 dias do mês (margem para atrasos). */
export function reportDue(kind, now, tz, st = {}) {
  const z = zoned(now, tz), hour = st.weekly_hour ?? 9;
  if (z.hour < hour) return false;
  if (kind === "weekly") return st.weekly_enabled !== false && z.weekday === (st.weekly_day ?? 6) && st.last_weekly !== z.iso;
  const lastRun = st.last_monthly ? periodFor("monthly", st.last_monthly).end : null;
  return st.monthly_enabled !== false && +z.iso.slice(8) <= 3 && lastRun !== periodFor("monthly", z.iso).end;
}

/** Executa uma tarefa e regista sempre o resultado em job_runs, mesmo quando falha. */
export async function runJob(db, userId, task, fn) {
  const started = new Date().toISOString();
  let result;
  try { result = await fn(); } catch (e) { result = { status: "failed", message: String(e.message ?? e).slice(0, 300) }; }
  await db.insert("job_runs", [{ user_id: userId, task, status: result.status, message: result.message, started_at: started, finished_at: new Date().toISOString() }]);
  console.log(`[${task}] ${result.status}: ${result.message}`);
  return result;
}

export async function main({ env = process.env, argv = process.argv, now = new Date(), fetchFn = fetch } = {}) {
  const forced = argv.find((a) => a.startsWith("--task="))?.slice(7) || "auto";
  for (const name of ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) if (!env[name]) throw new Error(`Falta o segredo ${name}`);
  const db = makeDb({ url: env.SUPABASE_URL.replace(/\/$/, ""), key: env.SUPABASE_SERVICE_ROLE_KEY, fetchFn });
  const ask = env.GEMINI_API_KEY ? makeGemini({ key: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || undefined, fetchFn }) : null;

  // Avisos: só se as chaves estiverem configuradas (o envio é opcional).
  const push = env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY ? makePushSender({ publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT || "mailto:fundamentos@example.com" }) : null;
  const email = env.RESEND_API_KEY ? makeEmailSender({ key: env.RESEND_API_KEY, from: env.EMAIL_FROM || undefined, fetchFn }) : null;
  const needAi = () => { if (!ask) throw new Error("Falta o segredo GEMINI_API_KEY"); return ask; };
  const tasks = {
    prices: (userId) => runPrices({ userId, db, fetchFn }),
    news: (userId) => runNews({ userId, db, ask: needAi(), secUa: env.SEC_USER_AGENT, fetchFn, now: now.getTime() }),
    weekly: (userId, tz) => runReport({ kind: "weekly", userId, db, ask: needAi(), tz, now: now.getTime() }),
    monthly: (userId, tz) => runReport({ kind: "monthly", userId, db, ask: needAi(), tz, now: now.getTime() }),
    analysis: (userId) => runAnalysis({ userId, db, ask: needAi(), secUa: env.SEC_USER_AGENT, fetchFn, now: now.getTime() }),
    notify: (userId) => runNotify({ userId, db, push, email, appUrl: env.APP_URL, now: now.getTime() }),
  };
  if (forced !== "auto" && !tasks[forced]) throw new Error(`Tarefa desconhecida: ${forced}`);

  const users = [...new Set((await db.select("companies")).map((c) => c.user_id))];
  const settings = new Map((await db.select("settings")).map((s) => [s.user_id, s]));
  let failures = 0;
  for (const userId of users) {
    const st = settings.get(userId), tz = st?.timezone || "Europe/Lisbon";
    const lastRun = async (task) => (await db.select("job_runs", `user_id=eq.${userId}&task=eq.${task}&order=started_at.desc&limit=1`))[0]?.started_at;
    const ranNow = new Set();
    const run = async (task) => { ranNow.add(task); if ((await runJob(db, userId, task, () => tasks[task](userId, tz))).status === "failed") failures++; };
    for (const task of Object.keys(tasks)) {
      if (forced !== "auto") { if (forced === task) await run(task); continue; }
      if (SCHEDULE[task]) { if (isDue(now, tz, SCHEDULE[task], await lastRun(task))) await run(task); continue; }
      // Análises: sempre que houver pedidos da app ou empresas ainda sem análise.
      if (task === "analysis") {
        if (!ask) continue;
        let due = true; // se a verificação falhar, corre na mesma para o erro ficar registado no estado de funcionamento
        try { due = (await pendingWork(db, userId)).length > 0; } catch { /* registado pela execução */ }
        if (due) await run(task);
        continue;
      }
      // Avisos: no fim de cada execução, se houver alguma coisa por avisar e um canal configurado.
      if (task === "notify") { if ((push || email) && (await hasPending(db, userId))) await run(task); continue; }
      if (!reportDue(task, now, tz, st)) continue;
      // Um relatório deve partir de notícias frescas: se a última recolha tem mais de 3 horas, recolhe primeiro.
      const news = await lastRun("news");
      if (ask && !ranNow.has("news") && (!news || now - new Date(news) > 3 * 3600e3)) await run("news");
      await run(task);
    }
  }
  return failures;
}

// Se uma tarefa falhar por completo, o processo termina com erro: o GitHub envia um email de aviso ao dono do repositório.
if (import.meta.url === `file://${process.argv[1]}`) {
  main().then((failures) => { if (failures) process.exitCode = 1; }).catch((e) => { console.error(e.message); process.exitCode = 1; });
}
