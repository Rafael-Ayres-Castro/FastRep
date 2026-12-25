# Estado do projeto e regra de progressão

Atualizado em 25/12/2026 · app `fastrep-v48` · motor `2.0.0`.
Ao mudar a regra, atualize este arquivo, os testes e `VERSAO_ALGORITMO` em `progressao.js`.

## Estado atual

PWA estático de registro de treino, publicado no GitHub Pages, com dados no aparelho e sincronização com o Supabase. O plano ativo por padrão é o "Lean Bulk — 16 semanas", com 4 treinos (A–D) e 26 exercícios.

| Arquivo | Papel |
|---|---|
| `progressao.js` | Motor: funções puras que decidem carga e repetições |
| `plano.js` | Plano, sessões, metas, conclusão do exercício e aviso de subida |
| `app.js` | Registro de séries, Histórico, Gráficos, conta e sincronização |
| `tests/progressao.test.js` | Testes do motor: `node --test tests/*.test.js` |
| `sw.js` | Cache offline; `VERSAO` sobe a cada mudança no app |
| `supabase/*.sql` | Estrutura do banco |

## Conceitos

- **1RM estimado (Epley):** `carga × (1 + reps ÷ 30)`. Serve para comparar séries com cargas diferentes; não é a carga máxima real. Perde precisão acima de umas 12 reps.
- **Faixa:** mínimo e máximo de reps do exercício (8–12, 10–15 ou 12–15).
- **Passo:** de quanto em quanto o equipamento sobe (campo `incremento` no banco). Se houver lista de cargas disponíveis, ela substitui o passo.
- **Meta inicial:** reps com que uma carga começa. Também é o piso dela.

## A regra

1. **Converter.** Série feita com outra carga vira reps equivalentes na carga da meta: `(1RM da série ÷ carga da meta − 1) × 30`. Série mais pesada só é convertida com 5 reps ou mais; com menos, vale as reps feitas.
2. **Escolher as séries.** Aquecimento não conta. Com mais séries que o previsto, contam as de maior 1RM (3 de 4, por exemplo).
3. **Subir** quando *todas* as séries que contam valem o máximo da faixa. Uma série forte não compensa uma fraca.
4. **Próxima carga:** `1RM médio ÷ (1 + mínimo da faixa ÷ 30)`, arredondado para a carga existente mais próxima, sempre acima da atual. Limite de 20% por subida, ou um passo, se for maior.
5. **Meta inicial na carga nova:** o mínimo da faixa, ou as reps que o 1RM prevê, se forem menos.
6. **Manter** se não subiu: mesma carga e +1 rep por série sobre o que foi feito, até o máximo.
7. **Descer** um passo só após 2 treinos completos seguidos com média abaixo do piso. A meta é a prevista pelo 1RM.
8. **Evolução:** 1RM médio contra o treino anterior. Mais de 1% acima: evoluiu. Até 1%: manteve. Mais de 1% abaixo: caiu. Se a carga subiu e o 1RM ainda não passou: "Carga nova".

### Casos especiais

| Caso | O que acontece |
|---|---|
| Séries faltando | Repete a carga e a meta; não conta como treino ruim |
| 3 semanas ou mais sem o exercício | Mesma carga, volta à meta inicial |
| Próxima carga renderia menos de 5 reps | Fica na atual |
| Todas as séries com carga maior que a meta, e com sobra | Essa carga vira a base do cálculo |
| Ajuste feito pelo usuário | Vale mais que a sugestão |
| RIR | Só anotação, não entra na conta |
| Recomendação gravada pela regra antiga | Recalculada na hora de mostrar a meta, sem alterar o banco |

## Aviso "Subiu de peso!"

Abre quando o exercício atinge a condição de subir. Mostra a carga ideal, pede o próximo peso que a máquina tem e recalcula a meta enquanto se digita. Bloqueia peso igual ou menor que o atual e peso que renderia menos de 5 reps. "Agora não" mantém a sugestão; "Informar peso", no cartão do exercício concluído, reabre.

## Exemplos

| Meta | Feito | Próximo |
|---|---|---|
| 42,5 (8–12) | 12/12/12 | 47,5 · 7/7/7 |
| 42,5 (8–12) | 10/9/8 | 42,5 · 11/10/9 |
| 45 (8–12) | 45×12, 45×12, 50×9 | 50 · 8/8/8 |
| 45 (8–12) | 45×12, 45×12, 50×7 | 45 · 12/12/12 |
| 57,5 (10–15) | 15/15/15 | 65 · 9/9/9 |
| 8 (12–15) | 15/15/15 | 9 · 10/10/10 |
| 47,5 (8–12) | 8/7/6 e, no treino seguinte, 8/7/7 | 45 · 9/9/9 |

**Por que o supino sobe mais quilos que a elevação lateral:** a subida é uma porcentagem, definida pela faixa: 10,5% em 8–12, 12,5% em 10–15 e 7,1% em 12–15, antes do arredondamento. Em 42,5 kg isso dá 4,5 kg; em 8 kg, 0,6 kg.

## Decisões tomadas

- Saíram as avaliações de execução, esforço, cansaço e dor. As colunas continuam no banco, sem uso.
- Volume não decide carga: favorece peso leve e cai quando a carga sobe. Continua no Histórico e nos Gráficos.
- Salto fixo de 5 kg para todos foi descartado: em 8 kg seria um aumento de 63%.
- Exigir o máximo da faixa em todas as séries foi preferido a subir assim que o 1RM permitisse.

## Limites conhecidos

- **Ritmo contra as metas:** cumprindo exatamente cada meta, uma vez por semana e com os passos cadastrados, 5 dos 26 exercícios chegam à carga meta em 16 semanas. O supino chega a 52,5 kg (meta 57,5).
- **Passos estimados:** a maioria ainda está "a confirmar" no plano, e o arredondamento depende deles.
- **Travar sem cair:** a regra não muda a carga; só o alerta de estagnação avisa.
- **Percentual do Histórico e dos Gráficos:** é de volume e pode cair quando a carga sobe.
