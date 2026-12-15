# FastRep — registro rápido de treino (PWA)

Arquivos: `index.html`, `style.css`, `app.js`, `manifest.json`, `sw.js`, `icons/`, `vendor/` (SDK do Supabase 2.45.4, embutido para funcionar offline), `fonts/` (Space Grotesk, licença OFL, embutida para funcionar offline).

## Rodar
Precisa ser servido por HTTP(S) (service worker não funciona abrindo o arquivo direto):

    python3 -m http.server 8080

No iPhone, publique em qualquer host HTTPS estático (GitHub Pages, Netlify, Vercel), abra no Safari → Compartilhar → "Adicionar à Tela de Início".

## Trocar localStorage pelo Supabase
Tudo que fala com o "servidor" está em duas funções no topo do `app.js`:
`salvarSerie(serie)` e `removerSerie(id)`. Troque o corpo delas pelos exemplos que estão nos comentários.
O resto (fila offline, status "Salvo / Sem conexão") continua igual: se a função lançar erro, a série fica na fila e é reenviada quando a conexão voltar.

Tabela sugerida:

```sql
create table series (
  id            uuid primary key,
  criado_em     timestamptz not null default now(),
  dia_treino    text not null check (dia_treino in ('A','B','C','D')),
  exercicio     text not null,
  numero_serie  integer not null,
  repeticoes    integer not null,
  carga_kg      numeric
);
```

Tabela `exercicios` (lista de cada treino e padrões, compartilhados entre aparelhos):

```sql
create table exercicios (
  nome          text primary key,
  dias          text[] not null default '{}',
  reps_padrao   integer,
  carga_padrao  numeric,
  criado_em     timestamptz not null default now()
);
```

## Foto, descanso e notas dos exercícios
A aba **Exercícios** guarda foto, pesos padrão, descanso entre séries e notas de cada exercício. Para isso ir também para o Supabase (e aparecer nos outros aparelhos), rode uma vez [`supabase/exercicios-extras.sql`](supabase/exercicios-extras.sql): ele só acrescenta as colunas `descanso_seg`, `nota` e `foto` à tabela `exercicios`. Sem elas, o app continua funcionando e guarda esses dados só no aparelho.

## Contas (login por email e senha)
Cada conta só vê os próprios treinos: as duas tabelas têm a coluna `user_id` (preenchida pelo banco com `auth.uid()`) e RLS liberando só as linhas do dono. O script de migração está em [`supabase/contas.sql`](supabase/contas.sql): ele adiciona a coluna, passa os dados antigos para uma conta, troca a chave de `exercicios` para `(user_id, nome)` e cria as regras de acesso.

No aparelho, os dados guardados são de uma conta só: entrar com outra conta, ou sair, limpa o que estava guardado.

Ao alterar arquivos, aumente `VERSAO` em `sw.js` para o app atualizar no celular.

## Plano de desenvolvimento e progressão de carga

A aba **Plano** organiza um ciclo de treino (o primeiro, "Lean Bulk — 16 semanas", é criado na primeira vez que o app abre): datas, treinos ABCD, dias da semana, 26 exercícios com carga inicial, meta, faixa de repetições, incremento e descanso. Tudo é editável.

- **Motor de progressão** (`progressao.js`): regras fixas, sem IA. Todas as séries no máximo da faixa → sobe a carga e volta ao mínimo; senão mantém a carga e soma até 2 repetições; queda forte → reduz; dor, execução ruim, cargas misturadas ou série incompleta → revisão. A recomendação nunca altera o que foi registrado, e o usuário pode aceitar ou ajustar.
- **Tela do exercício**: com plano, mostra a carga de hoje, a meta, a tabela Série · Última · Meta · Hoje, o aquecimento (que não conta para a progressão) e, ao terminar, a comparação com o treino anterior e a recomendação do próximo. Tocar numa série feita abre a correção; corrigir recalcula só a recomendação daquele dia.
- **Descanso**: segure o centro do anel para pausar ou continuar.
- **Relatório**: tabela final, evolução semanal, exportação em CSV e impressão/PDF.
- **Modo escuro**: segue o aparelho.

### Banco de dados

Rode **`supabase/progressao.sql`** no SQL Editor do Supabase (pode rodar de novo sem problema). Ele cria as tabelas `planos`, `plano_treinos`, `plano_exercicios`, `sessoes`, `exercicio_sessoes`, `recomendacoes` e `revisoes_meta` (com RLS: cada um só vê o que é seu) e acrescenta colunas opcionais em `series` (`sessao_id`, `plano_exercicio_id`, `tipo`, `carga_alvo`, `reps_alvo`, `rir`, `qualidade`, `nota`). Nenhum dado existente é apagado ou alterado.

Antes de rodar o SQL o app funciona igual: o plano fica no aparelho e sobe sozinho na primeira sincronização depois da migração.

### Testes

```bash
node --test tests/*.test.js
```

## Aviso de fim do descanso (notificação)

Com o aviso ligado, o celular recebe uma notificação no segundo em que o descanso acaba, mesmo com o app fechado ou a tela bloqueada. Pausar, ajustar ou pular o descanso atualiza ou cancela o aviso.

No iPhone (iOS 16.4 ou mais novo):

1. No Safari, abra o app → **Compartilhar** → **Adicionar à Tela de Início**.
2. Abra o FastRep pelo ícone da tela de início (não pelo Safari).
3. Toque no avatar → **Aviso do descanso** → **Permitir**.

Para desligar: o mesmo botão, ou Ajustes → Notificações → FastRep.

Como funciona: o app grava "avisar às HH:MM:SS" em `push_agendados`. A cada 5 s o Supabase Cron chama `fastrep_disparar_push()`, que entrega os avisos que vencem em seguida à Edge Function `descanso-push`. Ela espera até o segundo certo, confere se o descanso não mudou e envia o Web Push (VAPID e cifra aes128gcm feitos com WebCrypto, sem bibliotecas). A chave privada VAPID fica no Vault do Supabase (segredo `fastrep_vapid`); a pública está em `push.js`.

## Atalho Registrar série (iPhone)

Um atalho do app **Atalhos** registra a série sem abrir o FastRep: pergunta as repetições e a carga, já preenchidas com a meta de hoje, e grava no Supabase como se fosse no app (entra na progressão, no histórico e agenda o aviso do descanso). Pode ficar na tela de bloqueio (iOS 18), na Central de Controle, num widget, no botão de Ação ou ser chamado pela Siri.

**1. Gere o código** no app: avatar → **Atalho do iPhone**. Aparecem o código e dois botões para copiar o código e o endereço. O código só aparece nessa hora; tocar de novo gera outro (o anterior para de funcionar).

**2. Monte o atalho** no app Atalhos → **+** → nome **Registrar série**, com estas ações, nesta ordem:

1. **Obter Conteúdo do URL**: cole o endereço. Toque na seta (›) → **Cabeçalhos** → **Adicionar novo cabeçalho**: chave `x-fastrep-token`, valor = o código.
2. **Obter Valor do Dicionário**: Obter **Valor** de `reps` em **Conteúdo do URL**.
3. **Se** **Valor do Dicionário** **não tem nenhum valor**:
   - **Obter Valor do Dicionário**: `mensagem` em **Conteúdo do URL** → **Mostrar Notificação** com esse valor → **Parar Este Atalho**.
   - **Fim do Se**.
4. **Obter Valor do Dicionário**: `titulo` em **Conteúdo do URL**.
5. **Pedir Entrada**: tipo **Número**, pergunta = o `titulo` do passo 4, resposta padrão = o `reps` do passo 2. (Toque em cada variável para renomear: "Reps".)
6. **Obter Valor do Dicionário**: `carga` em **Conteúdo do URL**.
7. **Pedir Entrada**: tipo **Número**, pergunta `Carga (kg)`, resposta padrão = o `carga` do passo 6, **Permitir Decimais** ligado. (Exercício sem carga: deixe em branco.)
8. **Obter Conteúdo do URL**: o mesmo endereço, **Método POST**, o mesmo cabeçalho `x-fastrep-token`, **Corpo da Solicitação: JSON** com dois campos de **Texto**: `reps` = Entrada Fornecida do passo 5, `carga` = Entrada Fornecida do passo 7.
9. **Obter Valor do Dicionário**: `mensagem` em **Conteúdo do URL** → **Mostrar Notificação** com esse valor.

**3. Coloque onde quiser**:

- Tela de bloqueio (iOS 18): segure a tela bloqueada → **Personalizar** → **Tela Bloqueada** → toque num controle de baixo → **Atalho** → Registrar série.
- Central de Controle: puxe a Central → **+** → **Adicionar um Controle** → **Atalho**.
- Widget: tela de início → segure → **Editar** → **Adicionar Widget** → **Atalhos**.
- Siri: "E aí Siri, registrar série".

Como funciona: o app publica o treino em andamento (exercícios, metas e o atual) em `treino_contexto` ao começar o treino, abrir um exercício e registrar. A Edge Function `registrar-serie` reconhece a conta pelo hash do código (`atalho_tokens`), sugere a próxima série (passa sozinha para o próximo exercício do plano quando as séries terminam) e grava a série com a sessão e a meta do plano. Toque duplo não registra duas vezes. Quando o app abre, a sincronização traz as séries e, se o exercício completou as séries do plano, calcula a recomendação. Só funciona com um treino começado no app nas últimas 5 horas.

### Servidor (já aplicado no projeto FastRep)

- `supabase/push-e-atalho.sql`: tabelas `push_inscricoes`, `push_agendados`, `treino_contexto`, `atalho_tokens` (RLS: cada um só vê o que é seu), extensões `pg_cron` e `pg_net`, funções e agendamentos.
- `supabase/functions/descanso-push` e `supabase/functions/registrar-serie`: Edge Functions, publicadas sem verificação de JWT (a primeira só age sobre avisos já separados pelo banco; a segunda autentica pelo código do atalho).
- Chaves VAPID: segredo `fastrep_vapid` no Vault (`{"publicKey": "...", "privateJwk": {...}}`). Trocar as chaves exige atualizar `VAPID_PUBLICA` em `push.js` e religar o aviso nos aparelhos.
