// Cliente mínimo da API do Gemini. Pede sempre JSON com um esquema, para a resposta poder ser validada por código.
import { sleep } from "./util.js";

/**
 * @param model  nome do modelo. Vem de uma variável de ambiente porque os nomes e os limites gratuitos mudam.
 * @param wait   pausa entre tentativas (substituível nos testes)
 */
export function makeGemini({ key, model = "gemini-flash-latest", fetchFn = fetch, wait = sleep }) {
  /** `files`: documentos em anexo, ex.: [{ mimeType: "application/pdf", data: "<base64>" }] */
  return async function ask({ system, prompt, schema, temperature = 0.2, files = [] }) {
    const body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [...files.map((f) => ({ inlineData: { mimeType: f.mimeType, data: f.data } })), { text: prompt }] }],
      generationConfig: { temperature, responseMimeType: "application/json", responseSchema: schema },
    };
    let lastError;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt) await wait(20000 * attempt); // 429 = limite por minuto do nível gratuito: esperar resolve
      const res = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(body),
      });
      if (res.status === 429 || res.status >= 500) { lastError = new Error(`Gemini ${res.status}`); continue; }
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(`Gemini ${res.status}: ${JSON.stringify(data?.error?.message ?? "").slice(0, 200)}`);
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      try { return JSON.parse(text); } catch { lastError = new Error("Gemini devolveu uma resposta que não é JSON"); }
    }
    throw lastError;
  };
}
