// Avisos: notícia de relevância elevada e relatório novo.
// Canal principal: notificações push (Web Push), que no iPhone funcionam com a app no ecrã principal (iOS 16.4+).
// Reserva: um email, se estiver configurado e o push não chegar a nenhum dispositivo.
import webpush from "web-push";

const FRESH_HOURS = 48;  // notícias mais antigas do que isto são marcadas como vistas, mas não geram aviso
const MAX_SINGLE = 3;    // até 3 notícias: um aviso cada; mais do que isso: um só aviso com o total

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
// Datas escritas à mão: o formato do Intl varia entre versões do Node (ex.: "7/11" em vez de "7 nov").
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const day = (iso) => `${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]}`;
const period = (r) => `${day(r.period_start)} a ${day(r.period_end)}`;

/** As mensagens a enviar. `url` é relativo à app (o service worker abre-o). */
export function buildMessages({ news, reports, companies, settings, now }) {
  const name = (id) => companies.find((c) => c.id === id)?.name ?? "";
  const out = [];
  if (settings.notify_reports !== false) {
    for (const r of reports) out.push({ title: `Relatório ${r.kind === "weekly" ? "semanal" : "mensal"} disponível`, body: `${period(r)}. ${String(r.content?.summary?.text ?? "").slice(0, 140)}`, url: `./#/relatorio/${r.id}` });
  }
  if (settings.notify_news !== false) {
    const fresh = news.filter((n) => n.relevance === "high" && now - new Date(n.published_at) <= FRESH_HOURS * 3600e3);
    if (fresh.length > MAX_SINGLE) out.push({ title: `${fresh.length} notícias importantes`, body: [...new Set(fresh.map((n) => name(n.company_id)))].join(", ").slice(0, 160), url: "./#/" });
    else for (const n of fresh) out.push({ title: name(n.company_id) || "Notícia importante", body: n.title.slice(0, 160), url: `./#/empresa/${n.company_id}` });
  }
  return out;
}

/** Envio real com a biblioteca web-push. Devolve "ok", "gone" (subscrição já não existe) ou lança erro. */
export function makePushSender({ publicKey, privateKey, subject }) {
  webpush.setVapidDetails(subject, publicKey, privateKey);
  return async (sub, message) => {
    try {
      await webpush.sendNotification({ endpoint: sub.id, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(message), { TTL: 24 * 3600, urgency: "normal" });
      return "ok";
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) return "gone";
      throw new Error(`push ${e.statusCode ?? ""} ${e.body ?? e.message}`.trim().slice(0, 160));
    }
  };
}

/** Email de reserva pelo Resend (gratuito). Sem domínio próprio, o Resend só envia para o email com que criaste a conta. */
export function makeEmailSender({ key, from = "Fundamentos <onboarding@resend.dev>", fetchFn = fetch }) {
  return async (to, messages, appUrl) => {
    const link = (m) => (appUrl ? `<a href="${esc(new URL(m.url, appUrl).href)}">${esc(m.title)}</a>` : esc(m.title));
    const res = await fetchFn("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to, subject: messages.length === 1 ? messages[0].title : `Fundamentos: ${messages.length} avisos`, html: `<div style="font-family:system-ui,sans-serif;max-width:520px">${messages.map((m) => `<p><strong>${link(m)}</strong><br>${esc(m.body)}</p>`).join("")}</div>` }),
    });
    if (!res.ok) throw new Error(`email ${res.status}`);
  };
}

/** Há alguma coisa por avisar? (Evita registar uma execução vazia em cada hora.) */
export async function hasPending(db, userId) {
  const [n, r] = await Promise.all([db.select("news", `user_id=eq.${userId}&notified=eq.false&limit=1`), db.select("reports", `user_id=eq.${userId}&notified=eq.false&limit=1`)]);
  return n.length > 0 || r.length > 0;
}

export async function runNotify({ userId, db, push, email, appUrl, now = Date.now() }) {
  const [news, reports, companies, subs, [settings = {}]] = await Promise.all([
    db.select("news", `user_id=eq.${userId}&notified=eq.false&order=published_at.desc&limit=500`),
    db.select("reports", `user_id=eq.${userId}&notified=eq.false&order=created_at.asc&limit=20`),
    db.select("companies", `user_id=eq.${userId}`),
    db.select("push_subscriptions", `user_id=eq.${userId}`),
    db.select("settings", `user_id=eq.${userId}&limit=1`),
  ]);
  if (!news.length && !reports.length) return { status: "ok", message: "Nada por avisar" };
  const messages = buildMessages({ news, reports, companies, settings, now });
  const problems = [];
  let delivered = 0, devicesOk = 0;

  if (messages.length && push) {
    for (const sub of subs) {
      let ok = 0;
      for (const m of messages) {
        try {
          const r = await push(sub, m);
          if (r === "gone") { await db.remove("push_subscriptions", `id=eq.${encodeURIComponent(sub.id)}`); break; }
          ok++;
        } catch (e) { problems.push(e.message); }
      }
      if (ok) { devicesOk++; delivered += ok; }
    }
  }
  let emailed = false;
  if (messages.length && !devicesOk && email && settings.email) {
    try { await email(settings.email, messages, appUrl); emailed = true; } catch (e) { problems.push(e.message); }
  }

  // Tudo o que foi visto fica marcado, mesmo que o tipo de aviso esteja desligado: ao ligá-lo não chega uma avalanche antiga.
  // Se houve mensagens e não chegaram a lado nenhum, fica por marcar para a próxima tentativa.
  const reached = !messages.length || devicesOk > 0 || emailed;
  if (reached) {
    if (news.length) await db.update("news", `user_id=eq.${userId}&notified=eq.false`, { notified: true });
    if (reports.length) await db.update("reports", `user_id=eq.${userId}&notified=eq.false`, { notified: true });
  }
  const noChannel = messages.length && !subs.length && !(email && settings.email);
  const status = !reached && !noChannel ? "failed" : problems.length ? "partial" : "ok";
  const what = !messages.length ? "Sem avisos a enviar (desligados ou antigos)"
    : noChannel ? "Há avisos, mas nenhum dispositivo nem email configurado"
    : `${messages.length} ${messages.length === 1 ? "aviso" : "avisos"}: ${delivered} entregues em ${devicesOk} ${devicesOk === 1 ? "dispositivo" : "dispositivos"}${emailed ? ", enviado por email" : ""}`;
  return { status, message: [what, ...problems.slice(0, 2)].join(" · ").slice(0, 300) };
}
