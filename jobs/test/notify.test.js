// Testes dos avisos, sem rede.
import assert from "node:assert/strict";
import { createECDH, webcrypto } from "node:crypto";
import { test } from "node:test";
import webpush from "web-push";
import { makeDb } from "../lib/db.js";
import { buildMessages, hasPending, makeEmailSender, runNotify } from "../notify.js";
import { main } from "../run.js";

const U = "user-1";
const NOW = Date.parse("2026-11-17T09:00:00Z");
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const companies = [{ id: "c1", name: "Acme" }, { id: "c2", name: "Beta" }];
const news = (id, company_id, hoursAgo, relevance = "high") => ({ id, user_id: U, company_id, title: `Título ${id}`, relevance, published_at: new Date(NOW - hoursAgo * 3600e3).toISOString(), notified: false });
const report = { id: "r1", user_id: U, kind: "weekly", period_start: "2026-11-07", period_end: "2026-11-14", content: { summary: { text: "Semana calma." } }, notified: false, created_at: "2026-11-14T09:00:00Z" };

test("mensagens: relatórios, notícias recentes e agrupamento", () => {
  const m = buildMessages({ news: [news("n1", "c1", 2), news("n2", "c2", 80), news("n3", "c1", 1, "medium")], reports: [report], companies, settings: {}, now: NOW });
  assert.deepEqual(m, [
    { title: "Relatório semanal disponível", body: "7 nov a 14 nov. Semana calma.", url: "./#/relatorio/r1" },
    { title: "Acme", body: "Título n1", url: "./#/empresa/c1" },
  ]);
  const many = buildMessages({ news: [1, 2, 3, 4].map((i) => news(`n${i}`, i % 2 ? "c1" : "c2", 1)), reports: [], companies, settings: {}, now: NOW });
  assert.deepEqual(many, [{ title: "4 notícias importantes", body: "Acme, Beta", url: "./#/" }]);
  assert.deepEqual(buildMessages({ news: [news("n1", "c1", 1)], reports: [report], companies, settings: { notify_news: false, notify_reports: false }, now: NOW }), []);
});

function fakeDb(tables) {
  const fetchFn = async (url, opts = {}) => {
    const [table, qs = ""] = url.split("/rest/v1/")[1].split("?");
    const match = (r) => [...qs.matchAll(/(?:^|&)(\w+)=eq\.([^&]+)/g)].every(([, k, v]) => String(r[k]) === decodeURIComponent(v));
    if (opts.method === "POST") { tables[table].push(...JSON.parse(opts.body)); return json([], 201); }
    if (opts.method === "PATCH") { tables[table].filter(match).forEach((r) => Object.assign(r, JSON.parse(opts.body))); return new Response(null, { status: 204 }); }
    if (opts.method === "DELETE") { tables[table] = tables[table].filter((r) => !match(r)); return new Response(null, { status: 204 }); }
    const rows = (tables[table] ?? []).filter(match);
    return json(/limit=1(&|$)/.test(qs) ? rows.slice(0, 1) : rows);
  };
  return { db: makeDb({ url: "https://sb.example", key: "svc", fetchFn }), fetchFn };
}
const base = () => ({ news: [news("n1", "c1", 2), news("old", "c2", 100)], reports: [structuredClone(report)], companies: companies.map((c) => ({ ...c, user_id: U })), settings: [{ user_id: U, email: "eu@example.com" }],
  push_subscriptions: [{ id: "https://web.push.apple.com/abc", user_id: U, p256dh: "p", auth: "a" }, { id: "https://fcm.googleapis.com/gone", user_id: U, p256dh: "p", auth: "a" }] });

test("envia por push, remove subscrições mortas e marca tudo como avisado", async () => {
  const tables = base(), { db } = fakeDb(tables), sent = [];
  const push = async (sub, m) => { if (sub.id.includes("gone")) return "gone"; sent.push([sub.id, m.title]); return "ok"; };
  const res = await runNotify({ userId: U, db, push, email: async () => { throw new Error("não devia enviar email"); }, now: NOW });
  assert.deepEqual(sent, [["https://web.push.apple.com/abc", "Relatório semanal disponível"], ["https://web.push.apple.com/abc", "Acme"]]);
  assert.deepEqual(tables.push_subscriptions.map((s) => s.id), ["https://web.push.apple.com/abc"]);
  assert.ok(tables.news.every((n) => n.notified) && tables.reports[0].notified, "incluindo a notícia antiga, que não gerou aviso");
  assert.equal(res.status, "ok");
  assert.match(res.message, /2 avisos: 2 entregues em 1 dispositivo/);
  assert.equal(await hasPending(db, U), false);
});

test("se o push falhar, usa o email de reserva", async () => {
  const tables = base(), { db } = fakeDb(tables), mails = [];
  const res = await runNotify({ userId: U, db, push: async () => { throw new Error("push 403 BadJwtToken"); }, email: async (to, msgs) => mails.push([to, msgs.length]), now: NOW });
  assert.deepEqual(mails, [["eu@example.com", 2]]);
  assert.equal(res.status, "partial");
  assert.match(res.message, /enviado por email.*BadJwtToken/);
  assert.ok(tables.news.every((n) => n.notified));
});

test("se nada chegar, fica por marcar para tentar outra vez", async () => {
  const tables = base(), { db } = fakeDb(tables);
  const res = await runNotify({ userId: U, db, push: async () => { throw new Error("push 500"); }, email: null, now: NOW });
  assert.equal(res.status, "failed");
  assert.ok(tables.news.every((n) => !n.notified));
  tables.push_subscriptions = [];
  const res2 = await runNotify({ userId: U, db, push: null, email: null, now: NOW });
  assert.match(res2.message, /nenhum dispositivo nem email configurado/);
});

test("email pelo Resend", async () => {
  let body;
  const send = makeEmailSender({ key: "re_x", fetchFn: async (url, opts) => { assert.equal(url, "https://api.resend.com/emails"); assert.equal(opts.headers.Authorization, "Bearer re_x"); body = JSON.parse(opts.body); return json({ id: "1" }); } });
  await send("eu@example.com", [{ title: "Acme <b>", body: "Título", url: "./#/empresa/c1" }], "https://eu.github.io/fundamentos/");
  assert.equal(body.from, "Fundamentos <onboarding@resend.dev>");
  assert.equal(body.subject, "Acme <b>");
  assert.match(body.html, /href="https:\/\/eu\.github\.io\/fundamentos\/#\/empresa\/c1">Acme &lt;b&gt;/);
});

test("as chaves geradas pela página docs/ferramentas/chaves.html servem para a biblioteca de envio", async () => {
  // Mesmo método da página: WebCrypto, exportar em JWK.
  const b64url = (b) => Buffer.from(b).toString("base64url");
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const jwk = await webcrypto.subtle.exportKey("jwk", pair.privateKey);
  const publicKey = b64url(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]));
  // Subscrição de um browser fictício, para cifrar uma mensagem de verdade.
  const browser = createECDH("prime256v1"); browser.generateKeys();
  const subscription = { endpoint: "https://web.push.apple.com/teste", keys: { p256dh: b64url(browser.getPublicKey()), auth: b64url(webcrypto.getRandomValues(new Uint8Array(16))) } };
  const req = webpush.generateRequestDetails(subscription, JSON.stringify({ title: "t" }), { vapidDetails: { subject: "mailto:eu@example.com", publicKey, privateKey: jwk.d }, TTL: 60 });
  assert.equal(req.endpoint, subscription.endpoint);
  assert.match(req.headers.Authorization, /^vapid t=.+, k=/);
  assert.equal(req.headers["Content-Encoding"], "aes128gcm");
  assert.ok(req.body.length > 0);
});

test("agendador: só regista avisos quando há algo por avisar e um canal configurado", async () => {
  const tables = { ...base(), job_runs: [{ user_id: U, task: "news", status: "ok", started_at: "2099-01-01T00:00:00Z" }, { user_id: U, task: "prices", status: "ok", started_at: "2099-01-01T00:00:00Z" }], analyses: [{ company_id: "c1", user_id: U }, { company_id: "c2", user_id: U }], requests: [] };
  tables.companies = companies.map((c) => ({ ...c, user_id: U }));
  tables.push_subscriptions = [];
  const { fetchFn } = fakeDb(tables);
  const env = { SUPABASE_URL: "https://sb.example", SUPABASE_SERVICE_ROLE_KEY: "svc", GEMINI_API_KEY: "k" };
  await main({ env, argv: [], now: new Date("2026-11-17T12:07:00Z"), fetchFn });
  assert.equal(tables.job_runs.length, 2, "sem chaves de push nem de email, não tenta avisar");
  const mails = [];
  await main({ env: { ...env, RESEND_API_KEY: "re_x" }, argv: [], now: new Date("2026-11-17T12:07:00Z"), fetchFn: async (url, opts) => (url.includes("resend") ? (mails.push(url), json({ id: 1 })) : fetchFn(url, opts)) });
  assert.deepEqual(tables.job_runs.slice(2).map((j) => [j.task, j.status]), [["notify", "ok"]]);
  assert.equal(mails.length, 1);
  await main({ env: { ...env, RESEND_API_KEY: "re_x" }, argv: [], now: new Date("2026-11-17T13:07:00Z"), fetchFn });
  assert.equal(tables.job_runs.length, 3, "já está tudo avisado: não volta a correr");
});
