// Utilitários sem dependências, partilhados pelas tarefas.
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const parts = (date, tz) => {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short" });
  const p = {};
  for (const x of f.formatToParts(date)) p[x.type] = x.value;
  return p;
};

/** A data e hora locais num fuso horário: { iso: "AAAA-MM-DD", hour, weekday (0 = domingo) }. */
export function zoned(date, tz) {
  const p = parts(date, tz);
  return { iso: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday) };
}

/** O instante real de "dia AAAA-MM-DD às HH:00" num fuso horário (trata a mudança de hora). */
export function zonedInstant(iso, hour, tz) {
  const wall = Date.parse(`${iso}T${String(hour).padStart(2, "0")}:00:00Z`);
  const offset = (at) => { const p = parts(new Date(at), tz); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at; };
  return new Date(wall - offset(wall - offset(wall)));
}

/**
 * Uma tarefa com horas marcadas (ex.: 8h e 18h) deve correr agora?
 * Sim, se já passou a hora marcada mais recente de hoje e ainda não correu desde então.
 * Assim, um atraso do agendador não faz perder a execução.
 */
export function isDue(now, tz, hours, lastRunAt) {
  const z = zoned(now, tz);
  const passed = hours.filter((h) => h <= z.hour);
  if (!passed.length) return false;
  const slot = zonedInstant(z.iso, Math.max(...passed), tz);
  return !lastRunAt || new Date(lastRunAt) < slot;
}

export const slug = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

const SUFFIX = /[,\s]+(s\.?\s?a\.?|sgps|se|n\.?v\.?|ag|plc|inc\.?|corp\.?|corporation|ltd\.?|limited|co\.?|company|asa|ab|oyj|s\.?p\.?a\.?|a\/s|kgaa|gmbh|holdings?)$/i;
/** "EDP Renováveis, S.A." → "EDP Renováveis". Usado para pesquisar notícias pelo nome corrente. */
export function cleanName(name) {
  let n = String(name ?? "").trim();
  for (let i = 0; i < 3 && SUFFIX.test(n); i++) n = n.replace(SUFFIX, "").trim();
  return n;
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export const decodeEntities = (s) => String(s ?? "")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, n) => ENTITIES[n]);

export const dayIso = (d) => new Date(d).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
