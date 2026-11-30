// Cotações: variação semanal, mensal e desde o início do ano. Informação secundária na app.
import { priceChanges, priceHistory } from "./lib/sources.js";
import { sleep } from "./lib/util.js";

export async function runPrices({ userId, db, fetchFn = fetch, pause = sleep }) {
  const companies = (await db.select("companies", `user_id=eq.${userId}`)).filter((c) => c.quote_symbol);
  if (!companies.length) return { status: "ok", message: "Sem empresas com símbolo de cotação" };
  const failed = [];
  for (const c of companies) {
    try {
      const price = priceChanges(await priceHistory(c.quote_symbol, fetchFn));
      if (!price) throw new Error("sem dados");
      await db.update("companies", `id=eq.${c.id}`, { price });
    } catch (e) { failed.push(`${c.quote_symbol} (${e.message})`); }
    await pause(600);
  }
  const ok = companies.length - failed.length;
  return {
    status: !failed.length ? "ok" : ok ? "partial" : "failed",
    message: `${ok} de ${companies.length} atualizadas${failed.length ? ` · falharam: ${failed.slice(0, 4).join(", ")}` : ""}`.slice(0, 300),
  };
}
