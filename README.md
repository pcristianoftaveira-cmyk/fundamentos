# Fundamentos

Aplicação pessoal para acompanhar, do ponto de vista fundamental, as empresas em que invisto.
Funciona como app no iPhone (PWA) e no computador. Não é uma ferramenta de trading e não dá recomendações de compra ou venda.

## Estado do projeto

| Fase | O quê | Estado |
|---|---|---|
| 1 | Base de dados, app (login, empresas, definições e todos os ecrãs) | **Feito** |
| 2 | Recolha automática de notícias e cotações, filtro com IA | **Feito**, por experimentar com os serviços reais |
| 3 | Relatórios semanal e mensal, memória por empresa | **Feito**, por experimentar com os serviços reais |
| 4 | Análise fundamental a pedido | **Feito**, por experimentar com os serviços reais |
| 5 | Notificações (push e email de reserva), manutenção automática | **Feito**, por experimentar com os serviços reais |

Hoje a app guarda empresas e definições, recebe notícias filtradas duas vezes por dia e as variações de cotação uma vez por dia, gera o relatório semanal no dia e hora das definições e o mensal no dia 1, e faz a análise fundamental de cada empresa: automaticamente quando a adicionas, quando pedes na app e, nas empresas americanas, quando entregam um relatório trimestral ou anual novo à SEC. Avisa-te no iPhone quando há um relatório novo ou uma notícia de relevância elevada, com email como reserva.

O plano completo está em `PLANO.md`.

## Estrutura

```
docs/                 a app (é esta pasta que o GitHub Pages publica)
  index.html          página única
  app.js              interface: ecrãs e ações
  store.js            dados: Supabase ou modo de demonstração
  demo.js             dados de exemplo (empresa fictícia)
  config.js           endereço e chave pública do Supabase
  sw.js               instalação, uso sem rede e notificações
  styles.css          aspeto (tema claro e escuro)
supabase/schema.sql   tabelas e regras de segurança
supabase/functions/dispatch   função opcional: a app arranca as tarefas de imediato
jobs/                 tarefas automáticas (Node 22, sem dependências)
  run.js              decide o que está na hora e regista cada execução
  news.js             recolhe notícias, filtra com a IA e valida por código
  prices.js           variações de cotação
  reports.js          relatórios semanal e mensal, e o retrato de cada empresa
  analysis.js         análise fundamental (secções A a F e conclusão)
  notify.js           avisos por push e email de reserva
  lib/                fontes (Google News, SEC, cotações), Gemini, base de dados
  test/               testes sem rede: `npm test`
.github/workflows/scheduler.yml   corre jobs/run.js de hora a hora
.github/workflows/keepalive.yml   commit mensal para o GitHub não desligar os agendamentos
docs/ferramentas/chaves.html      gera as chaves das notificações no teu browser
```

Não há passo de compilação: o que está em `docs/` é o que corre no browser.

## Experimentar sem configurar nada

```bash
cd docs
python3 -m http.server 8000
```

Abre http://localhost:8000. Com `config.js` vazio a app corre em **modo de demonstração**: os dados ficam só nesse browser e há uma empresa fictícia de exemplo.

## Pôr a funcionar a sério (tudo gratuito)

### 1. GitHub
1. Cria um repositório **público** em https://github.com/new (por exemplo `fundamentos`).
2. Envia esta pasta para lá (GitHub Desktop: *Add an Existing Repository* → *Publish repository*, sem marcar "Keep this code private").
3. No repositório: **Settings → Pages → Build and deployment**: *Source* = "Deploy from a branch", *Branch* = `main`, pasta `/docs`. Guarda.
4. Passado um minuto a app está em `https://O-TEU-UTILIZADOR.github.io/fundamentos/`.

O repositório é público, mas não contém dados teus: as empresas e os relatórios ficam no Supabase, atrás do teu login.

### 2. Supabase
1. Cria conta e um projeto em https://supabase.com (região europeia).
2. **SQL Editor** → cola o conteúdo de `supabase/schema.sql` → *Run*.
3. **Criar o teu utilizador:** *Authentication → Users → Add user → Create new user*. Escreve o teu email e uma palavra-passe forte, marca **Auto Confirm User** e carrega em *Create user*. A app entra com este email e esta palavra-passe; não há registo pela app nem emails enviados.
4. **Fechar o registo:** *Authentication → Sign In / Providers* (ou *Settings*) → desliga **Allow new users to sign up** e guarda. Assim ninguém mais consegue criar conta.
5. **Project Settings → API** (ou *Data API* / *API Keys*): copia o *Project URL* e a chave *anon public* para `docs/config.js` e envia a alteração para o GitHub.
6. Abre a app e entra com o email e a palavra-passe do passo 3.

Se te esqueceres da palavra-passe: *Authentication → Users*, clica no teu utilizador e define uma nova.

A chave *anon* pode ser pública: só permite o que as regras de segurança deixam, e essas só mostram a cada pessoa os seus próprios dados. **Nunca** ponhas a chave *service_role* no `config.js` nem em nenhum ficheiro do repositório.

### 3. Instalar no iPhone
1. Abre o endereço da app no **Safari**.
2. Botão **Partilhar** → **Adicionar ao ecrã principal**.
3. Abre a app pelo ícone novo e entra com o email e a palavra-passe.

As notificações só podem ser ativadas depois deste passo e de as fases 2 a 5 estarem feitas (Definições → Notificações).

### 4. Ligar as tarefas automáticas
1. **Chave do Gemini (gratuita):** em https://aistudio.google.com cria uma chave de API. Não associes faturação: assim nunca há custos.
2. **Chave de serviço do Supabase:** *Project Settings → API → service_role*. Dá acesso total à base de dados: guarda-a só no passo seguinte.
3. No repositório do GitHub: **Settings → Secrets and variables → Actions → New repository secret**. Cria:

| Nome | Valor |
|---|---|
| `SUPABASE_URL` | o *Project URL* do Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | a chave *service_role* |
| `GEMINI_API_KEY` | a chave do Gemini |
| `SEC_USER_AGENT` | `Fundamentos o-teu-email@exemplo.pt` (a SEC exige um contacto) |

   Os segredos do GitHub não são visíveis para ninguém, mesmo com o repositório público.
4. Separador **Actions** → *Tarefas automáticas* → **Run workflow** → escolhe `news` → *Run*. Passado um minuto, abre a app: as notícias aparecem nas empresas e o resultado em *Definições → Estado de funcionamento*. Repete com `prices`.
5. A partir daí corre sozinho: cotações às 7h, notícias às 8h e às 18h (hora de Lisboa), relatório semanal no dia e hora das Definições, relatório mensal no dia 1.
6. Para veres já um relatório sem esperar: **Run workflow** → `weekly`. Para as análises: `analysis`.

**Modelo do Gemini:** por omissão, a app tenta vários modelos atuais por ordem (lista `DEFAULT_MODELS` em `jobs/lib/gemini.js`) e fica com o primeiro que responder. Salta logo os que não existem ou não têm quota gratuita na tua conta, e espera um pouco quando um está sobrecarregado. Para escolher tu os modelos: em *Settings → Secrets and variables → Actions → Variables* cria `GEMINI_MODEL`, por exemplo `gemini-3.6-flash,gemini-3.5-flash-lite`. Os modelos com quota gratuita na tua conta aparecem em https://aistudio.google.com/rate-limit.

**Limites do nível gratuito do Gemini** (vistos em novembro de 2026, mudam com frequência; os teus estão em https://aistudio.google.com/rate-limit): cerca de 5 pedidos por minuto e 20 por dia por modelo. Para caber neles, as notícias são filtradas com 10 empresas por pedido e os relatórios agrupam 4 empresas por pedido; com 20 empresas, um dia normal gasta cerca de 4 pedidos e o dia do relatório semanal cerca de 10. Quando a quota de um modelo acaba, a app passa ao seguinte; quando não há quota em nenhum, as análises ficam em espera e são feitas na execução seguinte. A primeira ronda de análises de 20 empresas pode, por isso, levar um ou dois dias.

**Se uma tarefa falhar por completo**, o GitHub envia-te um email e a app mostra "Falhou" no estado de funcionamento.

### Como as notícias são filtradas
- Fontes: Google News (em inglês e na língua do país da empresa) e, para empresas americanas, os documentos entregues na SEC.
- A IA vê só o **título**, a fonte e a data de cada notícia, não o texto do artigo. O resumo é instruído a não ir além do título. Para o pormenor, abre a ligação.
- O código, e não a IA, garante que: o título, a ligação, a fonte e a data vêm da fonte recolhida; o mesmo acontecimento só aparece uma vez; notícias com mais de 7 dias e republicações de acontecimentos antigos ficam de fora; um documento oficial é sempre classificado como facto.

### 5. Opcional: análise em minutos em vez de até uma hora
Sem este passo, um pedido de análise feito na app é tratado na execução seguinte (no máximo uma hora). Com ele, a app arranca logo a tarefa e a análise fica pronta em poucos minutos.

1. **Token do GitHub:** no GitHub, *Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token*. Em *Repository access* escolhe só o repositório `fundamentos`; em *Permissions → Actions* escolhe **Read and write**. Escolhe a validade mais longa disponível e aponta a data, porque terás de o renovar.
2. **Função no Supabase:** *Edge Functions → Deploy a new function → Via Editor*. Nome: `dispatch`. Cola o conteúdo de `supabase/functions/dispatch/index.ts` e faz *Deploy*.
3. *Edge Functions → Secrets*: cria `GH_TOKEN` (o token) e `GH_REPO` (`o-teu-utilizador/fundamentos`).

O token fica guardado no Supabase e nunca chega ao browser nem ao repositório.

### 6. Notificações no iPhone
**Como funciona no iOS:** desde o iOS 16.4 o Safari aceita notificações de apps web, mas só depois de a app estar **no ecrã principal** e de as ativares **dentro dela**. Chegam como as de qualquer app, mesmo com a app fechada. Limitações: não há sons próprios nem ações nos avisos, e o iOS pode atrasá-los ou agrupá-los em modo de poupança de energia. Por isso existe o email de reserva.

1. **Gerar as chaves:** abre `https://O-TEU-UTILIZADOR.github.io/fundamentos/ferramentas/chaves.html` e carrega em *Gerar chaves*. As chaves são criadas no teu browser e não saem dele.
2. A **chave pública** vai para `docs/config.js` (`vapidPublicKey`); envia a alteração para o GitHub.
3. No GitHub, em *Secrets*, cria `VAPID_PUBLIC_KEY` (a pública), `VAPID_PRIVATE_KEY` (a privada) e `VAPID_SUBJECT` (`mailto:o-teu-email@exemplo.pt`). Em *Variables*, cria `APP_URL` com o endereço da app.
4. No iPhone, abre a app pelo ícone do ecrã principal → *Definições → Notificações neste dispositivo → Ativar* → aceita.
5. Para testar: *Actions → Run workflow → `notify`* (só envia se houver algo por avisar; um relatório gerado com `weekly` serve).

**Email de reserva (opcional, gratuito):** cria conta em https://resend.com com o mesmo email que puseres na app em *Definições → Email de reserva*, cria uma chave de API e guarda-a no segredo `RESEND_API_KEY`. Sem domínio próprio, o Resend só envia para o email da tua conta, o que chega para isto. O email só é usado quando o aviso não chega a nenhum dispositivo.

**O que é avisado:** relatório semanal ou mensal novo e notícias de relevância elevada publicadas nas últimas 48 horas (até 3 avisos separados; mais do que isso, um só com o total). Podes desligar cada tipo nas Definições. O resto fica para o relatório semanal.

**Se correste o `schema.sql` antes desta fase**, corre também `supabase/atualizar-fase5.sql` no SQL Editor.

### Manutenção automática
- O GitHub desliga os agendamentos de repositórios públicos sem atividade durante 60 dias. O workflow *Manter ativo* faz um commit mínimo no dia 1 de cada mês para isso não acontecer.
- O Supabase gratuito pausa projetos sem atividade durante uma semana. As tarefas de hora a hora consultam a base de dados, o que o mantém ativo.

### Como a análise fundamental é feita
- **Fontes:** nas empresas americanas, as partes relevantes do último relatório anual (10-K ou 20-F: negócio, riscos, discussão da gestão) e do último trimestral, tiradas da SEC. Nas europeias, o documento que indicares em *Editar dados → Página de relações com investidores*: de preferência o **PDF do último relatório anual**, que segue inteiro para a IA ler. Em todas, a introdução da Wikipédia (como contexto) e as notícias relevantes dos últimos 90 dias.
- **Sem documentos da empresa não há análise.** Só notícias e Wikipédia não chegam para uma análise fundamental: a app mostra o motivo e pede-te o PDF. Isto vai acontecer com as europeias até indicares um documento.
- **Cada facto tem de apontar para uma fonte** da lista. Factos sem fonte válida são descartados pelo código, e se não sobrar nenhum a análise é rejeitada. As ligações mostradas são as que o código recolheu.
- Cada ponto aparece marcado como *facto confirmado* ou *interpretação*. A secção de saúde financeira é interpretativa, com cinco números no máximo.
- **Quando é feita:** ao adicionares a empresa (uma vez), quando carregas em *Pedir análise* / *Atualizar análise*, e quando uma empresa americana entrega um 10-Q, 10-K ou 20-F novo. No máximo 4 por execução, para respeitar o limite gratuito do Gemini: com 20 empresas novas, a primeira ronda demora cerca de 5 horas.
- Uma análise com mais de 120 dias aparece marcada como possivelmente desatualizada.

### Como os relatórios são feitos
- Uma empresa **sem notícias no período não passa pela IA**: o relatório diz só que não foram identificados desenvolvimentos relevantes. Não há forma de "inventar para preencher".
- Para as outras, a IA recebe apenas as notícias já filtradas (com fonte) e o retrato anterior da empresa, e tem de indicar em que notícias se apoiou. Se não se apoiar em nenhuma da lista, a síntese é rejeitada e o relatório mostra só as notícias.
- Cada relatório guarda um **retrato** novo da empresa (estado, pontos fortes, preocupações, o que acompanhar). O relatório seguinte parte dele para dizer o que mudou. O mensal compara o retrato do início do mês com o mais recente e usa as sínteses semanais.
- A variação da cotação vai como contexto, com a instrução de não a tratar como sinal sobre o negócio.
- No dia do relatório, se a última recolha de notícias tiver mais de 3 horas, as notícias são recolhidas primeiro.

## O que foi testado

Em modo de demonstração, num browser automático (telemóvel e computador, tema claro e escuro): adicionar, editar e remover empresas, deteção de duplicados, preenchimento automático do símbolo, pedido de análise, relatórios e histórico, definições que persistem, instalação (manifest e service worker) e proteção contra HTML malicioso em nomes.

Tarefas automáticas (`npm test`, 37 testes com todos os serviços simulados): horários e fusos, leitura do feed de notícias e dos documentos da SEC, cálculo das variações, fonte de reserva das cotações, repetição quando o Gemini atinge o limite, validação das respostas da IA, o percurso completo de recolher, filtrar e gravar sem duplicar, e os relatórios: períodos, dia e hora certos, empresas sem notícias sem chamada à IA, rejeição de sínteses sem apoio, falha de uma empresa sem travar as outras, comparação mensal e não repetição; e a análise: extração das secções dos relatórios da SEC, PDF em anexo, rejeição de factos sem fonte, empresas sem documentos não tentadas repetidamente, e novo pedido automático quando sai um relatório na SEC; e os avisos: agrupamento, subscrições mortas removidas, email só quando o push falha, nada marcado como avisado se não chegou a lado nenhum, e as chaves da página `chaves.html` aceites pela biblioteca de envio (com cifragem real de uma mensagem).

**Não testado:** as chamadas reais ao Google News, à SEC, à Wikipédia, ao Yahoo Finance, ao Gemini e ao Resend, a função `dispatch` e a entrega de notificações num iPhone verdadeiro (este ambiente não lhes chega), por isso a primeira execução pode pedir ajustes. Também a ligação real ao Supabase (login, leitura e escrita com as regras de segurança) e a instalação num iPhone verdadeiro. O SQL não foi executado numa base de dados; se der erro ao correr, o erro indica a linha.
