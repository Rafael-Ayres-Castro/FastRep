/* Testes do motor de progressão. Rodar na pasta do app:  node --test tests/ */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../progressao.js');

/* Atalhos: [carga, reps] vira série de trabalho. */
const w = (carga, ...reps) => reps.map((r) => [carga, r]);
const ses = (metaCarga, metaReps, series, data = null) => ({ metaCarga, metaReps, data, registros: series.map(([carga, reps, tipo]) => ({ carga, reps, tipo })) });
const S = { min: 8, max: 12, series: 3, incremento: 2.5, cargaInicial: 42.5 };   // supino
const L = { min: 12, max: 15, series: 3, incremento: 1, cargaInicial: 8 };       // elevação lateral
const conferir = (r, acao, carga, reps) => {
  assert.equal(r.acao, acao);
  assert.equal(r.cargaProxima, carga);
  assert.deepEqual(r.repsProximas, reps);
};

test('mesma carga: +1 rep por série até todas chegarem ao máximo', async (t) => {
  const casos = [
    [S, 42.5, [8, 8, 8], 'MAINTAIN_WEIGHT', 42.5, [9, 9, 9]],
    [S, 42.5, [10, 9, 8], 'MAINTAIN_WEIGHT', 42.5, [11, 10, 9]],
    [S, 42.5, [12, 12, 11], 'MAINTAIN_WEIGHT', 42.5, [12, 12, 12]],
    [S, 42.5, [14, 9, 8], 'MAINTAIN_WEIGHT', 42.5, [12, 10, 9]],
    [S, 42.5, [12, 12, 12], 'INCREASE_WEIGHT', 47.5, [7, 7, 7]],      // 47,0 → 47,5; prevê 7,6
    [S, 47.5, [12, 12, 12], 'INCREASE_WEIGHT', 52.5, [8, 8, 8]],
    [S, 20, [12, 12, 12], 'INCREASE_WEIGHT', 22.5, [7, 7, 7]],
    [L, 8, [14, 13, 12], 'MAINTAIN_WEIGHT', 8, [15, 14, 13]],
    [L, 8, [15, 15, 15], 'INCREASE_WEIGHT', 9, [10, 10, 10]],         // 8,6 → 9; prevê 10
    [{ ...S, min: 10, max: 15 }, 57.5, [15, 15, 15], 'INCREASE_WEIGHT', 65, [9, 9, 9]],
    [{ ...S, min: 10, max: 15, incremento: 1 }, 12, [15, 15, 15], 'INCREASE_WEIGHT', 13, [10, 10, 10]],
  ];
  for (const [cfg, carga, reps, acao, prox, meta] of casos) {
    await t.test(`${carga} kg × ${reps.join('/')}`, () => conferir(P.avaliarSessao(ses(carga, null, w(carga, ...reps)), cfg), acao, prox, meta));
  }
});

test('cargas diferentes: cada série vale o que o 1RM diz na carga da meta', async (t) => {
  const casos = [
    [[[45, 12], [45, 12], [50, 9]], 'INCREASE_WEIGHT', 50, [8, 8, 8]],
    [[[45, 12], [50, 10], [50, 8]], 'INCREASE_WEIGHT', 50, [8, 8, 8]],
    [[[45, 12], [50, 12], [50, 11]], 'INCREASE_WEIGHT', 52.5, [8, 8, 8]],
    [[[45, 12], [45, 12], [50, 7]], 'MAINTAIN_WEIGHT', 45, [12, 12, 12]],
    [[[45, 12], [45, 10], [50, 9]], 'MAINTAIN_WEIGHT', 45, [12, 11, 12]],   // a forte não compensa a fraca
  ];
  for (const [series, acao, prox, meta] of casos) {
    await t.test(series.map((x) => x.join('×')).join(' '), () => conferir(P.avaliarSessao(ses(45, null, series), S), acao, prox, meta));
  }
  assert.ok(Math.abs(P.repsEquivalentes(47.5, 8, 42.5, S) - 12.47) < 0.01);
  assert.ok(Math.abs(P.repsEquivalentes(42.5, 12, 47.5, S) - 7.58) < 0.01);
  assert.ok(Math.abs(P.repsEquivalentes(9, 10, 8, L) - 15) < 1e-9);
});

test('série pesada com menos de 5 reps não é convertida', () => {
  assert.equal(P.repsEquivalentes(60, 3, 45, S), 3);
  assert.equal(P.avaliarSessao(ses(45, null, [[45, 12], [45, 12], [60, 3]]), S).acao, 'MAINTAIN_WEIGHT');
});

test('com 4 séries contam as 3 de maior 1RM, na ordem em que foram feitas', () => {
  conferir(P.avaliarSessao(ses(45, null, w(45, 12, 12, 12, 6)), S), 'INCREASE_WEIGHT', 50, [7, 7, 7]);
  conferir(P.avaliarSessao(ses(45, null, w(45, 9, 12, 12, 12)), S), 'INCREASE_WEIGHT', 50, [7, 7, 7]);
  conferir(P.avaliarSessao(ses(45, null, [[45, 12], [45, 10], [45, 12], [50, 9]]), S), 'INCREASE_WEIGHT', 50, [8, 8, 8]);
  conferir(P.avaliarSessao(ses(45, null, w(45, 11, 7, 10, 9)), S), 'MAINTAIN_WEIGHT', 45, [12, 11, 10]);
});

test('salto de no máximo 20%, ou de um passo se for maior', () => {
  conferir(P.avaliarSessao(ses(45, null, w(45, 20, 20, 20)), S), 'INCREASE_WEIGHT', 52.5, [8, 8, 8]);
  conferir(P.avaliarSessao(ses(3.5, null, w(3.5, 15, 15, 15)), { ...L, incremento: 0.5 }), 'INCREASE_WEIGHT', 4, [9, 9, 9]);
  conferir(P.avaliarSessao(ses(8, null, w(8, 15, 15, 15)), { ...L, incremento: 2 }), 'INCREASE_WEIGHT', 10, [6, 6, 6]);
});

test('próxima carga grande demais: fica na atual', () => {
  const r = P.avaliarSessao(ses(8, null, w(8, 15, 15, 15)), { ...L, incremento: 5 });
  conferir(r, 'EQUIPMENT_LIMIT', 8, [15, 15, 15]);
});

test('trocou de carga por conta própria em todas as séries', () => {
  conferir(P.avaliarSessao(ses(45, null, w(50, 8, 8, 8)), S), 'INCREASE_WEIGHT', 50, [9, 9, 9]);
  conferir(P.avaliarSessao(ses(45, null, w(50, 12, 12, 12)), S), 'INCREASE_WEIGHT', 55, [8, 8, 8]);
  conferir(P.avaliarSessao(ses(45, null, w(50, 7, 7, 7)), S), 'MAINTAIN_WEIGHT', 45, [12, 12, 12]);
  // sem a meta gravada, vale a carga que se repete
  conferir(P.avaliarSessao(ses(null, null, w(42.5, 9, 9, 9)), S), 'MAINTAIN_WEIGHT', 42.5, [10, 10, 10]);
});

test('lista de cargas do equipamento', () => {
  const com = (l) => ({ ...S, cargasDisponiveis: l });
  assert.equal(P.avaliarSessao(ses(42.5, null, w(42.5, 12, 12, 12)), com([37.5, 40, 42.5, 45, 50])).cargaProxima, 45);
  assert.equal(P.avaliarSessao(ses(42.5, null, w(42.5, 12, 12, 12)), com([42.5, 48, 55])).cargaProxima, 48);
  conferir(P.avaliarSessao(ses(47.5, null, w(47.5, 12, 12, 12)), com([42.5, 47.5])), 'EQUIPMENT_LIMIT', 47.5, [12, 12, 12]);
  // uma carga usada hoje existe, mesmo fora da lista
  assert.equal(P.avaliarSessao(ses(45, null, [[45, 12], [45, 12], [50, 9]]), com([45])).cargaProxima, 50);
});

test('só desce depois de 2 treinos seguidos abaixo do mínimo', () => {
  const ruim1 = ses(47.5, [8, 8, 8], w(47.5, 8, 7, 6), '2027-01-04');
  const ruim2 = ses(47.5, [9, 8, 8], w(47.5, 8, 7, 7), '2027-01-11');
  const bom = ses(47.5, [9, 8, 8], w(47.5, 8, 8, 8), '2027-01-11');
  conferir(P.avaliarSessao(ruim1, S), 'MAINTAIN_WEIGHT', 47.5, [9, 8, 8]);
  conferir(P.avaliarSessao(ruim2, S, [ruim1]), 'DECREASE_WEIGHT', 45, [9, 9, 9]);
  // recuperou no meio: a contagem zera
  assert.equal(P.avaliarSessao({ ...ruim2, data: '2027-01-18' }, S, [ruim1, bom]).acao, 'MAINTAIN_WEIGHT');
  // sessão incompleta no meio não conta nem zera
  const meia = ses(47.5, [9, 8, 8], w(47.5, 8, 8), '2027-01-08');
  assert.equal(P.avaliarSessao(ruim2, S, [ruim1, meia]).acao, 'DECREASE_WEIGHT');
  // com outra carga ou depois de 3 semanas parado, recomeça a contagem
  assert.equal(P.avaliarSessao(ruim2, S, [ses(45, [8, 8, 8], w(45, 7, 7, 7), '2027-01-04')]).acao, 'MAINTAIN_WEIGHT');
  assert.equal(P.avaliarSessao({ ...ruim2, data: '2027-01-25' }, S, [ruim1]).acao, 'MAINTAIN_WEIGHT');
  // sem carga menor
  const leve = { ...S, incremento: 2.5 };
  assert.equal(P.avaliarSessao(ses(2.5, null, w(2.5, 6, 6, 6)), leve, [ses(2.5, null, w(2.5, 6, 6, 6))]).acao, 'REVIEW_LOAD');
});

test('meta inicial abaixo da faixa vira o piso daquela carga', () => {
  const h1 = ses(9, [10, 10, 10], w(9, 10, 10, 10));
  const h2 = ses(9, [11, 11, 11], w(9, 10, 10, 10));
  conferir(P.avaliarSessao(h1, L), 'MAINTAIN_WEIGHT', 9, [11, 11, 11]);
  conferir(P.avaliarSessao(h2, L, [h1]), 'MAINTAIN_WEIGHT', 9, [11, 11, 11]);   // 10 é o esperado: não desce
  const r1 = ses(9, [11, 11, 11], w(9, 10, 9, 9)), r2 = ses(9, [11, 10, 10], w(9, 9, 9, 9));
  assert.equal(P.avaliarSessao(r1, L, [h1]).acao, 'MAINTAIN_WEIGHT');
  assert.equal(P.avaliarSessao(r2, L, [h1, r1]).acao, 'DECREASE_WEIGHT');
  assert.equal(P.pisoDaCarga([h1, h2], 9, L), 10);
  assert.equal(P.pisoDaCarga([h1, h2], 8, L), 12);
});

test('séries faltando: repete a carga e a meta', () => {
  const r = P.avaliarSessao(ses(45, [11, 11, 11], w(45, 12, 12)), S);
  conferir(r, 'REVIEW_INCOMPLETE', 45, [11, 11, 11]);
});

test('aquecimento não conta; sem séries de trabalho não há recomendação', () => {
  assert.equal(P.avaliarSessao(ses(42.5, null, [[20, 15, 'aquecimento'], ...w(42.5, 12, 12, 12)]), S).cargaProxima, 47.5);
  assert.equal(P.avaliarSessao(ses(42.5, null, []), S), null);
  assert.equal(P.avaliarSessao(ses(42.5, null, [[20, 10, 'aquecimento']]), S), null);
});

test('registros inválidos são recusados', () => {
  assert.throws(() => P.avaliarSessao(ses(42.5, null, w(42.5, 12, -1, 12)), S), /inválidos/);
  assert.throws(() => P.avaliarSessao(ses(42.5, null, w(42.5, 12, 10.5, 12)), S), /inválidos/);
  assert.throws(() => P.avaliarSessao(ses(42.5, null, w(null, 12, 12, 12)), S), /inválidos/);
  assert.throws(() => P.avaliarSessao(ses(42.5, null, w(42.5, 12, 12, 12)), { ...S, incremento: 0 }), /inválidos/);
  assert.throws(() => P.avaliarSessao(ses(42.5, null, w(42.5, 12, 12, 12)), { ...S, min: 13 }), /inválidos/);
});

test('decimais sem erro de ponto flutuante e sem alterar o que foi registrado', () => {
  assert.equal(P.avaliarSessao(ses(21.25, null, w(21.25, 15, 15, 15)), { ...S, min: 10, max: 15, incremento: 1.25 }).cargaProxima, 23.75);
  const s = ses(42.5, [9, 9, 9], w(42.5, 9, 9, 8));
  const copia = JSON.parse(JSON.stringify(s));
  P.avaliarSessao(s, S);
  assert.deepEqual(JSON.parse(JSON.stringify(s)), copia);
});

test('16 semanas cumprindo todas as metas do supino', () => {
  let meta = { carga: 42.5, reps: [8, 8, 8] };
  const hist = [], cargas = [];
  for (let i = 0; i < 16; i++) {
    const s = ses(meta.carga, meta.reps, w(meta.carga, ...meta.reps));
    const r = P.avaliarSessao(s, S, hist);
    hist.push(s);
    cargas.push(meta.carga);
    meta = { carga: r.cargaProxima, reps: r.repsProximas };
  }
  assert.deepEqual([...new Set(cargas)], [42.5, 47.5, 52.5]);
  assert.equal(cargas[5], 47.5);
  assert.equal(meta.carga, 57.5);
});

/* ---------- carga digitada na comemoração ---------- */

test('meta calculada para a carga que a máquina tem', () => {
  const rm = 42.5 * 1.4;
  assert.deepEqual(P.metaInicial(rm, 47.5, S).reps, [7, 7, 7]);
  assert.deepEqual(P.metaInicial(rm, 47, S).reps, [7, 7, 7]);     // 7,98: ainda não são 8
  assert.deepEqual(P.metaInicial(rm, 45, S).reps, [8, 8, 8]);
  assert.equal(P.metaInicial(rm, 55, S).pesada, true);
  assert.equal(P.metaInicial(rm, 50, S).pesada, false);
});

/* ---------- alvo do próximo treino ---------- */

test('primeiro treino do plano: carga inicial e mínimo da faixa', () => {
  assert.deepEqual(P.alvoDaSessao(S, null), { carga: 42.5, reps: [8, 8, 8], origem: 'inicial', aviso: null });
});

test('o próximo treino usa a recomendação, inclusive abaixo da faixa', () => {
  const a = P.alvoDaSessao(S, P.avaliarSessao(ses(42.5, null, w(42.5, 12, 12, 12)), S));
  assert.equal(a.carga, 47.5);
  assert.deepEqual(a.reps, [7, 7, 7]);
});

test('ajuste manual do usuário prevalece', () => {
  const rec = { cargaProxima: 47.5, repsProximas: [7, 7, 7], cargaEscolhida: 45, repsEscolhidas: [8, 8, 8] };
  const a = P.alvoDaSessao(S, rec, { diasParado: 40 });
  assert.equal(a.carga, 45);
  assert.deepEqual(a.reps, [8, 8, 8]);
  assert.equal(a.origem, 'ajustada');
});

test('volta de uma pausa de 3 semanas: mesma carga, meta inicial', () => {
  const rec = { cargaProxima: 45, repsProximas: [12, 11, 11] };
  assert.deepEqual(P.alvoDaSessao(S, rec, { diasParado: 20 }).reps, [12, 11, 11]);
  const a = P.alvoDaSessao(S, rec, { diasParado: 21, piso: 7 });
  assert.equal(a.carga, 45);
  assert.deepEqual(a.reps, [7, 7, 7]);
  assert.match(a.aviso, /21 dias/);
});

/* ---------- evolução pelo 1RM médio ---------- */

const res = (carga, ...reps) => P.resumirSessao(ses(carga, null, w(carga, ...reps)), S);

test('comparação entre sessões: 1% de margem e carga nova', () => {
  const tipo = (a, b) => P.compararSessoes(a, b).tipo;
  assert.equal(tipo(res(45, 9, 9, 9), res(45, 8, 8, 8)), 'sobe');
  assert.equal(tipo(res(45, 10, 10, 11), res(45, 10, 10, 10)), 'igual');
  assert.equal(tipo(res(47.5, 8, 7, 6), res(47.5, 8, 8, 8)), 'desce');
  assert.equal(tipo(res(47.5, 8, 8, 8), res(45, 12, 12, 12)), 'nova');
  assert.equal(tipo(res(45, 9, 9), res(45, 8, 8, 8)), 'novo');       // incompleta não compara
  assert.equal(tipo(res(45, 9, 9, 9), null), 'novo');
  const mista = P.resumirSessao(ses(45, null, [[45, 12], [45, 12], [50, 9]]), S);
  assert.equal(mista.carga, 45);
  assert.ok(Math.abs(mista.rm - 63.67) < 0.01);
});

/* ---------- análise histórica ---------- */

const an = (...l) => P.analisarHistorico(l.map(([carga, reps, valida = true]) => ({ carga, rm: res(carga, ...reps).rm, valida })));

test('estabilidade por uma ou duas sessões não gera alerta', () => {
  assert.equal(an([40, [10, 10, 10]]).status, 'sem_dados');
  assert.equal(an([40, [10, 10, 10]], [40, [10, 10, 10]], [40, [10, 10, 10]]).status, 'estavel');
});

test('estagnação, regressão e evolução', () => {
  assert.equal(an([40, [10, 10, 10]], [40, [10, 10, 10]], [40, [10, 10, 9]], [40, [10, 10, 9]]).status, 'estagnado');
  assert.equal(an([40, [12, 11, 10]], [40, [11, 10, 10]], [40, [10, 10, 9]]).status, 'regressao');
  assert.equal(an([40, [10, 10, 10]], [40, [11, 11, 11]]).status, 'evolucao');
  // +1 rep na soma por treino parece "manteve" de um para o outro, mas não é estagnação
  assert.equal(an([40, [10, 10, 10]], [40, [11, 10, 10]], [40, [11, 11, 10]], [40, [11, 11, 11]]).status, 'estavel');
});

test('queda de 1RM ao subir a carga não é regressão; sessão incompleta fica fora', () => {
  assert.equal(an([40, [12, 12, 12]], [42.5, [8, 8, 8]]).status, 'evolucao');
  assert.notEqual(an([40, [12, 12, 12]], [42.5, [8, 8, 8]], [42.5, [8, 8, 7]]).status, 'regressao');
  assert.equal(an([40, [10, 10, 10]], [40, [5, 5, 5], false], [40, [11, 11, 10]]).status, 'evolucao');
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
