'use strict';

/* =====================================================================
   FastRep — Planos de Desenvolvimento
   ---------------------------------------------------------------------
   Carrega depois do app.js e usa as mesmas peças dele (store, fila, sheets, roletas).
   O motor que decide carga e repetições está em progressao.js (puro e testado);
   aqui ficam os dados do plano, a ligação com o treino e as telas.

     1. Dados: tabelas do plano no aparelho + fila de envio ao Supabase
     2. Plano inicial (Lean Bulk — 16 semanas, 26 exercícios)
     3. Consultas: alvo de hoje, histórico, carga validada, progresso
     4. Sessão: começar, registrar, concluir exercício, finalizar
     5. Telas: treino, exercício, conclusão, série, resumo
     6. Aba Plano: painel, ficha ABCD, exercício, editor, relatório
     7. Linha do tempo: filtros e recálculo ao corrigir
   ===================================================================== */

const P = window.Progressao;
const TABELAS_PLANO = ['planos', 'plano_treinos', 'plano_exercicios', 'sessoes', 'exercicio_sessoes', 'recomendacoes', 'revisoes_meta'];
const COLUNAS_SERIE_PLANO = ['sessao_id', 'plano_exercicio_id', 'tipo', 'carga_alvo', 'reps_alvo', 'rir', 'qualidade', 'nota'];
const CAMPOS_NUMERICOS = ['carga_inicial', 'carga_meta', 'incremento', 'carga_recomendada', 'carga_atual', 'carga_proxima',
  'carga_escolhida', 'meta_anterior', 'meta_nova', 'peso_inicial', 'peso_desejado'];
const NOMES_DIA_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const STATUS_PLANO = { planejado: 'Planejado', ativo: 'Ativo', pausado: 'Pausado', concluido: 'Concluído', cancelado: 'Cancelado' };
const MODOS_CARGA = { maquina: 'Peso da máquina', total: 'Peso total', lado: 'Peso por lado', halter: 'Peso por halter' };
const SUFIXO_MODO = { maquina: '', total: '', lado: ' /lado', halter: ' /halter' };

const ICONE = {
  alvo: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>',
  bandeira: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>',
  halter: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 7v10M3 9.5v5M18 7v10M21 9.5v5M6 12h12"/></svg>',
  relogio: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/></svg>',
  calendario: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  sobe: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  desce: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M19 12l-7 7-7-7"/></svg>',
  igual: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9h14M5 15h14"/></svg>',
  alerta: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17.5v.01"/></svg>',
  fogo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21c4 0 7-2.7 7-6.6 0-3.1-2-5.2-3.6-7.1-.4 1.7-1.3 2.9-2.6 3.4.3-3-1.1-5.8-3.8-7.7C9.3 6 5 8.6 5 14.4 5 18.3 8 21 12 21z"/></svg>',
  bateria: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="7" width="17" height="10" rx="2.5"/><path d="M22 10.5v3M6 10.5v3"/></svg>',
  esforco: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
  seta: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  editar: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  pausa: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.5"/><rect x="13.5" y="5" width="4" height="14" rx="1.5"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.8v12.4a1 1 0 0 0 1.5.86l10-6.2a1 1 0 0 0 0-1.72l-10-6.2A1 1 0 0 0 8 5.8z" fill="currentColor" stroke="none"/></svg>',
  stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2.5"/></svg>',
  mais: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  relatorio: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 17v-3M12 17v-6M15 17v-4"/></svg>',
  trofeu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 21h8M9.5 17h5"/></svg>',
  grafico: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/></svg>',
  linha: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="5" r="2"/><circle cx="6" cy="12" r="2"/><circle cx="6" cy="19" r="2"/><path d="M6 7v3M6 14v3M11 5h9M11 12h6M11 19h8"/></svg>',
  lista: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/></svg>',
  troca: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/></svg>',
  download: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  pasta: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
};

const num = (v) => (v == null || v === '' ? null : Number(v));
const hojeK = () => hojeChave();
const agoraIso = () => new Date().toISOString();
const fmtReps = (reps) => (reps && reps.length ? reps.join(' / ') : '—');
const kgTxt = (v, pe) => (v == null ? '—' : `${fmtKg(v)} kg${pe ? SUFIXO_MODO[pe.modo_carga] || '' : ''}`);
const pctTxt = (v) => (v == null ? '—' : `${Math.round(v)}%`);
const el = (tag, classe, texto) => {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  if (texto != null) e.textContent = texto;
  return e;
};

/* =====================================================================
   1. DADOS
   As linhas de cada tabela ficam no aparelho, com os mesmos nomes de coluna do banco
   (assim a mesma linha vai inteira para o Supabase). Cada gravação entra na fila de
   sincronização que o app já tinha, na ordem em que aconteceu: o plano vai antes dos
   exercícios, a sessão antes das séries, a sessão do exercício antes da recomendação.
   Sem as tabelas no banco (supabase/progressao.sql ainda não rodou), tudo segue
   funcionando só no aparelho e sobe sozinho quando elas aparecerem.
   ===================================================================== */

let prog = null;
let semTabelasPlano = false;   // o banco ainda não tem as tabelas do plano
let semColunasSerie = false;   // a tabela "series" ainda não tem as colunas novas

function progDados() {
  if (!prog) {
    prog = store.ler(CHAVES.progressao, null) || {};
    TABELAS_PLANO.forEach((t) => { if (!prog[t] || typeof prog[t] !== 'object') prog[t] = {}; });
  }
  return prog;
}
function esquecerProgressaoCarregada() { prog = null; }
function gravarProg() { store.gravar(CHAVES.progressao, progDados()); }
const linhasDe = (t) => Object.values(progDados()[t]);
const linhaDe = (t, id) => (id ? progDados()[t][id] || null : null);

function gravarLinha(tabela, linha, { enviar = true } = {}) {
  linha.atualizado_em = agoraIso();
  progDados()[tabela][linha.id] = linha;
  gravarProg();
  if (enviar) enfileirarLinha(tabela, linha);
  return linha;
}

/* Uma linha já na fila é trocada no mesmo lugar (mantém a ordem de dependência). */
function enfileirarLinha(tabela, linha) {
  const op = { op: 'linha', tabela, linha: JSON.parse(JSON.stringify(linha)) };
  const i = fila.findIndex((o) => o.op === 'linha' && o.tabela === tabela && o.linha.id === linha.id);
  if (i >= 0) fila[i] = op; else fila.push(op);
  gravarFila();
}

async function salvarLinha(tabela, linha) {
  if (semTabelasPlano) return;
  const { error } = await sb.from(tabela).upsert(linha, { onConflict: 'id' });
  if (!error) return;
  if (tabelaAusente(error)) { semTabelasPlano = true; return; }   // fica no aparelho; sobe depois
  throw error;
}

/* Séries: as colunas novas só vão quando o banco já as tem. */
const semColunasPlano = (serie) => {
  const l = { ...serie };
  COLUNAS_SERIE_PLANO.forEach((c) => delete l[c]);
  return l;
};
const erroDeColunaSerie = (error) => !!error && (error.code === 'PGRST204' || error.code === '42703')
  && COLUNAS_SERIE_PLANO.some((c) => String(error.message || '').includes(c));

async function enviarSerie(serie) {
  const limpa = (s) => { const l = { ...s }; Object.keys(l).forEach((k) => { if (l[k] === undefined) delete l[k]; }); return l; };
  let { error } = await sb.from('series').upsert(limpa(semColunasSerie ? semColunasPlano(serie) : serie), { onConflict: 'id' });
  if (erroDeColunaSerie(error)) {
    semColunasSerie = true;
    ({ error } = await sb.from('series').upsert(limpa(semColunasPlano(serie)), { onConflict: 'id' }));
  }
  if (error) throw error;
}

/** Baixa as tabelas do plano. null = o banco ainda não as tem. */
async function buscarProgressao() {
  const out = {};
  for (const t of TABELAS_PLANO) {
    const linhas = [];
    for (let de = 0; ; de += 1000) {
      const { data, error } = await sb.from(t).select('*').range(de, de + 999);
      if (error && tabelaAusente(error)) { semTabelasPlano = true; return null; }
      if (error) throw error;
      linhas.push(...data);
      if (data.length < 1000) break;
    }
    out[t] = linhas;
  }
  semTabelasPlano = false;
  semColunasSerie = false;   // tabelas e colunas vêm da mesma migração; se faltar coluna, enviarSerie recua sozinho
  return out;
}

function normalizarLinha(l) {
  const n = { ...l };
  CAMPOS_NUMERICOS.forEach((c) => { if (n[c] != null) n[c] = Number(n[c]); });
  if (Array.isArray(n.cargas_disponiveis)) n.cargas_disponiveis = n.cargas_disponiveis.map(Number);
  return n;
}

/* Junta o que veio do banco com o que está aqui: vence a alteração mais recente.
   O que só existe aqui (feito offline ou antes das tabelas existirem) sobe. */
function mesclarProgressao(serv) {
  if (!serv) return;
  const d = progDados();
  // O histórico foi zerado: sessão de antes disso não aparece nem sobe de novo.
  const antiga = (s) => Date.parse(s.inicio) < ZERADO_EM;
  Object.values(d.sessoes).filter(antiga).forEach((s) => { delete d.sessoes[s.id]; });
  serv = { ...serv, sessoes: serv.sessoes.filter((s) => !antiga(s)) };
  const subir = [];
  TABELAS_PLANO.forEach((t) => {
    const doBanco = new Map(serv[t].map((r) => [r.id, normalizarLinha(r)]));
    doBanco.forEach((r, id) => {
      const l = d[t][id];
      if (!l || Date.parse(r.atualizado_em) >= Date.parse(l.atualizado_em || 0)) d[t][id] = r;
      else subir.push([t, l]);
    });
    Object.values(d[t]).forEach((l) => { if (!doBanco.has(l.id)) subir.push([t, l]); });
  });
  gravarProg();
  subir.forEach(([t, l]) => enfileirarLinha(t, l));
}

/* Séries baixadas do banco: guarda as colunas do plano que só este aparelho tem e,
   se o banco já tem as colunas, reenvia a série completa. */
function mesclarSeriesDoServidor(doServidor, locaisAntes, bancoTemPlano) {
  const locais = new Map(locaisAntes.map((s) => [s.id, s]));
  const reenviar = [];
  const out = doServidor.map((s) => {
    const n = { ...s, criado_em: new Date(s.criado_em).toISOString() };
    if (n.carga_alvo != null) n.carga_alvo = Number(n.carga_alvo);
    const l = locais.get(s.id);
    if (l && l.sessao_id && n.sessao_id == null) {
      COLUNAS_SERIE_PLANO.forEach((c) => { if (l[c] != null) n[c] = l[c]; });
      if (bancoTemPlano) reenviar.push(n);
    }
    return n;
  });
  return { series: out, reenviar };
}

/* =====================================================================
   2. PLANO INICIAL
   Configurações do plano, não treinos feitos: nenhuma sessão é criada aqui.
   Incrementos são estimativas (incremento_confirmado = false) e a carga da cadeira
   flexora ainda precisa ser confirmada.
   ===================================================================== */

const TREINOS_INICIAIS = [
  { codigo: 'A', nome: 'Peito e tríceps', dia: 1 },
  { codigo: 'B', nome: 'Costas e bíceps', dia: 2 },
  { codigo: 'C', nome: 'Pernas', dia: 4 },
  { codigo: 'D', nome: 'Ombros', dia: 5 },
];

// [treino, nome, inicial, meta, min, max, grupo, modo, tipo, incremento, extra]
const EXERCICIOS_INICIAIS = [
  ['A', 'Supino reto na máquina', 42.5, 57.5, 8, 12, 'Peito', 'maquina', 'composto', 2.5],
  ['A', 'Supino inclinado com barra', 20, 27.5, 8, 12, 'Peito', 'total', 'composto', 2.5],
  ['A', 'Crucifixo na máquina', 57.5, 75, 10, 15, 'Peito', 'maquina', 'isolado', 2.5],
  ['A', 'Puxada com corda', 13.5, 17.5, 10, 15, 'Tríceps', 'maquina', 'isolado', 1],
  ['A', 'Tríceps para baixo', 17.5, 24, 10, 15, 'Tríceps', 'maquina', 'isolado', 1.25],
  ['A', 'Tríceps para cima', 13.5, 17.5, 10, 15, 'Tríceps', 'maquina', 'isolado', 1],
  ['B', 'Remada na máquina', 57.5, 75, 8, 12, 'Costas', 'maquina', 'composto', 2.5],
  ['B', 'Pulldown', 21.25, 28.75, 10, 15, 'Costas', 'maquina', 'isolado', 1.25],
  ['B', 'Puxada alta', 47, 62, 8, 12, 'Costas', 'maquina', 'composto', 2.5],
  ['B', 'Bíceps inclinado', 26, 34, 10, 15, 'Bíceps', 'maquina', 'isolado', 2],
  ['B', 'Bíceps na cadeira', 12, 15, 10, 15, 'Bíceps', 'maquina', 'isolado', 1],
  ['B', 'Bíceps martelo', 12, 15, 10, 15, 'Bíceps', 'halter', 'isolado', 1],
  ['C', 'Agachamento', 20, 27.5, 8, 12, 'Quadríceps', 'total', 'composto', 2.5],
  ['C', 'Cadeira extensora', 57.5, 75, 10, 15, 'Quadríceps', 'maquina', 'isolado', 2.5],
  ['C', 'Leg press normal', 60, 80, 8, 12, 'Quadríceps', 'maquina', 'composto', 5, { grupo_alternativo: 'Leg press' }],
  ['C', 'Leg press inclinado', 80, 110, 8, 12, 'Quadríceps', 'maquina', 'composto', 10, { grupo_alternativo: 'Leg press' }],
  ['C', 'Panturrilha na máquina normal', 15, 22.5, 12, 15, 'Panturrilha', 'maquina', 'isolado', 2.5],
  ['C', 'Panturrilha na máquina inclinada', 57, 75, 12, 15, 'Panturrilha', 'maquina', 'isolado', 2.5],
  ['C', 'Adução de quadril', 100, 130, 10, 15, 'Adutores', 'maquina', 'isolado', 5],
  ['C', 'Cadeira flexora', 42.5, 57.5, 10, 15, 'Posterior de coxa', 'maquina', 'isolado', 2.5, { carga_confirmada: false }],
  ['C', 'Mesa flexora', 42.5, 57.5, 10, 15, 'Posterior de coxa', 'maquina', 'isolado', 2.5],
  ['D', 'Desenvolvimento na máquina', 22, 29, 8, 12, 'Ombros', 'maquina', 'composto', 1],
  ['D', 'Elevação lateral na corda', 3.5, 5, 12, 15, 'Ombros', 'maquina', 'isolado', 0.5],
  ['D', 'Elevação lateral com halteres', 8, 11, 12, 15, 'Ombros', 'halter', 'isolado', 1],
  ['D', 'Elevação frontal com halteres', 8, 11, 12, 15, 'Ombros', 'halter', 'isolado', 1],
  ['D', 'Crucifixo invertido', 42.5, 57.5, 10, 15, 'Ombros', 'maquina', 'isolado', 2.5],
];

function novoPlanoExercicio(planoId, [treino, nome, ini, meta, min, max, grupo, modo, tipo, inc, extra], ordem) {
  return {
    id: uuid(), plano_id: planoId, treino, nome, grupo_muscular: grupo, equipamento: modo === 'halter' ? 'Halteres' : modo === 'total' ? 'Barra' : 'Máquina',
    tipo_exercicio: tipo, modo_carga: modo, carga_inicial: ini, carga_meta: meta, incremento: inc, cargas_disponiveis: null,
    series: 3, reps_min: min, reps_max: max, progressao_reps: 2, descanso_seg: 180, limiar_estagnacao: 3, limite_queda: 3,
    permite_falha: true, grupo_alternativo: null, ordem, carga_confirmada: true, incremento_confirmado: false, ativo: true,
    ...(extra || {}),
  };
}

function criarPlano({ nome, descricao, objetivo, estrategia, inicio, semanas, porSemana, pesoInicial, pesoDesejado, treinos, exercicios, status = 'planejado' }) {
  const p = {
    id: uuid(), nome, descricao: descricao || null, objetivo: objetivo || null, estrategia: estrategia || null,
    inicio, fim: P.dataFinal(inicio, semanas), semanas, por_semana: porSemana, divisao: 'ABCD',
    peso_inicial: pesoInicial ?? null, peso_desejado: pesoDesejado ?? null, status, pausado_em: null, criado_em: agoraIso(),
  };
  gravarLinha('planos', p);
  treinos.forEach((t, i) => gravarLinha('plano_treinos', { id: uuid(), plano_id: p.id, codigo: t.codigo, nome: t.nome, dia_semana: t.dia, ordem: i }));
  exercicios.forEach((e) => gravarLinha('plano_exercicios', { ...e, plano_id: p.id }));
  incluirExerciciosNosTreinos(p);
  return p;
}

/* Os exercícios do plano passam a fazer parte da lista de cada treino (aba Exercícios). */
function incluirExerciciosNosTreinos(p) {
  exerciciosDoPlano(p).forEach((pe) => {
    const lista = exerciciosPorDia[pe.treino] || (exerciciosPorDia[pe.treino] = []);
    const todos = todosOsExercicios();
    const existente = todos.find((n) => n.toLowerCase() === pe.nome.toLowerCase());
    const nome = existente || pe.nome;
    if (!lista.some((n) => n.toLowerCase() === nome.toLowerCase())) {
      lista.push(nome);
      enfileirarExercicio(nome);
    }
  });
  gravarExercicios();
}

function criarPlanoInicial() {
  const ordemPorTreino = {};
  const exercicios = EXERCICIOS_INICIAIS.map((linha) => {
    const o = ordemPorTreino[linha[0]] = (ordemPorTreino[linha[0]] ?? -1) + 1;
    return novoPlanoExercicio(null, linha, o);
  });
  return criarPlano({
    nome: 'Lean Bulk — 16 semanas',
    descricao: 'Hipertrofia e ganho de força com superávit calórico leve. Musculação é a prioridade; quatro corridas por semana como atividade complementar.',
    objetivo: 'Hipertrofia e ganho de força',
    estrategia: 'Lean Bulking',
    inicio: '2026-12-21', semanas: 16, porSemana: 4,
    pesoInicial: 76, pesoDesejado: 80,
    treinos: TREINOS_INICIAIS, exercicios,
  });
}

/* Cria o plano inicial uma vez por conta, depois de conferir o que já existe no banco. */
function semearPlanoSeNecessario() {
  const d = progDados();
  if (d._semeado) return;
  d._semeado = true;
  if (!linhasDe('planos').length) criarPlanoInicial();
  gravarProg();
  processarFila();
}

/* =====================================================================
   3. CONSULTAS
   ===================================================================== */

function planos() {
  return linhasDe('planos').sort((a, b) => String(b.criado_em || '').localeCompare(String(a.criado_em || '')));
}

/* Planejado vira ativo sozinho quando a data de início chega (se não houver outro ativo). */
function statusDe(p) {
  if (p.status === 'planejado' && hojeK() >= p.inicio && !linhasDe('planos').some((o) => o.id !== p.id && o.status === 'ativo')) {
    p.status = 'ativo';
    gravarLinha('planos', p);
  }
  return p.status;
}

function planoAtual() {
  const ps = planos();
  return ps.find((p) => statusDe(p) === 'ativo') || ps.find((p) => p.status === 'pausado') || ps.find((p) => p.status === 'planejado') || null;
}

/* Só um plano ativo ou planejado guia o treino; pausado deixa o treino livre. */
function planoQueGuia() {
  const p = planoAtual();
  return p && (p.status === 'ativo' || p.status === 'planejado') ? p : null;
}

const treinosDoPlano = (p) => linhasDe('plano_treinos').filter((t) => t.plano_id === p.id).sort((a, b) => a.ordem - b.ordem);
const treinoDoPlano = (p, codigo) => treinosDoPlano(p).find((t) => t.codigo === codigo) || null;
const diasSemanaDo = (p) => treinosDoPlano(p).map((t) => t.dia_semana).filter((d) => d != null);

function exerciciosDoPlano(p, treino) {
  return linhasDe('plano_exercicios')
    .filter((e) => e.plano_id === p.id && e.ativo !== false && (!treino || e.treino === treino))
    .sort((a, b) => DIAS.indexOf(a.treino) - DIAS.indexOf(b.treino) || a.ordem - b.ordem);
}

function tempoDe(p) {
  return P.tempoDoPlano({ inicio: p.inicio, fim: p.fim, semanas: p.semanas, porSemana: p.por_semana, diasSemana: diasSemanaDo(p) }, hojeK(), sessoesConcluidasDo(p).filter((s) => chaveData(s.inicio) >= p.inicio).length);
}

/* Sessão concluída do plano: finalizada e com ao menos uma série. */
function sessoesConcluidasDo(p) {
  const comSeries = new Set(cache.filter((s) => s.sessao_id).map((s) => s.sessao_id));
  return linhasDe('sessoes').filter((s) => s.plano_id === p.id && s.status === 'concluida' && comSeries.has(s.id))
    .sort((a, b) => a.inicio.localeCompare(b.inicio));
}

function proximoTreinoDo(p) {
  const feitas = sessoesConcluidasDo(p);
  const ordem = treinosDoPlano(p).map((t) => t.codigo);
  const ult = feitas[feitas.length - 1];
  const base = hojeK() < p.inicio ? p.inicio : hojeK();
  return P.proximoTreino(ordem, ult ? ult.treino : null, (c) => (treinoDoPlano(p, c) || {}).dia_semana, base);
}

/* Liga um exercício aberto no treino ao exercício do plano (pelo nome, no treino daquele dia). */
function peDoExercicio(nome, dia) {
  const p = planoQueGuia();
  if (!p || !nome || !dia) return null;
  const k = nome.toLowerCase();
  return exerciciosDoPlano(p, dia).find((e) => e.nome.toLowerCase() === k) || null;
}

/* Id estável para o par (sessão, exercício do plano): concluir duas vezes não duplica nada. */
function idPar(a, b) {
  const x = a.replace(/-/g, ''), y = b.replace(/-/g, '');
  let h = '';
  for (let i = 0; i < 32; i++) h += (parseInt(x[i], 16) ^ parseInt(y[(i + 11) % 32], 16)).toString(16);
  h = `${h.slice(0, 12)}4${h.slice(13, 16)}${(8 | (parseInt(h[16], 16) & 3)).toString(16)}${h.slice(17)}`;
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const seriesDaExSessao = (sessaoId, peId) => cache
  .filter((s) => s.sessao_id === sessaoId && s.plano_exercicio_id === peId)
  .sort((a, b) => a.criado_em.localeCompare(b.criado_em) || a.numero_serie - b.numero_serie);
const ehTrabalho = (s) => (s.tipo || 'trabalho') === 'trabalho';

/** Cada vez que o exercício foi feito no plano, em ordem: séries, carga de trabalho, 1RM médio e
    recomendação. `motor` é a sessão no formato do motor de progressão. */
function historicoDe(pe) {
  return linhasDe('exercicio_sessoes').filter((e) => e.plano_exercicio_id === pe.id).map((e) => {
    const s = linhaDe('sessoes', e.sessao_id);
    const series = seriesDaExSessao(e.sessao_id, pe.id);
    const trabalho = series.filter(ehTrabalho);
    const inicio = s ? s.inicio : (series[0] ? series[0].criado_em : e.atualizado_em);
    const data = chaveData(inicio);
    const motor = sessaoParaMotor(e, series, data);
    const r = P.resumirSessao(motor, { min: pe.reps_min, series: pe.series });
    return {
      e, s, inicio, data, series, trabalho, motor, carga: r.carga, rm: r.rm, completa: r.completa,
      reps: trabalho.map((x) => x.repeticoes), valida: r.completa, rec: linhaDe('recomendacoes', e.id),
    };
  }).filter((h) => h.trabalho.length).sort((a, b) => a.inicio.localeCompare(b.inicio));
}

const sessaoParaMotor = (e, series, data) => ({
  registros: series.map((x) => ({ tipo: x.tipo || 'trabalho', carga: num(x.carga_kg), reps: x.repeticoes })),
  metaCarga: num(e.carga_recomendada), metaReps: e.reps_recomendadas, data,
});

/** Roda o motor na sessão `h` do histórico, com só o que veio antes dela. */
function avaliarNoHistorico(pe, h, hist) {
  return P.avaliarSessao(h.motor, cfgDe(pe), hist.filter((x) => x.inicio < h.inicio && x.e.id !== h.e.id).map((x) => x.motor));
}

/* Cargas de uma sessão: "45" ou, com pesos diferentes, "45–50". */
function fmtCargas(trabalho) {
  const v = trabalho.map((x) => num(x.carga_kg)).filter((c) => c != null);
  if (!v.length) return '—';
  const a = Math.min(...v), b = Math.max(...v);
  return a === b ? fmtKg(a) : `${fmtKg(a)}–${fmtKg(b)}`;
}

const recParaMotor = (r) => r && {
  acao: r.acao, cargaAtual: num(r.carga_atual), cargaProxima: num(r.carga_proxima), repsAtuais: r.reps_atuais || [],
  repsProximas: r.reps_proximas, requerRevisao: r.requer_revisao, motivo: r.motivo,
  cargaEscolhida: num(r.carga_escolhida), repsEscolhidas: r.reps_escolhidas,
};

/** Carga de trabalho validada: a da última sessão completa. */
function cargaValidada(pe, hist = historicoDe(pe)) {
  const v = hist.filter((h) => h.valida);
  return v.length ? v[v.length - 1].carga : null;
}

function cfgDe(pe) {
  return {
    min: pe.reps_min, max: pe.reps_max, series: pe.series, incremento: num(pe.incremento),
    cargasDisponiveis: (pe.cargas_disponiveis || []).map(Number), cargaInicial: num(pe.carga_inicial),
  };
}

/* A recomendação que vale para o próximo treino. As feitas pela regra antiga são recalculadas
   na hora, sem mexer no que está gravado; escolha do usuário fica como está. */
function recAtual(pe, h, hist) {
  if (h.rec.carga_escolhida == null && h.rec.versao_algoritmo !== P.VERSAO_ALGORITMO) {
    try { return avaliarNoHistorico(pe, h, hist) || recParaMotor(h.rec); } catch (e) { /* sem carga registrada */ }
  }
  return recParaMotor(h.rec);
}

/** A meta de hoje: a foto tirada no começo do exercício, ou a recomendação mais recente. */
function alvoDe(pe, sessaoId) {
  const hist = historicoDe(pe).filter((h) => h.e.sessao_id !== sessaoId);
  const comRec = hist.filter((h) => h.rec);
  const ult = comRec[comRec.length - 1];
  const cfg = cfgDe(pe);
  let alvo;
  if (!ult) alvo = P.alvoDaSessao(cfg, null);
  else {
    const rec = recAtual(pe, ult, hist);
    alvo = P.alvoDaSessao(cfg, rec, {
      diasParado: P.diasEntre(ult.data, hojeK()),
      piso: P.pisoDaCarga(hist.map((h) => h.motor), rec.cargaProxima ?? cfg.cargaInicial, cfg),
    });
  }
  if (sessaoId) {
    const e = linhaDe('exercicio_sessoes', idPar(sessaoId, pe.id));
    if (e && e.carga_recomendada != null && Array.isArray(e.reps_recomendadas)) {
      return { ...alvo, carga: num(e.carga_recomendada), reps: e.reps_recomendadas.slice() };
    }
  }
  return alvo;
}

/** O resultado da última vez antes desta sessão. */
function anteriorDe(pe, sessaoId) {
  const hist = historicoDe(pe).filter((h) => h.e.sessao_id !== sessaoId);
  return hist[hist.length - 1] || null;
}

function progressoDe(pe, hist = historicoDe(pe)) {
  const atual = cargaValidada(pe, hist) ?? num(pe.carga_inicial);
  return { atual, pct: P.progressoMeta(num(pe.carga_inicial), atual, num(pe.carga_meta)) };
}

const totalReps = (reps) => (reps || []).reduce((t, r) => t + r, 0);

/* A variação do 1RM médio entre duas sessões, curta: "+2,4%" ou "Carga nova". */
const fmtVariacao = (cmp) => {
  if (cmp.tipo === 'nova') return 'Carga nova';
  const n = Math.round(cmp.pct * 10) / 10;
  return `${n > 0 ? '+' : ''}${n.toLocaleString('pt-BR')}%`;
};

function analiseDe(pe, hist = historicoDe(pe)) {
  return P.analisarHistorico(hist, { limiarEstagnacao: pe.limiar_estagnacao || 3 });
}

/* =====================================================================
   4. SESSÃO
   ===================================================================== */

function criarSessaoTreino(dia, inicio) {
  const p = planoQueGuia();
  const doPlano = p && treinoDoPlano(p, dia) ? p : null;
  const s = {
    id: uuid(), plano_id: doPlano ? doPlano.id : null, treino: dia, data_prevista: chaveData(inicio),
    semana: doPlano ? tempoDe(doPlano).semana : null, inicio, fim: null, status: 'em_andamento', duracao_seg: null, notas: null,
  };
  gravarLinha('sessoes', s);
  return s;
}

/* Treino começado antes desta versão (sem sessão): ganha uma agora. */
function sessaoDoAtivo(a) {
  if (!a) return null;
  if (!a.sessao_id || !linhaDe('sessoes', a.sessao_id)) {
    const s = criarSessaoTreino(a.dia, a.inicio);
    a.sessao_id = s.id;
    store.gravar(CHAVES.ativo, a);
  }
  return linhaDe('sessoes', a.sessao_id);
}

/* A foto das metas do dia é tirada na primeira série do exercício. */
function garantirExSessao(pe, sessaoId) {
  const id = idPar(sessaoId, pe.id);
  let e = linhaDe('exercicio_sessoes', id);
  if (!e) {
    const alvo = alvoDe(pe, null);
    e = gravarLinha('exercicio_sessoes', {
      id, sessao_id: sessaoId, plano_exercicio_id: pe.id, plano_id: pe.plano_id,
      carga_recomendada: alvo.carga, reps_recomendadas: alvo.reps,
      tecnica_ok: true, esforco_ok: true, fadiga: false, dor: false, concluido_em: null, notas: null,
    });
  }
  return e;
}

/* Campos do plano numa série nova: sessão, exercício do plano, tipo e a meta daquela série. */
function camposDoPlanoNaSerie(a, nome, dia, aquecimento) {
  const s = sessaoDoAtivo(a);
  const campos = { sessao_id: s ? s.id : null, tipo: aquecimento ? 'aquecimento' : 'trabalho' };
  const pe = s && s.plano_id ? peDoExercicio(nome, dia) : null;
  if (!pe) return campos;
  const e = garantirExSessao(pe, s.id);
  const feitas = seriesDaExSessao(s.id, pe.id).filter(ehTrabalho).length;
  campos.plano_exercicio_id = pe.id;
  campos.carga_alvo = num(e.carga_recomendada);
  campos.reps_alvo = aquecimento ? null : (e.reps_recomendadas || [])[feitas] ?? null;
  return campos;
}

/** Roda o motor com o que foi registrado e grava a recomendação (mesmo id: sem duplicar). */
function concluirExercicio(pe, sessaoId) {
  const e = garantirExSessao(pe, sessaoId);
  const hist = historicoDe(pe);
  const h = hist.find((x) => x.e.id === e.id);
  if (!h) return null;
  let r;
  try {
    r = avaliarNoHistorico(pe, h, hist);
  } catch (err) {
    r = { acao: 'REVIEW_LOAD', cargaAtual: null, repsAtuais: h.reps, cargaProxima: num(e.carga_recomendada), repsProximas: null, motivo: 'Séries sem carga registrada: confira a carga para o motor poder decidir.', requerRevisao: true, versao: P.VERSAO_ALGORITMO };
  }
  if (!r) return null;
  if (!e.concluido_em) { e.concluido_em = agoraIso(); gravarLinha('exercicio_sessoes', e); }
  const antes = linhaDe('recomendacoes', e.id);
  // A escolha do usuário fica, menos a carga informada numa subida que deixou de existir.
  const mantem = antes && antes.carga_escolhida != null && !(subiu(antes) && !subiu(r));
  let repsEscolhidas = mantem ? antes.reps_escolhidas : null;
  const mudou = antes && JSON.stringify(antes.reps_atuais) !== JSON.stringify(r.repsAtuais);
  if (mantem && mudou && subiu(antes) && num(antes.carga_escolhida) > (r.cargaAtual || 0)) {
    repsEscolhidas = P.metaInicial(r.rmMedio, num(antes.carga_escolhida), cfgDe(pe)).reps;
  }
  return gravarLinha('recomendacoes', {
    id: e.id, exercicio_sessao_id: e.id, plano_exercicio_id: pe.id, plano_id: pe.plano_id,
    acao: r.acao, carga_atual: r.cargaAtual, carga_proxima: r.cargaProxima, reps_atuais: r.repsAtuais, reps_proximas: r.repsProximas,
    motivo: r.motivo, requer_revisao: r.requerRevisao, versao_algoritmo: r.versao,
    carga_escolhida: mantem ? antes.carga_escolhida : null, reps_escolhidas: repsEscolhidas,
    decisao: mantem ? antes.decisao : 'aceita', criado_em: antes ? antes.criado_em : agoraIso(),
  });
}

/* Todas as séries chegaram ao topo da faixa: hora de trocar de carga. */
const subiu = (rec) => !!rec && (rec.acao === 'INCREASE_WEIGHT' || rec.acao === 'EQUIPMENT_LIMIT');

/* Depois de cada série: com as séries de trabalho completas, a recomendação já sai (e se
   refaz se vier série extra ou correção). Se a carga sobe, a comemoração abre em seguida. */
function aposRegistrarSerie(serie) {
  if (!serie.plano_exercicio_id || !serie.sessao_id) return;
  const pe = linhaDe('plano_exercicios', serie.plano_exercicio_id);
  if (!pe) return;
  const id = idPar(serie.sessao_id, pe.id);
  const e = linhaDe('exercicio_sessoes', id);
  const feitas = seriesDaExSessao(serie.sessao_id, pe.id).filter(ehTrabalho).length;
  if (feitas >= pe.series || (e && e.concluido_em)) {
    const novo = !(e && e.concluido_em);
    const jaSubia = !novo && subiu(linhaDe('recomendacoes', id));
    const rec = concluirExercicio(pe, serie.sessao_id);
    if (novo) { estado.conclusaoNova = pe.id; vibrar(20); }
    if (subiu(rec) && !jaSubia) agendarSubida(pe, id);
  }
}

/* Fecha a sessão: exercícios que ficaram pela metade também ganham recomendação. */
function encerrarSessao(a, fimMs) {
  const s = a && a.sessao_id ? linhaDe('sessoes', a.sessao_id) : null;
  if (!s) return null;
  const doTreino = cache.filter((x) => x.sessao_id === s.id);
  const pes = [...new Set(doTreino.map((x) => x.plano_exercicio_id).filter(Boolean))];
  pes.forEach((id) => { const pe = linhaDe('plano_exercicios', id); if (pe) concluirExercicio(pe, s.id); });
  const fim = doTreino.length ? Math.max(fimMs, ...doTreino.map((x) => Date.parse(x.criado_em))) : fimMs;
  s.fim = new Date(Math.min(fim, fimMs)).toISOString();
  s.status = doTreino.length ? 'concluida' : 'cancelada';
  s.duracao_seg = Math.max(0, Math.round((Date.parse(s.fim) - Date.parse(s.inicio)) / 1000));
  gravarLinha('sessoes', s);
  return s;
}

/* Treino esquecido aberto (passou do limite): fecha no horário da última série, sem resumo. */
function encerrarSessaoEsquecida(a) {
  const doTreino = cache.filter((x) => x.sessao_id && x.sessao_id === a.sessao_id);
  const fim = doTreino.length ? Math.max(...doTreino.map((x) => Date.parse(x.criado_em))) : Date.parse(a.inicio);
  encerrarSessao(a, fim);
}

/* Ajuste manual da recomendação (carga e reps do próximo treino). */
function escolherRecomendacao(rec, carga, reps) {
  rec.carga_escolhida = carga;
  rec.reps_escolhidas = reps;
  rec.decisao = 'ajustada';
  gravarLinha('recomendacoes', rec);
  processarFila();
}

function voltarParaSugestao(rec) {
  rec.carga_escolhida = null;
  rec.reps_escolhidas = null;
  rec.decisao = 'aceita';
  gravarLinha('recomendacoes', rec);
  processarFila();
}

/* Séries corrigidas na Linha do tempo: refaz só a recomendação daquela sessão.
   As sessões seguintes guardaram as próprias metas e resultados e não mudam. */
function recalcularSessoes(idsSessao) {
  [...new Set(idsSessao.filter(Boolean))].forEach((sid) => {
    linhasDe('exercicio_sessoes').filter((e) => e.sessao_id === sid && e.concluido_em).forEach((e) => {
      const pe = linhaDe('plano_exercicios', e.plano_exercicio_id);
      if (pe) concluirExercicio(pe, sid);
    });
  });
}

/* =====================================================================
   5. TELAS DO TREINO
   ===================================================================== */

const ALTERNATIVAS_CHAVE = 'serie.alternativas';
const escolhaAlternativa = (grupo) => store.ler(ALTERNATIVAS_CHAVE, {})[grupo] || null;
function gravarEscolhaAlternativa(grupo, peId) {
  const t = store.ler(ALTERNATIVAS_CHAVE, {});
  t[grupo] = peId;
  store.gravar(ALTERNATIVAS_CHAVE, t);
}

/* Exercícios do plano no treino, com alternativas (leg press) num item só. */
function itensDoTreino(p, dia) {
  const itens = [];
  const grupos = new Map();
  exerciciosDoPlano(p, dia).forEach((pe) => {
    if (!pe.grupo_alternativo) { itens.push({ pe, opcoes: [pe] }); return; }
    if (!grupos.has(pe.grupo_alternativo)) {
      const item = { pe: null, opcoes: [], grupo: pe.grupo_alternativo };
      grupos.set(pe.grupo_alternativo, item);
      itens.push(item);
    }
    grupos.get(pe.grupo_alternativo).opcoes.push(pe);
  });
  itens.forEach((it) => {
    if (it.pe) return;
    const sid = (treinoAtivo() || {}).sessao_id;
    // Já começou uma das opções hoje: é ela. Senão, a última escolhida.
    const feita = sid && it.opcoes.find((o) => seriesDaExSessao(sid, o.id).length);
    it.pe = feita || it.opcoes.find((o) => o.id === escolhaAlternativa(it.grupo)) || it.opcoes[0];
  });
  return itens;
}

function sessaoAtivaDoDia(dia) {
  const a = treinoAtivo();
  return a && a.dia === dia ? a.sessao_id || null : null;
}

/** Desenha os exercícios do plano na lista do treino; devolve os nomes já desenhados. */
function renderTreinoPlano(lista, dia) {
  const feitos = new Set();
  const cab = $('#treino-plano');
  const p = planoQueGuia();
  const tr = p && treinoDoPlano(p, dia);
  cab.hidden = !tr;
  if (!tr) return feitos;

  const t = tempoDe(p);
  cab.innerHTML = `${ICONE.bandeira}<span></span>`;
  cab.lastChild.textContent = t.semana ? `${tr.nome} · semana ${t.semana} de ${t.semanas}` : `${tr.nome} · começa em ${t.diasParaComecar} ${t.diasParaComecar === 1 ? 'dia' : 'dias'}`;

  const sid = sessaoAtivaDoDia(dia);
  itensDoTreino(p, dia).forEach((it) => {
    it.opcoes.forEach((o) => feitos.add(o.nome.toLowerCase()));
    lista.appendChild(criarItemPlano(it, sid, dia));
  });
  return feitos;
}

function criarItemPlano(it, sid, dia) {
  const pe = it.pe;
  const alvo = alvoDe(pe, sid);
  const trab = sid ? seriesDaExSessao(sid, pe.id).filter(ehTrabalho) : [];
  const e = sid ? linhaDe('exercicio_sessoes', idPar(sid, pe.id)) : null;
  const { pct } = progressoDe(pe);
  const li = document.createElement('li');
  const btn = el('button', 'ex-item ex-plano');
  btn.type = 'button';
  btn.dataset.dia = dia;
  btn.dataset.nome = pe.nome;
  btn.innerHTML = `
    <span class="ex-info">
      <span class="ex-title"></span>
      <span class="ex-alvo"><b></b><span class="ex-alvo-reps"></span></span>
      <span class="ex-barra" aria-hidden="true"><i></i></span>
    </span>`;
  btn.querySelector('.ex-title').textContent = pe.nome;
  btn.querySelector('.ex-alvo b').textContent = kgTxt(alvo.carga, pe);
  btn.querySelector('.ex-alvo-reps').textContent = alvo.reps.join(' · ');
  btn.querySelector('.ex-barra i').style.width = `${Math.max(0, Math.min(100, pct ?? 0))}%`;
  if (alvo.aviso) btn.querySelector('.ex-alvo').insertAdjacentHTML('beforeend', `<span class="ex-aviso" title="Revisar">${ICONE.alerta}</span>`);
  if (extrasDe(pe.nome).foto) btn.prepend(criarFotoMini(pe.nome, dia, 'ex-foto-mini'));

  if (e && e.concluido_em) {
    btn.classList.add('is-concluido');
    btn.insertAdjacentHTML('beforeend', `<span class="ex-ok" aria-label="Concluído">${ICONE.check}</span>`);
  } else if (trab.length) {
    btn.insertAdjacentHTML('beforeend', `<span class="ex-count" aria-label="${trab.length} de ${pe.series} séries">${trab.length}/${pe.series}</span>`);
  } else {
    btn.insertAdjacentHTML('beforeend', '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>');
  }
  btn.setAttribute('aria-label', `${pe.nome}. Hoje ${kgTxt(alvo.carga, pe)}, ${alvo.reps.join(', ')} repetições${e && e.concluido_em ? ', concluído' : ''}`);

  if (it.opcoes.length > 1) {
    const troca = el('span', 'ex-alt');
    troca.setAttribute('role', 'group');
    troca.setAttribute('aria-label', `Escolher ${it.grupo}`);
    it.opcoes.forEach((o) => {
      const b = el('span', 'ex-alt-op', o.nome.replace(new RegExp(`^${it.grupo}\\s*`, 'i'), '') || o.nome);
      b.setAttribute('role', 'button');
      b.tabIndex = 0;
      b.setAttribute('aria-pressed', String(o.id === pe.id));
      const escolher = (ev) => {
        ev.stopPropagation();
        if (o.id === pe.id) return;
        vibrar(5);
        gravarEscolhaAlternativa(it.grupo, o.id);
        renderTreino();
      };
      b.addEventListener('click', escolher);
      b.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') escolher(ev); });
      b.addEventListener('pointerdown', (ev) => ev.stopPropagation());
      troca.appendChild(b);
    });
    btn.querySelector('.ex-info').appendChild(troca);
  }

  ligarLongPress(btn, () => abrirEdicao(pe.nome));
  btn.addEventListener('click', () => {
    if (btn.dataset.longpress) { delete btn.dataset.longpress; return; }
    abrirExercicio(pe.nome);
  });
  li.appendChild(btn);
  return li;
}

/* Valores iniciais das roletas: a meta da próxima série e a carga recomendada
   (ou a carga usada na série anterior de hoje, se você já mudou). */
function valoresIniciaisPlano(nome, dia) {
  const pe = peDoExercicio(nome, dia);
  if (!pe) return null;
  const sid = sessaoAtivaDoDia(dia);
  const alvo = alvoDe(pe, sid);
  const feitas = sid ? seriesDaExSessao(sid, pe.id) : [];
  const trab = feitas.filter(ehTrabalho);
  const ultTrab = trab[trab.length - 1];
  return { reps: alvo.reps[Math.min(trab.length, alvo.reps.length - 1)], carga: ultTrab ? ultTrab.carga_kg : alvo.carga };
}

function descansoDoPlano(nome, dia) {
  const pe = peDoExercicio(nome, dia);
  return pe ? pe.descanso_seg : null;
}

/* ---------- Painel do exercício (meta de hoje, série a série) ---------- */

function contextoExercicio() {
  const pe = peDoExercicio(estado.exercicio, estado.dia);
  if (!pe) return null;
  const sid = sessaoAtivaDoDia(estado.dia);
  const series = sid ? seriesDaExSessao(sid, pe.id) : [];
  return {
    pe, sid, series, trabalho: series.filter(ehTrabalho), aquecimento: series.filter((s) => !ehTrabalho(s)),
    alvo: alvoDe(pe, sid), anterior: anteriorDe(pe, sid),
    e: sid ? linhaDe('exercicio_sessoes', idPar(sid, pe.id)) : null,
  };
}

function textoCta() {
  const c = contextoExercicio();
  if (!c) return null;
  if (estado.aquecimento) return { main: 'Registrar aquecimento', sub: `· ${fmtSerie(estado.reps, cargaAtual())}` };
  const n = c.trabalho.length + 1;
  return { main: n > c.pe.series ? 'Série extra' : `Série ${n} de ${c.pe.series}`, sub: `· ${fmtSerie(estado.reps, cargaAtual())}` };
}

/* Contra a meta daquela série; com outra carga, vale o equivalente pelo 1RM. */
function indicador(serie, metaReps, metaCarga, pe) {
  if (metaReps == null) return 'igual';
  const c = num(serie.carga_kg);
  const reps = c > 0 && metaCarga > 0 ? Math.floor(P.repsEquivalentes(c, serie.repeticoes, metaCarga, cfgDe(pe)) + 1e-6) : serie.repeticoes;
  return reps > metaReps ? 'sobe' : reps === metaReps ? 'igual' : 'desce';
}

function renderPainelPlano() {
  const view = $('#view-exercicio');
  const c = contextoExercicio();
  view.classList.toggle('modo-plano', !!c);
  const painel = $('#plano-painel');
  const conc = $('#plano-conclusao');
  painel.hidden = !c;
  if (!c) { conc.hidden = true; view.classList.remove('is-concluido'); return; }

  const { pe, alvo, anterior, trabalho, aquecimento } = c;
  const { pct } = progressoDe(pe);
  painel.dataset.dia = estado.dia;
  painel.innerHTML = `
    <div class="pp-cab">
      <div class="pp-hoje">
        <span class="pp-rot">${ICONE.halter}<span>Hoje</span></span>
        <span class="pp-carga"><b></b><span>kg</span></span>
      </div>
      <div class="pp-meta">
        <span class="pp-rot">${ICONE.bandeira}<span class="pp-meta-kg"></span></span>
        <span class="pp-barra" aria-hidden="true"><i></i></span>
        <span class="pp-pct"></span>
      </div>
    </div>
    <div class="pp-aviso" hidden>${ICONE.alerta}<span></span></div>
    <div class="pp-tab" role="table" aria-label="Séries de hoje">
      <div class="pp-linha pp-head" role="row"><span role="columnheader">Série</span><span role="columnheader">Última</span><span role="columnheader">Meta</span><span role="columnheader">Hoje</span></div>
    </div>
    <div class="pp-rodape">
      <span class="pp-info">${ICONE.alvo}<span class="pp-faixa"></span></span>
      <span class="pp-info">${ICONE.relogio}<span class="pp-desc"></span></span>
      <button type="button" class="pp-aq" aria-pressed="false">${ICONE.fogo}<span>Aquecimento</span></button>
    </div>`;
  painel.querySelector('.pp-carga b').textContent = fmtKg(alvo.carga) + (SUFIXO_MODO[pe.modo_carga] || '');
  painel.querySelector('.pp-meta-kg').textContent = kgTxt(pe.carga_meta, pe);
  painel.querySelector('.pp-barra i').style.width = `${Math.max(0, Math.min(100, pct ?? 0))}%`;
  painel.querySelector('.pp-pct').textContent = pctTxt(pct);
  painel.querySelector('.pp-faixa').textContent = `${pe.reps_min}–${pe.reps_max}`;
  painel.querySelector('.pp-desc').textContent = fmtDescanso(pe.descanso_seg);
  const aviso = painel.querySelector('.pp-aviso');
  const cargaAnt = anterior && anterior.carga != null && anterior.carga !== alvo.carga ? anterior.carga : null;
  if (alvo.aviso || pe.carga_confirmada === false) {
    aviso.hidden = false;
    aviso.lastChild.textContent = alvo.aviso || 'Carga inicial ainda a confirmar: ajuste no plano se precisar.';
  }

  const tab = painel.querySelector('.pp-tab');
  aquecimento.forEach((s) => {
    const l = el('div', 'pp-linha is-aq');
    l.setAttribute('role', 'row');
    l.innerHTML = `<span role="cell" class="pp-n">${ICONE.fogo}</span><span role="cell"></span><span role="cell"></span><span role="cell"><button type="button" class="pp-feito"></button></span>`;
    l.querySelector('.pp-feito').textContent = fmtSerie(s.repeticoes, s.carga_kg);
    l.querySelector('.pp-feito').addEventListener('click', () => abrirEdicaoSerie(s.id));
    tab.appendChild(l);
  });
  const linhas = Math.max(pe.series, trabalho.length);
  for (let i = 0; i < linhas; i++) {
    const s = trabalho[i];
    const meta = alvo.reps[i];
    const l = el('div', 'pp-linha');
    l.setAttribute('role', 'row');
    if (!s && i === trabalho.length) l.classList.add('is-atual');
    if (s) l.classList.add('is-feita');
    l.innerHTML = '<span role="cell" class="pp-n"></span><span role="cell" class="pp-ult"></span><span role="cell" class="pp-alvo"></span><span role="cell" class="pp-hoje-c"></span>';
    l.querySelector('.pp-n').textContent = i + 1;
    const ult = anterior && anterior.trabalho[i];
    l.querySelector('.pp-ult').textContent = ult ? ult.repeticoes : '—';
    if (ult && ult.carga_kg != null && num(ult.carga_kg) !== anterior.carga) l.querySelector('.pp-ult').appendChild(el('small', null, `× ${fmtKg(ult.carga_kg)}`));
    l.querySelector('.pp-alvo').textContent = meta ?? (i >= pe.series ? 'extra' : '—');
    const cel = l.querySelector('.pp-hoje-c');
    if (s) {
      const tipo = indicador(s, meta, alvo.carga, pe);
      const b = el('button', `pp-feito is-${tipo}`);
      b.type = 'button';
      b.innerHTML = `<b></b>${s.carga_kg != null && s.carga_kg !== alvo.carga ? '<small></small>' : ''}<i aria-hidden="true">${tipo === 'sobe' ? ICONE.sobe : tipo === 'desce' ? ICONE.desce : ICONE.igual}</i>`;
      b.querySelector('b').textContent = s.repeticoes;
      if (b.querySelector('small')) b.querySelector('small').textContent = `× ${fmtKg(s.carga_kg)}`;
      b.setAttribute('aria-label', `Série ${i + 1}: ${fmtSerie(s.repeticoes, s.carga_kg)}${meta != null ? `, meta ${meta}` : ''}. Toque para corrigir`);
      b.addEventListener('click', () => abrirEdicaoSerie(s.id));
      cel.appendChild(b);
    } else {
      cel.textContent = '';
    }
    tab.appendChild(l);
  }
  if (cargaAnt != null) {
    const h = tab.querySelector('.pp-head span:nth-child(2)');
    h.textContent = `Última · ${fmtKg(cargaAnt)}`;
  }
  const aq = painel.querySelector('.pp-aq');
  aq.setAttribute('aria-pressed', String(!!estado.aquecimento));
  aq.addEventListener('click', () => {
    vibrar(5);
    estado.aquecimento = !estado.aquecimento;
    aq.setAttribute('aria-pressed', String(estado.aquecimento));
    renderControles();
  });

  renderConclusao(c);
}

/* ---------- Cartão de conclusão do exercício ---------- */

function renderConclusao(c) {
  const conc = $('#plano-conclusao');
  const view = $('#view-exercicio');
  const concluido = !!(c.e && c.e.concluido_em);
  const rec = concluido ? linhaDe('recomendacoes', c.e.id) : null;
  const mostrar = concluido && rec && estado.extraAberto !== c.pe.id;
  conc.hidden = !mostrar;
  view.classList.toggle('is-concluido', !!mostrar);
  if (!mostrar) return;

  const { pe, e, anterior } = c;
  const rot = P.ROTULOS[rec.acao] || { curto: rec.acao, tom: 'revisar' };
  const atual = historicoDe(pe).find((h) => h.e.id === e.id);
  if (!atual) { conc.hidden = true; return; }
  const cmp = P.compararSessoes(atual, anterior);
  const escolhida = rec.carga_escolhida != null;
  const proxCarga = escolhida ? num(rec.carga_escolhida) : num(rec.carga_proxima);
  const proxReps = escolhida ? rec.reps_escolhidas : rec.reps_proximas;

  conc.dataset.tom = rot.tom;
  conc.innerHTML = `
    <div class="pc-topo">
      <span class="pc-check">${ICONE.check}</span>
      <strong class="pc-nome"></strong>
    </div>
    <div class="pc-comp">
      <div class="pc-col"><span class="pc-rot">Antes</span><b class="pc-ant"></b><span class="pc-tot pc-tot-ant"></span></div>
      <span class="pc-seta" aria-hidden="true">${ICONE.seta}</span>
      <div class="pc-col"><span class="pc-rot">Hoje</span><b class="pc-hoje"></b><span class="pc-tot pc-tot-hoje"></span></div>
      <span class="pc-delta"></span>
    </div>
    <div class="pc-rec">
      <div class="pc-rec-topo"><span class="pc-acao"></span><span class="pc-ajustada" hidden>${ICONE.editar}Ajustado por você</span></div>
      <div class="pc-prox"><b class="pc-prox-carga"></b><span class="pc-prox-reps"></span></div>
      <p class="pc-motivo"></p>
      <div class="pc-acoes"></div>
      <div class="pc-ajuste" hidden></div>
    </div>
    <div class="pc-botoes">
      <button type="button" class="pc-extra">${ICONE.mais}<span>Série extra</span></button>
      <button type="button" class="btn-pri pc-seguir"></button>
    </div>`;
  conc.querySelector('.pc-nome').textContent = `${pe.nome} concluído`;
  conc.querySelector('.pc-ant').textContent = anterior ? fmtReps(anterior.reps) : 'Primeira vez';
  conc.querySelector('.pc-tot-ant').textContent = anterior ? `${totalReps(anterior.reps)} reps · ${fmtCargas(anterior.trabalho)} kg` : '';
  conc.querySelector('.pc-hoje').textContent = fmtReps(atual.reps);
  conc.querySelector('.pc-tot-hoje').textContent = `${totalReps(atual.reps)} reps · ${fmtCargas(atual.trabalho)} kg`;
  const delta = conc.querySelector('.pc-delta');
  if (cmp.tipo === 'novo') delta.remove();
  else {
    delta.classList.add(`is-${cmp.tipo}`);
    delta.textContent = fmtVariacao(cmp);
    delta.setAttribute('aria-label', cmp.tipo === 'nova' ? 'Carga nova' : `${fmtVariacao(cmp)} no 1RM médio`);
  }

  conc.querySelector('.pc-acao').textContent = rot.curto;
  conc.querySelector('.pc-ajustada').hidden = !escolhida;
  conc.querySelector('.pc-prox-carga').textContent = proxCarga == null ? 'Sem sugestão' : kgTxt(proxCarga, pe);
  conc.querySelector('.pc-prox-reps').textContent = proxReps ? fmtReps(proxReps) : 'Revisão manual';
  conc.querySelector('.pc-motivo').textContent = rec.motivo || '';

  const acoes = conc.querySelector('.pc-acoes');
  const botao = (txt, fn, classe = '') => {
    const b = el('button', `pc-acao-btn ${classe}`, txt);
    b.type = 'button';
    b.addEventListener('click', () => { vibrar(8); fn(); });
    acoes.appendChild(b);
  };
  const cfg = cfgDe(pe);
  const cargaMeta = num(e.carga_recomendada) ?? atual.carga;
  const repsMantidas = () => {
    const l = P.metaMantida(atual.reps.slice(0, pe.series), cfg, P.pisoDaCarga([atual.motor], cargaMeta, cfg));
    while (l.length < pe.series) l.push(pe.reps_min);
    return l;
  };
  if (subiu(rec)) botao('Informar peso', () => abrirSubida(pe, e.id));
  if (rec.acao === 'DECREASE_WEIGHT') {
    botao('Manter carga', () => { escolherRecomendacao(rec, cargaMeta, repsMantidas()); renderPainelPlano(); });
  }
  if (escolhida) botao('Usar sugestão', () => { voltarParaSugestao(rec); renderPainelPlano(); });
  botao('Ajustar', () => abrirAjuste(conc.querySelector('.pc-ajuste'), pe, rec, proxCarga ?? atual.carga, proxReps || repsMantidas()), 'is-sec');

  const proximo = proximoExercicioDoTreino(pe);
  const seguir = conc.querySelector('.pc-seguir');
  seguir.innerHTML = proximo ? `<span></span>${ICONE.seta}` : '<span>Voltar ao treino</span>';
  if (proximo) seguir.firstChild.textContent = proximo.nome;
  seguir.setAttribute('aria-label', proximo ? `Próximo exercício: ${proximo.nome}` : 'Voltar ao treino');
  seguir.addEventListener('click', () => {
    vibrar(8);
    if (proximo) trocarExercicio(proximo.nome);
    else voltar();
  });
  conc.querySelector('.pc-extra').addEventListener('click', () => {
    vibrar(5);
    estado.extraAberto = pe.id;
    renderExercicio();
    posicionarRoletas();
  });

  if (estado.conclusaoNova === pe.id) {
    estado.conclusaoNova = null;
    const reduzido = MOVE_REDUZIDO();
    if (!reduzido) {
      [...conc.children].forEach((x, i) => x.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
        { duration: 280, delay: i * 45, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'backwards' }));
    }
    // A recomendação aparece logo abaixo da tabela: a tela desce até ela.
    setTimeout(() => conc.scrollIntoView({ block: 'nearest', behavior: reduzido ? 'auto' : 'smooth' }), 320);
  }
}

/* ---------- Subiu de peso: comemora e pergunta a próxima carga da máquina ---------- */

let subida = null;

/* Espera o retorno do botão "Registrar" antes de cobrir a tela. */
function agendarSubida(pe, recId) {
  setTimeout(() => {
    if (estado.tela === 'exercicio' && estado.exercicio.toLowerCase() === pe.nome.toLowerCase() && !sheetAberto) abrirSubida(pe, recId);
  }, 950);
}

const PERGUNTA_CARGA = { Halteres: 'Próximo halter disponível', Barra: 'Próximo peso na barra' };

function abrirSubida(pe, recId) {
  const rec = linhaDe('recomendacoes', recId);
  const hist = historicoDe(pe);
  const h = hist.find((x) => x.e.id === recId);
  if (!rec || !h) return;
  const r = avaliarNoHistorico(pe, h, hist);
  if (!subiu(r)) return;
  const atual = num(h.e.carga_recomendada) ?? r.cargaAtual;
  const cfg = cfgDe(pe);
  const passo = cfg.incremento;
  const sugerida = r.acao === 'INCREASE_WEIGHT' ? r.cargaProxima : null;
  subida = { pe, rec, r, atual, sugerida, carga: num(rec.carga_escolhida) ?? sugerida };
  const corpo = $('#subida-corpo');
  corpo.innerHTML = `
    <div class="sb-topo">
      <span class="sb-trofeu">${ICONE.trofeu}<span class="sb-festa" aria-hidden="true">${'<i></i>'.repeat(12)}</span></span>
      <h2 id="subida-titulo">Subiu de peso!</h2>
      <p class="sb-nome"></p>
    </div>
    <div class="sb-ideal">${ICONE.alvo}<span>Ideal</span><b></b></div>
    <label class="sb-rot" for="subida-carga"></label>
    <div class="sb-campo">
      <button type="button" data-d="-1" aria-label="Menos peso">−</button>
      <span class="sb-valor"><input id="subida-carga" type="text" inputmode="decimal" autocomplete="off" enterkeyhint="done" maxlength="7"><span>kg</span></span>
      <button type="button" data-d="1" aria-label="Mais peso">+</button>
    </div>
    <div class="sb-meta" aria-live="polite"><span class="sb-meta-rot">Meta</span><b></b><p></p></div>
    <button type="button" class="btn-pri sb-usar"></button>
    <button type="button" class="nav-txt sb-depois">Agora não</button>`;
  corpo.querySelector('.sb-nome').textContent = pe.nome;
  corpo.querySelector('.sb-ideal b').textContent = kgTxt(Math.round(r.cargaIdeal * 10) / 10, pe);
  corpo.querySelector('.sb-rot').textContent = PERGUNTA_CARGA[pe.equipamento] || 'Próximo peso na máquina';
  const input = $('#subida-carga');
  input.value = subida.carga == null ? '' : fmtKg(subida.carga);
  input.addEventListener('input', () => { subida.carga = lerNumero(input.value); renderSubida(); });
  input.addEventListener('focus', () => input.select());
  input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); input.blur(); } });
  corpo.querySelectorAll('.sb-campo button').forEach((b) => b.addEventListener('click', () => {
    vibrar(3);
    const base = subida.carga > 0 ? subida.carga : atual;
    const viz = P.cargaVizinha(Math.round(base * 1000), b.dataset.d === '1' ? 'up' : 'down', Math.round(passo * 1000), null) / 1000;
    if (viz <= atual) return;
    subida.carga = viz;
    input.value = fmtKg(viz);
    renderSubida();
  }));
  corpo.querySelector('.sb-usar').addEventListener('click', confirmarSubida);
  corpo.querySelector('.sb-depois').addEventListener('click', fecharSheet);
  renderSubida();
  mostrarSheet($('#sheet-subida'));
  $('#sheet-subida').classList.toggle('is-festa', !MOVE_REDUZIDO());
  vibrar(30);
  $('#anuncio').textContent = `Subiu de peso em ${pe.nome}. Informe o próximo peso disponível.`;
}

/* A meta se refaz a cada número digitado. Peso inválido ou grande demais trava o botão. */
function renderSubida() {
  const { pe, r, atual, carga } = subida;
  const corpo = $('#subida-corpo');
  const meta = corpo.querySelector('.sb-meta');
  const usar = corpo.querySelector('.sb-usar');
  const valida = carga > atual && carga <= 999;
  const m = valida ? P.metaInicial(r.rmMedio, carga, cfgDe(pe)) : null;
  subida.reps = m && !m.pesada ? m.reps : null;
  $('#subida-carga').style.width = `${Math.max(2, $('#subida-carga').value.length) + 0.3}ch`;
  meta.dataset.tom = subida.reps ? 'up' : 'revisar';
  meta.querySelector('b').textContent = subida.reps ? fmtReps(m.reps) : '—';
  meta.querySelector('p').textContent = !valida ? `Precisa ser mais que ${kgTxt(atual, pe)}.`
    : m.pesada ? `Pesado demais por enquanto. Escolha menos ou siga com ${kgTxt(atual, pe)}.`
      : m.previstas < pe.reps_min ? 'Começa com menos reps e sobe 1 por treino.' : '';
  usar.disabled = !subida.reps;
  usar.textContent = subida.reps ? `Usar ${kgTxt(carga, pe)}` : 'Usar';
}

function confirmarSubida() {
  if (!subida || !subida.reps) return;
  const { pe, rec, carga, sugerida, reps } = subida;
  if (carga === sugerida) voltarParaSugestao(rec);
  else escolherRecomendacao(rec, carga, reps);
  // Com lista de cargas cadastrada, a informada passa a fazer parte dela.
  if ((pe.cargas_disponiveis || []).length && !pe.cargas_disponiveis.map(Number).includes(carga)) {
    pe.cargas_disponiveis = [...pe.cargas_disponiveis.map(Number), carga].sort((a, b) => a - b);
    gravarLinha('plano_exercicios', pe);
    processarFila();
  }
  subida = null;
  vibrar(15);
  fecharSheet();
  renderPainelPlano();
  $('#anuncio').textContent = `Próximo treino: ${kgTxt(carga, pe)}, ${reps.join(', ')} repetições`;
}

/* Ajustar a recomendação: carga em passos do incremento e reps de cada série. */
function abrirAjuste(box, pe, rec, carga, reps) {
  box.hidden = false;
  const estadoAj = { carga, reps: reps.slice(0, pe.series) };
  while (estadoAj.reps.length < pe.series) estadoAj.reps.push(pe.reps_min);
  const passo = num(pe.incremento) || 2.5;
  const desenhar = () => {
    box.innerHTML = `
      <div class="aj-linha"><span class="aj-rot">${ICONE.halter}Carga</span>
        <span class="aj-passo"><button type="button" data-k="c" data-d="-1" aria-label="Menos carga">−</button><b></b><button type="button" data-k="c" data-d="1" aria-label="Mais carga">+</button></span></div>
      <div class="aj-reps"></div>
      <div class="aj-fim"><button type="button" class="pc-acao-btn is-sec aj-cancelar">Cancelar</button><button type="button" class="pc-acao-btn aj-salvar">Salvar</button></div>`;
    box.querySelector('.aj-passo b').textContent = kgTxt(estadoAj.carga, pe);
    const rr = box.querySelector('.aj-reps');
    estadoAj.reps.forEach((r, i) => {
      const s = el('span', 'aj-passo');
      s.innerHTML = `<button type="button" data-k="${i}" data-d="-1" aria-label="Menos repetições na série ${i + 1}">−</button><b></b><button type="button" data-k="${i}" data-d="1" aria-label="Mais repetições na série ${i + 1}">+</button>`;
      s.querySelector('b').textContent = r;
      rr.appendChild(s);
    });
    box.querySelectorAll('[data-k]').forEach((b) => b.addEventListener('click', () => {
      vibrar(3);
      const d = Number(b.dataset.d);
      if (b.dataset.k === 'c') {
        const lista = (pe.cargas_disponiveis || []).map(Number).sort((x, y) => x - y);
        const m = Math.round(estadoAj.carga * 1000);
        const prox = P.cargaVizinha(m, d > 0 ? 'up' : 'down', Math.round(passo * 1000), lista.length ? lista : null) / 1000;
        estadoAj.carga = prox;
      } else {
        const i = Number(b.dataset.k);
        estadoAj.reps[i] = Math.max(1, Math.min(60, estadoAj.reps[i] + d));
      }
      desenhar();
    }));
    box.querySelector('.aj-cancelar').addEventListener('click', () => { box.hidden = true; box.innerHTML = ''; });
    box.querySelector('.aj-salvar').addEventListener('click', () => {
      vibrar(10);
      escolherRecomendacao(rec, estadoAj.carga, estadoAj.reps);
      renderPainelPlano();
    });
  };
  desenhar();
}

function proximoExercicioDoTreino(pe) {
  const p = linhaDe('planos', pe.plano_id);
  if (!p) return null;
  const sid = sessaoAtivaDoDia(estado.dia);
  const itens = itensDoTreino(p, pe.treino).map((it) => it.pe);
  const i = itens.findIndex((x) => x.id === pe.id || (pe.grupo_alternativo && x.grupo_alternativo === pe.grupo_alternativo));
  const depois = [...itens.slice(i + 1), ...itens.slice(0, Math.max(0, i))];
  return depois.find((x) => !(sid && (linhaDe('exercicio_sessoes', idPar(sid, x.id)) || {}).concluido_em)) || null;
}

/* Vai para outro exercício sem empilhar telas: voltar continua levando ao treino. */
function trocarExercicio(nome) {
  estado.extraAberto = null;
  estado.aquecimento = false;
  const tela = $('#view-exercicio');
  const aplicar = () => {
    abrirExercicioSemNavegar(nome);
    history.replaceState({ tela: 'exercicio', dia: estado.dia, exercicio: nome }, '');
    renderExercicio();
    posicionarRoletas();
    renderDescanso();
    tela.scrollTop = 0;
  };
  if (MOVE_REDUZIDO()) { aplicar(); return; }
  tela.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(-16px)' }], { duration: 120, easing: 'ease-in' }).finished
    .then(() => {
      aplicar();
      tela.animate([{ opacity: 0, transform: 'translateX(16px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
    }).catch(aplicar);
}

/* ---------- Corrigir uma série ---------- */

let serieEditada = null;
let roletaSerieReps = null;
let roletaSerieCarga = null;

function abrirEdicaoSerie(id) {
  const s = cache.find((x) => x.id === id);
  if (!s) return;
  serieEditada = { ...s };
  vibrar(5);
  const corpo = $('#serie-corpo');
  corpo.innerHTML = `
    <section class="roletas"><div class="roleta-campo"><span class="eyebrow">Repetições</span><div id="roleta-serie-reps"></div></div>
      <div class="roleta-campo"><span class="eyebrow">Carga</span><div id="roleta-serie-carga"></div></div></section>
    <section class="ed-bloco"><span class="eyebrow ed-tit">${ICONE.fogo}Tipo</span><div class="dia-chips se-chips" data-campo="tipo"></div></section>
    <section class="ed-bloco"><span class="eyebrow ed-tit">${ICONE.esforco}Reps na reserva (RIR)</span><div class="dia-chips se-chips" data-campo="rir"></div></section>
    <label class="ed-bloco"><span class="eyebrow ed-tit">${ICONE.editar}Observação</span>
      <textarea class="ed-nota" id="serie-nota" rows="2" maxlength="200" placeholder="Ex.: pegada mais aberta" autocapitalize="sentences"></textarea></label>
    <button type="button" class="btn-remover" id="serie-remover">Remover série</button>`;
  const opcoes = {
    tipo: [['trabalho', 'Trabalho'], ['aquecimento', 'Aquecimento']],
    rir: [[null, '—'], [0, '0'], [1, '1'], [2, '2'], [3, '3'], [4, '4+']],
  };
  corpo.querySelectorAll('.se-chips').forEach((g) => {
    const campo = g.dataset.campo;
    g.style.setProperty('--n', opcoes[campo].length);
    const pintar = () => g.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(opcoes[campo][i][0] === (serieEditada[campo] ?? (campo === 'tipo' ? 'trabalho' : null)))));
    opcoes[campo].forEach(([v, t]) => {
      const b = el('button', null, t);
      b.type = 'button';
      b.addEventListener('click', () => { vibrar(5); serieEditada[campo] = v; pintar(); });
      g.appendChild(b);
    });
    pintar();
  });
  $('#serie-nota').value = serieEditada.nota || '';
  $('#serie-remover').addEventListener('click', removerSerieEditada);
  // O número que o usuário vê é o da série de trabalho; aquecimento tem nome próprio.
  const irmas = s.sessao_id && s.plano_exercicio_id ? seriesDaExSessao(s.sessao_id, s.plano_exercicio_id) : null;
  $('#serie-titulo').textContent = !ehTrabalho(s) ? 'Aquecimento'
    : irmas ? `Série ${irmas.filter(ehTrabalho).findIndex((x) => x.id === s.id) + 1}` : `Série ${s.numero_serie}`;
  mostrarSheet($('#sheet-serie'));
  $('#sheet-serie').scrollTop = 0;
  roletaSerieReps = criarRoleta($('#roleta-serie-reps'), { valores: VALORES_REPS, fmt: String, unid: 'reps', rotulo: 'Repetições', aoMudar: (v) => { serieEditada.repeticoes = v; } });
  roletaSerieCarga = criarRoleta($('#roleta-serie-carga'), { valores: VALORES_CARGA, fmt: fmtCargaRoleta, unid: 'kg', rotulo: 'Carga em kg', aoMudar: (v) => { serieEditada.carga_kg = v; } });
  requestAnimationFrame(() => { roletaSerieReps.definir(s.repeticoes); roletaSerieCarga.definir(s.carga_kg); });
}

function salvarSerieEditada() {
  if (!serieEditada) { fecharSheet(); return; }
  const s = cache.find((x) => x.id === serieEditada.id);
  if (!s) { fecharSheet(); return; }
  serieEditada.nota = $('#serie-nota').value.trim().slice(0, 200) || null;
  ['repeticoes', 'carga_kg', 'tipo', 'rir', 'qualidade', 'nota'].forEach((k) => { s[k] = serieEditada[k] ?? (k === 'tipo' ? 'trabalho' : null); });
  gravarCache();
  enfileirarUpsert(s);
  recalcularSessoes([s.sessao_id]);
  serieEditada = null;
  vibrar(12);
  fecharSheet();
  atualizarTelaComDados();
  processarFila();
}

function removerSerieEditada() {
  if (!serieEditada) return;
  const id = serieEditada.id;
  const s = cache.find((x) => x.id === id);
  if (!s || !confirm(`Remover a série ${s.numero_serie} (${fmtSerie(s.repeticoes, s.carga_kg)})?`)) return;
  cache = cache.filter((x) => x.id !== id);
  gravarCache();
  enfileirarDelete(id);
  recalcularSessoes([s.sessao_id]);
  serieEditada = null;
  vibrar(15);
  fecharSheet();
  atualizarTelaComDados();
  processarFila();
}

/* ---------- Resumo do treino: a parte do plano ---------- */

function resumoDoPlano(sessaoId) {
  const s = linhaDe('sessoes', sessaoId);
  if (!s || !s.plano_id) return null;
  const p = linhaDe('planos', s.plano_id);
  if (!p) return null;
  const itens = linhasDe('exercicio_sessoes').filter((e) => e.sessao_id === sessaoId).map((e) => {
    const pe = linhaDe('plano_exercicios', e.plano_exercicio_id);
    if (!pe) return null;
    const trab = seriesDaExSessao(sessaoId, pe.id).filter(ehTrabalho);
    if (!trab.length) return null;
    const hist = historicoDe(pe);
    const atual = hist.find((h) => h.e.id === e.id);
    const anterior = hist.filter((h) => h.inicio < atual.inicio).pop() || null;
    const metas = trab.map((x, i) => ({ meta: (e.reps_recomendadas || [])[i], serie: x })).filter((m) => m.meta != null);
    const batidas = metas.filter((m) => indicador(m.serie, m.meta, num(e.carga_recomendada), pe) !== 'desce').length;
    const volHoje = P.volume(trab.map((x) => ({ carga: x.carga_kg, reps: x.repeticoes })));
    const volAnt = anterior ? P.volume(anterior.trabalho.map((x) => ({ carga: x.carga_kg, reps: x.repeticoes }))) : null;
    return { pe, e, atual, anterior, cmp: P.compararSessoes(atual, anterior), rec: linhaDe('recomendacoes', e.id), metas: metas.length, batidas, volHoje, volAnt, ordem: DIAS.indexOf(pe.treino) * 100 + pe.ordem };
  }).filter(Boolean).sort((a, b) => a.ordem - b.ordem);
  const metas = itens.reduce((t, x) => t + x.metas, 0);
  const batidas = itens.reduce((t, x) => t + x.batidas, 0);
  const comparaveis = itens.filter((x) => x.volAnt != null);
  return {
    plano: p, semana: s.semana, itens,
    pctMetas: metas ? (batidas / metas) * 100 : null,
    evoluiu: itens.filter((x) => x.cmp.tipo === 'sobe' || x.cmp.tipo === 'nova').length,
    manteve: itens.filter((x) => x.cmp.tipo === 'igual').length,
    caiu: itens.filter((x) => x.cmp.tipo === 'desce').length,
    volVar: comparaveis.length ? comparaveis.reduce((t, x) => t + x.volHoje - x.volAnt, 0) : null,
  };
}

function renderResumoPlano(r) {
  const box = $('#resumo-plano');
  const rp = r.plano;
  box.hidden = !rp;
  if (!rp) return;
  box.innerHTML = `
    <p class="rp-semana">${ICONE.bandeira}<span></span></p>
    <div class="rp-stats">
      <div><span>${ICONE.alvo}Metas</span><b class="rp-metas"></b></div>
      <div><span>${ICONE.halter}Reps</span><b class="rp-reps"></b></div>
    </div>
    <div class="rp-evol">
      <span class="is-sobe">${ICONE.sobe}<b></b><span>evoluíram</span></span>
      <span class="is-igual">${ICONE.igual}<b></b><span>mantiveram</span></span>
      <span class="is-desce">${ICONE.desce}<b></b><span>caíram</span></span>
    </div>
    <h3 class="rp-tit">${ICONE.seta}<span>Próximo treino</span></h3>
    <div class="rp-recs"></div>`;
  box.querySelector('.rp-semana span').textContent = rp.semana ? `Semana ${rp.semana} de ${rp.plano.semanas} · ${rp.plano.nome}` : rp.plano.nome;
  box.querySelector('.rp-metas').textContent = pctTxt(rp.pctMetas);
  box.querySelector('.rp-reps').textContent = r.reps.toLocaleString('pt-BR');
  const ev = box.querySelectorAll('.rp-evol b');
  ev[0].textContent = rp.evoluiu;
  ev[1].textContent = rp.manteve;
  ev[2].textContent = rp.caiu;
  // Primeira vez de todos: não há com o que comparar, então a faixa some.
  box.querySelector('.rp-evol').hidden = !(rp.evoluiu + rp.manteve + rp.caiu);
  ev[0].parentElement.classList.toggle('is-sobe', rp.evoluiu > 0);
  const recs = box.querySelector('.rp-recs');
  rp.itens.forEach((x) => {
    const rec = x.rec;
    const rot = rec ? P.ROTULOS[rec.acao] || { curto: rec.acao, tom: 'revisar' } : { curto: '—', tom: 'neutro' };
    const escolhida = rec && rec.carga_escolhida != null;
    const pc = rec ? (escolhida ? num(rec.carga_escolhida) : num(rec.carga_proxima)) : null;
    const pr = rec ? (escolhida ? rec.reps_escolhidas : rec.reps_proximas) : null;
    const l = el('div', 'rp-rec');
    l.dataset.tom = rot.tom;
    l.innerHTML = `<span class="rp-nome"></span><span class="rp-pill"></span>
      <span class="rp-hoje"></span><span class="rp-seta" aria-hidden="true">${ICONE.seta}</span><span class="rp-prox"></span>`;
    l.querySelector('.rp-nome').textContent = x.pe.nome;
    l.querySelector('.rp-pill').textContent = escolhida ? 'Ajustado' : rot.curto;
    l.querySelector('.rp-hoje').textContent = `${fmtCargas(x.atual.trabalho)} · ${x.atual.reps.join('/')}`;
    l.querySelector('.rp-prox').textContent = pc == null ? 'Revisar' : `${fmtKg(pc)} · ${pr ? pr.join('/') : 'revisar'}`;
    l.setAttribute('aria-label', `${x.pe.nome}: hoje ${fmtCargas(x.atual.trabalho)} kg ${fmtReps(x.atual.reps)}. Próximo ${pc == null ? 'revisar' : `${kgTxt(pc)} ${pr ? fmtReps(pr) : ''}`}. ${rot.curto}`);
    recs.appendChild(l);
  });
}

/* Reabre o resumo de um treino passado pela Linha do tempo. */
function abrirResumoDoDia(k, dia) {
  const series = cache.filter((s) => s.dia_treino === dia && chaveData(s.criado_em) === k);
  if (!series.length) return;
  const contagem = new Map();
  series.forEach((s) => { if (s.sessao_id) contagem.set(s.sessao_id, (contagem.get(s.sessao_id) || 0) + 1); });
  const sid = [...contagem.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const sessao = linhaDe('sessoes', sid);
  const inicio = sessao ? sessao.inicio : series.reduce((m, s) => (s.criado_em < m ? s.criado_em : m), series[0].criado_em);
  const fim = sessao && sessao.fim ? Date.parse(sessao.fim) : Math.max(...series.map((s) => Date.parse(s.criado_em)));
  vibrar(8);
  abrirResumo(montarResumo({ dia, inicio, sessao_id: sid }, series, fim), { titulo: 'Resumo do treino' });
}

/* =====================================================================
   6. ABA PLANO
   Três números sempre separados: tempo do plano, adesão aos treinos e progresso de carga.
   ===================================================================== */

const corVar = (nome) => getComputedStyle(document.documentElement).getPropertyValue(nome).trim() || '#888';
estado.planoTreino = 'A';
estado.planoVolume = 'semana';

function dadosDoPlano(p) {
  return exerciciosDoPlano(p).map((pe) => {
    const hist = historicoDe(pe);
    const prog = progressoDe(pe, hist);
    return { pe, hist, analise: analiseDe(pe, hist), atual: prog.atual, pct: prog.pct, alvo: alvoDe(pe, null) };
  });
}

/* Exercício alternativo nunca usado não conta como meta não atingida. */
const elegiveis = (dados) => dados.filter((d) => !d.pe.grupo_alternativo || d.hist.length
  || !dados.some((o) => o !== d && o.pe.grupo_alternativo === d.pe.grupo_alternativo && o.hist.length));

function progressoGeral(dados) {
  const v = elegiveis(dados).map((d) => d.pct).filter((x) => x != null);
  return v.length ? v.reduce((t, x) => t + x, 0) / v.length : null;
}

const seriesDoPlano = (p) => {
  const ids = new Set(linhasDe('sessoes').filter((s) => s.plano_id === p.id).map((s) => s.id));
  return cache.filter((s) => ids.has(s.sessao_id) && s.plano_exercicio_id && ehTrabalho(s));
};

function anel(pct, cor, rotulo, valor, sub) {
  const box = el('div', 'pl-anel');
  const v = pct == null ? 0 : Math.max(0, Math.min(100, pct));
  box.innerHTML = `
    <svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="27" class="pl-anel-trilha"/>
      <circle cx="32" cy="32" r="27" class="pl-anel-arco" pathLength="100" stroke-dasharray="${v} 100" style="stroke:${cor}${v ? '' : ';opacity:0'}"/></svg>
    <b></b><span class="pl-anel-rot"></span><span class="pl-anel-sub"></span>`;
  box.querySelector('b').textContent = valor;
  box.querySelector('.pl-anel-rot').textContent = rotulo;
  box.querySelector('.pl-anel-sub').textContent = sub || '';
  box.setAttribute('aria-label', `${rotulo}: ${valor}${sub ? `, ${sub}` : ''}`);
  return box;
}

function cartao(classe, titulo, icone) {
  const c = el('section', `gr-card pl-card ${classe || ''}`);
  if (titulo) {
    const h = el('h2', 'gr-titulo pl-titulo');
    h.innerHTML = `${icone || ''}<span></span>`;
    h.lastChild.textContent = titulo;
    c.appendChild(h);
  }
  return c;
}

function botaoAcao(rotulo, icone, fn, classe = '') {
  const b = el('button', `pl-acao ${classe}`);
  b.type = 'button';
  b.innerHTML = `${icone}<span></span>`;
  b.lastChild.textContent = rotulo;
  b.addEventListener('click', () => { vibrar(8); fn(); });
  return b;
}

function renderPlano() {
  const box = $('#plano-conteudo');
  const frag = document.createDocumentFragment();
  const p = planoAtual();
  if (!p) {
    const c = cartao('pl-vazio', 'Nenhum plano em andamento', ICONE.bandeira);
    c.appendChild(el('p', 'pl-texto', 'Crie um plano com início, fim, treinos ABCD e metas de carga. O app recomenda a carga e as repetições de cada treino.'));
    c.appendChild(botaoAcao('Novo plano', ICONE.mais, () => abrirEditorPlano(null), 'is-pri'));
    if (!planos().length) c.appendChild(botaoAcao('Lean Bulk — 16 semanas', ICONE.bandeira, () => { criarPlanoInicial(); processarFila(); renderPlano(); }));
    frag.appendChild(c);
    frag.appendChild(cartaoAnteriores(null));
    box.replaceChildren(frag);
    return;
  }
  const dados = dadosDoPlano(p);
  frag.appendChild(cartaoHero(p, dados));
  frag.appendChild(cartaoProximo(p));
  const al = cartaoAlertas(p, dados);
  if (al) frag.appendChild(al);
  frag.appendChild(cartaoIndicadores(p, dados));
  frag.appendChild(cartaoVolume(p));
  frag.appendChild(cartaoGrupos(p));
  frag.appendChild(cartaoFicha(p, dados));
  frag.appendChild(cartaoAcoes(p));
  const ant = cartaoAnteriores(p);
  if (ant.childElementCount > 1) frag.appendChild(ant);
  box.replaceChildren(frag);
}

function cartaoHero(p, dados) {
  const t = tempoDe(p);
  const c = cartao('pl-hero');
  c.innerHTML = `
    <div class="pl-hero-topo"><span class="pl-status"></span><h2 class="pl-nome"></h2></div>
    <div class="pl-semana"><b></b><span></span></div>
    <div class="pl-aneis"></div>`;
  c.querySelector('.pl-status').textContent = STATUS_PLANO[p.status] || p.status;
  c.querySelector('.pl-status').dataset.status = p.status;
  c.querySelector('.pl-nome').textContent = p.nome;
  const sem = c.querySelector('.pl-semana');
  if (t.semana) {
    sem.firstChild.textContent = `Semana ${t.semana}`;
    sem.lastChild.textContent = `de ${t.semanas} · ${t.diasRestantes} ${t.diasRestantes === 1 ? 'dia' : 'dias'} até ${dataCurtinha(p.fim)}`;
  } else {
    sem.firstChild.textContent = t.diasParaComecar === 1 ? 'Começa amanhã' : `Começa em ${t.diasParaComecar} dias`;
    sem.lastChild.textContent = `${dataCurtinha(p.inicio)} – ${dataCurtinha(p.fim)} · ${t.semanas} semanas`;
  }
  const geral = progressoGeral(dados);
  const aneis = c.querySelector('.pl-aneis');
  aneis.append(
    anel(t.pctTempo, corVar('--blue'), 'Tempo', pctTxt(t.pctTempo), `${t.semana || 0}/${t.semanas} sem.`),
    anel(t.adesao, corVar('--teal'), 'Adesão', t.adesao == null ? '—' : pctTxt(t.adesao), `${t.realizadas}/${t.previstasTotal} treinos`),
    anel(geral, corVar('--accent'), 'Carga', pctTxt(geral), 'das metas'),
  );
  if (p.status === 'ativo' && hojeK() > p.fim) {
    const fim = el('button', 'pl-fim-banner');
    fim.type = 'button';
    fim.innerHTML = `${ICONE.trofeu}<span>Plano terminou: ver relatório</span>`;
    fim.addEventListener('click', () => abrirRelatorio(p));
    c.appendChild(fim);
  }
  return c;
}

function cartaoProximo(p) {
  const c = cartao('pl-proximo');
  const a = treinoAtivo();
  const prox = proximoTreinoDo(p);
  const codigo = a ? a.dia : prox && prox.codigo;
  const tr = codigo && treinoDoPlano(p, codigo);
  if (!tr) { c.hidden = true; return c; }
  c.dataset.dia = codigo;
  const quando = a ? 'Em andamento' : prox.data === hojeK() ? 'Hoje' : capitalizar(dataCurta(parseChave(prox.data)));
  c.innerHTML = `
    <span class="hist-badge pl-prox-badge" data-dia="${codigo}" aria-hidden="true"></span>
    <div class="pl-prox-txt"><strong></strong><span></span></div>
    <button type="button" class="pl-prox-btn">${a ? ICONE.seta : ICONE.play}<span></span></button>`;
  c.querySelector('strong').textContent = `Treino ${codigo} · ${tr.nome}`;
  c.querySelector('.pl-prox-txt span').textContent = quando;
  c.querySelector('.pl-prox-btn span').textContent = a ? 'Abrir' : 'Iniciar';
  c.querySelector('.pl-prox-btn').addEventListener('click', () => {
    vibrar(10);
    estado.dia = codigo;
    if (!treinoAtivo()) comecarTreino(codigo);
    irPara('treino');
  });
  return c;
}

function cartaoAlertas(p, dados) {
  const itens = [];
  const add = (icone, texto, fn) => itens.push({ icone, texto, fn });
  if (p.status === 'pausado') add(ICONE.pausa, `Plano pausado${p.pausado_em ? ` desde ${dataCurtinha(chaveData(p.pausado_em))}` : ''}. Os treinos não seguem as metas até retomar.`, () => mudarStatus(p, 'retomar'));
  const fadiga = P.fadigaAcumulada(dados.map((d) => d.analise));
  if (fadiga.alerta) add(ICONE.bateria, `Queda em ${fadiga.quedas} exercícios ao mesmo tempo. Avalie sono e recuperação; uma semana mais leve pode ajudar.`);
  dados.filter((d) => d.analise.status === 'estagnado').forEach((d) => add(ICONE.alerta, `${d.pe.nome}: ${d.analise.motivo}`, () => abrirExercicioPlano(d.pe.id)));
  dados.filter((d) => d.analise.status === 'regressao').forEach((d) => add(ICONE.desce, `${d.pe.nome}: ${d.analise.motivo}`, () => abrirExercicioPlano(d.pe.id)));
  const aConfirmar = dados.filter((d) => d.pe.carga_confirmada === false || d.pe.incremento_confirmado === false);
  if (aConfirmar.length) add(ICONE.editar, `${aConfirmar.length} ${aConfirmar.length === 1 ? 'exercício com carga ou passo' : 'exercícios com carga ou passo'} a confirmar.`, () => { estado.planoTreino = aConfirmar[0].pe.treino; renderPlano(); requestAnimationFrame(() => $('#pl-ficha') && $('#pl-ficha').scrollIntoView({ block: 'start', behavior: MOVE_REDUZIDO() ? 'auto' : 'smooth' })); });
  const t = tempoDe(p);
  const temRevisao = linhasDe('revisoes_meta').some((r) => { const pe = linhaDe('plano_exercicios', r.plano_exercicio_id); return pe && pe.plano_id === p.id; });
  if (t.semana >= 5 && !temRevisao) add(ICONE.alvo, 'Já há 4 semanas de dados: dá para recalibrar as metas pela tendência de cada exercício.', () => { const d = dados.find((x) => x.hist.length >= 3); if (d) abrirExercicioPlano(d.pe.id); });
  if (!itens.length) return null;
  const c = cartao('pl-alertas');
  itens.forEach((it) => {
    const b = el(it.fn ? 'button' : 'div', 'pl-alerta');
    if (it.fn) { b.type = 'button'; b.addEventListener('click', () => { vibrar(5); it.fn(); }); }
    b.innerHTML = `${it.icone}<span></span>`;
    b.lastChild.textContent = it.texto;
    c.appendChild(b);
  });
  return c;
}

function recordesDe(d) {
  let melhor = num(d.pe.carga_inicial);
  let n = 0;
  d.hist.forEach((h) => { if (h.valida && h.carga > melhor) { n++; melhor = h.carga; } });
  return n;
}

function cartaoIndicadores(p, dados) {
  const comHist = dados.filter((d) => d.hist.length);
  const subiuCarga = comHist.filter((d) => d.atual > num(d.pe.carga_inicial)).length;
  const subiuReps = comHist.filter((d) => {
    const naCarga = d.hist.filter((h) => h.valida && h.carga === d.atual);
    return naCarga.length >= 2 && totalReps(naCarga[naCarga.length - 1].reps) > totalReps(naCarga[0].reps);
  }).length;
  const recordes = comHist.reduce((t, d) => t + recordesDe(d), 0);
  const estag = dados.filter((d) => d.analise.status === 'estagnado').length;
  const evol = comHist.length ? comHist.reduce((t, d) => t + ((d.atual - num(d.pe.carga_inicial)) / num(d.pe.carga_inicial)) * 100, 0) / comHist.length : null;
  const segunda = (() => { const x = new Date(); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return chaveData(x); })();
  const volSemana = P.volume(seriesDoPlano(p).filter((s) => chaveData(s.criado_em) >= segunda).map((s) => ({ carga: s.carga_kg, reps: s.repeticoes })));
  const c = cartao('pl-indicadores', 'Desempenho', ICONE.grafico);
  const grade = el('div', 'pl-tiles');
  [
    [ICONE.sobe, subiuCarga, 'subiram carga', 'up'],
    [ICONE.mais, subiuReps, 'mais reps', 'up'],
    [ICONE.trofeu, recordes, recordes === 1 ? 'recorde' : 'recordes', 'pr'],
    [ICONE.alerta, estag, estag === 1 ? 'estagnado' : 'estagnados', estag ? 'revisar' : ''],
    [ICONE.grafico, evol == null ? '—' : `${evol >= 0 ? '+' : ''}${fmtKg(Math.round(evol * 10) / 10)}%`, 'carga média', ''],
    [ICONE.halter, fmtVolume(volSemana), 'volume da semana', ''],
  ].forEach(([ic, valor, rot, tom]) => {
    const t = el('div', 'pl-tile');
    if (tom) t.dataset.tom = tom;
    t.innerHTML = `${ic}<b></b><span></span>`;
    t.querySelector('b').textContent = valor;
    t.querySelector('span').textContent = rot;
    grade.appendChild(t);
  });
  c.appendChild(grade);
  return c;
}

/* Barras verticais simples (volume por semana ou mês do plano). */
function barrasSimples(dados, fmt, corAtual) {
  const box = el('div', 'pl-barras');
  const max = Math.max(1, ...dados.map((d) => d.valor));
  dados.forEach((d) => {
    const col = el('div', 'pl-barra-col' + (d.atual ? ' is-atual' : ''));
    col.innerHTML = '<span class="pl-barra-v"></span><span class="pl-barra-area"><i></i></span><span class="pl-barra-r"></span>';
    col.querySelector('.pl-barra-v').textContent = d.valor ? fmt(d.valor) : '';
    col.querySelector('i').style.height = `${Math.max(d.valor ? 4 : 0, (d.valor / max) * 100)}%`;
    if (corAtual && d.atual) col.querySelector('i').style.background = corAtual;
    col.querySelector('.pl-barra-r').textContent = d.rotulo;
    col.setAttribute('aria-label', `${d.rotulo}: ${fmt(d.valor)}`);
    box.appendChild(col);
  });
  return box;
}

function volumePorSemanaDoPlano(p) {
  const t = tempoDe(p);
  const ultima = Math.max(1, t.semana || 1);
  const porSemana = Array.from({ length: ultima }, () => 0);
  seriesDoPlano(p).forEach((s) => {
    const w = Math.floor(P.diasEntre(p.inicio, chaveData(s.criado_em)) / 7);
    if (w >= 0 && w < porSemana.length) porSemana[w] += (s.carga_kg || 0) * s.repeticoes;
  });
  return { porSemana, atual: t.semana };
}

function cartaoVolume(p) {
  const c = cartao('pl-volume', 'Volume de treino', ICONE.halter);
  const { porSemana, atual } = volumePorSemanaDoPlano(p);
  const chips = el('div', 'dia-chips pl-chips');
  chips.style.setProperty('--n', 2);
  [['semana', 'Semanal'], ['mes', 'Mensal']].forEach(([v, t]) => {
    const b = el('button', null, t);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(estado.planoVolume === v));
    b.addEventListener('click', () => { vibrar(5); estado.planoVolume = v; renderPlano(); });
    chips.appendChild(b);
  });
  c.appendChild(chips);
  let dados;
  if (estado.planoVolume === 'mes') {
    const meses = Math.ceil(p.semanas / 4);
    dados = Array.from({ length: meses }, (_, m) => ({ rotulo: `Mês ${m + 1}`, valor: porSemana.slice(m * 4, m * 4 + 4).reduce((t, v) => t + v, 0), atual: atual && Math.ceil(atual / 4) === m + 1 }));
  } else {
    dados = porSemana.map((v, i) => ({ rotulo: `S${i + 1}`, valor: v, atual: i + 1 === atual }));
  }
  if (!dados.some((d) => d.valor)) c.appendChild(el('p', 'pl-texto', 'O volume aparece aqui a partir do primeiro treino do plano.'));
  else c.appendChild(barrasSimples(dados, fmtEixo, corVar('--accent')));
  return c;
}

function cartaoGrupos(p) {
  const c = cartao('pl-grupos', 'Séries por grupo muscular', ICONE.lista);
  const segunda = (() => { const x = new Date(); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return chaveData(x); })();
  const conta = new Map();
  exerciciosDoPlano(p).forEach((pe) => { if (!conta.has(pe.grupo_muscular)) conta.set(pe.grupo_muscular, 0); });
  seriesDoPlano(p).filter((s) => chaveData(s.criado_em) >= segunda).forEach((s) => {
    const pe = linhaDe('plano_exercicios', s.plano_exercicio_id);
    if (pe) conta.set(pe.grupo_muscular, (conta.get(pe.grupo_muscular) || 0) + 1);
  });
  const max = Math.max(1, ...conta.values());
  c.appendChild(el('p', 'pl-texto pl-texto-sub', 'Esta semana'));
  conta.forEach((n, g) => {
    const l = el('div', 'gr-dist pl-dist');
    l.innerHTML = '<span class="pl-dist-g"></span><span class="gr-dist-trilha"><i></i></span><span class="gr-dist-n"></span>';
    l.firstChild.textContent = g || 'Outros';
    l.querySelector('i').style.width = `${(n / max) * 100}%`;
    l.querySelector('i').style.background = corVar('--accent');
    l.lastChild.textContent = n;
    c.appendChild(l);
  });
  return c;
}

function cartaoFicha(p, dados) {
  const c = cartao('pl-ficha', 'Ficha ABCD e metas', ICONE.alvo);
  c.id = 'pl-ficha';
  const trs = treinosDoPlano(p);
  if (!trs.some((t) => t.codigo === estado.planoTreino)) estado.planoTreino = trs[0] ? trs[0].codigo : 'A';
  const chips = el('div', 'dia-chips pl-chips pl-chips-treino');
  chips.style.setProperty('--n', trs.length);
  trs.forEach((t) => {
    const b = el('button', null, t.codigo);
    b.type = 'button';
    b.dataset.dia = t.codigo;
    b.setAttribute('aria-pressed', String(estado.planoTreino === t.codigo));
    b.setAttribute('aria-label', `Treino ${t.codigo}, ${t.nome}`);
    b.addEventListener('click', () => { vibrar(5); estado.planoTreino = t.codigo; renderPlano(); requestAnimationFrame(() => $('#pl-ficha').scrollIntoView({ block: 'nearest' })); });
    chips.appendChild(b);
  });
  c.appendChild(chips);
  const tr = treinoDoPlano(p, estado.planoTreino);
  if (tr) {
    const cab = el('p', 'pl-ficha-cab');
    cab.dataset.dia = tr.codigo;
    cab.innerHTML = `<span class="hist-badge" data-dia="${tr.codigo}" aria-hidden="true"></span><strong></strong><span></span>`;
    cab.querySelector('strong').textContent = tr.nome;
    cab.lastChild.textContent = tr.dia_semana != null ? NOMES_DIA_SEMANA[tr.dia_semana] : '';
    c.appendChild(cab);
  }
  dados.filter((d) => d.pe.treino === estado.planoTreino).forEach((d) => c.appendChild(linhaFicha(p, d)));
  const novo = botaoAcao('Adicionar exercício', ICONE.mais, () => abrirExercicioPlano(null, estado.planoTreino), 'is-sec');
  c.appendChild(novo);
  return c;
}

function linhaFicha(p, d) {
  const { pe, pct, atual, alvo, analise } = d;
  const b = el('button', 'pl-ex');
  b.type = 'button';
  b.innerHTML = `
    <span class="pl-ex-topo"><strong></strong><span class="pl-ex-pct"></span></span>
    <span class="pl-ex-barra" aria-hidden="true"><i></i><s style="left:25%"></s><s style="left:50%"></s><s style="left:75%"></s></span>
    <span class="pl-ex-base"><span class="pl-ex-kg"></span><span class="pl-ex-reps"></span></span>`;
  b.querySelector('strong').textContent = pe.nome;
  b.querySelector('.pl-ex-pct').textContent = pctTxt(pct);
  b.querySelector('.pl-ex-barra i').style.width = `${Math.max(0, Math.min(100, pct ?? 0))}%`;
  b.querySelector('.pl-ex-kg').textContent = `${fmtKg(atual)} → ${kgTxt(pe.carga_meta, pe)}`;
  b.querySelector('.pl-ex-reps').textContent = `${alvo.reps.join('·')} · ${pe.reps_min}–${pe.reps_max}`;
  const marca = analise.status === 'estagnado' || analise.status === 'regressao' ? ICONE.alerta
    : analise.status === 'evolucao' ? ICONE.sobe : null;
  if (marca) {
    const m = el('span', `pl-ex-marca is-${analise.status}`);
    m.innerHTML = marca;
    b.querySelector('.pl-ex-topo').insertBefore(m, b.querySelector('.pl-ex-pct'));
  }
  if (pe.carga_confirmada === false || pe.incremento_confirmado === false) b.classList.add('a-confirmar');
  if (pe.grupo_alternativo) b.querySelector('.pl-ex-reps').textContent += ` · ${ICONE_TXT_ALT}`;
  b.setAttribute('aria-label', `${pe.nome}: ${fmtKg(atual)} de ${kgTxt(pe.carga_meta, pe)}, ${pctTxt(pct)} da meta`);
  b.addEventListener('click', () => { vibrar(5); abrirExercicioPlano(pe.id); });
  return b;
}
const ICONE_TXT_ALT = 'alternativo';

function cartaoAcoes(p) {
  const c = cartao('pl-acoes-card');
  const g = el('div', 'pl-acoes');
  g.append(
    botaoAcao('Linha do tempo', ICONE.linha, () => irParaAba('historico')),
    botaoAcao('Gráficos', ICONE.grafico, () => irParaAba('graficos')),
    botaoAcao('Relatório', ICONE.relatorio, () => abrirRelatorio(p)),
    botaoAcao('Editar plano', ICONE.editar, () => abrirEditorPlano(p)),
    p.status === 'pausado'
      ? botaoAcao('Retomar', ICONE.play, () => mudarStatus(p, 'retomar'))
      : botaoAcao('Pausar', ICONE.pausa, () => mudarStatus(p, 'pausar')),
    botaoAcao('Encerrar', ICONE.stop, () => mudarStatus(p, 'encerrar')),
    botaoAcao('Novo plano', ICONE.mais, () => abrirEditorPlano(null)),
  );
  c.appendChild(g);
  return c;
}

function cartaoAnteriores(atual) {
  const c = cartao('pl-anteriores', 'Planos', ICONE.pasta);
  planos().filter((p) => !atual || p.id !== atual.id).forEach((p) => {
    const b = el('button', 'pl-ant');
    b.type = 'button';
    b.innerHTML = '<span class="pl-ant-txt"><strong></strong><span></span></span><span class="pl-status"></span>';
    b.querySelector('strong').textContent = p.nome;
    b.querySelector('.pl-ant-txt span').textContent = `${dataCurtinha(p.inicio)} – ${dataCurtinha(p.fim)}`;
    b.querySelector('.pl-status').textContent = STATUS_PLANO[p.status];
    b.querySelector('.pl-status').dataset.status = p.status;
    b.addEventListener('click', () => { vibrar(5); abrirRelatorio(p); });
    c.appendChild(b);
  });
  return c;
}

function irParaAba(aba) {
  const tab = document.querySelector(`.tab[data-aba="${aba}"]`);
  if (tab) tab.click();
}

function mudarStatus(p, acao) {
  if (acao === 'pausar') {
    p.status = 'pausado';
    p.pausado_em = agoraIso();
  } else if (acao === 'retomar') {
    p.status = hojeK() < p.inicio ? 'planejado' : 'ativo';
    p.pausado_em = null;
  } else if (acao === 'encerrar') {
    const antes = hojeK() < p.fim;
    if (!confirm(antes
      ? `Encerrar "${p.nome}" antes do fim (${dataCurtinha(p.fim)})?\nO plano e todo o histórico ficam guardados, marcados como cancelado.`
      : `Encerrar "${p.nome}"?\nO plano fica guardado como concluído, com o relatório final.`)) return;
    p.status = antes ? 'cancelado' : 'concluido';
  }
  gravarLinha('planos', p);
  vibrar(12);
  processarFila();
  renderPlano();
  if (acao === 'encerrar' && p.status === 'concluido') abrirRelatorio(p);
}

/* ---------- Gráfico de linhas com datas no eixo x ---------- */

function criarGraficoXY({ linhas, refs = [], fmtY, ler, rotulos = true }) {
  const box = el('div', 'pl-graf');
  const leitura = el('p', 'gr-leitura');
  box.appendChild(leitura);
  const todas = linhas.flatMap((l) => l.pontos);
  if (!todas.length) { box.appendChild(el('p', 'pl-texto', 'Sem dados ainda.')); return box; }
  const W = 340, H = 196, esq = 38, dir = 12, topo = 12, base = 24;
  const dia = (k) => parseChave(k).getTime() / 86400000;
  const xs = todas.map((p) => dia(p.x));
  let x0 = Math.min(...xs), x1 = Math.max(...xs);
  if (x0 === x1) { x0 -= 3; x1 += 3; }
  const ys = [...todas.map((p) => p.y), ...refs.map((r) => r.y)];
  const marcas = eixoLimpo(Math.min(...ys), Math.max(...ys));
  const y0 = marcas[0], y1 = marcas[marcas.length - 1];
  const x = (k) => esq + ((dia(k) - x0) / (x1 - x0)) * (W - esq - dir);
  const y = (v) => topo + (1 - (v - y0) / (y1 - y0 || 1)) * (H - topo - base);
  const principal = linhas[0];
  let sel = principal.pontos.length - 1;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'gr-svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const grade = marcas.map((v) => `<line x1="${esq}" x2="${W - dir}" y1="${y(v)}" y2="${y(v)}" stroke="${corVar('--line')}"/><text x="${esq - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="${corVar('--text-2')}">${fmtEixo(v)}</text>`).join('');
  const datasX = [todas.reduce((m, p) => (p.x < m ? p.x : m), todas[0].x), todas.reduce((m, p) => (p.x > m ? p.x : m), todas[0].x)];
  const eixoX = rotulos ? [...new Set(datasX)].map((k, i, l) => `<text x="${x(k)}" y="${H - 6}" font-size="11" fill="${corVar('--text-2')}" text-anchor="${l.length === 1 ? 'middle' : i ? 'end' : 'start'}">${dataCurtinha(k)}</text>`).join('') : '';
  const refsSvg = refs.map((r) => `<line x1="${esq}" x2="${W - dir}" y1="${y(r.y)}" y2="${y(r.y)}" stroke="${r.cor}" stroke-width="1.5" ${r.tracejada ? 'stroke-dasharray="5 4"' : ''}/><text x="${W - dir}" y="${y(r.y) - 4}" text-anchor="end" font-size="11" font-weight="500" fill="${r.cor}">${r.rotulo}</text>`).join('');
  const desenhar = () => {
    const linhasSvg = linhas.map((l) => {
      if (!l.pontos.length) return '';
      const d = l.pontos.map((p, i) => `${i ? 'L' : 'M'}${x(p.x).toFixed(1)} ${y(p.y).toFixed(1)}`).join(' ');
      const pts = l.semPontos ? '' : l.pontos.map((p, i) => `<circle cx="${x(p.x)}" cy="${y(p.y)}" r="${l === principal && i === sel ? 5.5 : 3.5}" fill="${l.cor}" stroke="${corVar('--surface')}" stroke-width="2"/>`).join('');
      return `<path d="${d}" fill="none" stroke="${l.cor}" stroke-width="${l.tracejada ? 1.6 : 2.2}" ${l.tracejada ? 'stroke-dasharray="5 4"' : ''} stroke-linejoin="round" stroke-linecap="round"/>${pts}`;
    }).join('');
    const alvos = principal.pontos.map((p, i) => {
      const ant = i ? (x(principal.pontos[i - 1].x) + x(p.x)) / 2 : esq;
      const prox = i < principal.pontos.length - 1 ? (x(p.x) + x(principal.pontos[i + 1].x)) / 2 : W;
      return `<rect data-i="${i}" x="${ant}" y="0" width="${Math.max(1, prox - ant)}" height="${H}" fill="transparent" tabindex="0" role="button" aria-label="${dataCurtinha(p.x)}: ${fmtY(p.y)}"/>`;
    }).join('');
    const guia = principal.pontos[sel] ? `<line x1="${x(principal.pontos[sel].x)}" x2="${x(principal.pontos[sel].x)}" y1="${topo}" y2="${H - base}" stroke="${corVar('--line')}" stroke-width="1.5"/>` : '';
    svg.innerHTML = grade + refsSvg + guia + linhasSvg + eixoX + alvos;
    const pt = principal.pontos[sel];
    leitura.innerHTML = '<strong></strong><span></span>';
    if (pt) {
      leitura.firstChild.textContent = fmtY(pt.y);
      leitura.lastChild.textContent = ler ? ler(pt, sel) : dataCurtinha(pt.x);
    }
    ligarAlvos(svg, (i) => { sel = i; vibrar(5); desenhar(); });
  };
  desenhar();
  box.appendChild(svg);
  const leg = linhas.filter((l) => l.nome).concat(refs.filter((r) => r.legenda));
  if (leg.length > 1) {
    const lg = el('div', 'pl-legenda');
    leg.forEach((l) => {
      const s = el('span', l.tracejada ? 'is-tracejada' : '');
      s.innerHTML = `<i style="background:${l.cor}"></i>`;
      s.append(l.nome || l.legenda);
      lg.appendChild(s);
    });
    box.appendChild(lg);
  }
  return box;
}

/* ---------- Detalhe e configuração de um exercício do plano ---------- */

let peAberto = null;
estado.pexGraf = 'carga';
estado.pexProjecao = true;
estado.pexCargaFiltro = null;

function abrirExercicioPlano(id, treinoNovo) {
  const p = planoAtual();
  const pe = id ? linhaDe('plano_exercicios', id) : {
    ...novoPlanoExercicio(p ? p.id : null, [treinoNovo || 'A', '', 20, 25, 8, 12, '', 'maquina', 'isolado', 2.5], 99),
    plano_id: p ? p.id : null,
  };
  if (!pe) return;
  peAberto = { pe: { ...pe }, novo: !id };
  $('#pex-titulo').textContent = id ? pe.nome : 'Novo exercício';
  renderExercicioPlano();
  mostrarSheet($('#sheet-plano-ex'));
  $('#sheet-plano-ex').scrollTop = 0;
}

function renderExercicioPlano() {
  const corpo = $('#pex-corpo');
  const { pe, novo } = peAberto;
  corpo.replaceChildren();
  if (!novo) {
    const orig = linhaDe('plano_exercicios', pe.id);
    const hist = historicoDe(orig);
    const prog = progressoDe(orig, hist);
    const analise = analiseDe(orig, hist);
    const alvo = alvoDe(orig, null);
    const topo = el('section', 'pex-topo');
    topo.dataset.dia = orig.treino;
    topo.innerHTML = `
      <div class="pex-nums">
        <div><span>Início</span><b class="pex-ini"></b></div>
        <div class="is-atual"><span>Atual</span><b class="pex-atual"></b></div>
        <div><span>${ICONE.bandeira}Meta</span><b class="pex-meta"></b></div>
      </div>
      <span class="pl-ex-barra pex-barra" aria-hidden="true"><i></i><s style="left:25%"></s><s style="left:50%"></s><s style="left:75%"></s></span>
      <p class="pex-pct"><b></b><span></span></p>
      <div class="pex-hoje">${ICONE.halter}<span class="pex-hoje-txt"></span></div>
      <p class="pex-analise"></p>`;
    topo.querySelector('.pex-ini').textContent = fmtKg(orig.carga_inicial);
    topo.querySelector('.pex-atual').textContent = fmtKg(prog.atual);
    topo.querySelector('.pex-meta').textContent = fmtKg(orig.carga_meta);
    topo.querySelector('.pex-barra i').style.width = `${Math.max(0, Math.min(100, prog.pct ?? 0))}%`;
    topo.querySelector('.pex-pct b').textContent = pctTxt(prog.pct);
    topo.querySelector('.pex-pct span').textContent = 'da meta · carga validada';
    topo.querySelector('.pex-hoje-txt').textContent = `Próximo treino: ${kgTxt(alvo.carga, orig)} · ${fmtReps(alvo.reps)}`;
    const an = topo.querySelector('.pex-analise');
    an.dataset.status = analise.status;
    an.textContent = analise.motivo;
    corpo.appendChild(topo);
    corpo.appendChild(graficosDoExercicio(orig, hist));
    corpo.appendChild(historicoDoExercicio(orig, hist));
  }
  corpo.appendChild(formularioExercicio(pe, novo));
  const rev = linhasDe('revisoes_meta').filter((r) => r.plano_exercicio_id === pe.id).sort((a, b) => a.criado_em.localeCompare(b.criado_em));
  if (rev.length) {
    const sec = cartao('pex-revisoes', 'Revisões de meta', ICONE.bandeira);
    rev.forEach((r) => {
      const l = el('div', 'pex-rev');
      l.innerHTML = '<span></span><b></b>';
      l.firstChild.textContent = `${dataCurtinha(chaveData(r.criado_em))}${r.motivo ? ` · ${r.motivo}` : ''}`;
      l.lastChild.textContent = `${fmtKg(r.meta_anterior)} → ${fmtKg(r.meta_nova)} kg`;
      sec.appendChild(l);
    });
    corpo.appendChild(sec);
  }
}

function graficosDoExercicio(pe, hist) {
  const c = cartao('pex-graf');
  const opcoes = [['carga', 'Carga'], ['rm', '1RM'], ['reps', 'Reps'], ['volume', 'Volume']];
  if (!opcoes.some(([v]) => v === estado.pexGraf)) estado.pexGraf = 'carga';
  const chips = el('div', 'dia-chips pl-chips');
  chips.style.setProperty('--n', opcoes.length);
  opcoes.forEach(([v, t]) => {
    const b = el('button', null, t);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(estado.pexGraf === v));
    b.addEventListener('click', () => { vibrar(5); estado.pexGraf = v; renderExercicioPlano(); });
    chips.appendChild(b);
  });
  c.appendChild(chips);
  const p = linhaDe('planos', pe.plano_id);
  const ini = num(pe.carga_inicial), meta = num(pe.carga_meta);
  const azul = corVar('--blue'), laranja = corVar('--accent'), verde = corVar('--ok'), cinza = corVar('--text-2');

  if (estado.pexGraf === 'carga') {
    const pontos = hist.map((h) => ({ x: h.data, y: h.carga, h }));
    const linhas = [{ nome: 'Carga usada', cor: azul, pontos }];
    if (estado.pexProjecao && p) {
      const proj = [{ x: p.inicio, y: ini }];
      for (let m = 1; m <= 4; m++) proj.push({ x: P.somarDias(p.inicio, Math.round((p.semanas * 7 * m) / 4) - 1), y: P.referenciaMensal(ini, meta, m) });
      linhas.push({ nome: 'Referência mensal (estimativa)', cor: cinza, pontos: proj, tracejada: true });
    }
    if (!pontos.length) linhas[0].pontos = [{ x: p ? p.inicio : hojeK(), y: ini }];
    c.appendChild(criarGraficoXY({
      linhas,
      refs: [{ y: meta, rotulo: `Meta ${fmtKg(meta)}`, cor: verde, tracejada: true }, { y: ini, rotulo: `Início ${fmtKg(ini)}`, cor: laranja }],
      fmtY: (v) => `${fmtKg(v)} kg`,
      ler: (pt) => (pt.h ? `${dataCurtinha(pt.x)} · ${fmtReps(pt.h.reps)}` : 'Carga inicial do plano'),
    }));
    const t = el('button', 'pl-toggle');
    t.type = 'button';
    t.setAttribute('aria-pressed', String(estado.pexProjecao));
    t.innerHTML = `${ICONE.calendario}<span>Referência mensal</span>`;
    t.addEventListener('click', () => { vibrar(5); estado.pexProjecao = !estado.pexProjecao; renderExercicioPlano(); });
    c.appendChild(t);
  } else if (estado.pexGraf === 'reps') {
    const cargas = [...new Set(hist.map((h) => h.carga))].sort((a, b) => a - b);
    if (estado.pexCargaFiltro != null && !cargas.includes(estado.pexCargaFiltro)) estado.pexCargaFiltro = null;
    if (cargas.length > 1) {
      const fc = el('div', 'pl-filtro-cargas');
      [[null, 'Todas'], ...cargas.map((k) => [k, `${fmtKg(k)} kg`])].forEach(([v, t]) => {
        const b = el('button', null, t);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(estado.pexCargaFiltro === v));
        b.addEventListener('click', () => { vibrar(5); estado.pexCargaFiltro = v; renderExercicioPlano(); });
        fc.appendChild(b);
      });
      c.appendChild(fc);
    }
    const h2 = hist.filter((h) => estado.pexCargaFiltro == null || h.carga === estado.pexCargaFiltro);
    const cores = [azul, corVar('--teal'), laranja, corVar('--red')];
    const linhas = [{ nome: 'Total', cor: cinza, pontos: h2.map((h) => ({ x: h.data, y: totalReps(h.reps), h })) }];
    for (let i = 0; i < pe.series; i++) linhas.push({ nome: `Série ${i + 1}`, cor: cores[i % cores.length], pontos: h2.filter((h) => h.reps[i] != null).map((h) => ({ x: h.data, y: h.reps[i] })) });
    c.appendChild(criarGraficoXY({ linhas, refs: [], fmtY: (v) => `${v} reps`, ler: (pt) => `${dataCurtinha(pt.x)} · ${fmtKg(pt.h.carga)} kg · ${fmtReps(pt.h.reps)}` }));
  } else if (estado.pexGraf === 'volume') {
    const sess = hist.map((h) => ({ chave: h.data, volume: P.volume(h.trabalho.map((s) => ({ carga: s.carga_kg, reps: s.repeticoes }))), dia: pe.treino }));
    const pct = new Map();
    sess.forEach((s, i) => { if (i && sess[i - 1].volume) pct.set(s.chave, (s.volume / sess[i - 1].volume - 1) * 100); });
    c.appendChild(sess.length ? criarBarrasDeslizantes(sess, pct, { cor: pe.treino }) : el('p', 'pl-texto', 'Sem dados ainda.'));
    c.appendChild(el('p', 'pl-texto pl-texto-sub', `Volume na convenção cadastrada (${MODOS_CARGA[pe.modo_carga].toLowerCase()}). Não compare com outras máquinas.`));
  } else {
    const pontos = hist.filter((h) => h.valida && h.rm > 0).map((h) => ({ x: h.data, y: Math.round(h.rm * 10) / 10, h }));
    c.appendChild(criarGraficoXY({ linhas: [{ nome: '1RM médio', cor: laranja, pontos }], fmtY: (v) => `${fmtKg(v)} kg`, ler: (pt) => `${dataCurtinha(pt.x)} · ${fmtCargas(pt.h.trabalho)} kg · ${fmtReps(pt.h.reps)}` }));
  }
  return c;
}

function historicoDoExercicio(pe, hist) {
  const c = cartao('pex-hist', 'Sessões', ICONE.linha);
  if (!hist.length) { c.appendChild(el('p', 'pl-texto', 'Ainda não foi feito neste plano. No primeiro treino: carga inicial e o mínimo da faixa.')); return c; }
  [...hist].reverse().slice(0, 12).forEach((h) => {
    const l = el('div', 'pex-sessao');
    const rec = h.rec;
    const rot = rec ? P.ROTULOS[rec.acao] || { curto: rec.acao, tom: 'revisar' } : null;
    l.innerHTML = '<span class="pex-s-data"></span><span class="pex-s-val"></span><span class="rp-pill"></span>';
    l.firstChild.textContent = dataCurtinha(h.data);
    l.children[1].textContent = `${fmtCargas(h.trabalho)} · ${fmtReps(h.reps)}`;
    const pill = l.querySelector('.rp-pill');
    if (rot) { l.dataset.tom = rot.tom; pill.textContent = rec.carga_escolhida != null ? 'Ajustado' : rot.curto; } else pill.remove();
    c.appendChild(l);
  });
  return c;
}

/* Sugestão de nova meta pela tendência das cargas validadas (só depois de ~4 semanas). */
function metaPelaTendencia(pe) {
  const p = linhaDe('planos', pe.plano_id);
  const v = historicoDe(pe).filter((h) => h.valida);
  if (!p || v.length < 3 || P.diasEntre(v[0].data, v[v.length - 1].data) < 21) return null;
  const xs = v.map((h) => P.diasEntre(p.inicio, h.data)), ys = v.map((h) => h.carga);
  const mx = xs.reduce((t, x) => t + x, 0) / xs.length, my = ys.reduce((t, y) => t + y, 0) / ys.length;
  const den = xs.reduce((t, x) => t + (x - mx) ** 2, 0);
  const incl = den ? xs.reduce((t, x, i) => t + (x - mx) * (ys[i] - my), 0) / den : 0;
  const fim = my + incl * (P.diasEntre(p.inicio, p.fim) - mx);
  const passo = num(pe.incremento) || 2.5;
  const arred = Math.round(Math.max(ys[ys.length - 1], fim) / passo) * passo;
  return Math.round(arred * 1000) / 1000;
}

function formularioExercicio(pe, novo) {
  const c = cartao('pex-form', novo ? 'Configuração' : 'Configurar', ICONE.editar);
  const f = el('div', 'pex-campos');
  const campo = (rot, chave, tipo = 'num', extra = {}) => {
    const l = el('label', `pex-campo ${extra.largo ? 'is-largo' : ''}`);
    l.innerHTML = '<span></span>';
    l.firstChild.textContent = rot;
    let input;
    if (tipo === 'select') {
      input = document.createElement('select');
      extra.opcoes.forEach(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; input.appendChild(o); });
      input.value = pe[chave] ?? '';
    } else if (tipo === 'bool') {
      input = document.createElement('input');
      input.type = 'checkbox';
      input.setAttribute('switch', '');
      input.checked = !!pe[chave];
      l.classList.add('is-bool');
    } else {
      input = document.createElement('input');
      input.type = 'text';
      input.inputMode = tipo === 'num' ? 'decimal' : 'text';
      input.autocomplete = 'off';
      input.value = tipo === 'lista' ? (pe[chave] || []).map((v) => fmtKg(v)).join('; ') : tipo === 'num' ? (pe[chave] == null ? '' : fmtKg(pe[chave])) : (pe[chave] ?? '');
      if (extra.placeholder) input.placeholder = extra.placeholder;
    }
    input.dataset.chave = chave;
    input.dataset.tipo = tipo;
    l.appendChild(input);
    if (extra.alerta) l.classList.add('a-confirmar');
    f.appendChild(l);
    return input;
  };
  campo('Nome', 'nome', 'txt', { largo: true });
  campo('Treino', 'treino', 'select', { opcoes: DIAS.map((d) => [d, `Treino ${d}`]) });
  campo('Grupo muscular', 'grupo_muscular', 'txt');
  campo('A carga representa', 'modo_carga', 'select', { opcoes: Object.entries(MODOS_CARGA), largo: true });
  campo('Carga inicial (kg)', 'carga_inicial', 'num', { alerta: pe.carga_confirmada === false });
  const meta = campo('Meta final (kg)', 'carga_meta');
  campo('Passo (kg)', 'incremento', 'num', { alerta: pe.incremento_confirmado === false });
  campo('Séries', 'series');
  campo('Cargas disponíveis', 'cargas_disponiveis', 'lista', { largo: true, placeholder: 'Ex.: 40; 42,5; 45 (vazio usa o passo)' });
  campo('Reps mínimo', 'reps_min');
  campo('Reps máximo', 'reps_max');
  campo('Descanso (s)', 'descanso_seg');
  campo('Estagnação (sessões)', 'limiar_estagnacao');
  campo('Tipo', 'tipo_exercicio', 'select', { opcoes: [['composto', 'Composto'], ['isolado', 'Isolado']] });
  campo('Alternativo de', 'grupo_alternativo', 'txt', { placeholder: 'Ex.: Leg press' });
  campo('Carga inicial confirmada', 'carga_confirmada', 'bool', { largo: true });
  campo('Passo confirmado', 'incremento_confirmado', 'bool', { largo: true });
  campo('Permite ir até a falha', 'permite_falha', 'bool', { largo: true });
  c.appendChild(f);

  const motivo = el('label', 'pex-campo is-largo pex-motivo');
  motivo.hidden = true;
  motivo.innerHTML = '<span>Motivo da nova meta</span><input type="text" maxlength="300" placeholder="Ex.: recalibrada com 4 semanas de dados">';
  c.appendChild(motivo);
  const metaOriginal = num(pe.carga_meta);
  meta.addEventListener('input', () => { motivo.hidden = novo || lerNumero(meta.value) === metaOriginal; });

  if (!novo) {
    const sug = metaPelaTendencia(linhaDe('plano_exercicios', pe.id));
    if (sug != null && sug !== metaOriginal) {
      const b = botaoAcao(`Meta pela tendência: ${fmtKg(sug)} kg`, ICONE.grafico, () => {
        meta.value = fmtKg(sug);
        motivo.hidden = false;
        motivo.querySelector('input').value = 'Recalibrada pela tendência das cargas validadas';
      }, 'is-sec');
      c.appendChild(b);
    }
  }
  const erro = el('p', 'field-erro');
  erro.hidden = true;
  c.appendChild(erro);
  const salvar = botaoAcao(novo ? 'Adicionar ao plano' : 'Salvar configuração', ICONE.check, () => salvarFormularioExercicio(c, erro, motivo.querySelector('input').value), 'is-pri');
  c.appendChild(salvar);
  if (!novo) c.appendChild(botaoAcao('Tirar do plano', ICONE.stop, () => {
    if (!confirm(`Tirar "${pe.nome}" do plano?\nO histórico dele continua guardado.`)) return;
    const orig = linhaDe('plano_exercicios', pe.id);
    orig.ativo = false;
    gravarLinha('plano_exercicios', orig);
    processarFila();
    fecharSheet();
    renderPlano();
  }, 'is-perigo'));
  return c;
}

function salvarFormularioExercicio(c, erro, motivo) {
  const pe = { ...peAberto.pe };
  const falha = (txt) => { erro.textContent = txt; erro.hidden = false; vibrar(20); };
  let ok = true;
  c.querySelectorAll('[data-chave]').forEach((input) => {
    const k = input.dataset.chave, t = input.dataset.tipo;
    if (t === 'bool') pe[k] = input.checked;
    else if (t === 'select') pe[k] = input.value;
    else if (t === 'txt') pe[k] = input.value.replace(/\s+/g, ' ').trim() || null;
    else if (t === 'lista') {
      const v = input.value.split(/[;\s]+/).map(lerNumero).filter((n) => n != null && n > 0);
      pe[k] = v.length ? [...new Set(v)].sort((a, b) => a - b) : null;
    } else {
      const n = lerNumero(input.value);
      if (n == null) ok = false;
      pe[k] = n;
    }
  });
  ['series', 'reps_min', 'reps_max', 'descanso_seg', 'limiar_estagnacao'].forEach((k) => { if (pe[k] != null) pe[k] = Math.round(pe[k]); });
  if (!pe.nome) return falha('Dê um nome ao exercício.');
  if (!ok) return falha('Preencha todos os números.');
  if (!(pe.carga_inicial > 0 && pe.carga_meta > 0 && pe.incremento > 0)) return falha('Cargas e passo precisam ser maiores que zero.');
  if (!(pe.reps_min >= 1 && pe.reps_max >= pe.reps_min)) return falha('A faixa de repetições não fecha: o máximo precisa ser maior ou igual ao mínimo.');
  if (!(pe.series >= 1 && pe.series <= 10)) return falha('Séries: de 1 a 10.');
  if (!(pe.descanso_seg >= 0 && pe.descanso_seg <= 3600)) return falha('Descanso: de 0 a 3600 segundos.');
  if (!pe.plano_id) return falha('Crie um plano antes de adicionar exercícios.');
  const antes = peAberto.novo ? null : linhaDe('plano_exercicios', pe.id);
  if (peAberto.novo) pe.ordem = exerciciosDoPlano(linhaDe('planos', pe.plano_id), pe.treino).length;
  gravarLinha('plano_exercicios', pe);
  if (antes && num(antes.carga_meta) !== pe.carga_meta) {
    gravarLinha('revisoes_meta', { id: uuid(), plano_exercicio_id: pe.id, meta_anterior: num(antes.carga_meta), meta_nova: pe.carga_meta, motivo: (motivo || '').trim().slice(0, 300) || null, criado_em: agoraIso() });
  }
  if (antes && antes.nome !== pe.nome) {
    // Renomear o exercício do plano não muda as séries antigas: elas continuam ligadas pelo id.
    cache.filter((s) => s.plano_exercicio_id === pe.id && s.exercicio === antes.nome).forEach((s) => { s.exercicio = pe.nome; enfileirarUpsert(s); });
    gravarCache();
  }
  incluirExerciciosNosTreinos(linhaDe('planos', pe.plano_id));
  vibrar(12);
  processarFila();
  peAberto = { pe: { ...pe }, novo: false };
  $('#pex-titulo').textContent = pe.nome;
  renderExercicioPlano();
  renderPlano();
  $('#anuncio').textContent = 'Configuração salva';
}

/* ---------- Editor do plano (criar e editar) ---------- */

let planoEditado = null;

function abrirEditorPlano(p) {
  const base = planoAtual();
  planoEditado = p ? { ...p, treinos: treinosDoPlano(p).map((t) => ({ ...t })) } : {
    id: null, nome: '', descricao: '', objetivo: 'Hipertrofia e ganho de força', estrategia: '',
    inicio: hojeK() < '2026-12-21' && !base ? '2026-12-21' : P.somarDias(hojeK(), (8 - parseChave(hojeK()).getDay()) % 7 || 7),
    semanas: 16, por_semana: 4, peso_inicial: base ? base.peso_desejado : null, peso_desejado: null,
    treinos: (base ? treinosDoPlano(base) : TREINOS_INICIAIS.map((t, i) => ({ codigo: t.codigo, nome: t.nome, dia_semana: t.dia, ordem: i }))).map((t) => ({ ...t, id: null })),
    copiar: !!base,
  };
  $('#ped-titulo').textContent = p ? 'Editar plano' : 'Novo plano';
  renderEditorPlano();
  mostrarSheet($('#sheet-plano-ed'));
  $('#sheet-plano-ed').scrollTop = 0;
}

function renderEditorPlano() {
  const pl = planoEditado;
  const corpo = $('#ped-corpo');
  corpo.innerHTML = `
    <label class="nome-card"><span class="nome-badge ped-badge" aria-hidden="true">${ICONE.bandeira}</span>
      <input data-k="nome" type="text" placeholder="Nome do plano" maxlength="120" autocomplete="off"></label>
    <div class="pex-campos">
      <label class="pex-campo is-largo"><span>Objetivo</span><input data-k="objetivo" type="text" maxlength="200"></label>
      <label class="pex-campo is-largo"><span>Estratégia</span><input data-k="estrategia" type="text" maxlength="120" placeholder="Ex.: Lean Bulking"></label>
      <label class="pex-campo"><span>Início</span><input data-k="inicio" type="date"></label>
      <label class="pex-campo"><span>Semanas</span><input data-k="semanas" type="text" inputmode="numeric"></label>
      <label class="pex-campo"><span>Treinos por semana</span><input data-k="por_semana" type="text" inputmode="numeric"></label>
      <label class="pex-campo"><span>Fim</span><output class="ped-fim"></output></label>
      <label class="pex-campo"><span>Peso inicial (kg)</span><input data-k="peso_inicial" type="text" inputmode="decimal"></label>
      <label class="pex-campo"><span>Peso desejado (kg)</span><input data-k="peso_desejado" type="text" inputmode="decimal"></label>
      <label class="pex-campo is-largo"><span>Descrição</span><textarea data-k="descricao" rows="2" maxlength="1000"></textarea></label>
    </div>
    <section class="ed-bloco"><span class="eyebrow ed-tit">${ICONE.calendario}Dias de cada treino</span><div class="ped-treinos"></div></section>
    <label class="pex-campo is-largo is-bool ped-copiar" hidden><span>Copiar os exercícios do plano atual, começando das últimas cargas validadas</span><input type="checkbox" switch data-k="copiar"></label>
    <p class="field-erro" id="ped-erro" hidden></p>`;
  corpo.querySelectorAll('[data-k]').forEach((i) => {
    const k = i.dataset.k;
    if (i.type === 'checkbox') i.checked = !!pl[k];
    else i.value = ['peso_inicial', 'peso_desejado'].includes(k) ? (pl[k] == null ? '' : fmtKg(pl[k])) : (pl[k] ?? '');
  });
  corpo.querySelector('.ped-copiar').hidden = !!pl.id || !planoAtual();
  const fim = corpo.querySelector('.ped-fim');
  const atualizarFim = () => {
    const ini = corpo.querySelector('[data-k="inicio"]').value;
    const sem = parseInt(corpo.querySelector('[data-k="semanas"]').value, 10);
    fim.textContent = ini && sem > 0 ? capitalizar(dataCurta(parseChave(P.dataFinal(ini, sem)))) : '—';
  };
  corpo.querySelector('[data-k="inicio"]').addEventListener('input', atualizarFim);
  corpo.querySelector('[data-k="semanas"]').addEventListener('input', atualizarFim);
  atualizarFim();
  const trs = corpo.querySelector('.ped-treinos');
  pl.treinos.forEach((t) => {
    const l = el('div', 'ped-treino');
    l.dataset.dia = t.codigo;
    l.innerHTML = `<span class="hist-badge" data-dia="${t.codigo}" aria-hidden="true"></span><input type="text" maxlength="60" aria-label="Nome do treino ${t.codigo}"><select aria-label="Dia do treino ${t.codigo}"></select>`;
    l.querySelector('input').value = t.nome;
    l.querySelector('input').addEventListener('input', (e) => { t.nome = e.target.value; });
    const sel = l.querySelector('select');
    [[ '', 'Livre'], ...NOMES_DIA_SEMANA.map((n, i) => [String(i), n])].forEach(([v, n]) => { const o = document.createElement('option'); o.value = v; o.textContent = n; sel.appendChild(o); });
    sel.value = t.dia_semana == null ? '' : String(t.dia_semana);
    sel.addEventListener('change', () => { t.dia_semana = sel.value === '' ? null : Number(sel.value); });
    trs.appendChild(l);
  });
}

function salvarEditorPlano() {
  const pl = planoEditado;
  const corpo = $('#ped-corpo');
  const erro = $('#ped-erro');
  const v = (k) => corpo.querySelector(`[data-k="${k}"]`);
  const falha = (t) => { erro.textContent = t; erro.hidden = false; vibrar(20); };
  const nome = v('nome').value.replace(/\s+/g, ' ').trim();
  const inicio = v('inicio').value;
  const semanas = parseInt(v('semanas').value, 10);
  const porSemana = parseInt(v('por_semana').value, 10);
  if (!nome) return falha('Dê um nome ao plano.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio)) return falha('Escolha a data de início.');
  if (!(semanas >= 1 && semanas <= 104)) return falha('Semanas: de 1 a 104.');
  if (!(porSemana >= 1 && porSemana <= 14)) return falha('Treinos por semana: de 1 a 14.');
  const dados = {
    nome, inicio, semanas, por_semana: porSemana, fim: P.dataFinal(inicio, semanas),
    objetivo: v('objetivo').value.trim() || null, estrategia: v('estrategia').value.trim() || null,
    descricao: v('descricao').value.trim() || null,
    peso_inicial: lerNumero(v('peso_inicial').value), peso_desejado: lerNumero(v('peso_desejado').value),
  };
  if (pl.id) {
    const p = linhaDe('planos', pl.id);
    Object.assign(p, dados);
    gravarLinha('planos', p);
    pl.treinos.forEach((t) => {
      const orig = linhaDe('plano_treinos', t.id);
      if (orig && (orig.nome !== t.nome || orig.dia_semana !== t.dia_semana)) { orig.nome = t.nome.trim() || orig.nome; orig.dia_semana = t.dia_semana; gravarLinha('plano_treinos', orig); }
    });
  } else {
    const base = planoAtual();
    let exercicios = [];
    if (v('copiar').checked && base) {
      exercicios = exerciciosDoPlano(base).map((pe) => {
        const atual = cargaValidada(pe) ?? num(pe.carga_inicial);
        const ganho = Math.max(0, num(pe.carga_meta) - num(pe.carga_inicial));
        const { id, plano_id, atualizado_em, user_id, ...resto } = pe;
        return { ...resto, id: uuid(), carga_inicial: atual, carga_meta: Math.round((atual + (ganho || num(pe.incremento) * 4)) * 1000) / 1000, carga_confirmada: true };
      });
    }
    const p = criarPlano({
      nome, descricao: dados.descricao, objetivo: dados.objetivo, estrategia: dados.estrategia, inicio, semanas, porSemana,
      pesoInicial: dados.peso_inicial, pesoDesejado: dados.peso_desejado,
      treinos: pl.treinos.map((t) => ({ codigo: t.codigo, nome: t.nome.trim() || `Treino ${t.codigo}`, dia: t.dia_semana })),
      exercicios,
    });
    if (!base || !['ativo', 'pausado'].includes(base.status)) {
      if (hojeK() >= p.inicio) { p.status = 'ativo'; gravarLinha('planos', p); }
    }
  }
  vibrar(15);
  processarFila();
  fecharSheet();
  renderPlano();
}

/* ---------- Relatório do plano ---------- */

let relatorioAtual = null;

function relatorioDo(p) {
  const t = tempoDe(p);
  const dados = dadosDoPlano(p);
  const series = seriesDoPlano(p);
  const linhas = elegiveis(dados).map((d) => {
    const ini = num(d.pe.carga_inicial), meta = num(d.pe.carga_meta);
    return { pe: d.pe, ini, final: d.atual, meta, evol: d.atual - ini, evolPct: ((d.atual - ini) / ini) * 100, pct: d.pct, recordes: recordesDe(d), feito: d.hist.length };
  });
  const semanas = volumePorSemanaDoPlano(p).porSemana.map((vol, i) => ({
    semana: i + 1,
    volume: vol,
    treinos: sessoesConcluidasDo(p).filter((s) => Math.floor(P.diasEntre(p.inicio, chaveData(s.inicio)) / 7) === i).length,
  }));
  const comPct = linhas.filter((l) => l.pct != null && l.feito);
  const ordenadas = [...comPct].sort((a, b) => b.pct - a.pct);
  return {
    p, t, linhas, semanas,
    series: series.length,
    reps: series.reduce((s, x) => s + x.repeticoes, 0),
    volume: P.volume(series.map((s) => ({ carga: s.carga_kg, reps: s.repeticoes }))),
    atingidas: linhas.filter((l) => l.pct != null && l.pct >= 100 && l.pct <= 100.5),
    superadas: linhas.filter((l) => l.pct != null && l.pct > 100.5),
    parciais: linhas.filter((l) => l.pct != null && l.pct > 0 && l.pct < 100),
    recordes: linhas.reduce((s, l) => s + l.recordes, 0),
    // Só há "maior" e "menor" evolução quando alguém de fato evoluiu e há exercícios para comparar.
    maiores: ordenadas.filter((l) => l.pct > 0).slice(0, 3),
    menores: ordenadas.length >= 6 && ordenadas[0].pct > 0 ? ordenadas.slice(-3).reverse() : [],
    geral: progressoGeral(dados),
  };
}

function abrirRelatorio(p) {
  relatorioAtual = relatorioDo(p);
  const r = relatorioAtual;
  const corpo = $('#rel-corpo');
  corpo.replaceChildren();
  const topo = el('section', 'rel-topo');
  topo.innerHTML = `<span class="pl-status"></span><h3></h3><p></p>`;
  topo.querySelector('.pl-status').textContent = STATUS_PLANO[p.status];
  topo.querySelector('.pl-status').dataset.status = p.status;
  topo.querySelector('h3').textContent = p.nome;
  topo.querySelector('p').textContent = `${capitalizar(dataCurta(parseChave(p.inicio)))} – ${dataCurta(parseChave(p.fim))} · ${p.semanas} semanas`;
  corpo.appendChild(topo);

  const num4 = el('dl', 'resumo-stats rel-stats');
  [
    ['Treinos', `${r.t.realizadas}/${r.t.previstasTotal}`],
    ['Adesão', r.t.adesao == null ? '—' : pctTxt(r.t.adesao)],
    ['Carga', pctTxt(r.geral)],
    ['Séries', r.series.toLocaleString('pt-BR')],
    ['Reps', r.reps.toLocaleString('pt-BR')],
    ['Recordes', r.recordes],
  ].forEach(([a, b]) => { const d = el('div'); d.innerHTML = '<dt></dt><dd></dd>'; d.firstChild.textContent = a; d.lastChild.textContent = b; num4.appendChild(d); });
  corpo.appendChild(num4);

  const ev = cartao('rel-semanas', 'Evolução semanal', ICONE.grafico);
  ev.appendChild(r.semanas.some((s) => s.volume) ? barrasSimples(r.semanas.map((s) => ({ rotulo: `S${s.semana}`, valor: s.volume, atual: false })), fmtEixo) : el('p', 'pl-texto', 'Sem treinos registrados neste plano.'));
  corpo.appendChild(ev);

  const metas = cartao('rel-metas', 'Metas', ICONE.bandeira);
  const grupoMetas = (titulo, lista, tom) => {
    if (!lista.length) return;
    const h = el('p', 'rel-grupo');
    h.dataset.tom = tom;
    h.innerHTML = '<b></b><span></span>';
    h.firstChild.textContent = lista.length;
    h.lastChild.textContent = `${titulo}: ${lista.map((l) => l.pe.nome).join(', ')}`;
    metas.appendChild(h);
  };
  grupoMetas('superadas', r.superadas, 'up');
  grupoMetas('atingidas', r.atingidas, 'up');
  grupoMetas('parcialmente atingidas', r.parciais, 'neutro');
  if (r.maiores.length) grupoMetas('maior evolução', r.maiores, 'up');
  if (r.menores.length) grupoMetas('menor evolução', r.menores, 'revisar');
  if (metas.childElementCount === 1) metas.appendChild(el('p', 'pl-texto', 'As metas aparecem aqui conforme os treinos forem registrados.'));
  corpo.appendChild(metas);

  const tab = cartao('rel-tabela', 'Exercícios', ICONE.lista);
  const t = el('div', 'rel-tab');
  t.setAttribute('role', 'table');
  t.innerHTML = '<div class="rel-linha rel-head" role="row"><span>Exercício</span><span>Início</span><span>Final</span><span>Meta</span><span>%</span></div>';
  r.linhas.forEach((l) => {
    const row = el('div', 'rel-linha');
    row.setAttribute('role', 'row');
    row.innerHTML = '<span></span><span></span><span></span><span></span><span></span>';
    const c = row.children;
    c[0].textContent = l.pe.nome;
    c[1].textContent = fmtKg(l.ini);
    c[2].textContent = fmtKg(l.final);
    c[3].textContent = fmtKg(l.meta);
    c[4].textContent = pctTxt(l.pct);
    if (l.pct >= 100) row.dataset.tom = 'up';
    t.appendChild(row);
  });
  tab.appendChild(t);
  corpo.appendChild(tab);

  const comp = cartao('rel-comp', 'Início e fim', ICONE.halter);
  r.linhas.filter((l) => l.feito).forEach((l) => {
    const max = Math.max(l.meta, l.final, l.ini);
    const row = el('div', 'rel-barra');
    row.innerHTML = '<span class="rel-barra-n"></span><span class="rel-barra-t"><i class="is-ini"></i><i class="is-fim"></i><s></s></span><b></b>';
    row.querySelector('.rel-barra-n').textContent = l.pe.nome;
    row.querySelector('.is-ini').style.width = `${(l.ini / max) * 100}%`;
    row.querySelector('.is-fim').style.width = `${(l.final / max) * 100}%`;
    row.querySelector('s').style.left = `${(l.meta / max) * 100}%`;
    row.querySelector('b').textContent = `${l.evol >= 0 ? '+' : ''}${fmtKg(l.evol)}`;
    comp.appendChild(row);
  });
  if (comp.childElementCount === 1) comp.appendChild(el('p', 'pl-texto', 'Sem exercícios feitos ainda.'));
  corpo.appendChild(comp);

  const acoes = el('div', 'pl-acoes rel-acoes');
  acoes.append(
    botaoAcao('Exportar CSV', ICONE.download, exportarCsv),
    botaoAcao('Imprimir / PDF', ICONE.relatorio, () => { document.body.classList.add('imprimindo'); setTimeout(() => { window.print(); document.body.classList.remove('imprimindo'); }, 60); }),
    botaoAcao('Novo plano com estas cargas', ICONE.mais, () => { fecharSheet(); setTimeout(() => abrirEditorPlano(null), 300); }),
  );
  corpo.appendChild(acoes);
  mostrarSheet($('#sheet-relatorio'));
  $('#sheet-relatorio').scrollTop = 0;
}

function exportarCsv() {
  const r = relatorioAtual;
  if (!r) return;
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const n = (v) => (v == null ? '' : String(Math.round(v * 100) / 100).replace('.', ','));
  const linhas = [
    ['Plano', r.p.nome], ['Período', `${r.p.inicio} a ${r.p.fim}`], ['Sessões previstas', r.t.previstasTotal], ['Sessões realizadas', r.t.realizadas],
    ['Adesão (%)', n(r.t.adesao)], ['Progresso de carga (%)', n(r.geral)], ['Séries', r.series], ['Repetições', r.reps], ['Volume (kg)', n(r.volume)], [],
    ['Exercício', 'Treino', 'Grupo', 'Carga inicial', 'Carga final validada', 'Meta', 'Evolução (kg)', 'Evolução (%)', 'Progresso da meta (%)', 'Recordes', 'Sessões'],
    ...r.linhas.map((l) => [l.pe.nome, l.pe.treino, l.pe.grupo_muscular, n(l.ini), n(l.final), n(l.meta), n(l.evol), n(l.evolPct), n(l.pct), l.recordes, l.feito]),
    [], ['Semana', 'Treinos', 'Volume (kg)'], ...r.semanas.map((s) => [s.semana, s.treinos, n(s.volume)]),
  ];
  const csv = '﻿' + linhas.map((l) => l.map(q).join(';')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `fastrep-${r.p.nome.toLowerCase().normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '')}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* =====================================================================
   7. LINHA DO TEMPO: filtros e detalhes do plano
   ===================================================================== */

estado.filtroPeriodo = 'tudo';
estado.filtroEx = 'todos';

function grupoDaSerie(s) {
  const pe = s.plano_exercicio_id ? linhaDe('plano_exercicios', s.plano_exercicio_id) : null;
  if (pe) return pe.grupo_muscular;
  const k = s.exercicio.toLowerCase();
  const m = linhasDe('plano_exercicios').find((x) => x.nome.toLowerCase() === k);
  return m ? m.grupo_muscular : null;
}

function montarFiltrosHistorico() {
  const per = $('#filtro-periodo');
  const ex = $('#filtro-ex');
  if (!per || !ex) return;
  const opcoesPer = [['tudo', 'Todo o período'], ['semana', 'Esta semana'], ['semana-1', 'Semana passada'], ['mes', 'Este mês'], ['mes-1', 'Mês passado']];
  planos().forEach((p) => {
    opcoesPer.push([`plano:${p.id}`, p.nome]);
    const t = tempoDe(p);
    for (let w = 1; w <= (t.semana || 0); w++) opcoesPer.push([`psem:${p.id}:${w}`, `${p.nome} · semana ${w}`]);
  });
  per.replaceChildren(...opcoesPer.map(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; return o; }));
  if (!opcoesPer.some(([v]) => v === estado.filtroPeriodo)) estado.filtroPeriodo = 'tudo';
  per.value = estado.filtroPeriodo;

  const grupos = [...new Set(linhasDe('plano_exercicios').map((x) => x.grupo_muscular).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const nomes = [...new Set(cache.map((s) => s.exercicio))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  ex.replaceChildren();
  const add = (pai, v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; pai.appendChild(o); };
  add(ex, 'todos', 'Todos os exercícios');
  if (grupos.length) { const g = document.createElement('optgroup'); g.label = 'Grupo muscular'; grupos.forEach((x) => add(g, `g:${x}`, x)); ex.appendChild(g); }
  if (nomes.length) { const g = document.createElement('optgroup'); g.label = 'Exercício'; nomes.forEach((x) => add(g, `e:${x}`, x)); ex.appendChild(g); }
  if (![...ex.querySelectorAll('option')].some((o) => o.value === estado.filtroEx)) estado.filtroEx = 'todos';
  ex.value = estado.filtroEx;
  per.closest('.select-wrap').classList.toggle('is-ativo', estado.filtroPeriodo !== 'tudo');
  ex.closest('.select-wrap').classList.toggle('is-ativo', estado.filtroEx !== 'todos');
  // Com algum filtro ligado, um "Limpar" no começo da linha: o filtro ativo pode estar fora da tela.
  const algum = estado.filtroDia !== 'todos' || estado.filtroPeriodo !== 'tudo' || estado.filtroEx !== 'todos';
  $('#filtro-limpar').hidden = !algum;
}

function limparFiltrosHistorico() {
  estado.filtroDia = 'todos';
  estado.filtroPeriodo = 'tudo';
  estado.filtroEx = 'todos';
  vibrar(8);
  renderHistorico();
  $('#hist-scroll').scrollTop = 0;
  $('.filter-bar').scrollTo({ left: 0, behavior: MOVE_REDUZIDO() ? 'auto' : 'smooth' });
}

function filtroExtraHistorico() {
  const per = estado.filtroPeriodo, ex = estado.filtroEx;
  let de = null, ate = null, sessoes = null;
  const segunda = (desl) => { const x = new Date(); x.setDate(x.getDate() - (x.getDay() + 6) % 7 + desl * 7); return chaveData(x); };
  const hoje = new Date();
  if (per === 'semana') de = segunda(0);
  else if (per === 'semana-1') { de = segunda(-1); ate = somarDias(segunda(0), -1); }
  else if (per === 'mes') de = chaveData(new Date(hoje.getFullYear(), hoje.getMonth(), 1));
  else if (per === 'mes-1') { de = chaveData(new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1)); ate = chaveData(new Date(hoje.getFullYear(), hoje.getMonth(), 0)); }
  else if (per.startsWith('plano:')) sessoes = new Set(linhasDe('sessoes').filter((s) => s.plano_id === per.slice(6)).map((s) => s.id));
  else if (per.startsWith('psem:')) {
    const [, id, w] = per.split(':');
    const p = linhaDe('planos', id);
    if (p) { de = P.somarDias(p.inicio, (Number(w) - 1) * 7); ate = P.somarDias(de, 6); }
  }
  return (s) => {
    const k = chaveData(s.criado_em);
    if (de && k < de) return false;
    if (ate && k > ate) return false;
    if (sessoes && !sessoes.has(s.sessao_id)) return false;
    if (ex.startsWith('g:') && grupoDaSerie(s) !== ex.slice(2)) return false;
    if (ex.startsWith('e:') && s.exercicio !== ex.slice(2)) return false;
    return true;
  };
}

/* No treino aberto da Linha do tempo: meta e decisão de cada exercício do plano, e o resumo. */
function complementarTreinoHistorico(corpo, porEx, k) {
  const primeira = [...porEx.values()][0];
  if (!primeira || !primeira.length) return;
  const dia = primeira[0].dia_treino;
  corpo.querySelectorAll('.hist-ex').forEach((bloco, i) => {
    const series = [...porEx.values()].reverse()[i];
    if (!series) return;
    const s = series.find((x) => x.plano_exercicio_id && x.sessao_id);
    if (!s) return;
    const e = linhaDe('exercicio_sessoes', idPar(s.sessao_id, s.plano_exercicio_id));
    if (!e) return;
    const rec = linhaDe('recomendacoes', e.id);
    const info = el('div', 'hist-plano');
    info.innerHTML = `<span class="hist-plano-meta">${ICONE.alvo}<span></span></span>`;
    info.querySelector('.hist-plano-meta span').textContent = `${fmtKg(e.carga_recomendada)} · ${fmtReps(e.reps_recomendadas)}`;
    if (rec) {
      const rot = P.ROTULOS[rec.acao] || { curto: rec.acao, tom: 'revisar' };
      const pill = el('span', 'rp-pill', rec.carga_escolhida != null ? 'Ajustado' : rot.curto);
      info.dataset.tom = rot.tom;
      info.appendChild(pill);
    }
    bloco.querySelector('.hist-ex-head').after(info);
  });
  const b = el('button', 'hist-resumo-btn');
  b.type = 'button';
  b.innerHTML = `${ICONE.relatorio}<span>Resumo do treino</span>`;
  b.addEventListener('click', () => abrirResumoDoDia(k, dia));
  corpo.appendChild(b);
}

function ligarPlano() {
  $('#serie-cancelar').addEventListener('click', fecharSheet);
  $('#serie-salvar').addEventListener('click', salvarSerieEditada);
  ligarArrasteSheet($('#serie-grab'), $('#sheet-serie'));
  ligarArrasteSheet($('#subida-grab'), $('#sheet-subida'));
  $('#pex-fechar').addEventListener('click', fecharSheet);
  ligarArrasteSheet($('#pex-grab'), $('#sheet-plano-ex'));
  $('#ped-cancelar').addEventListener('click', fecharSheet);
  $('#ped-salvar').addEventListener('click', salvarEditorPlano);
  ligarArrasteSheet($('#ped-grab'), $('#sheet-plano-ed'));
  $('#rel-fechar').addEventListener('click', fecharSheet);
  ligarArrasteSheet($('#rel-grab'), $('#sheet-relatorio'));
  $('#filtro-periodo').addEventListener('change', (e) => { estado.filtroPeriodo = e.target.value; vibrar(5); renderHistorico(); $('#hist-scroll').scrollTop = 0; });
  $('#filtro-limpar').addEventListener('click', limparFiltrosHistorico);
  $('#filtro-ex').addEventListener('change', (e) => { estado.filtroEx = e.target.value; vibrar(5); renderHistorico(); $('#hist-scroll').scrollTop = 0; });
}

/* Desfez a última série: abaixo das séries planejadas, o exercício volta a ficar em aberto. */
function desfeitaNoPlano(s) {
  if (!s.sessao_id || !s.plano_exercicio_id) return;
  const pe = linhaDe('plano_exercicios', s.plano_exercicio_id);
  const e = linhaDe('exercicio_sessoes', idPar(s.sessao_id, s.plano_exercicio_id));
  if (!pe || !e || !e.concluido_em) return;
  const trab = seriesDaExSessao(s.sessao_id, pe.id).filter(ehTrabalho).length;
  if (trab < pe.series) {
    e.concluido_em = null;
    gravarLinha('exercicio_sessoes', e);
    estado.extraAberto = null;
  } else {
    concluirExercicio(pe, s.sessao_id);
  }
}

/* Início: uma faixa com a semana do plano e o próximo treino em destaque nos botões. */
function renderInicioPlano() {
  const box = $('#inicio-plano');
  const p = planoAtual();
  document.querySelectorAll('.dia-btn').forEach((b) => b.classList.remove('is-proximo'));
  box.hidden = !p;
  if (!p) return;
  const t = tempoDe(p);
  const prox = p.status === 'pausado' ? null : proximoTreinoDo(p);
  box.innerHTML = `
    <span class="ip-ic">${ICONE.bandeira}</span>
    <span class="ip-txt"><strong></strong><span></span></span>
    <span class="ip-barra" aria-hidden="true"><i></i></span>`;
  box.querySelector('strong').textContent = p.status === 'pausado' ? 'Plano pausado' : t.semana ? `Semana ${t.semana} de ${t.semanas}` : (t.diasParaComecar === 1 ? 'Começa amanhã' : `Começa em ${t.diasParaComecar} dias`);
  box.querySelector('.ip-txt span').textContent = p.nome;
  box.querySelector('.ip-barra i').style.width = `${Math.max(2, Math.min(100, t.pctTempo))}%`;
  box.setAttribute('aria-label', `${p.nome}: ${box.querySelector('strong').textContent}. Abrir plano`);
  if (prox) {
    const b = document.querySelector(`.dia-btn[data-dia="${prox.codigo}"]`);
    if (b) b.classList.add('is-proximo');
  }
}
