/* Testes do motor de progressão. Rodar na pasta do app:  node --test tests/ */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../progressao.js');

const base = { carga: 42.5, min: 8, max: 12, incremento: 2.5, progressaoReps: 2 };
const calc = (reps, extra = {}) => P.calcularProgressao({ ...base, reps, ...extra });

test('tabela obrigatória: 42,5 kg, +2,5 kg, faixa 8–12, +2 reps', async (t) => {
  const casos = [
    [[12, 12, 12], {}, 'INCREASE_WEIGHT', 45, [8, 8, 8]],
    [[12, 9, 7], {}, 'MAINTAIN_WEIGHT', 42.5, [12, 9, 9]],
    [[12, 10, 11], {}, 'MAINTAIN_WEIGHT', 42.5, [12, 11, 12]],
    [[12, 11, 12], {}, 'MAINTAIN_WEIGHT', 42.5, [12, 12, 12]],
    [[10, 10, 10], {}, 'MAINTAIN_WEIGHT', 42.5, [10, 10, 12]],
    [[8, 8, 8], {}, 'MAINTAIN_WEIGHT', 42.5, [8, 8, 10]],
    [[8, 7, 6], {}, 'DECREASE_WEIGHT', 40, [8, 8, 8]],
    [[6, 5, 4], {}, 'DECREASE_WEIGHT', 40, [8, 8, 8]],
    [[12, 12, 12], { tecnica: false }, 'REVIEW_TECHNIQUE', 42.5, null],
    [[8, 7, 6], { fadiga: true }, 'REVIEW_RECOVERY', 42.5, null],
  ];
  for (const [reps, extra, acao, carga, prox] of casos) {
    await t.test(`${reps.join('/')} ${JSON.stringify(extra)}`, () => {
      const r = calc(reps, extra);
      assert.equal(r.acao, acao);
      assert.equal(r.cargaProxima, carga);
      assert.deepEqual(r.repsProximas, prox);
      assert.equal(r.requerRevisao, acao.startsWith('REVIEW'));
    });
  }
});

test('12/9/7 e 10/9/7 mantêm; limites de queda da faixa 8–12', () => {
  assert.equal(calc([10, 9, 7]).acao, 'MAINTAIN_WEIGHT');
  // 21 reps = 3×8 − 3: reduz
  assert.equal(calc([8, 7, 6]).acao, 'DECREASE_WEIGHT');
  // 22 reps e só uma abaixo do mínimo: mantém
  assert.equal(calc([8, 8, 6]).acao, 'MAINTAIN_WEIGHT');
});

test('quando falta uma repetição para fechar o máximo, soma só uma', () => {
  const r = calc([12, 11, 12]);
  assert.deepEqual(r.repsProximas, [12, 12, 12]);
  assert.match(r.motivo, /mais uma/);
});

test('meta nunca passa do máximo, mesmo com reps acima da faixa', () => {
  const r = calc([14, 9, 7]);
  assert.deepEqual(r.repsProximas, [12, 9, 9]);
});

test('faixa 10–15', () => {
  const o = { min: 10, max: 15 };
  assert.deepEqual(calc([15, 15, 15], o).repsProximas, [10, 10, 10]);
  assert.equal(calc([15, 15, 15], o).cargaProxima, 45);
  assert.deepEqual(calc([15, 13, 12], o).repsProximas, [15, 13, 14]);
  assert.deepEqual(calc([15, 15, 14], o).repsProximas, [15, 15, 15]);
  // 27 = 3×10 − 3 reduz; 9/9/9 tem 3 abaixo do mínimo
  assert.equal(calc([10, 9, 8], o).acao, 'DECREASE_WEIGHT');
  assert.equal(calc([11, 10, 9], o).acao, 'MAINTAIN_WEIGHT');
});

test('faixa 12–15', () => {
  const o = { min: 12, max: 15 };
  assert.deepEqual(calc([12, 12, 12], o).repsProximas, [12, 12, 14]);
  assert.deepEqual(calc([15, 15, 15], o).repsProximas, [12, 12, 12]);
  assert.equal(calc([11, 11, 12], o).acao, 'DECREASE_WEIGHT');
});

test('incrementos decimais sem erro de ponto flutuante', () => {
  assert.equal(P.calcularProgressao({ carga: 21.25, reps: [15, 15, 15], min: 10, max: 15, incremento: 1.25 }).cargaProxima, 22.5);
  assert.equal(P.calcularProgressao({ carga: 3.5, reps: [15, 15, 15], min: 12, max: 15, incremento: 0.5 }).cargaProxima, 4);
  assert.equal(P.calcularProgressao({ carga: 0.1, reps: [12, 12, 12], incremento: 0.2 }).cargaProxima, 0.3);
  assert.equal(P.calcularProgressao({ carga: 13.5, reps: [6, 5, 4], incremento: 1.25 }).cargaProxima, 12.25);
});

test('lista de cargas do equipamento: próxima válida e limites', () => {
  const lista = [37.5, 40, 42.5, 45, 47.5];
  assert.equal(calc([12, 12, 12], { cargasDisponiveis: lista }).cargaProxima, 45);
  assert.equal(calc([12, 12, 12], { cargasDisponiveis: [40, 42.5, 50] }).cargaProxima, 50);
  const topo = calc([12, 12, 12], { carga: 47.5, cargasDisponiveis: lista });
  assert.equal(topo.acao, 'EQUIPMENT_LIMIT');
  assert.equal(topo.cargaProxima, 47.5);
  assert.deepEqual(topo.repsProximas, [12, 12, 12]);
  assert.ok(topo.requerRevisao);
  const fundo = calc([6, 5, 4], { carga: 37.5, cargasDisponiveis: lista });
  assert.equal(fundo.acao, 'REVIEW_LOAD');
  assert.equal(fundo.cargaProxima, 37.5);
  // sem lista, não reduz abaixo de zero
  assert.equal(P.calcularProgressao({ carga: 2.5, reps: [4, 4, 4], incremento: 2.5 }).acao, 'REVIEW_LOAD');
});

test('dor: parar e avaliar, sem carga sugerida', () => {
  const r = calc([12, 12, 12], { dor: true });
  assert.equal(r.acao, 'STOP_AND_REVIEW');
  assert.equal(r.cargaProxima, null);
  assert.equal(r.repsProximas, null);
  assert.ok(r.requerRevisao);
});

test('esforço insuficiente e cargas mistas pedem revisão', () => {
  assert.equal(calc([12, 12, 12], { esforco: false }).acao, 'REVIEW_EFFORT');
  const m = calc([12, 12, 12], { cargasMistas: true });
  assert.equal(m.acao, 'REVIEW_MIXED_WEIGHTS');
  assert.equal(m.cargaProxima, 42.5);
});

test('registros inválidos são recusados', () => {
  assert.throws(() => calc([12, 12]), /inválidos/);
  assert.throws(() => calc([12, -1, 12]), /inválidos/);
  assert.throws(() => calc([12, 10.5, 12]), /inválidos/);
  assert.throws(() => calc([12, 12, 12], { carga: 0 }), /inválidos/);
  assert.throws(() => calc([12, 12, 12], { incremento: 0 }), /inválidos/);
  assert.throws(() => calc([12, 12, 12], { min: 13 }), /inválidos/);
  assert.throws(() => calc([12, 12, 12], { progressaoReps: 0 }), /inválidos/);
});

test('o algoritmo não altera o resultado registrado', () => {
  const reps = [12, 9, 7];
  const r = calc(reps);
  assert.deepEqual(reps, [12, 9, 7]);
  assert.notEqual(r.repsAtuais, reps);
});

/* ---------- avaliarExercicio: o que vem da tela ---------- */

const cfg = { min: 8, max: 12, series: 3, incremento: 2.5, progressaoReps: 2, cargaReferencia: 42.5 };
const s = (reps, carga = 42.5, tipo = 'trabalho') => ({ reps, carga, tipo });

test('aquecimento não conta como série de trabalho', () => {
  const r = P.avaliarExercicio([s(15, 20, 'aquecimento'), s(12), s(12), s(12)], cfg);
  assert.equal(r.acao, 'INCREASE_WEIGHT');
  assert.equal(r.cargaProxima, 45);
});

test('séries incompletas: mantém carga e meta, pede revisão', () => {
  const r = P.avaliarExercicio([s(12), s(11)], cfg);
  assert.equal(r.acao, 'REVIEW_INCOMPLETE');
  assert.equal(r.cargaProxima, 42.5);
  assert.equal(r.repsProximas, null);
  assert.ok(r.requerRevisao);
});

test('cargas diferentes entre séries: revisão e referência mantida', () => {
  const r = P.avaliarExercicio([s(12, 42.5), s(12, 45), s(10, 45)], cfg);
  assert.equal(r.acao, 'REVIEW_MIXED_WEIGHTS');
  assert.equal(r.cargaProxima, 42.5);
});

test('séries a mais além do planejado: avalia as primeiras', () => {
  const r = P.avaliarExercicio([s(12), s(12), s(12), s(6)], cfg);
  assert.equal(r.acao, 'INCREASE_WEIGHT');
});

test('sem séries de trabalho não há recomendação', () => {
  assert.equal(P.avaliarExercicio([], cfg), null);
  assert.equal(P.avaliarExercicio([s(10, 20, 'aquecimento')], cfg), null);
});

test('dor vinda da tela', () => {
  assert.equal(P.avaliarExercicio([s(12), s(12)], cfg, { dor: true }).acao, 'STOP_AND_REVIEW');
});

/* ---------- alvo do próximo treino ---------- */

const pe = { cargaInicial: 42.5, min: 8, max: 12, series: 3 };

test('primeiro treino do plano / histórico vazio: carga inicial e mínimo da faixa', () => {
  assert.deepEqual(P.alvoDaSessao(pe, null), { carga: 42.5, reps: [8, 8, 8], origem: 'inicial', aviso: null });
});

test('o próximo treino usa a recomendação anterior', () => {
  const rec = calc([12, 9, 7]);
  const a = P.alvoDaSessao(pe, rec);
  assert.equal(a.carga, 42.5);
  assert.deepEqual(a.reps, [12, 9, 9]);
  const sobe = P.alvoDaSessao(pe, calc([12, 12, 12]));
  assert.equal(sobe.carga, 45);
  assert.deepEqual(sobe.reps, [8, 8, 8]);
});

test('ajuste manual do usuário prevalece', () => {
  const rec = { ...calc([12, 12, 12]), cargaEscolhida: 42.5, repsEscolhidas: [12, 12, 12] };
  const a = P.alvoDaSessao(pe, rec);
  assert.equal(a.carga, 42.5);
  assert.equal(a.origem, 'ajustada');
});

test('revisão pendente repete a referência dentro da faixa', () => {
  const a = P.alvoDaSessao(pe, calc([12, 12, 12], { tecnica: false }));
  assert.equal(a.carga, 42.5);
  assert.deepEqual(a.reps, [12, 12, 12]);
  assert.ok(a.aviso);
  const dor = P.alvoDaSessao(pe, calc([12, 12, 12], { dor: true }));
  assert.equal(dor.origem, 'revisar');
  assert.match(dor.aviso, /dor/i);
});

test('exercícios alternativos têm histórico independente (alvo vem só da própria recomendação)', () => {
  const normal = { cargaInicial: 60, min: 8, max: 12, series: 3 };
  const inclinado = { cargaInicial: 80, min: 8, max: 12, series: 3 };
  const recNormal = P.calcularProgressao({ carga: 60, reps: [12, 12, 12], incremento: 5 });
  assert.equal(P.alvoDaSessao(normal, recNormal).carga, 65);
  assert.equal(P.alvoDaSessao(inclinado, null).carga, 80);
});

/* ---------- análise histórica ---------- */

const ses = (carga, reps, valida = true) => ({ carga, reps, valida });

test('estabilidade por uma ou duas sessões não gera alerta', () => {
  assert.equal(P.analisarHistorico([ses(40, [10, 10, 10]), ses(40, [10, 10, 10])]).status, 'estavel');
  assert.equal(P.analisarHistorico([ses(40, [10, 10, 10]), ses(40, [10, 10, 10]), ses(40, [10, 10, 10])]).status, 'estavel');
});

test('estagnação: 3 intervalos sem progresso (4 sessões) com a mesma carga', () => {
  const h = [ses(40, [10, 10, 10]), ses(40, [10, 10, 10]), ses(40, [10, 10, 9]), ses(40, [10, 10, 9])];
  assert.equal(P.analisarHistorico(h).status, 'estagnado');
});

test('regressão: duas quedas seguidas comparáveis', () => {
  const h = [ses(40, [12, 11, 10]), ses(40, [11, 10, 10]), ses(40, [10, 10, 9])];
  assert.equal(P.analisarHistorico(h).status, 'regressao');
});

test('queda de reps depois de subir a carga não é regressão', () => {
  const h = [ses(40, [12, 12, 12]), ses(42.5, [8, 8, 8]), ses(42.5, [8, 8, 7])];
  assert.notEqual(P.analisarHistorico(h).status, 'regressao');
  assert.equal(P.analisarHistorico(h.slice(0, 2)).status, 'evolucao');
});

test('sessões inválidas (cargas mistas, execução ruim) ficam fora da comparação', () => {
  const h = [ses(40, [10, 10, 10]), ses(40, [5, 5, 5], false), ses(40, [11, 10, 10])];
  assert.equal(P.analisarHistorico(h).status, 'evolucao');
});

test('fadiga acumulada quando vários exercícios caem juntos', () => {
  const q = { status: 'estavel', queda: true }, ok = { status: 'evolucao', queda: false };
  assert.equal(P.fadigaAcumulada([q, q, q, ok, ok]).alerta, true);
  assert.equal(P.fadigaAcumulada([q, ok, ok, ok, ok]).alerta, false);
});

/* ---------- indicadores ---------- */

test('progresso da meta, inclusive acima de 100%', () => {
  assert.equal(P.progressoMeta(42.5, 50, 57.5), 50);
  assert.equal(P.progressoMeta(42.5, 60, 57.5), (17.5 / 15) * 100);
  assert.equal(P.progressoMeta(42.5, 42.5, 42.5), null);
  assert.equal(P.progressoMeta(42.5, 40, 57.5) < 0, true);
});

test('referência mensal por interpolação', () => {
  assert.equal(P.referenciaMensal(42.5, 57.5, 2), 50);
  assert.equal(P.referenciaMensal(42.5, 57.5, 4), 57.5);
});

test('1RM estimado e volume só das séries de trabalho', () => {
  assert.equal(P.umRM(100, 10), 100 * (1 + 10 / 30));
  assert.equal(P.volume([{ carga: 42.5, reps: 10 }, { carga: 20, reps: 10, tipo: 'aquecimento' }]), 425);
});

/* ---------- plano no tempo ---------- */

const plano = { inicio: '2026-12-21', fim: '2027-04-11', semanas: 16, porSemana: 4, diasSemana: [1, 2, 4, 5] };

test('16 semanas a partir de 21/12/2026 terminam em 11/04/2027', () => {
  assert.equal(P.dataFinal('2026-12-21', 16), '2027-04-11');
  assert.equal(P.sessoesPrevistasAte(plano, '2027-04-11'), 64);
});

test('semana atual, dias restantes e adesão', () => {
  const antes = P.tempoDoPlano(plano, '2026-12-15', 0);
  assert.equal(antes.semana, 0);
  assert.equal(antes.diasParaComecar, 6);
  assert.equal(antes.adesao, null);
  const t = P.tempoDoPlano(plano, '2026-12-31', 5);
  assert.equal(t.semana, 2);
  assert.equal(t.previstasAteHoje, 7);     // 21, 22, 24, 25, 28, 29 e 31 (quinta)
  assert.equal(Math.round(t.adesao), 83);   // o treino de hoje (31) ainda não foi feito: base 6
  assert.equal(Math.round(P.tempoDoPlano(plano, '2026-12-31', 7).adesao), 100);
  // Primeiro dia: antes de treinar não há adesão a mostrar; depois do treino, 100%.
  assert.equal(P.tempoDoPlano(plano, '2026-12-21', 0).adesao, null);
  assert.equal(P.tempoDoPlano(plano, '2026-12-21', 1).adesao, 100);
  assert.equal(t.previstasTotal, 64);
  const fim = P.tempoDoPlano(plano, '2027-04-11', 64);
  assert.equal(fim.semana, 16);
  assert.equal(fim.diasRestantes, 0);
  assert.equal(Math.round(fim.pctTempo), 100);
});

test('sessão reagendada: a rotação segue o último treino feito, não o dia da semana', () => {
  const dia = { A: 1, B: 2, C: 4, D: 5 };
  // Treino B feito numa quarta (reagendado): o próximo é C, na quinta seguinte.
  assert.deepEqual(P.proximoTreino(['A', 'B', 'C', 'D'], 'B', (c) => dia[c], '2026-12-23'), { codigo: 'C', data: '2026-12-24' });
  assert.deepEqual(P.proximoTreino(['A', 'B', 'C', 'D'], 'D', (c) => dia[c], '2026-12-26'), { codigo: 'A', data: '2026-12-28' });
  assert.deepEqual(P.proximoTreino(['A', 'B', 'C', 'D'], null, (c) => dia[c], '2026-12-21'), { codigo: 'A', data: '2026-12-21' });
});

test('plano que começa na quarta: o primeiro treino é o de quarta e a rotação segue a semana', () => {
  const dia = { A: 1, B: 2, D: 3, C: 4 };
  const ordem = ['A', 'B', 'D', 'C'];
  const prox = (ult, hoje) => P.proximoTreino(ordem, ult, (c) => dia[c], hoje);
  assert.equal(P.dataFinal('2026-12-23', 16), '2027-04-13');
  assert.deepEqual(prox(null, '2026-12-23'), { codigo: 'D', data: '2026-12-23' });
  assert.deepEqual(prox('D', '2026-12-24'), { codigo: 'C', data: '2026-12-24' });
  assert.deepEqual(prox('C', '2026-12-25'), { codigo: 'A', data: '2026-12-28' });
});
