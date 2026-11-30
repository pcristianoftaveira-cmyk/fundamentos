// Dados de exemplo do modo de demonstração. A empresa é FICTÍCIA de propósito:
// a app nunca deve mostrar notícias inventadas sobre empresas reais.
export function demoSeed() {
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString();
  const d = (n) => day(n).slice(0, 10);
  const id = "demo-company";
  const src = [
    { n: 1, title: "Relatório e contas do 3.º trimestre (exemplo)", url: "https://example.com/relatorio-t3", date: d(20) },
    { n: 2, title: "Comunicado: nova fábrica em Aveiro (exemplo)", url: "https://example.com/comunicado", date: d(3) },
  ];
  return {
    companies: [{ id, name: "Exemplo Industrial, S.A.", ticker: "EXM", exchange: "Euronext Lisboa", country: "Portugal", sector: "Indústria", since: "2023-05-10", quote_symbol: "EXM.LS", ir_url: "https://example.com/investidores", price: { w: -1.8, m: 3.2, ytd: 11.4, asof: d(1) }, created_at: day(60) }],
    snapshots: [{ id: "demo-snap", company_id: id, state: "growing", summary: "Negócio a crescer, com margens estáveis e dívida controlada.", strengths: ["Carteira de encomendas em máximos"], concerns: ["Dependência de dois clientes"], watch: ["Arranque da nova fábrica"], origin: "analysis", created_at: day(20) }],
    analyses: [{
      id: "demo-analysis", company_id: id, created_at: day(20),
      content: {
        state: "growing", insufficient: false,
        sections: [
          { key: "A", title: "Estado geral", points: [{ text: "As receitas cresceram 9% no trimestre, com todas as divisões a contribuir.", kind: "fact", sources: [1] }, { text: "O crescimento parece sustentado pela carteira de encomendas e não por efeitos pontuais.", kind: "interpretation", sources: [1] }] },
          { key: "B", title: "Modelo de negócio", points: [{ text: "Vende componentes metálicos a fabricantes de equipamento; cerca de dois terços das vendas são exportação.", kind: "fact", sources: [1] }] },
          { key: "C", title: "Vantagens competitivas", points: [{ text: "Contratos plurianuais e certificações difíceis de obter protegem a posição nos clientes atuais.", kind: "interpretation", sources: [1] }] },
          { key: "D", title: "Gestão e estratégia", points: [{ text: "Anunciou uma nova fábrica em Aveiro para aumentar a capacidade em 30%.", kind: "fact", sources: [2] }] },
          { key: "E", title: "Saúde financeira e operacional", points: [{ text: "Margem operacional estável nos 14% e dívida líquida abaixo de 1,5 vezes o EBITDA.", kind: "fact", sources: [1] }] },
          { key: "F", title: "Riscos e oportunidades", points: [{ text: "Os dois maiores clientes representam 40% das vendas.", kind: "fact", sources: [1] }, { text: "A nova fábrica abre espaço para entrar no setor ferroviário.", kind: "interpretation", sources: [2] }] },
        ],
        conclusion: { summary: "Empresa em crescimento, bem financiada, com um risco claro de concentração de clientes.", positives: ["Crescimento em todas as divisões", "Dívida controlada"], concerns: ["Concentração em dois clientes"], watch: ["Custo e calendário da nova fábrica", "Renovação dos contratos principais"] },
        sources: src,
      },
    }],
    news: [
      { id: "demo-news-1", company_id: id, title: "Exemplo Industrial anuncia nova fábrica em Aveiro", url: "https://example.com/comunicado", source: "Comunicado da empresa (exemplo)", published_at: day(3), event_date: d(3), summary: "Investimento de 40 milhões de euros numa unidade que aumenta a capacidade em 30%.", why: "É a maior decisão de investimento da empresa em dez anos.", impact: "Mais capacidade a partir de 2028; mais dívida no curto prazo.", relevance: "high", kind: "fact", event_key: "nova-fabrica-aveiro", created_at: day(3) },
      { id: "demo-news-2", company_id: id, title: "Analistas admitem pressão nas margens com a subida do aço", url: "https://example.com/analise", source: "Jornal de exemplo", published_at: day(5), event_date: d(5), summary: "Uma casa de investimento estima um impacto de um ponto percentual na margem.", why: "O aço é o principal custo da empresa.", impact: "Possível descida ligeira da margem nos próximos trimestres.", relevance: "medium", kind: "analyst", event_key: "pressao-margens-aco", created_at: day(5) },
    ],
    reports: [{
      id: "demo-report", kind: "weekly", period_start: d(8), period_end: d(1), created_at: day(1),
      content: {
        summary: { text: "Semana marcada pelo anúncio da nova fábrica da Exemplo Industrial. Sem outros desenvolvimentos relevantes no portefólio.", highlights: [{ name: "Exemplo Industrial, S.A.", text: "Nova fábrica em Aveiro" }], trends: [], attention: ["Exemplo Industrial, S.A."] },
        companies: [{ company_id: id, name: "Exemplo Industrial, S.A.", status: "events", overview: "Anunciou a maior decisão de investimento da última década.", positives: ["Aumento de capacidade de 30%"], negatives: ["Mais dívida no curto prazo"], watch: ["Detalhes do financiamento"], changes: [], news_ids: ["demo-news-1", "demo-news-2"], price: { w: -1.8, m: 3.2, ytd: 11.4 } }],
      },
    }],
    requests: [], job_runs: [],
  };
}
