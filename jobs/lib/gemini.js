// Cliente mínimo da API do Gemini. Pede sempre JSON com um esquema, para a resposta poder ser validada por código.
import { sleep } from "./util.js";

// Modelos tentados por ordem, quando a variável GEMINI_MODEL não está definida. Os nomes e as quotas gratuitas
// mudam com frequência: por isso há uma lista e não um só modelo. Para fixar outros: GEMINI_MODEL="modelo-a,modelo-b".
// Os dois primeiros tinham quota gratuita em novembro de 2026 (5 pedidos por minuto; o 3.8 Flash, 20 por dia).
export const DEFAULT_MODELS = ["gemini-3.8-flash", "gemini-4-hydrogen", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-flash-latest", "gemini-2.5-flash"];

const ATTEMPTS = 3; // por modelo, para erros passageiros (sobrecarga ou limite por minuto)

/**
 * @param model  nome de um modelo ou lista separada por vírgulas; vazio usa DEFAULT_MODELS
 * @param wait   pausa entre tentativas (substituível nos testes)
 */
export function makeGemini({ key, model, fetchFn = fetch, wait = sleep }) {
  const models = (model ? String(model).split(",") : DEFAULT_MODELS).map((m) => m.trim()).filter(Boolean);
  let preferred = 0; // o primeiro modelo que respondeu passa a ser o primeiro a tentar nas chamadas seguintes

  /** Uma chamada a um modelo. Devolve { ok, data } ou { skip } (passar ao modelo seguinte) ou lança erro definitivo. */
  async function call(name, body) {
    let last = "";
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      if (attempt) await wait(20000 * attempt);
      const res = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(name)}:generateContent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      const msg = String(data?.error?.message ?? "").slice(0, 400);
      // Modelo inexistente, sem quota gratuita ou com a quota do dia esgotada: não vale a pena insistir.
      if (res.status === 404 || (res.status === 429 && /limit:\s*0\b|per\s*day|perday/i.test(msg))) return { skip: `${name} ${res.status}` };
      if (res.status === 429 || res.status >= 500) { last = `${name} ${res.status}`; continue; }
      if (!res.ok) throw new Error(`Gemini ${res.status}: ${msg.slice(0, 160)}`);
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      try { return { ok: true, data: JSON.parse(text) }; } catch { last = `${name}: resposta que não é JSON`; }
    }
    return { skip: last };
  }

  /** `files`: documentos em anexo, ex.: [{ mimeType: "application/pdf", data: "<base64>" }] */
  return async function ask({ system, prompt, schema, temperature = 0.2, files = [] }) {
    const body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [...files.map((f) => ({ inlineData: { mimeType: f.mimeType, data: f.data } })), { text: prompt }] }],
      generationConfig: { temperature, responseMimeType: "application/json", responseSchema: schema },
    };
    const order = [...models.slice(preferred), ...models.slice(0, preferred)];
    const tried = [];
    for (const name of order) {
      const r = await call(name, body);
      if (r.ok) { preferred = models.indexOf(name); return r.data; }
      tried.push(r.skip);
    }
    // Código próprio: quem chama distingue "sem quota de momento" (tentar mais tarde) de um erro verdadeiro.
    throw Object.assign(new Error(`Gemini indisponível (${tried.join(", ")})`), { code: "GEMINI_UNAVAILABLE" });
  };
}
