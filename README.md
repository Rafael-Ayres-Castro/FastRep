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
