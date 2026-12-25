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

A aba **Plano** organiza um ciclo de treino (o primeiro, "Lean Bulk — 16 semanas", é criado na primeira vez que o app abre): datas, treinos ABCD, dias da semana, 26 exercícios com carga inicial, meta, faixa de repetições, passo do equipamento e descanso. Tudo é editável.

- **Motor de progressão** (`progressao.js`): regras fixas, sem IA, baseadas no 1RM estimado (Epley: carga × (1 + reps ÷ 30)).
  - *Conversão*: série feita com outra carga vira repetições equivalentes na carga da meta. Mais pesada, só com 5 reps ou mais. Com séries além do previsto, contam as de maior 1RM.
  - *Sobe* quando todas as séries valem o máximo da faixa. A próxima carga é aquela em que o 1RM médio rende o mínimo da faixa, arredondada para o passo do equipamento e limitada a 20% (ou um passo). A meta começa no mínimo, ou nas reps previstas, se forem menos.
  - *Mantém* nos outros casos: +1 repetição por série sobre o que foi feito.
  - *Desce* um passo após 2 treinos seguidos com média abaixo da meta inicial da carga.
  - Séries faltando repetem a carga e a meta; 3 semanas sem o exercício voltam à meta inicial.
  - *Evolução*: 1RM médio contra o treino anterior; até 1% de diferença conta como "manteve".
- **Subiu de peso**: ao bater o topo da faixa, uma folha comemora, mostra a carga ideal e pede o próximo peso que a máquina tem; a meta de repetições é calculada para ele. A recomendação nunca altera o que foi registrado, e dá para ajustar.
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

### Servidor (já aplicado no projeto FastRep)

- `supabase/aviso-descanso.sql`: tabelas `push_inscricoes` e `push_agendados` (RLS: cada um só vê o que é seu), extensões `pg_cron` e `pg_net`, funções e agendamentos.
- `supabase/functions/descanso-push`: Edge Function publicada sem verificação de JWT (só age sobre avisos já separados pelo banco).
- Chaves VAPID: segredo `fastrep_vapid` no Vault (`{"publicKey": "...", "privateJwk": {...}}`). Trocar as chaves exige atualizar `VAPID_PUBLICA` em `push.js` e religar o aviso nos aparelhos.
