// Camada de dados. A app fala só com este ficheiro, por isso funciona igual
// com o Supabase (real) ou em modo de demonstração (localStorage).
import { CONFIG } from "./config.js";
import { demoSeed } from "./demo.js";

export const demo = !CONFIG.supabaseUrl || !CONFIG.supabaseAnonKey;
let sb = null;

const KEY = "fundamentos.";
const read = (t) => { try { return JSON.parse(localStorage.getItem(KEY + t)) ?? null; } catch { return null; } };
const write = (t, v) => { try { localStorage.setItem(KEY + t, JSON.stringify(v)); } catch { /* armazenamento indisponível */ } };
const fail = (error) => { if (error) throw new Error(error.message || "Erro de ligação"); };

export const store = {
  async init() {
    if (demo) {
      if (!read("seeded")) { for (const [t, rows] of Object.entries(demoSeed())) write(t, rows); write("seeded", true); }
      return;
    }
    const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/+esm");
    sb = createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey);
  },

  // ── sessão ──
  async user() {
    if (demo) return { id: "demo", email: "demonstração" };
    const { data } = await sb.auth.getSession();
    return data.session?.user ?? null;
  },
  onAuth(cb) { if (!demo) sb.auth.onAuthStateChange((event) => { if (event === "SIGNED_IN" || event === "SIGNED_OUT") cb(); }); },
  // Entrada com email e palavra-passe. O utilizador é criado à mão no painel do Supabase (ver README):
  // não há registo pela app nem envio de emails, e a sessão fica dentro da app do ecrã principal.
  async signIn(email, password) { fail((await sb.auth.signInWithPassword({ email, password })).error); },
  async signOut() { if (!demo) await sb.auth.signOut(); },

  // ── tabelas ──
  async list(table, { order = "created_at", asc = false, limit = 200 } = {}) {
    if (demo) {
      const rows = read(table) ?? [];
      return [...rows].sort((a, b) => String(a[order] ?? "").localeCompare(String(b[order] ?? "")) * (asc ? 1 : -1)).slice(0, limit);
    }
    const { data, error } = await sb.from(table).select("*").order(order, { ascending: asc }).limit(limit);
    fail(error);
    return data;
  },
  async save(table, row) {
    if (demo) {
      const rows = read(table) ?? [];
      const full = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...row };
      const i = rows.findIndex((r) => r.id === full.id);
      if (i >= 0) rows[i] = { ...rows[i], ...full }; else rows.push(full);
      write(table, rows);
      return i >= 0 ? rows[i] : full;
    }
    const { data, error } = await sb.from(table).upsert(row).select().single();
    fail(error);
    return data;
  },
  async remove(table, id) {
    if (demo) {
      write(table, (read(table) ?? []).filter((r) => r.id !== id));
      // imita o "on delete cascade" da base de dados
      if (table === "companies") for (const t of ["snapshots", "analyses", "news", "requests"]) write(t, (read(t) ?? []).filter((r) => r.company_id !== id));
      return;
    }
    fail((await sb.from(table).delete().eq("id", id)).error);
  },

  // ── definições (uma linha por utilizador) ──
  async settings() {
    const defaults = { weekly_enabled: true, weekly_day: 6, weekly_hour: 9, monthly_enabled: true, timezone: "Europe/Lisbon", notify_news: true, notify_reports: true, email: "" };
    if (demo) return { ...defaults, ...(read("settings") ?? {}) };
    const { data, error } = await sb.from("settings").select("*").maybeSingle();
    fail(error);
    return { ...defaults, ...(data ?? {}) };
  },
  async saveSettings(changes) {
    if (demo) { write("settings", { ...(read("settings") ?? {}), ...changes }); return; }
    const user = await this.user();
    fail((await sb.from("settings").upsert({ user_id: user.id, ...changes, updated_at: new Date().toISOString() })).error);
  },

  /** Pede ao Supabase para arrancar já as tarefas (função opcional "dispatch"). Sem ela, o pedido é tratado na hora seguinte. */
  async dispatch() { if (!demo) { try { await sb.functions.invoke("dispatch"); } catch { /* opcional */ } } },

  clearDemo() { for (const t of ["companies", "snapshots", "analyses", "news", "reports", "requests", "job_runs"]) write(t, []); },
};
