# Plano de construção

Decisões: tudo gratuito; IA Gemini (nível gratuito); cerca de 20 empresas, americanas e europeias; repositório público; um só utilizador; foco em análise fundamental qualitativa, sem recomendações de compra ou venda.

## Formatos de dados (a app já os lê assim)

**`analyses.content`**
```json
{ "state": "growing|stable|deteriorating|unknown", "insufficient": false,
  "sections": [ { "key": "A", "title": "Estado geral", "points": [ { "text": "…", "kind": "fact|interpretation", "sources": [1] } ] } ],
  "conclusion": { "summary": "…", "positives": [], "concerns": [], "watch": [] },
  "sources": [ { "n": 1, "title": "…", "url": "https://…", "date": "2026-11-01" } ] }
```
Secções: A Estado geral, B Modelo de negócio, C Vantagens competitivas, D Gestão e estratégia, E Saúde financeira e operacional (3 a 5 números no máximo), F Riscos e oportunidades. A conclusão é a secção G.

**`reports.content`**
```json
{ "summary": { "text": "…", "highlights": [ { "name": "Empresa", "text": "…" } ], "trends": [], "attention": ["Empresa"] },
  "companies": [ { "company_id": "…", "name": "…", "status": "events|none", "overview": "…",
                   "changes": [], "positives": [], "negatives": [], "watch": [], "news_ids": [], "price": { "w": 0, "m": 0, "ytd": 0 } } ] }
```
`status: "none"` mostra "Não foram identificados desenvolvimentos relevantes". `changes` usa-se sobretudo no relatório mensal.

**`news`**: `relevance` high/medium/low; `kind` fact/analyst/speculation; `event_key` igual para o mesmo acontecimento.
**`companies.price`**: `{ "w": -1.8, "m": 3.2, "ytd": 11.4, "asof": "2026-11-15" }` (percentagens).
**`job_runs`**: uma linha por execução, `task` news/prices/weekly/monthly/analysis, `status` ok/partial/failed.

## Fases que faltam

Tudo em `jobs/` (Node 22, sem compilação), corrido por `.github/workflows/scheduler.yml` de hora a hora e por `workflow_dispatch`.
Segredos do GitHub: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `SEC_USER_AGENT`.

**Fase 2: notícias e cotações — FEITA** (`jobs/news.js`, `jobs/prices.js`, `jobs/run.js`). Para acrescentar uma tarefa: função `runX({ userId, db, … })` que devolve `{ status, message }`, uma entrada em `tasks` e em `SCHEDULE` no `run.js`, e a opção no workflow.
- Notícias: Google News RSS por empresa (nome entre aspas; inglês e língua do país), últimos 7 dias. EUA: lista de documentos da SEC (`data.sec.gov/submissions/CIK…json`, com cabeçalho User-Agent).
- Cotações: endpoint de gráficos do Yahoo Finance com `quote_symbol`; Stooq como reserva. Grava em `companies.price`.
- Filtro: uma chamada ao Gemini com os títulos de todas as empresas, numerados. Devolve por item: relevância, tipo, resumo, porquê, impacto, data do acontecimento, chave do acontecimento.
- Corre às 8h e às 18h de Lisboa. Notifica só relevância elevada.

**Fase 3: relatórios — FEITA** (`jobs/reports.js`; agendamento em `reportDue` no `run.js`)
- Semanal no dia e hora de `settings` (comparar na zona `settings.timezone`; usar `last_weekly` para não repetir). Uma chamada por empresa com as notícias da semana e o último `snapshot`; depois uma chamada para o resumo do portefólio.
- Mensal no dia 1: usa os relatórios semanais e compara o `snapshot` atual com o do mês anterior.
- Cada relatório grava um `snapshot` novo por empresa.

**Fase 4: análise fundamental — FEITA** (`jobs/analysis.js`, `supabase/functions/dispatch`; pedido automático por relatório novo da SEC em `jobs/news.js`)
- Processa `requests` pendentes (e a primeira análise de cada empresa nova).
- Material: últimos documentos da SEC (EUA), página de `ir_url` (Europa), resumo da Wikipedia, notícias recentes. Opcional: pesquisa Google do Gemini.
- Função `dispatch` no Supabase para a app disparar o workflow de imediato; sem ela, o pedido é tratado na execução seguinte (até uma hora).

**Fase 5: notificações e manutenção — FEITA** (`jobs/notify.js`, `.github/workflows/keepalive.yml`, `docs/ferramentas/chaves.html`). Única dependência do projeto: `web-push` 3.6.7, só nas tarefas.
- Envio com a biblioteca `web-push` para as linhas de `push_subscriptions`; apagar subscrições que devolvam 404/410. Email de reserva opcional.
- Um commit mensal de sinal de vida (o GitHub desliga agendamentos em repositórios públicos sem atividade durante 60 dias).

## Regras de qualidade (verificadas por código, não só pedidas à IA)
1. A IA só recebe material recolhido e numerado. Cada facto devolve os números das fontes.
2. Itens sem fonte válida são rejeitados. As ligações mostradas vêm da lista recolhida, nunca do texto do modelo.
3. Distinguir facto, opinião de analistas e especulação.
4. Guardar data de publicação e data do acontecimento; descartar republicações de acontecimentos antigos.
5. Juntar notícias com a mesma chave de acontecimento.
6. Sem novidades, dizer que não houve. Nunca preencher espaço.
7. Chamadas ao Gemini em série, com espera entre elas e nova tentativa em erro 429. Uma falha numa empresa não pode travar as outras: registar `partial` em `job_runs`.
