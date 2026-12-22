'use strict';

/* =====================================================================
   FastRep — registro rápido de treino (PWA)
   ---------------------------------------------------------------------
   Estrutura do arquivo:
     1. Camada de dados  → salvarSerie() / removerSerie()  ← trocar pelo Supabase
     2. Fila de sincronização (offline-first)
     3. Estado e utilidades
     4. Telas: início, treino, exercício, histórico, sheet "novo/editar exercício"
     5. Navegação, eventos globais e service worker
   ===================================================================== */


/* =====================================================================
   1. CAMADA DE DADOS
   ---------------------------------------------------------------------
   Cada toque em "Registrar série" gera exatamente UM objeto neste formato
   (uma linha da tabela "series"):

     {
       id:           'uuid',
       criado_em:    '2026-10-31T18:42:10.123Z',   // timestamp ISO
       dia_treino:   'A' | 'B' | 'C' | 'D',
       exercicio:    'Supino reto',
       numero_serie: 3,
       repeticoes:   10,
       carga_kg:     62.5 | null
     }

   Para migrar ao Supabase, troque SÓ o corpo das duas funções abaixo.
   Se elas lançarem erro, a operação fica na fila e é reenviada depois.
   ===================================================================== */

const CHAVES = {
  tabela:     'serie.tabela_series',   // simula a tabela "series" do servidor
  cache:      'serie.cache_series',    // cópia local que a interface lê (funciona offline)
  fila:       'serie.fila_sync',       // operações ainda não enviadas
  exercicios: 'serie.exercicios',      // { A: [...], B: [...], C: [...], D: [...] }
  padroes:    'serie.padroes',         // { 'supino reto': { reps: 12, carga: 40 } }
  migrados:   'serie.exercicios_migrados', // este aparelho já enviou sua lista à tabela "exercicios"
  removidos:  'serie.exercicios_removidos', // ['A|supino reto'] não voltam ao baixar do servidor
  ativo:      'serie.treino_ativo',        // { dia: 'A', inicio: ISO } do treino em andamento
  usuario:    'serie.usuario',             // id da conta dona dos dados guardados neste aparelho
  contas:     'serie.contas',              // [{ id, email, sessao }] contas entradas neste aparelho, para trocar
  dicaEditar: 'serie.dica_editar',         // quantas vezes já abriu a edição de um treino (some a dica)
  dadosDe:    'serie.dados.',              // + id: os dados locais de uma conta enquanto outra está em uso
  extras:     'serie.extras',              // { 'supino reto': { descanso: 90, nota: '', foto: 'data:image/jpeg…' } }
  descanso:   'serie.descanso',            // { inicio, fim, exercicio, dia } do descanso em andamento (ms)
  progressao: 'serie.progressao',          // planos, sessões e recomendações (ver plano.js)
  alternativas: 'serie.alternativas',      // { 'Leg press': id } alternativa escolhida por último
};

const store = {
  ler(chave, padrao) {
    try {
      const v = localStorage.getItem(chave);
      return v == null ? padrao : JSON.parse(v);
    } catch (e) { return padrao; }
  },
  gravar(chave, valor) {
    try { localStorage.setItem(chave, JSON.stringify(valor)); }
    catch (e) { console.warn('Falha ao gravar no localStorage', e); }
  },
};

const SUPABASE_URL = 'https://oxakvkbodlmkeaijtodi.supabase.co';
const SUPABASE_KEY = 'sb_publishable_bWGQ4gLLbKzrfc9D64rWHA_ok-7rmE-';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

/* O histórico recomeçou do zero na véspera do início do plano. O que é anterior continua
   guardado no banco, mas o app não baixa nem mostra. Voltar esta data traz tudo de volta. */
const ZERADO_EM = Date.parse('2026-12-22T17:30:00Z');
const lerCache = () => store.ler(CHAVES.cache, []).filter((s) => Date.parse(s.criado_em) >= ZERADO_EM);

/** Lê as séries do Supabase, em páginas (o limite por consulta é 1000 linhas). */
async function buscarSeries() {
  const TAMANHO = 1000;
  const todas = [];
  for (let de = 0; ; de += TAMANHO) {
    const { data, error } = await sb.from('series')
      .select('*')
      .gte('criado_em', new Date(ZERADO_EM).toISOString())
      .order('criado_em')
      .order('id')
      .range(de, de + TAMANHO - 1);
    if (error) throw error;
    todas.push(...data);
    if (data.length < TAMANHO) return todas;
  }
}

/** Persiste UMA série no Supabase (upsert: reenvio é seguro). */
async function salvarSerie(serie) {
  await enviarSerie(serie);   // plano.js: manda as colunas do plano só se o banco já as tiver
}

/** Remove uma série (usado pelo "Desfazer"). */
async function removerSerie(id) {
  const { error } = await sb.from('series').delete().eq('id', id);
  if (error) throw error;
}

/** Renomeia um exercício em todas as séries já gravadas. */
async function renomearExercicioNoServidor(de, para) {
  const { error } = await sb.from('series').update({ exercicio: para }).eq('exercicio', de);
  if (error) throw error;

  const r = await sb.from('exercicios').update({ nome: para }).eq('nome', de);
  if (r.error && r.error.code === '23505') {
    // Outro aparelho já criou o novo nome: fica só ele.
    const { error: erroApagar } = await sb.from('exercicios').delete().eq('nome', de);
    if (erroApagar) throw erroApagar;
  } else if (r.error && !tabelaAusente(r.error)) {
    throw r.error;
  }
}

function semExtras(linha) {
  const l = { ...linha };
  COLUNAS_EXTRAS.forEach((c) => delete l[c]);
  return l;
}

/* Sem a tabela "exercicios" o app segue funcionando só com a lista local. */
function tabelaAusente(error) {
  return error.code === 'PGRST205' || error.code === '42P01';
}

async function buscarExercicios() {
  const { data, error } = await sb.from('exercicios').select('*').order('criado_em').order('nome');
  if (error && tabelaAusente(error)) return null;
  if (error) throw error;
  return data;
}

/* O dono (user_id) é preenchido pelo próprio banco com a conta logada. Enquanto o banco
   ainda não tem a coluna do dono, o nome sozinho continua sendo a chave. */
let semColunasExtras = false;   // o banco ainda não tem descanso_seg / nota / foto (supabase/exercicios-extras.sql)
const COLUNAS_EXTRAS = ['descanso_seg', 'nota', 'foto'];
const erroDeColunaExtra = (error) => !!error && (error.code === 'PGRST204' || error.code === '42703')
  && COLUNAS_EXTRAS.some((c) => String(error.message || '').includes(c));

async function salvarExercicio(linha) {
  if (semColunasExtras) linha = semExtras(linha);
  let { error } = await sb.from('exercicios').upsert(linha, { onConflict: 'user_id,nome' });
  if (erroDeColunaExtra(error)) {
    // Sem as colunas novas, foto, descanso e notas ficam só neste aparelho.
    semColunasExtras = true;
    linha = semExtras(linha);
    ({ error } = await sb.from('exercicios').upsert(linha, { onConflict: 'user_id,nome' }));
  }
  if (error && (error.code === '42P10' || error.code === '42703')) {
    ({ error } = await sb.from('exercicios').upsert(linha, { onConflict: 'nome' }));
  }
  if (error && !tabelaAusente(error)) throw error;
}


/* =====================================================================
   2. FILA DE SINCRONIZAÇÃO (offline-first)
   A interface sempre grava primeiro no cache local (instantâneo) e
   enfileira o envio. A fila é processada quando há conexão.
   ===================================================================== */

let usuario = null;   // conta logada (sb.auth); sem ela nada vai nem vem do servidor
let cache = lerCache();
let fila = store.ler(CHAVES.fila, []);
let sincronizando = false;
let erroSync = false;
let retryTimer = null;
let revisaoFila = 0;     // muda a cada alteração da fila; detecta mudanças durante um download
let geracaoConta = 0;    // muda ao trocar de conta: o que estava a caminho da conta anterior é descartado

function gravarCache() { store.gravar(CHAVES.cache, cache); }
function gravarFila() { revisaoFila++; store.gravar(CHAVES.fila, fila); }

function enfileirarInsert(serie) {
  fila.push({ op: 'insert', serie });
  gravarFila();
}

/* Edição de uma série: o upsert pelo id serve para série nova e para série já enviada. */
function enfileirarUpsert(serie) {
  const i = fila.findIndex((o) => o.op === 'insert' && o.serie.id === serie.id);
  if (i >= 0) fila[i].serie = { ...serie };
  else fila.push({ op: 'insert', serie: { ...serie } });
  gravarFila();
}

function enfileirarDelete(id) {
  // Se o insert ainda não foi enviado, basta tirá-lo da fila.
  const i = fila.findIndex((o) => o.op === 'insert' && o.serie.id === id);
  if (i >= 0) fila.splice(i, 1);
  else fila.push({ op: 'delete', id });
  gravarFila();
}

function enfileirarRenomear(de, para) {
  fila.push({ op: 'rename', de, para });
  gravarFila();
}

/* A linha é montada do estado local; criado_em só vai na migração (preserva a ordem). */
function enfileirarExercicio(nome, criadoEm) {
  const padrao = padraoDe(nome);
  const linha = {
    nome,
    dias: DIAS.filter((d) => (exerciciosPorDia[d] || []).includes(nome)),
    reps_padrao: padrao.reps,
    carga_padrao: padrao.carga,
  };
  const ext = extrasDe(nome);
  if (!semColunasExtras) Object.assign(linha, { descanso_seg: ext.descanso, nota: ext.nota || null, foto: ext.foto });
  if (criadoEm) linha.criado_em = criadoEm;
  fila.push({ op: 'exercicio', linha });
  gravarFila();
}

function idsPendentes() {
  return new Set(fila.filter((o) => o.op === 'insert').map((o) => o.serie.id));
}

async function processarFila() {
  if (sincronizando || !usuario) return;
  if (!navigator.onLine) { atualizarSync(); return; }
  if (!fila.length) { erroSync = false; atualizarSync(); return; }

  const geracao = geracaoConta;
  sincronizando = true;
  atualizarSync();
  try {
    while (fila.length) {
      const op = fila[0];
      try {
        if (op.op === 'insert') await salvarSerie(op.serie);
        else if (op.op === 'delete') await removerSerie(op.id);
        else if (op.op === 'rename') await renomearExercicioNoServidor(op.de, op.para);
        else if (op.op === 'exercicio') await salvarExercicio(op.linha);
        else if (op.op === 'linha') await salvarLinha(op.tabela, op.linha);
      } catch (e) {
        // Depende de uma linha que ainda não chegou ao banco: vai para o fim da fila algumas vezes.
        if (e && e.code === '23503' && fila.length > 1 && (op.tentativas || 0) < 5) {
          op.tentativas = (op.tentativas || 0) + 1;
          fila.push(fila.shift());
          gravarFila();
          continue;
        }
        throw e;
      }
      if (geracao !== geracaoConta) break;   // trocou de conta: esta fila já é a da outra
      fila.shift();
      gravarFila();
    }
    erroSync = false;
  } catch (e) {
    console.warn('Sincronização falhou, tentando de novo em breve', e);
    if (geracao !== geracaoConta) return;
    erroSync = true;
    clearTimeout(retryTimer);
    if (appNaTela()) retryTimer = setTimeout(processarFila, 15000);   // fora da tela, tenta ao voltar
  } finally {
    sincronizando = false;
    if (geracao !== geracaoConta) sincronizar();   // a conta nova ficou esperando
    atualizarSync();
    if (estado.tela === 'historico') renderHistorico();
    if (estado.tela === 'graficos') renderGraficos();
  }
}

/* Traz o que está no servidor para este aparelho. Só roda com a fila vazia: com envios
   pendentes o servidor ainda não reflete o que foi feito aqui. Com a fila vazia tudo que
   o aparelho registrou já foi enviado, então o servidor é a fonte da verdade: séries
   apagadas lá também somem daqui. */
async function baixarDoServidor() {
  if (!navigator.onLine || fila.length || !usuario) return;
  const revisao = revisaoFila;
  const geracao = geracaoConta;
  let doServidor;
  let exercicios;
  let doPlano;
  try {
    doServidor = await buscarSeries();
    exercicios = await buscarExercicios();
    doPlano = await buscarProgressao();
  } catch (e) {
    console.warn('Não foi possível baixar as séries', e);
    return;
  }
  if (fila.length || revisao !== revisaoFila || geracao !== geracaoConta) return;

  const antes = new Set(cache.map((s) => s.exercicio));
  mesclarProgressao(doPlano);
  const juntas = mesclarSeriesDoServidor(doServidor, cache, !!doPlano);
  cache = juntas.series;
  gravarCache();
  juntas.reenviar.forEach((s) => enfileirarUpsert(s));

  if (exercicios) {
    aplicarExercicios(exercicios);
  } else {
    // Exercício que só existia por causa de séries (agora apagadas) sai da lista dos treinos.
    const depois = new Set(cache.map((s) => s.exercicio));
    DIAS.forEach((d) => {
      exerciciosPorDia[d] = (exerciciosPorDia[d] || []).filter((n) => !antes.has(n) || depois.has(n));
    });
    incluirExerciciosDoCache();
  }
  semearPlanoSeNecessario();
  atualizarTelaComDados();
  if (fila.length) processarFila();
}

/* A tabela "exercicios" é a fonte da verdade da lista de cada treino e dos padrões.
   Na primeira vez, cada aparelho soma a ela o que tinha guardado localmente. */
function aplicarExercicios(linhas) {
  const mapa = new Map(linhas.map((l) => [l.nome.toLowerCase(), {
    nome: l.nome,
    dias: [...l.dias],
    reps: l.reps_padrao,
    carga: l.carga_padrao == null ? null : Number(l.carga_padrao),
  }]));
  const existentes = new Set(mapa.keys());
  const alterados = new Set();

  if (!store.ler(CHAVES.migrados, false)) {
    const removidos = new Set(store.ler(CHAVES.removidos, []));
    const juntar = (nome, dia) => {
      const k = nome.toLowerCase();
      if (!mapa.has(k)) { mapa.set(k, { nome, dias: [], reps: null, carga: null }); alterados.add(k); }
      const e = mapa.get(k);
      if (!e.dias.includes(dia)) { e.dias.push(dia); alterados.add(k); }
    };
    DIAS.forEach((d) => (exerciciosPorDia[d] || []).forEach((n) => juntar(n, d)));
    // Tabela vazia: é a primeira migração, então recupera também o que só aparece nas séries.
    if (!linhas.length) cache.forEach((s) => juntar(s.exercicio, s.dia_treino));

    Object.entries(store.ler(CHAVES.padroes, {})).forEach(([k, p]) => {
      const e = mapa.get(k);
      if (!e) return;
      if (e.reps == null && p.reps != null) { e.reps = p.reps; alterados.add(k); }
      if (e.carga == null && p.carga != null) { e.carga = p.carga; alterados.add(k); }
    });
    mapa.forEach((e, k) => {
      const dias = e.dias.filter((d) => !removidos.has(`${d}|${k}`));
      if (dias.length !== e.dias.length) { e.dias = dias; alterados.add(k); }
    });
    store.gravar(CHAVES.migrados, true);
  }

  const todos = [...mapa.values()];
  DIAS.forEach((d) => {
    exerciciosPorDia[d] = todos.filter((e) => e.dias.includes(d)).map((e) => e.nome);
  });
  gravarExercicios();

  const padroes = {};
  mapa.forEach((e, k) => {
    if (e.reps != null || e.carga != null) padroes[k] = { reps: e.reps, carga: e.carga };
  });
  store.gravar(CHAVES.padroes, padroes);

  // Foto, descanso e notas: com as colunas no banco, ele manda. Linha ainda vazia no banco
  // e preenchida aqui (o script acabou de rodar): o que está no aparelho sobe.
  const extras = store.ler(CHAVES.extras, {});
  linhas.forEach((l) => {
    if (!('descanso_seg' in l)) return;
    const k = l.nome.toLowerCase();
    const doBanco = { descanso: l.descanso_seg ?? null, nota: l.nota || '', foto: l.foto || null };
    const local = extras[k];
    const bancoVazio = doBanco.descanso == null && !doBanco.nota && !doBanco.foto;
    if (bancoVazio && local && (local.descanso != null || local.nota || local.foto)) { alterados.add(k); return; }
    if (bancoVazio) delete extras[k]; else extras[k] = doBanco;
  });
  store.gravar(CHAVES.extras, extras);

  const agora = Date.now();
  [...alterados].forEach((k, i) => {
    enfileirarExercicio(mapa.get(k).nome, existentes.has(k) ? null : new Date(agora + i).toISOString());
  });
}

function incluirExerciciosDoCache() {
  const removidos = new Set(store.ler(CHAVES.removidos, []));
  cache.forEach((s) => {
    const lista = exerciciosPorDia[s.dia_treino] || (exerciciosPorDia[s.dia_treino] = []);
    const nome = s.exercicio.toLowerCase();
    if (removidos.has(`${s.dia_treino}|${nome}`)) return;
    if (!lista.some((n) => n.toLowerCase() === nome)) lista.push(s.exercicio);
  });
  gravarExercicios();
}

function atualizarTelaComDados() {
  if (estado.tela === 'inicio') renderInicio();
  if (estado.tela === 'treino') renderTreino();
  if (estado.tela === 'exercicio') renderExercicio();
  if (estado.tela === 'historico') renderHistorico();
  if (estado.tela === 'graficos') renderGraficos();
  if (estado.tela === 'exercicios') renderCatalogo();
  if (estado.tela === 'plano') renderPlano();
  atualizarAoVivo();
}

async function sincronizar() {
  await processarFila();
  await baixarDoServidor();
  conferirPush();
}

function atualizarSync() {
  const n = fila.length;
  let classe = '';
  let texto = 'Salvo';
  let aria = 'Tudo salvo';

  if (!navigator.onLine && n > 0) {
    classe = 'is-offline';
    texto = `Offline · ${n}`;
    aria = `Sem conexão. ${n} ${n === 1 ? 'série será enviada' : 'séries serão enviadas'} depois.`;
  } else if (!navigator.onLine) {
    classe = 'is-offline';
    texto = 'Offline';
    aria = 'Sem conexão. Novos registros serão enviados depois.';
  } else if (sincronizando) {
    classe = 'is-sending';
    texto = 'Enviando…';
    aria = 'Enviando registros';
  } else if (erroSync && n > 0) {
    classe = 'is-error';
    texto = 'Erro ao enviar';
    aria = 'Erro ao enviar. Tentando de novo em instantes.';
  }

  document.querySelectorAll('.sync').forEach((el) => {
    el.className = 'sync ' + classe;
    el.setAttribute('aria-label', aria);
    el.innerHTML = '<span class="dot" aria-hidden="true"></span><span></span>';
    el.lastChild.textContent = texto;
  });
}


/* =====================================================================
   3. ESTADO E UTILIDADES
   ===================================================================== */

const DIAS = ['A', 'B', 'C', 'D'];
const NOMES_TREINO = { A: 'Peito Day', B: 'Costas Day', C: 'Leg Day', D: 'Ombro Day' };
const REPS_PADRAO = 12;

const estado = {
  tela: 'inicio',
  dia: null,
  exercicio: null,
  reps: REPS_PADRAO,
  carga: null,      // número ou null (campo vazio)
  semCarga: false,
  filtroDia: 'todos',
  histAbertos: new Set(), // treinos abertos no Histórico ('2026-11-14|A')
  grafSemana: 0,          // semana do gráfico da tela inicial (0 = atual, -1 = passada)
  histFoco: null,          // dia tocado no gráfico da tela inicial: o Histórico abre nele
  editando: null,   // nome do exercício aberto no sheet de edição
  padraoSheet: { reps: null, carga: null },   // padrões escolhidos nas roletas do sheet
  extrasSheet: { descanso: null, nota: '', foto: null },   // foto, descanso e notas no editor
  treinosSheet: new Set(),                    // treinos marcados no editor
  grafEx: null,           // exercício buscado na tela Gráficos (null = visão geral)
  mapaSel: null,          // dia escolhido no mapa do ano ('aaaa-mm-dd')
  grafMetrica: 'rm',
  grafTreino: null,       // treino (A–D) das barras "Volume por treino" nos Gráficos
};

let exerciciosPorDia = Object.assign({ A: [], B: [], C: [], D: [] }, store.ler(CHAVES.exercicios, {}));

const $ = (sel) => document.querySelector(sel);

/* Esconde um pedaço da tela do leitor de tela sem usar "inert": no Safari do iPhone, com
   "inert" em algum lugar da página, os campos de texto paravam de aceitar digitação.
   Os toques nas telas de trás já são barrados pelo fundo do sheet ou pela tela de login. */
function ocultar(el, sim) {
  if (!el) return;
  if (sim) el.setAttribute('aria-hidden', 'true');
  else el.removeAttribute('aria-hidden');
}

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const pad2 = (n) => String(n).padStart(2, '0');
function chaveData(dataOuIso) {
  const d = dataOuIso instanceof Date ? dataOuIso : new Date(dataOuIso);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
const hojeChave = () => chaveData(new Date());

function parseChave(chave) {
  const [a, m, d] = chave.split('-').map(Number);
  return new Date(a, m - 1, d);
}

/* "28 out" */
function dataCurtinha(chave) {
  const d = parseChave(chave);
  return `${d.getDate()} ${d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')}`;
}

function capitalizar(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

function dataCurta(d) {
  // "qui, 29 out"
  const sem = d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
  const mes = d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
  return `${sem}, ${d.getDate()} ${mes}`;
}

function partesData(chave) {
  const [a, m, d] = chave.split('-').map(Number);
  const data = new Date(a, m - 1, d);
  const ontem = new Date(); ontem.setDate(ontem.getDate() - 1);
  let titulo = capitalizar(data.toLocaleDateString('pt-BR', { weekday: 'long' }));
  if (chave === hojeChave()) titulo = 'Hoje';
  else if (chave === chaveData(ontem)) titulo = 'Ontem';
  return { dia: d, titulo };
}

function fmtKg(n) {
  return Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
}

function fmtSerie(reps, carga) {
  return carga == null ? `${reps} reps` : `${reps} × ${fmtKg(carga)} kg`;
}

function fmtVolume(kg) {
  if (kg >= 10000) return `${(kg / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} t`;
  return `${Math.round(kg).toLocaleString('pt-BR')} kg`;
}

function lerNumero(txt) {
  const n = parseFloat(String(txt).replace(',', '.').replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function normalizarNome(txt) {
  const s = String(txt).replace(/\s+/g, ' ').trim();
  return s ? capitalizar(s) : '';
}

function seriesDoDia(dia, exercicio, chave) {
  return cache
    .filter((s) => s.dia_treino === dia && s.exercicio === exercicio && chaveData(s.criado_em) === chave)
    .sort((a, b) => a.numero_serie - b.numero_serie);
}

function seriesHoje(dia, exercicio) {
  return seriesDoDia(dia, exercicio, hojeChave());
}

/* Séries idênticas (mesmas reps e carga) viram um único grupo, na ordem da primeira. */
function chaveGrupo(s) { return `${s.repeticoes}|${s.carga_kg ?? ''}`; }

function agruparSeries(series) {
  const grupos = new Map();
  series.forEach((s) => {
    const k = chaveGrupo(s);
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(s);
  });
  return [...grupos.values()];
}

/* Números das séries de um grupo: [2,3,4] → "S2–S4", [1,3] → "S1, S3", [1,2,3,5] → "S1–S3, S5". */
function rotuloSeries(nums) {
  const ord = [...new Set(nums)].sort((a, b) => a - b);
  const partes = [];
  for (let i = 0; i < ord.length; ) {
    let j = i;
    while (j + 1 < ord.length && ord[j + 1] === ord[j] + 1) j++;
    if (j - i >= 2) partes.push(`S${ord[i]}–S${ord[j]}`);
    else for (let x = i; x <= j; x++) partes.push(`S${ord[x]}`);
    i = j + 1;
  }
  return partes.join(', ');
}

function criarChipSerie(grupo, classe) {
  const s = grupo[0];
  const el = document.createElement('span');
  el.className = classe;
  el.dataset.chave = chaveGrupo(s);
  el.innerHTML = '<span></span>';
  el.lastChild.textContent = fmtSerie(s.repeticoes, s.carga_kg);
  el.insertAdjacentHTML('afterbegin', '<span class="chip-n"></span>');
  el.firstChild.textContent = rotuloSeries(grupo.map((x) => x.numero_serie));
  if (grupo.length > 1) {
    el.setAttribute('aria-label', `${grupo.length} séries de ${fmtSerie(s.repeticoes, s.carga_kg)}: ${el.firstChild.textContent}`);
    el.insertAdjacentHTML('beforeend', '<span class="chip-x" aria-hidden="true"></span>');
    el.lastChild.textContent = `${grupo.length}x`;
  }
  return el;
}

function ultimaSerieDe(exercicio) {
  for (let i = cache.length - 1; i >= 0; i--) {
    if (cache[i].exercicio === exercicio) return cache[i];
  }
  return null;
}

function semanaDeslDe(chave) {
  const segunda = (d) => { const x = new Date(d); x.setDate(x.getDate() - (x.getDay() + 6) % 7); x.setHours(12, 0, 0, 0); return x; };
  return Math.round((segunda(parseChave(chave)) - segunda(new Date())) / (7 * 86400000));
}

const periodoDaSemana = (dias) => `${dataCurtinha(chaveData(dias[0]))} – ${dataCurtinha(chaveData(dias[6]))}`;

function gravarExercicios() { store.gravar(CHAVES.exercicios, exerciciosPorDia); }

function padraoDe(nome) {
  return store.ler(CHAVES.padroes, {})[nome.toLowerCase()] || { reps: null, carga: null };
}

/* Foto (miniatura JPEG em data URL), descanso em segundos (null = padrão do app) e notas. */
function extrasDe(nome) {
  return { descanso: null, nota: '', foto: null, ...(store.ler(CHAVES.extras, {})[nome.toLowerCase()] || {}) };
}

function gravarExtras(nome, ext) {
  const todos = store.ler(CHAVES.extras, {});
  const k = nome.toLowerCase();
  if (!ext || (ext.descanso == null && !ext.nota && !ext.foto)) delete todos[k];
  else todos[k] = { descanso: ext.descanso ?? null, nota: ext.nota || '', foto: ext.foto || null };
  store.gravar(CHAVES.extras, todos);
}

function gravarPadrao(nome, padrao) {
  const padroes = store.ler(CHAVES.padroes, {});
  if (padrao.reps == null && padrao.carga == null) delete padroes[nome.toLowerCase()];
  else padroes[nome.toLowerCase()] = padrao;
  store.gravar(CHAVES.padroes, padroes);
}

/* =====================================================================
   ROLETA (seletor de números como o do iPhone)
   A lista rola de verdade, com o impulso e o encaixe nativos do aparelho: arrastar para
   cima aumenta, para baixo diminui. Cada número que passa pela faixa do meio dá um toque
   háptico leve. Tocar num número vizinho leva até ele.
   ===================================================================== */

const ROLETA_ITEM = 44;   // altura de cada número; igual a --item-h no CSS
const VALORES_REPS = Array.from({ length: 60 }, (_, i) => i + 1);
const VALORES_CARGA = [null, ...Array.from({ length: 121 }, (_, i) => i * 2.5)];   // — (sem carga), 0 a 300 kg
const fmtCargaRoleta = (v) => (v == null ? '—' : fmtKg(v));

function criarRoleta(el, { valores, fmt, unid, rotulo, aoMudar }) {
  el.className = 'roleta';
  el.tabIndex = 0;
  el.setAttribute('role', 'spinbutton');
  el.setAttribute('aria-label', rotulo);
  el.innerHTML = '<div class="roleta-faixa" aria-hidden="true"></div><div class="roleta-lista" aria-hidden="true"></div><span class="roleta-unid" aria-hidden="true"></span>';
  el.querySelector('.roleta-unid').textContent = unid;
  const lista = el.querySelector('.roleta-lista');
  let vals = [];
  let itens = [];
  let idx = -1;
  let pintados = [];
  let raf = 0;
  let ultimoTick = 0;
  let programado = false;   // posição mudada pelo app, não pelo dedo: não avisa nem vibra

  const montar = (novos) => {
    vals = novos;
    itens = vals.map((v, i) => {
      const d = document.createElement('div');
      d.className = 'roleta-item';
      d.dataset.i = i;
      d.textContent = fmt(v);
      return d;
    });
    lista.replaceChildren(...itens);
    pintados = [];
  };

  // Os números perto da faixa crescem e acendem; os de longe encolhem e somem.
  const pintar = () => {
    raf = 0;
    const pos = lista.scrollTop / ROLETA_ITEM;
    const de = Math.max(0, Math.floor(pos) - 3);
    const ate = Math.min(itens.length - 1, Math.ceil(pos) + 3);
    pintados.forEach((i) => { if (i < de || i > ate) { itens[i].style.transform = ''; itens[i].style.opacity = ''; } });
    pintados = [];
    for (let i = de; i <= ate; i++) {
      const a = Math.min(Math.abs(i - pos), 3);
      itens[i].style.transform = `scale(${(1 - a * 0.14).toFixed(3)})`;
      itens[i].style.opacity = (1 - a * 0.32).toFixed(3);
      pintados.push(i);
    }
    const novo = Math.min(vals.length - 1, Math.max(0, Math.round(pos)));
    if (novo === idx) return;
    idx = novo;
    el.setAttribute('aria-valuetext', `${fmt(vals[idx])} ${unid}`);
    if (programado) return;
    if (performance.now() - ultimoTick > 35) { ultimoTick = performance.now(); vibrar(3); }
    aoMudar(vals[idx]);
  };

  lista.addEventListener('scroll', () => {
    if (programado && Math.abs(lista.scrollTop - idx * ROLETA_ITEM) > 1) programado = false;
    if (!raf) raf = requestAnimationFrame(pintar);
  }, { passive: true });
  // O dedo na roleta devolve o controle a ela, mesmo no meio de um ajuste do app.
  lista.addEventListener('pointerdown', () => { programado = false; });
  lista.addEventListener('wheel', () => { programado = false; }, { passive: true });

  const irPara = (i) => {
    programado = false;
    lista.scrollTo({ top: i * ROLETA_ITEM, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  lista.addEventListener('click', (e) => {
    const item = e.target.closest('.roleta-item');
    if (item) irPara(Number(item.dataset.i));
  });
  el.addEventListener('keydown', (e) => {
    const passo = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
    if (!passo) return;
    e.preventDefault();
    irPara(Math.min(vals.length - 1, Math.max(0, idx + passo)));
  });

  montar(valores);
  return {
    /** Coloca um valor na faixa do meio; um valor fora da lista (ex.: 11,25 kg) entra nela. */
    definir(valor) {
      const base = valores.includes(valor) ? valores : [...valores, valor].sort((a, b) => (a ?? -1) - (b ?? -1));
      if (base.length !== vals.length || base.some((v, j) => v !== vals[j])) montar(base);
      const i = vals.indexOf(valor);
      programado = true;
      idx = i;
      lista.scrollTop = i * ROLETA_ITEM;
      el.setAttribute('aria-valuetext', `${fmt(vals[i])} ${unid}`);
      pintar();
    },
  };
}

/* Feedback háptico: Android usa vibrate; iOS 18+ vibra ao tocar num <input switch>. */
function vibrar(ms = 15) {
  try {
    if (navigator.vibrate) { navigator.vibrate(ms); return; }
    $('#haptic-label').click();
  } catch (e) { /* sem háptico, tudo bem */ }
}


/* =====================================================================
   4a. TELA INÍCIO
   ===================================================================== */

function renderInicio() {
  const hoje = new Date();
  $('#hoje-label').textContent = capitalizar(
    hoje.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })
  );

  // Último treino = o da série registrada mais recentemente (só abrir um treino não conta).
  const ultimaSerie = cache[cache.length - 1];
  const ultimoDia = ultimaSerie ? ultimaSerie.dia_treino : null;

  document.querySelectorAll('.dia-btn').forEach((btn) => {
    const dia = btn.dataset.dia;
    const eUltimo = dia === ultimoDia;
    btn.classList.toggle('is-last', eUltimo);
    btn.setAttribute('aria-label', `${NOMES_TREINO[dia]}${eUltimo ? ', último escolhido' : ''}`);
  });

  const info = $('#ultimo-info');
  if (ultimoDia) {
    const k = chaveData(ultimaSerie.criado_em);
    const quando = k === hojeChave() ? ' · hoje' : ' · ' + dataCurta(new Date(ultimaSerie.criado_em));
    info.innerHTML = 'Último: <strong></strong><span></span>';
    info.querySelector('strong').textContent = NOMES_TREINO[ultimoDia];
    info.querySelector('span').textContent = quando;
  } else {
    info.textContent = 'Toque no treino de hoje para começar.';
  }

  renderGraficoSemana();
  renderInicioPlano();
}

/* Volume (reps × kg) por dia, de segunda a domingo. A semana vira sozinha na segunda-feira.
   A barra tem a cor do treino feito e a letra dele vai embaixo do dia; se houve mais de um
   treino no dia, a barra é dividida pelo volume de cada um.
   Deslizar o dedo na horizontal troca de semana: a faixa segue o dedo e a semana vizinha
   já aparece ao lado. Não há semana depois da atual nem antes da primeira com registro. */
const GRAF_VAO = 24;   // espaço entre uma semana e a vizinha enquanto desliza

function semanaDoGrafico(desl) {
  const hojeK = hojeChave();
  const segunda = new Date();
  segunda.setDate(segunda.getDate() - (segunda.getDay() + 6) % 7 + desl * 7);
  const dias = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(segunda); d.setDate(d.getDate() + i);
    const k = chaveData(d);
    const porTreino = {};
    cache.forEach((s) => {
      if (chaveData(s.criado_em) !== k) return;
      porTreino[s.dia_treino] = (porTreino[s.dia_treino] || 0) + (s.carga_kg == null ? 0 : s.repeticoes * s.carga_kg);
    });
    const treinos = Object.keys(porTreino).sort();
    const volume = treinos.reduce((t, x) => t + porTreino[x], 0);
    return { d, k, porTreino, treinos, volume, hoje: k === hojeK, futuro: k > hojeK };
  });
  const total = dias.reduce((t, x) => t + x.volume, 0);
  const titulo = desl === 0 ? 'Volume da semana' : desl === -1 ? 'Semana passada' : periodoDaSemana(dias.map((x) => x.d));
  return { dias, total, titulo, rodape: total ? fmtVolume(total) : desl === 0 ? periodoDaSemana(dias.map((x) => x.d)) : 'Sem treino' };
}

/* Semana mais antiga que dá para ver: a da primeira série registrada. */
function primeiraSemanaGrafico() {
  if (!cache.length) return 0;
  const primeira = cache.reduce((m, s) => (s.criado_em < m ? s.criado_em : m), cache[0].criado_em);
  return Math.min(0, semanaDeslDe(chaveData(primeira)));
}

function criarPainelSemana(desl) {
  const { dias } = semanaDoGrafico(desl);
  const max = Math.max(...dias.map((x) => x.volume));
  const bruto = Math.max(max, 1000) / 3;
  const pot = 10 ** Math.floor(Math.log10(bruto));
  const passo = [1, 2, 5, 10].map((m) => m * pot).find((p) => p >= bruto);
  const topo = Math.ceil(Math.max(max, 1) / passo) * passo;

  const painel = document.createElement('div');
  painel.className = 'grafico-painel';
  painel.innerHTML = '<div class="grafico-plot"></div><div class="grafico-dias" aria-hidden="true"></div>';
  const plot = painel.querySelector('.grafico-plot');
  const rotulos = painel.querySelector('.grafico-dias');
  plot.setAttribute('role', 'group');
  plot.setAttribute('aria-label', 'Volume (repetições × kg) de cada dia da semana. Toque em um dia para vê-lo na linha do tempo; deslize para trocar de semana.');

  for (let v = 0; v <= topo; v += passo) {
    const linha = document.createElement('span');
    linha.className = 'grafico-linha';
    linha.style.bottom = `${(v / topo) * 100}%`;
    linha.textContent = fmtEixo(v);
    plot.appendChild(linha);
  }
  dias.forEach(({ d, k, porTreino, treinos, volume, hoje, futuro }) => {
    const col = document.createElement('button');
    col.type = 'button';
    col.className = 'grafico-col';
    col.disabled = futuro;
    const nomes = treinos.map((x) => NOMES_TREINO[x]).join(' e ');
    col.setAttribute('aria-label', `${dataCurta(d)}: ${treinos.length ? `${nomes}, volume ${fmtVolume(volume)}` : 'sem treino'}`);
    col.addEventListener('click', () => {
      vibrar(5);
      estado.histFoco = k;
      irPara('historico');
    });
    const barra = document.createElement('div');
    barra.className = 'grafico-barra' + (volume ? '' : ' is-vazia');
    if (volume) {
      barra.style.height = `${(volume / topo) * 100}%`;
      const pilha = document.createElement('span');
      pilha.className = 'grafico-pilha';
      [...treinos].reverse().forEach((x) => {
        if (!porTreino[x]) return;
        const parte = document.createElement('span');
        parte.className = 'grafico-parte';
        parte.dataset.dia = x;
        parte.style.flexGrow = porTreino[x];
        pilha.appendChild(parte);
      });
      barra.appendChild(pilha);
      const valor = document.createElement('span');
      valor.className = 'grafico-valor' + (hoje ? ' is-hoje' : '');
      valor.textContent = fmtEixo(Math.round(volume));
      barra.appendChild(valor);
    }
    col.appendChild(barra);
    plot.appendChild(col);

    const r = document.createElement('span');
    r.className = 'grafico-dia' + (hoje ? ' is-hoje' : '') + (futuro ? ' is-futuro' : '');
    r.innerHTML = '<span></span><span class="grafico-letras"></span>';
    r.firstChild.textContent = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'][d.getDay() === 0 ? 6 : d.getDay() - 1];
    treinos.forEach((x) => {
      const l = document.createElement('b');
      l.dataset.dia = x;
      l.textContent = x;
      r.lastChild.appendChild(l);
    });
    rotulos.appendChild(r);
  });
  return painel;
}

function renderGraficoSemana() {
  const box = $('#semana-grafico');
  if (box.dataset.arrastando) return;   // não troca o conteúdo debaixo do dedo
  if (estado.grafSemana < primeiraSemanaGrafico()) estado.grafSemana = 0;
  const info = semanaDoGrafico(estado.grafSemana);
  if (!box.firstElementChild) {
    box.innerHTML = `
      <div class="grafico-head">
        <h2 class="grafico-titulo"></h2>
        <span class="grafico-total"></span>
      </div>
      <div class="grafico-janela"><div class="grafico-trilho"></div></div>`;
    ligarDeslizeSemana(box);
  }
  box.querySelector('.grafico-titulo').textContent = info.titulo;
  box.querySelector('.grafico-total').textContent = info.rodape;
  box.querySelector('.grafico-trilho').replaceChildren(criarPainelSemana(estado.grafSemana));
}

/* O gesto: segue o dedo 1:1, resiste nas pontas (sem semana do lado), e ao soltar projeta
   o movimento pela velocidade para decidir se troca de semana ou volta para o lugar. */
function ligarDeslizeSemana(box) {
  const janela = box.querySelector('.grafico-janela');
  const trilho = box.querySelector('.grafico-trilho');
  const reduzido = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  let toque = null;      // { id, x0, y0, base, largura, horizontal, hist: [[t, x]] }
  let animacao = null;   // { anim, troca } — animação do trilho em andamento

  const xAtual = () => new DOMMatrixReadOnly(getComputedStyle(trilho).transform).m41;
  const elastico = (passou, largura) => (passou * largura * 0.55) / (largura + 0.55 * Math.abs(passou));

  const vizinhos = (largura) => {
    trilho.querySelectorAll('.grafico-painel.is-vizinho').forEach((p) => p.remove());
    const desl = estado.grafSemana;
    if (desl > primeiraSemanaGrafico()) {
      const ant = criarPainelSemana(desl - 1);
      ant.classList.add('is-vizinho');
      ant.style.transform = `translateX(${-(largura + GRAF_VAO)}px)`;
      ocultar(ant, true);
      trilho.appendChild(ant);
    }
    if (desl < 0) {
      const prox = criarPainelSemana(desl + 1);
      prox.classList.add('is-vizinho');
      prox.style.transform = `translateX(${largura + GRAF_VAO}px)`;
      ocultar(prox, true);
      trilho.appendChild(prox);
    }
  };

  const mover = (x) => { trilho.style.transform = x ? `translateX(${x}px)` : ''; };

  const assentar = (delta, xSoltou, velocidade) => {
    const largura = trilho.clientWidth + GRAF_VAO;
    if (!delta) {
      // Volta para o lugar.
      const anim = trilho.animate([{ transform: `translateX(${xSoltou}px)` }, { transform: 'translateX(0px)' }],
        { duration: 220, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
      animacao = { anim, troca: false };
      mover(0);
      anim.onfinish = () => { animacao = null; delete box.dataset.arrastando; trilho.querySelectorAll('.is-vizinho').forEach((p) => p.remove()); };
      return;
    }
    const destino = -delta * largura;
    // Um flick rápido termina mais rápido: a faixa continua na velocidade do dedo.
    const restante = Math.abs(destino - xSoltou);
    const duracao = Math.max(180, Math.min(300, velocidade > 0 ? (restante / velocidade) * 1000 * 2 : 300));
    const fim = () => {
      animacao = null;
      delete box.dataset.arrastando;
      estado.grafSemana += delta;
      mover(0);
      renderGraficoSemana();
    };
    vibrar(5);
    if (reduzido()) {
      mover(0);
      trilho.querySelectorAll('.is-vizinho').forEach((p) => p.remove());
      fim();
      trilho.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease' });
      return;
    }
    // O título já troca no começo do movimento: é para lá que a faixa está indo.
    const info = semanaDoGrafico(estado.grafSemana + delta);
    box.querySelector('.grafico-titulo').textContent = info.titulo;
    box.querySelector('.grafico-total').textContent = info.rodape;
    const anim = trilho.animate([{ transform: `translateX(${xSoltou}px)` }, { transform: `translateX(${destino}px)` }],
      { duration: duracao, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' });
    animacao = { anim, troca: true };
    mover(destino);
    anim.onfinish = fim;
  };

  janela.addEventListener('pointerdown', (e) => {
    if (toque || (e.pointerType === 'mouse' && e.button !== 0)) return;   // um dedo só
    let base = 0;
    if (animacao) {
      // Pegou a faixa no meio do movimento: a troca termina na hora; a volta continua de onde está.
      if (animacao.troca) {
        animacao.anim.finish();
      } else {
        base = xAtual();
        animacao.anim.cancel();
        animacao = null;
        mover(base);
      }
    }
    toque = { id: e.pointerId, x0: e.clientX, y0: e.clientY, base, largura: trilho.clientWidth, horizontal: null, hist: [[e.timeStamp, e.clientX]] };
  });

  janela.addEventListener('pointermove', (e) => {
    if (!toque || e.pointerId !== toque.id) return;
    const dx = e.clientX - toque.x0, dy = e.clientY - toque.y0;
    if (toque.horizontal === null) {
      if (Math.hypot(dx, dy) < 10) return;           // espera a intenção ficar clara
      toque.horizontal = Math.abs(dx) > Math.abs(dy);
      if (!toque.horizontal) { toque = null; return; }
      janela.setPointerCapture(e.pointerId);
      box.dataset.arrastando = '1';
      vizinhos(toque.largura);
      toque.x0 = e.clientX - toque.base;              // sem pulo: começa de onde a faixa está
    }
    toque.hist.push([e.timeStamp, e.clientX]);
    if (toque.hist.length > 6) toque.hist.shift();
    let x = e.clientX - toque.x0;
    const temAnt = estado.grafSemana > primeiraSemanaGrafico(), temProx = estado.grafSemana < 0;
    if ((x > 0 && !temAnt) || (x < 0 && !temProx)) x = elastico(x, toque.largura);
    if (!reduzido()) mover(x);
  });

  const soltar = (e) => {
    if (!toque || e.pointerId !== toque.id) return;
    const t = toque;
    toque = null;
    if (!t.horizontal) return;
    // Engole o clique que viria depois do arrasto (senão abriria o Histórico do dia).
    const engolir = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
    window.addEventListener('click', engolir, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', engolir, { capture: true }), 400);

    const x = reduzido() ? e.clientX - t.x0 : xAtual();
    const [t0, x0] = t.hist[0], [t1, x1] = t.hist[t.hist.length - 1];
    const v = t1 > t0 ? ((x1 - x0) / (t1 - t0)) * 1000 : 0;   // px/s
    const projetado = x + (v / 1000) * 0.998 / (1 - 0.998);
    const temAnt = estado.grafSemana > primeiraSemanaGrafico(), temProx = estado.grafSemana < 0;
    let delta = 0;
    if (e.type !== 'pointercancel' && Math.abs(projetado) > t.largura * 0.4) {
      if (projetado > 0 && temAnt && v >= -50) delta = -1;
      if (projetado < 0 && temProx && v <= 50) delta = 1;
    }
    assentar(delta, reduzido() ? 0 : x, Math.abs(v));
  };
  janela.addEventListener('pointerup', soltar);
  janela.addEventListener('pointercancel', soltar);
}

function escolherDia(dia) {
  estado.dia = dia;
  vibrar(8);
  irPara('treino');
}


/* =====================================================================
   4b. TELA TREINO (lista de exercícios do dia)
   ===================================================================== */

function resumoExercicio(nome) {
  const doDia = seriesHoje(estado.dia, nome);
  if (doDia.length) return { hoje: doDia.length, grupos: agruparSeries(doDia) };
  const ultima = ultimaSerieDe(nome);
  if (!ultima) return { hoje: 0, texto: 'Sem registro ainda' };
  const k = chaveData(ultima.criado_em);
  const daquelaVez = cache.filter((s) => s.exercicio === nome && chaveData(s.criado_em) === k);
  const carga = ultima.carga_kg == null ? '' : ` · ${fmtKg(ultima.carga_kg)} kg`;
  return { hoje: 0, texto: `Última vez: ${daquelaVez.length} × ${ultima.repeticoes}${carga}` };
}

/* A tela do treino é sempre de hoje: dias passados se corrigem na Linha do tempo. */
function renderTreino() {
  const dia = estado.dia;
  const hoje = hojeChave();
  $('#treino-dia').textContent = NOMES_TREINO[dia];
  $('#treino-data').textContent = capitalizar(dataCurta(parseChave(hoje)));

  const doDia = cache.filter((s) => s.dia_treino === dia && chaveData(s.criado_em) === hoje);
  $('#treino-resumo').textContent = doDia.length ? `${doDia.length} ${doDia.length === 1 ? 'série' : 'séries'} hoje` : 'Nenhuma série hoje';
  $('#treino-icone').dataset.dia = dia;

  const lista = $('#ex-list');
  lista.innerHTML = '';
  // Com um plano, os exercícios dele vêm primeiro, com a meta de hoje; os outros do dia, depois.
  const doPlano = renderTreinoPlano(lista, dia);
  const nomesTodos = exerciciosPorDia[dia] || [];
  const nomes = nomesTodos.filter((n) => !doPlano.has(n.toLowerCase()));
  if (doPlano.size && nomes.length) {
    const div = document.createElement('li');
    div.className = 'ex-divisor';
    div.textContent = 'Fora do plano';
    lista.appendChild(div);
  }

  nomes.forEach((nome) => {
    const r = resumoExercicio(nome);
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ex-item';
    btn.dataset.nome = nome;
    btn.innerHTML = `
      <span class="ex-info"><span class="ex-title"></span><span class="ex-sub"></span></span>
      ${r.hoje
        ? `<span class="ex-count" aria-label="${r.hoje} séries hoje">${r.hoje}</span>`
        : '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>'}`;
    btn.querySelector('.ex-title').textContent = nome;
    if (extrasDe(nome).foto) btn.prepend(criarFotoMini(nome, dia, 'ex-foto-mini'));
    const sub = btn.querySelector('.ex-sub');
    if (r.grupos) {
      sub.className = 'ex-sets';
      r.grupos.forEach((g) => sub.appendChild(criarChipSerie(g, 'hist-set')));
    } else {
      sub.textContent = r.texto;
    }
    ligarLongPress(btn, () => abrirEdicao(nome));
    btn.addEventListener('click', () => {
      if (btn.dataset.longpress) { delete btn.dataset.longpress; return; }
      abrirExercicio(nome);
    });
    li.appendChild(btn);
    lista.appendChild(li);
  });

  $('#ex-empty').hidden = nomes.length + doPlano.size > 0;
  $('#ex-hint').hidden = nomes.length + doPlano.size === 0;
  renderBotaoTreino();
}

/* Segurar 600 ms dispara a ação. Ao soltar, o clique que viria a seguir é descartado:
   senão ele cairia no que acabou de abrir embaixo do dedo (ex.: uma linha do sheet). */
let longPressDisparou = false;
const engolirClique = (e) => { e.stopPropagation(); e.preventDefault(); };
// O dedo pode soltar fora do elemento (o sheet já cobriu a tela): escuta na janela, uma vez só.
window.addEventListener('pointerup', () => {
  if (!longPressDisparou) return;
  longPressDisparou = false;
  window.addEventListener('click', engolirClique, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', engolirClique, { capture: true }), 400);
}, true);

function ligarLongPress(el, acao) {
  let timer = null;
  const cancelar = () => clearTimeout(timer);
  el.addEventListener('pointerdown', () => {
    delete el.dataset.longpress;
    longPressDisparou = false;
    timer = setTimeout(() => {
      longPressDisparou = true;
      el.dataset.longpress = '1';
      vibrar(25);
      acao();
    }, 600);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => el.addEventListener(ev, cancelar));
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

function removerExercicioDoDia(nome) {
  if (!confirm(`Remover "${nome}" do ${NOMES_TREINO[estado.dia]}?\nAs séries já registradas continuam na linha do tempo.`)) return;
  exerciciosPorDia[estado.dia] = exerciciosPorDia[estado.dia].filter((n) => n !== nome);
  gravarExercicios();
  store.gravar(CHAVES.removidos, [...store.ler(CHAVES.removidos, []), `${estado.dia}|${nome.toLowerCase()}`]);
  enfileirarExercicio(nome);
  processarFila();
  fecharSheet();
  renderTreino();
}


/* =====================================================================
   4c. SHEET "NOVO / EDITAR EXERCÍCIO"
   ===================================================================== */

function limparErroNome() {
  $('#novo-nome').classList.remove('is-invalid');
  $('#ed-descanso').classList.remove('is-invalid');
  $('#novo-erro').hidden = true;
}

function erroEditor(texto, campo = $('#novo-nome')) {
  if (campo) campo.classList.add('is-invalid');
  $('#novo-erro').textContent = texto;
  $('#novo-erro').hidden = false;
  vibrar(20);
}

let roletaPadraoReps = null;
let roletaPadraoCarga = null;

const DESCANSO_PADRAO = 180;   // segundos, para quem nunca escolheu
const DESCANSO_MAX_MIN = 30;
// Minutos digitados no editor: "3", "1,5" (1:30) ou "0" (sem descanso). Vazio = padrão.
const minutosDoDescanso = (seg) => (seg == null ? '' : fmtKg(Math.round((seg / 60) * 100) / 100));
const fmtDescanso = (seg) => (seg ? `${Math.floor(seg / 60)}:${pad2(seg % 60)}` : 'Sem');

/* Todos os exercícios: os das listas dos treinos e os que só existem nas séries. */
function todosOsExercicios() {
  const nomes = new Map();
  DIAS.forEach((d) => (exerciciosPorDia[d] || []).forEach((n) => { if (!nomes.has(n.toLowerCase())) nomes.set(n.toLowerCase(), n); }));
  cache.forEach((s) => { if (!nomes.has(s.exercicio.toLowerCase())) nomes.set(s.exercicio.toLowerCase(), s.exercicio); });
  return [...nomes.values()];
}

const treinosDe = (nome) => DIAS.filter((d) => (exerciciosPorDia[d] || []).includes(nome));

/* O editor serve para criar e editar, vindo de um treino ou da lista de Exercícios.
   Nada é gravado antes de "Salvar"; os padrões saem das roletas (sem mexer, ficam como estão). */
function prepararSheetExercicio(nome, { dias } = {}) {
  const padrao = nome ? padraoDe(nome) : { reps: null, carga: null };
  const ext = nome ? extrasDe(nome) : { descanso: null, nota: '', foto: null };
  estado.padraoSheet = { reps: padrao.reps, carga: padrao.carga };
  estado.extrasSheet = { ...ext };
  estado.treinosSheet = new Set(dias || (nome ? treinosDe(nome) : []));
  $('#novo-nome').value = nome || '';
  $('#sheet-salvar').disabled = !nome;
  $('#ed-nota').value = ext.nota || '';
  $('#ed-descanso').value = minutosDoDescanso(ext.descanso);
  $('#ed-descanso').classList.remove('is-invalid');
  limparErroNome();
  renderEditorExtras();
  mostrarSheet($('#sheet-novo'));
  $('#sheet-novo').scrollTop = 0;
  roletaPadraoReps.definir(padrao.reps ?? REPS_PADRAO);
  roletaPadraoCarga.definir(padrao.carga);
}

function renderEditorExtras() {
  const ext = estado.extrasSheet;
  const img = $('#foto-img');
  img.hidden = !ext.foto;
  if (ext.foto) img.src = ext.foto; else img.removeAttribute('src');
  $('#foto-vazia').hidden = !!ext.foto;
  $('#foto-btn').classList.toggle('tem-foto', !!ext.foto);
  $('#foto-btn').setAttribute('aria-label', ext.foto ? 'Trocar foto' : 'Adicionar foto');
  $('#foto-remover').hidden = !ext.foto;

  const dias = estado.treinosSheet;
  const primeiro = DIAS.find((d) => dias.has(d)) || estado.dia || 'A';
  $('#sheet-badge').dataset.dia = primeiro;
  $('#foto-btn').dataset.dia = primeiro;
  document.querySelectorAll('#ed-treinos button').forEach((b) => b.setAttribute('aria-pressed', String(dias.has(b.dataset.dia))));
}

/* Foto: recorte quadrado no centro, 360 px em JPEG. Fica leve para guardar e sincronizar. */
async function lerFoto(arquivo) {
  const url = URL.createObjectURL(arquivo);
  try {
    const img = await new Promise((ok, falha) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = falha;
      i.src = url;
    });
    const lado = Math.min(img.naturalWidth, img.naturalHeight);
    const tam = Math.min(360, lado);
    const c = document.createElement('canvas');
    c.width = tam; c.height = tam;
    const g = c.getContext('2d');
    g.fillStyle = '#FFFFFF';   // JPEG não tem transparência: fundo branco em vez de preto
    g.fillRect(0, 0, tam, tam);
    g.drawImage(img, (img.naturalWidth - lado) / 2, (img.naturalHeight - lado) / 2, lado, lado, 0, 0, tam, tam);
    return c.toDataURL('image/jpeg', 0.74);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function lerPadraoDoSheet() {
  return { reps: estado.padraoSheet.reps, carga: estado.padraoSheet.carga };
}

/* Sem foco automático: no iPhone, focar um campo que ainda está deslizando para dentro da
   tela travava a digitação. O campo do nome é grande e fica no alto, longe do teclado. */
function abrirSheet() {
  estado.editando = null;
  $('#sheet-title').textContent = 'Novo exercício';
  $('#sheet-salvar').textContent = 'Adicionar';
  $('#sheet-remover').hidden = true;
  prepararSheetExercicio(null, { dias: estado.tela === 'treino' && estado.dia ? [estado.dia] : [] });
}

function abrirEdicao(nome) {
  estado.editando = nome;
  $('#sheet-title').textContent = 'Editar exercício';
  $('#sheet-salvar').textContent = 'Salvar';
  // "Remover do treino" só faz sentido aberto de dentro de um treino.
  $('#sheet-remover').hidden = !(estado.tela === 'treino' && estado.dia);
  prepararSheetExercicio(nome);
}

/* Salvar do editor: nome (renomeia em tudo), treinos em que aparece, padrões e extras. */
function salvarDoEditor() {
  const de = estado.editando;
  const input = $('#novo-nome');
  const para = normalizarNome(input.value);
  if (!para) { erroEditor('Dê um nome ao exercício.'); input.focus(); return; }

  const outros = todosOsExercicios().filter((n) => n !== de);
  const igual = outros.find((n) => n.toLowerCase() === para.toLowerCase());
  if (de && igual) { erroEditor('Já existe um exercício com esse nome.'); return; }
  const campoDesc = $('#ed-descanso');
  const txtDesc = campoDesc.value.trim();
  const min = txtDesc ? lerNumero(txtDesc) : null;
  if (txtDesc && (min == null || min < 0 || min > DESCANSO_MAX_MIN)) {
    erroEditor(`Descanso: digite os minutos, de 0 a ${DESCANSO_MAX_MIN} (ex.: 3 ou 1,5).`, campoDesc);
    campoDesc.focus();
    return;
  }
  const descanso = min == null ? null : Math.round(min * 60);
  let dias = DIAS.filter((d) => estado.treinosSheet.has(d));
  if (!de && !dias.length) { erroEditor('Escolha em qual treino ele entra.', null); return; }

  // Novo com um nome que já existe: é o mesmo exercício, entra também nos treinos escolhidos.
  const nome = !de && igual ? igual : para;
  if (!de && igual) dias = DIAS.filter((d) => dias.includes(d) || treinosDe(igual).includes(d));
  if (de && para !== de) {
    DIAS.forEach((d) => {
      exerciciosPorDia[d] = (exerciciosPorDia[d] || []).map((n) => (n === de ? para : n));
    });
    cache.forEach((s) => { if (s.exercicio === de) s.exercicio = para; });
    gravarCache();
    enfileirarRenomear(de, para);
    if (estado.exercicio === de) estado.exercicio = para;
    if (estado.grafEx === de) estado.grafEx = para;
    const descanso = descansoAtivo();
    if (descanso && descanso.exercicio === de) store.gravar(CHAVES.descanso, { ...descanso, exercicio: para });
    gravarPadrao(de, { reps: null, carga: null });
    gravarExtras(de, null);
  }

  const removidos = new Set(store.ler(CHAVES.removidos, []));
  DIAS.forEach((d) => {
    const lista = exerciciosPorDia[d] || (exerciciosPorDia[d] = []);
    const k = `${d}|${nome.toLowerCase()}`;
    if (dias.includes(d)) {
      if (!lista.includes(nome)) lista.push(nome);
      removidos.delete(k);
    } else if (lista.includes(nome)) {
      exerciciosPorDia[d] = lista.filter((n) => n !== nome);
      removidos.add(k);
    }
  });
  gravarExercicios();
  store.gravar(CHAVES.removidos, [...removidos]);

  // Novo sem mexer nas roletas não apaga o padrão de um exercício que já existia.
  const padrao = lerPadraoDoSheet();
  if (de || padrao.reps != null || padrao.carga != null) gravarPadrao(nome, padrao);
  gravarExtras(nome, { ...estado.extrasSheet, descanso, nota: $('#ed-nota').value.trim().slice(0, 200) });
  enfileirarExercicio(nome);

  vibrar(10);
  fecharSheet();
  if (estado.tela === 'treino') renderTreino();
  if (estado.tela === 'exercicio') renderExercicio();
  if (estado.tela === 'exercicios') renderCatalogo();
  processarFila();
}

function ligarEditorExercicio() {
  const input = $('#foto-input');
  $('#foto-btn').addEventListener('click', () => { vibrar(5); input.click(); });
  input.addEventListener('change', async () => {
    const arq = input.files && input.files[0];
    input.value = '';
    if (!arq) return;
    try {
      estado.extrasSheet.foto = await lerFoto(arq);
      renderEditorExtras();
      if (!MOVE_REDUZIDO()) $('#foto-img').animate([{ opacity: 0, transform: 'scale(0.94)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
    } catch (e) {
      erroEditor('Não deu para abrir essa foto. Tente outra.', null);
    }
  });
  $('#foto-remover').addEventListener('click', () => { vibrar(5); estado.extrasSheet.foto = null; renderEditorExtras(); });
  $('#ed-treinos').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    vibrar(5);
    const d = b.dataset.dia;
    if (estado.treinosSheet.has(d)) estado.treinosSheet.delete(d); else estado.treinosSheet.add(d);
    if (!$('#novo-erro').hidden && !$('#novo-nome').classList.contains('is-invalid')) $('#novo-erro').hidden = true;
    renderEditorExtras();
  });
  $('#ed-descanso').addEventListener('input', () => {
    $('#ed-descanso').classList.remove('is-invalid');
    if (!$('#novo-nome').classList.contains('is-invalid')) $('#novo-erro').hidden = true;
  });
}

let timerSheet = null;
let sheetAberto = null;   // o sheet na tela (novo exercício ou filtro dos gráficos)

function mostrarSheet(sheet = $('#sheet-novo')) {
  const fundo = $('#sheet-backdrop');
  clearTimeout(timerSheet);
  if (sheetAberto && sheetAberto !== sheet) { sheetAberto.classList.remove('is-open'); sheetAberto.hidden = true; }
  sheetAberto = sheet;
  fundo.hidden = false;
  sheet.hidden = false;
  void sheet.offsetHeight;   // aplica a posição inicial para a transição acontecer
  sheet.classList.add('is-open');
  fundo.classList.add('is-open');
  document.body.classList.add('sheet-aberto');
  document.querySelectorAll('.view').forEach((v) => { ocultar(v, true); });
  ocultar($('#tabbar'), true);
  ocultar($('#ao-vivo'), true);
  ajustarSheetAoTeclado();
}

function fecharSheet() {
  const sheet = sheetAberto || $('#sheet-novo');
  const fundo = $('#sheet-backdrop');
  sheetAberto = null;
  estado.editando = null;
  if (sheet.contains(document.activeElement)) document.activeElement.blur();
  sheet.classList.remove('is-open');
  fundo.classList.remove('is-open');
  sheet.style.transform = '';
  fundo.style.opacity = '';
  document.body.classList.remove('sheet-aberto');
  document.querySelectorAll('.view').forEach((v) => { ocultar(v, false); });
  ocultar($('#tabbar'), !ABAS.has(estado.tela));
  ocultar($('#ao-vivo'), false);
  clearTimeout(timerSheet);
  timerSheet = setTimeout(() => {
    fundo.hidden = true;
    sheet.hidden = true;
    sheet.style.bottom = '';
  }, 280);
}

/* Arrastar a alça ou o título para baixo fecha o sheet: basta passar de 30% da altura ou
   dar um movimento rápido. Para cima, resiste cada vez mais em vez de parar de repente. */
function ligarArrasteSheet(grab = $('#sheet-grab'), sheet = $('#sheet-novo')) {
  const fundo = $('#sheet-backdrop');
  let arraste = null;

  grab.addEventListener('pointerdown', (e) => {
    if (arraste) return;   // um segundo dedo não rouba o arraste
    if (e.target.closest('button, input')) return;   // os botões do cabeçalho continuam tocáveis
    // Parte de onde o sheet está na tela, mesmo que ainda esteja animando.
    const base = new DOMMatrix(getComputedStyle(sheet).transform).m42;
    arraste = { id: e.pointerId, inicio: e.clientY, base, y: base, amostraY: base, amostraT: e.timeStamp, veloc: 0 };
    grab.setPointerCapture(e.pointerId);
    sheet.classList.add('is-dragging');
    sheet.style.transform = `translate3d(0, ${base}px, 0)`;
  });

  grab.addEventListener('pointermove', (e) => {
    if (!arraste || e.pointerId !== arraste.id) return;
    const bruto = arraste.base + e.clientY - arraste.inicio;
    arraste.y = bruto >= 0 ? bruto : -(Math.abs(bruto) * 200) / (200 + Math.abs(bruto));
    if (e.timeStamp - arraste.amostraT > 60) {
      arraste.veloc = (arraste.y - arraste.amostraY) / (e.timeStamp - arraste.amostraT);
      arraste.amostraY = arraste.y;
      arraste.amostraT = e.timeStamp;
    }
    sheet.style.transform = `translate3d(0, ${arraste.y}px, 0)`;
    fundo.style.opacity = String(1 - Math.max(0, arraste.y) / sheet.offsetHeight);
  });

  const soltar = (e, cancelado) => {
    if (!arraste || e.pointerId !== arraste.id) return;
    const { y, veloc } = arraste;
    arraste = null;
    sheet.classList.remove('is-dragging');
    if (!cancelado && (y > sheet.offsetHeight * 0.3 || (y > 12 && veloc > 0.3))) {
      vibrar(8);
      fecharSheet();
    } else {
      sheet.style.transform = '';
      fundo.style.opacity = '';
    }
  };
  grab.addEventListener('pointerup', (e) => soltar(e, false));
  grab.addEventListener('pointercancel', (e) => soltar(e, true));
}

/* No iOS o teclado cobre elementos fixos; sobe o sheet junto com ele. */
function ajustarSheetAoTeclado() {
  const vv = window.visualViewport;
  const sheet = sheetAberto;
  // A folha de página inteira fica presa no alto: o teclado só cobre o vazio de baixo.
  if (!vv || !sheet || sheet.hidden || sheet.classList.contains('sheet-pagina')) return;
  const encoberto = window.innerHeight - vv.height - vv.offsetTop;
  sheet.style.bottom = encoberto > 0 ? `${encoberto}px` : '';
  sheet.style.maxHeight = `${vv.height}px`;
}


/* =====================================================================
   4d. TELA EXERCÍCIO (registro da série) — a principal
   ===================================================================== */

let travaRegistro = false;
let timerFeedback = null;

function abrirExercicioSemNavegar(nome) {
  estado.exercicio = nome;
  estado.aquecimento = false;
  estado.extraAberto = null;
  const ultima = ultimaSerieDe(nome);
  const padrao = padraoDe(nome);
  estado.reps = padrao.reps ?? (ultima ? ultima.repeticoes : REPS_PADRAO);
  estado.carga = padrao.carga ?? (ultima ? ultima.carga_kg : null);
  // No plano, as roletas começam na meta da próxima série e na carga recomendada.
  const doPlano = valoresIniciaisPlano(nome, estado.dia);
  if (doPlano) { estado.reps = doPlano.reps; estado.carga = doPlano.carga; }
  estado.semCarga = estado.carga == null;
}

function abrirExercicio(nome) {
  abrirExercicioSemNavegar(nome);
  vibrar(8);
  irPara('exercicio');
}

let roletaReps = null;
let roletaCarga = null;

/* As roletas mostram os valores do estado; chamado ao abrir o exercício e ao desfazer. */
function posicionarRoletas() {
  roletaReps.definir(estado.reps);
  roletaCarga.definir(cargaAtual());
}

function renderControles() {
  const cta = $('#btn-registrar');
  if (!cta.classList.contains('is-done')) {
    const doPlano = textoCta();
    $('#cta-main').textContent = doPlano ? doPlano.main : 'Registrar série';
    $('#cta-sub').textContent = doPlano ? doPlano.sub : '· ' + fmtSerie(estado.reps, cargaAtual());
    cta.classList.toggle('is-aq', !!(doPlano && estado.aquecimento));
  }
}

function cargaAtual() {
  return estado.semCarga ? null : estado.carga;
}

/* Anel em segmentos: começa todo cinza e cada série feita pinta um segmento com a cor do
   treino. Sempre sobra um cinza, o da próxima. A série recém-registrada se desenha. */
function renderAnel(feitas, animarNova) {
  const total = Math.max(4, feitas + 1);
  const vao = 4;   // espaço entre segmentos, em % da volta
  const tam = 100 / total - vao;
  const seg = (i, classe) => `<circle class="${classe}" cx="60" cy="60" r="55" pathLength="100" stroke-dasharray="${tam} ${100 - tam}" stroke-dashoffset="${-(i * 100 / total + vao / 2)}"/>`;
  const anel = $('#serie-anel');
  anel.innerHTML = Array.from({ length: total }, (_, i) => seg(i, 'is-vazia')).join('')
    + Array.from({ length: feitas }, (_, i) => seg(i, 'is-feita')).join('');
  $('.anel-wrap').dataset.dia = estado.dia;
  if (animarNova && feitas && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    anel.lastElementChild.animate(
      [{ strokeDasharray: `0 100` }, { strokeDasharray: `${tam} ${100 - tam}` }],
      { duration: 420, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
    );
  }
}

function renderExercicio({ animarNova = false } = {}) {
  $('#ex-nome').textContent = estado.exercicio;
  const ext = extrasDe(estado.exercicio);
  const foto = $('#ex-foto');
  foto.hidden = !ext.foto;
  if (ext.foto) foto.firstChild.src = ext.foto;
  $('#ex-nota').hidden = !ext.nota;
  $('#ex-nota').lastElementChild.textContent = ext.nota || '';
  $('#ex-back-label').textContent = NOMES_TREINO[estado.dia];

  const feitas = seriesHoje(estado.dia, estado.exercicio);
  $('#serie-num').textContent = feitas.length;
  $('#serie-num').setAttribute('aria-label', `${feitas.length} ${feitas.length === 1 ? 'série feita' : 'séries feitas'} hoje`);
  renderAnel(feitas.length, animarNova);

  const pend = idsPendentes();
  const chips = $('#feitas-chips');
  chips.innerHTML = '';
  const chaveNova = animarNova && feitas.length ? chaveGrupo(feitas[feitas.length - 1]) : null;
  let chipNovo = null;
  agruparSeries(feitas).forEach((grupo) => {
    const c = criarChipSerie(grupo, 'chip');
    if (c.dataset.chave === chaveNova) { c.classList.add('is-new'); chipNovo = c; }
    if (grupo.some((s) => pend.has(s.id))) c.title = 'Aguardando envio';
    chips.appendChild(c);
  });
  chips.scrollLeft = chipNovo ? chipNovo.offsetLeft - 16 : chips.scrollWidth;

  $('#feitas-vazio').hidden = feitas.length > 0;
  $('#feitas-vazio').textContent = 'Nenhuma série ainda. Gire as roletas e registre.';
  $('#btn-desfazer').hidden = feitas.length === 0;
  renderUltimaVez(feitas);
  renderPainelPlano();
  renderControles();
}

/* Séries da última data (antes de hoje) em que este exercício foi feito, em qualquer treino. */
function ultimaSessaoDe(exercicio) {
  const hoje = hojeChave();
  let chave = null;
  cache.forEach((s) => {
    if (s.exercicio !== exercicio) return;
    const k = chaveData(s.criado_em);
    if (k < hoje && (!chave || k > chave)) chave = k;
  });
  if (!chave) return null;
  const series = cache.filter((s) => s.exercicio === exercicio && chaveData(s.criado_em) === chave)
    .sort((a, b) => a.numero_serie - b.numero_serie || a.criado_em.localeCompare(b.criado_em));
  return { chave, series };
}

/* Peso de uma série para comparar: volume quando tem carga, senão as reps. */
const pesoSerie = (s) => (s.carga_kg == null ? s.repeticoes : s.repeticoes * s.carga_kg);

/* A última vez, série a série: a próxima a fazer fica marcada e as já feitas hoje ganham
   ▲ / ▼ / = contra a mesma série daquele dia. A barra enche com o volume de hoje. */
function renderUltimaVez(feitas) {
  const box = $('#ultima-vez');
  const ult = ultimaSessaoDe(estado.exercicio);
  box.hidden = !ult;
  if (!ult) return;
  box.dataset.dia = estado.dia;
  const d = parseChave(ult.chave);
  const dias = diasEntre(hojeChave(), ult.chave);
  $('#ultima-data').textContent = dias === 1 ? 'ontem' : `${diaSemanaCurto(ult.chave)} ${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`;

  const volAnt = volumeDe(ult.series);
  const volHoje = volumeDe(feitas);
  const vol = $('#ultima-vol');
  vol.innerHTML = '';
  if (volAnt) {
    const b = document.createElement('b');
    b.textContent = fmtKg(volHoje);
    vol.append(b, ` / ${fmtVolume(volAnt)}`);
    vol.classList.toggle('is-bateu', volHoje >= volAnt);
    vol.setAttribute('aria-label', `Volume de hoje ${fmtVolume(volHoje)} de ${fmtVolume(volAnt)} da última vez`);
  }
  const barra = $('#ultima-barra');
  barra.parentElement.hidden = !volAnt;
  barra.style.width = `${Math.min(100, volAnt ? (volHoje / volAnt) * 100 : 0)}%`;
  barra.classList.toggle('is-bateu', volAnt > 0 && volHoje >= volAnt);

  const chips = $('#ultima-chips');
  chips.innerHTML = '';
  let alvo = null;
  ult.series.forEach((s, i) => {
    const el = document.createElement('span');
    el.className = 'chip ultima-chip';
    el.innerHTML = '<span class="chip-n"></span><span></span>';
    el.firstChild.textContent = `S${i + 1}`;
    el.lastChild.textContent = s.carga_kg == null ? `${s.repeticoes} reps` : `${s.repeticoes} × ${fmtKg(s.carga_kg)}`;
    let desc = `Série ${i + 1} da última vez: ${fmtSerie(s.repeticoes, s.carga_kg)}`;
    const hoje = feitas[i];
    if (hoje) {
      const dif = pesoSerie(hoje) - pesoSerie(s);
      const tipo = dif > 0 ? 'is-up' : dif < 0 ? 'is-down' : 'is-eq';
      el.classList.add('is-feita', tipo);
      el.insertAdjacentHTML('beforeend', `<span class="ultima-cmp" aria-hidden="true">${dif > 0 ? '▲' : dif < 0 ? '▼' : '='}</span>`);
      desc += `. Hoje: ${fmtSerie(hoje.repeticoes, hoje.carga_kg)}, ${dif > 0 ? 'mais' : dif < 0 ? 'menos' : 'igual'}`;
    } else if (i === feitas.length) {
      el.classList.add('is-alvo');
      alvo = el;
      desc += ', a próxima';
    }
    el.setAttribute('aria-label', desc);
    chips.appendChild(el);
  });
  // A próxima fica à vista, com a anterior inteira ao lado para comparar.
  if (!alvo) chips.scrollLeft = feitas.length ? chips.scrollWidth : 0;
  else if (alvo.offsetLeft + alvo.offsetWidth + 16 <= chips.clientWidth) chips.scrollLeft = 0;
  else chips.scrollLeft = (alvo.previousElementSibling || alvo).offsetLeft - 16;
}

function registrarSerie() {
  if (travaRegistro) return;                 // evita duplo toque acidental
  travaRegistro = true;
  setTimeout(() => { travaRegistro = false; }, 450);

  // Esqueceu de começar o treino: a primeira série já liga o cronômetro.
  if (!treinoAtivo()) comecarTreino(estado.dia);

  const feitas = seriesHoje(estado.dia, estado.exercicio);

  // >>> exatamente UMA linha da tabela "series" <<<
  const serie = {
    id: uuid(),
    criado_em: new Date().toISOString(),
    dia_treino: estado.dia,
    exercicio: estado.exercicio,
    numero_serie: feitas.length + 1,
    repeticoes: estado.reps,
    carga_kg: cargaAtual(),
    // Sessão, exercício do plano, tipo e a meta desta série (plano.js)
    ...camposDoPlanoNaSerie(treinoAtivo(), estado.exercicio, estado.dia, !!estado.aquecimento),
  };

  cache.push(serie);
  gravarCache();
  enfileirarInsert(serie);
  aposRegistrarSerie(serie);   // com as séries de trabalho completas, sai a recomendação

  vibrar(18);
  liberarSom();
  comecarDescanso(estado.exercicio, estado.dia);
  feedbackRegistro(serie);
  // No plano: aquecimento desliga sozinho e a roleta de reps vai para a meta da próxima série.
  const proxima = serie.plano_exercicio_id ? valoresIniciaisPlano(estado.exercicio, estado.dia) : null;
  estado.aquecimento = false;
  if (proxima) { estado.reps = proxima.reps; }
  renderExercicio({ animarNova: true });
  if (proxima) roletaReps.definir(estado.reps);
  atualizarAoVivo();
  processarFila();
}

/* O texto do botão troca com um leve desfoque: lê como uma só peça mudando de estado. */
function suavizarTextoCta() {
  ['#cta-main', '#cta-sub'].forEach((sel) => {
    $(sel).animate(
      [{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0)' }],
      { duration: 200, easing: 'ease' }
    );
  });
}

function feedbackRegistro(serie) {
  const cta = $('#btn-registrar');
  cta.classList.add('is-done');
  $('#cta-main').innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  $('#cta-main').append(` Série ${serie.numero_serie} registrada`);
  $('#cta-sub').textContent = '';
  suavizarTextoCta();
  clearTimeout(timerFeedback);
  timerFeedback = setTimeout(() => { cta.classList.remove('is-done'); renderControles(); suavizarTextoCta(); }, 900);

  const num = $('#serie-num');
  num.classList.remove('bump'); void num.offsetWidth; num.classList.add('bump');

  // Quem usa leitor de tela ouve a confirmação que os outros veem no botão.
  $('#anuncio').textContent = `Série ${serie.numero_serie} registrada: ${fmtSerie(serie.repeticoes, serie.carga_kg)}`;
}

function desfazerUltima() {
  const feitas = seriesHoje(estado.dia, estado.exercicio);
  const ultima = feitas[feitas.length - 1];
  if (!ultima) return;

  // O chip só sai da tela se esta era a única série do grupo; senão, só o "2x" diminui.
  const k = chaveGrupo(ultima);
  const unica = feitas.filter((s) => chaveGrupo(s) === k).length === 1;
  const chip = unica ? $('#feitas-chips').querySelector(`[data-chave="${k}"]`) : null;
  const aplicar = () => {
    cache = cache.filter((s) => s.id !== ultima.id);
    gravarCache();
    enfileirarDelete(ultima.id);
    desfeitaNoPlano(ultima);
    // volta os controles para os valores da série desfeita (fácil corrigir e registrar de novo)
    estado.reps = ultima.repeticoes;
    estado.carga = ultima.carga_kg ?? estado.carga;
    estado.semCarga = ultima.carga_kg == null;
    renderExercicio();
    posicionarRoletas();
    atualizarAoVivo();
    processarFila();
  };

  vibrar(10);
  pararDescanso();
  if (chip) { chip.classList.add('is-leaving'); setTimeout(aplicar, 170); }
  else aplicar();
}

function ligarControlesExercicio() {
  roletaReps = criarRoleta($('#roleta-reps'), {
    valores: VALORES_REPS, fmt: String, unid: 'reps', rotulo: 'Repetições',
    aoMudar: (v) => { estado.reps = v; renderControles(); },
  });
  roletaCarga = criarRoleta($('#roleta-carga'), {
    valores: VALORES_CARGA, fmt: fmtCargaRoleta, unid: 'kg', rotulo: 'Carga em kg',
    aoMudar: (v) => { estado.carga = v; estado.semCarga = v == null; renderControles(); },
  });
  roletaPadraoReps = criarRoleta($('#roleta-padrao-reps'), {
    valores: VALORES_REPS, fmt: String, unid: 'reps', rotulo: 'Repetições padrão',
    aoMudar: (v) => { estado.padraoSheet.reps = v; },
  });
  roletaPadraoCarga = criarRoleta($('#roleta-padrao-carga'), {
    valores: VALORES_CARGA, fmt: fmtCargaRoleta, unid: 'kg', rotulo: 'Carga padrão em kg',
    aoMudar: (v) => { estado.padraoSheet.carga = v; },
  });

  $('#btn-registrar').addEventListener('click', registrarSerie);
  $('#btn-desfazer').addEventListener('click', desfazerUltima);
}


/* =====================================================================
   4d2. TREINO EM ANDAMENTO
   "Começar treino" liga um cronômetro que aparece em todas as telas, junto com o volume
   somado até agora. Nas abas fica numa cápsula acima da barra; dentro do treino, no
   lugar do título. Fica guardado no aparelho: fechar o app não zera o tempo.
   ===================================================================== */

const LIMITE_TREINO = 5 * 3600000;   // esquecido ligado por mais de 5 h: encerra sozinho
let timerAoVivo = null;

/* Tempo de Uso do iPhone: fora da tela o app fica parado de verdade. Cronômetros, som e
   trava de tela são soltos ao sair e voltam ao abrir; as contas vêm do relógio, então nada
   se perde. O aviso do descanso chega por notificação (push.js), sem o app rodando. */
const appNaTela = () => document.visibilityState === 'visible';
let timerVirada = null;

function pausarForaDaTela() {
  clearInterval(timerAoVivo); timerAoVivo = null;
  clearInterval(timerDescanso); timerDescanso = null;
  clearInterval(timerVirada); timerVirada = null;
  clearTimeout(retryTimer);
  segundoMostrado = null;
  manterTelaAcesa(false);
  if (audioDescanso && audioDescanso.state === 'running') audioDescanso.suspend().catch(() => {});
}

function retomarNaTela() {
  vigiarVirada();
  atualizarAoVivo();
  if (descansoAtivo() && audioDescanso && audioDescanso.state !== 'running') audioDescanso.resume().catch(() => {});
  renderDescanso({ animarArco: true });
}

function treinoAtivo() {
  const a = store.ler(CHAVES.ativo, null);
  if (!a) return null;
  if (Date.now() - Date.parse(a.inicio) > LIMITE_TREINO) {
    store.gravar(CHAVES.ativo, null);
    encerrarSessaoEsquecida(a);   // a sessão fecha no horário da última série
    return null;
  }
  return a;
}

const seriesDoAtivo = (a) => cache.filter((s) => s.dia_treino === a.dia && s.criado_em >= a.inicio);

function fmtCrono(ms) {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  return h ? `${h}:${pad2(m)}:${pad2(t % 60)}` : `${m}:${pad2(t % 60)}`;
}

function comecarTreino(dia) {
  const inicio = new Date().toISOString();
  const sessao = criarSessaoTreino(dia, inicio);
  store.gravar(CHAVES.ativo, { dia, inicio, sessao_id: sessao.id });
  vibrar(18);
  atualizarAoVivo({ entrar: true });
  if (estado.tela === 'treino') renderBotaoTreino();
}

let timerFimTreino = null;

function finalizarTreino() {
  const a = treinoAtivo();
  if (!a) return;
  const series = seriesDoAtivo(a);
  const tempo = Date.now() - Date.parse(a.inicio);
  sessaoDoAtivo(a);
  encerrarSessao(a, Date.now());   // exercícios pela metade também ganham recomendação
  const resumo = series.length ? montarResumo(a, series, Date.now()) : null;
  store.gravar(CHAVES.ativo, null);
  processarFila();
  pararDescanso();
  vibrar(25);
  atualizarAoVivo();
  if (resumo) setTimeout(() => { if (!sheetAberto) abrirResumo(resumo); }, 260);

  // O botão mostra o resumo por um instante antes de voltar a "Começar treino".
  const btn = $('#btn-treino');
  btn.classList.remove('is-ativo');
  btn.classList.add('is-fim');
  const min = Math.max(1, Math.round(tempo / 60000));
  const main = $('#btn-treino-main');
  main.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg><span></span>';
  main.lastChild.textContent = `${min} min · ${fmtVolume(volumeDe(series))}`;
  main.animate([{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0)' }], { duration: 200, easing: 'ease' });
  $('#anuncio').textContent = `Treino finalizado: ${min} minutos, ${fmtVolume(volumeDe(series))}`;
  clearTimeout(timerFimTreino);
  timerFimTreino = setTimeout(() => { btn.classList.remove('is-fim'); renderBotaoTreino(); }, 1800);
}

function renderBotaoTreino() {
  const btn = $('#btn-treino');
  if (btn.classList.contains('is-fim')) return;
  const a = treinoAtivo();
  const aqui = a && a.dia === estado.dia;
  btn.classList.toggle('is-ativo', !!aqui);
  const main = $('#btn-treino-main');
  main.innerHTML = aqui
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="currentColor" stroke="none"/></svg><span>Finalizar treino</span>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.8v12.4a1 1 0 0 0 1.5.86l10-6.2a1 1 0 0 0 0-1.72l-10-6.2A1 1 0 0 0 8 5.8z" fill="currentColor" stroke="none"/></svg><span>Começar treino</span>';
}

function tickAoVivo() {
  const a = treinoAtivo();
  if (!a) { atualizarAoVivo(); return; }
  $('#ao-vivo-tempo').textContent = fmtCrono(Date.now() - Date.parse(a.inicio));
}

function atualizarAoVivo({ entrar = false } = {}) {
  const a = treinoAtivo();
  const el = $('#ao-vivo');
  const estava = document.body.classList.contains('treino-ativo');
  document.body.classList.toggle('treino-ativo', !!a);
  if (!a) {
    clearInterval(timerAoVivo);
    timerAoVivo = null;
    if (estava && !el.hidden) {
      el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.94)' }], { duration: 160, easing: 'ease-out' })
        .finished.then(() => { if (!treinoAtivo()) el.hidden = true; }).catch(() => {});
    } else el.hidden = true;
    return;
  }
  el.hidden = false;
  $('#ao-vivo-ic').dataset.dia = a.dia;
  const series = seriesDoAtivo(a);
  const vol = $('#ao-vivo-vol');
  const txt = fmtVolume(volumeDe(series));
  if (vol.textContent !== txt) {
    vol.textContent = txt;
    if (!entrar && estava) vol.animate([{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0)' }], { duration: 220, easing: 'ease' });
  }
  el.setAttribute('aria-label', `${NOMES_TREINO[a.dia]} em andamento, ${txt}. Abrir treino`);
  tickAoVivo();
  if (!timerAoVivo && appNaTela()) timerAoVivo = setInterval(tickAoVivo, 1000);
  if (entrar && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    el.animate([{ opacity: 0, transform: 'scale(0.92)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
  }
}

/* Nas abas, tocar na cápsula abre o treino em andamento. */
function abrirTreinoAtivo() {
  const a = treinoAtivo();
  if (!a || !ABAS.has(estado.tela)) return;
  estado.dia = a.dia;
  vibrar(8);
  irPara('treino');
}


/* =====================================================================
   4d3. DESCANSO ENTRE SÉRIES
   Registrar uma série começa a contagem do descanso daquele exercício. O anel da tela vira
   a contagem regressiva; nas outras telas ela aparece na cápsula do treino. A conta vem do
   relógio (início e fim guardados), então voltar ao app depois de bloquear mostra o certo.
   Com o app aberto, no fim o celular vibra, toca um sinal e um aviso desce do alto.
   ===================================================================== */

let timerDescanso = null;
let segundoMostrado = null;
let audioDescanso = null;
let travaTela = null;
let timerAviso = null;

function descansoAtivo() { return store.ler(CHAVES.descanso, null); }
const descansoDe = (nome) => extrasDe(nome).descanso ?? DESCANSO_PADRAO;

// O som só toca se o áudio foi liberado por um toque (regra do iPhone): libera ao registrar.
function liberarSom() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioDescanso) audioDescanso = new Ctx();
    if (audioDescanso.state === 'suspended') audioDescanso.resume();
  } catch (e) { /* sem som, tudo bem */ }
}

function tocarSinal() {
  const ctx = audioDescanso;
  if (!ctx || ctx.state !== 'running') return;
  const t = ctx.currentTime;
  [[880, 0], [1320, 0.16]].forEach(([freq, atraso]) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t + atraso);
    g.gain.exponentialRampToValueAtTime(0.22, t + atraso + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + atraso + 0.28);
    osc.connect(g).connect(ctx.destination);
    osc.start(t + atraso);
    osc.stop(t + atraso + 0.3);
  });
}

function vibrarFim() {
  try {
    if (navigator.vibrate) { navigator.vibrate([180, 90, 180, 90, 260]); return; }
  } catch (e) { /* segue para o háptico do iPhone */ }
  [0, 170, 340].forEach((ms) => setTimeout(() => vibrar(), ms));
}

// Sem notificação ligada, a tela fica acesa no descanso para o aviso tocar. Com ela ligada o
// iPhone pode bloquear: o aviso chega do mesmo jeito e o descanso não conta como tempo de uso.
async function manterTelaAcesa(sim) {
  try {
    if (sim && !travaTela && navigator.wakeLock && document.visibilityState === 'visible') {
      travaTela = await navigator.wakeLock.request('screen');
      travaTela.addEventListener('release', () => { travaTela = null; });
    } else if (!sim && travaTela) {
      const t = travaTela;
      travaTela = null;
      await t.release();
    }
  } catch (e) { travaTela = null; }
}

function comecarDescanso(nome, dia) {
  const seg = descansoDoPlano(nome, dia) ?? descansoDe(nome);
  if (!seg) { pararDescanso(); return; }
  const agora = Date.now();
  const antes = descansoAtivo();
  if (antes) cancelarAvisoDescanso(antes);
  const d = { id: uuid(), inicio: agora, fim: agora + seg * 1000, exercicio: nome, dia };
  store.gravar(CHAVES.descanso, d);
  agendarAvisoDescanso(d);   // notificação no fim, mesmo com o app fechado (push.js)
  renderDescanso({ animarArco: true });
}

function ajustarDescanso(seg) {
  const d = descansoAtivo();
  if (!d) return;
  vibrar(5);
  const agora = d.pausa || Date.now();
  d.fim = Math.max(agora + 1000, d.fim + seg * 1000);
  // Mais tempo do que o total de antes: a volta inteira passa a valer o novo total.
  if (d.fim - d.inicio < d.fim - agora) d.inicio = agora;
  store.gravar(CHAVES.descanso, d);
  agendarAvisoDescanso(d);
  renderDescanso({ animarArco: true });
}

/* Segurar o centro do descanso pausa; segurar de novo continua de onde parou. */
function alternarPausaDescanso() {
  const d = descansoAtivo();
  if (!d) return;
  const agora = Date.now();
  if (d.pausa) {
    d.fim += agora - d.pausa;
    d.inicio += agora - d.pausa;
    d.pausa = null;
  } else {
    d.pausa = agora;
  }
  store.gravar(CHAVES.descanso, d);
  if (d.pausa) cancelarAvisoDescanso(d); else agendarAvisoDescanso(d);
  vibrar(12);
  segundoMostrado = null;
  renderDescanso({ animarArco: true });
}

function pararDescanso() {
  const d = descansoAtivo();
  if (!d) return;
  cancelarAvisoDescanso(d);
  store.gravar(CHAVES.descanso, null);
  renderDescanso();
}

/* O que o descanso mostra em cada lugar. Chamado ao começar, ajustar, trocar de tela e a cada tique. */
function renderDescanso({ animarArco = false } = {}) {
  const d = descansoAtivo();
  const naTela = !!d && estado.tela === 'exercicio';
  const head = $('#ex-head');
  const antes = head.classList.contains('is-descanso');
  head.classList.toggle('is-descanso', naTela);
  head.dataset.dia = d ? d.dia : estado.dia || '';
  ['#desc-menos', '#desc-mais', '#desc-centro'].forEach((sel) => { $(sel).tabIndex = naTela ? 0 : -1; });
  document.body.classList.toggle('descansando', !!d);
  $('#ao-vivo-desc').hidden = !d;

  if (!d) {
    clearInterval(timerDescanso);
    timerDescanso = null;
    segundoMostrado = null;
    $('#desc-arco').getAnimations().forEach((a) => a.cancel());
    manterTelaAcesa(false);
    return;
  }
  manterTelaAcesa(!pushLigado());
  if (naTela && (animarArco || !antes)) animarArcoDescanso(d);
  tickDescanso();
  if (!timerDescanso && appNaTela()) timerDescanso = setInterval(tickDescanso, 250);
}

// O arco esvazia sozinho até o fim (animação linear do navegador, sem trabalho a cada quadro).
function animarArcoDescanso(d) {
  const arco = $('#desc-arco');
  arco.getAnimations().forEach((a) => a.cancel());
  const agora = d.pausa || Date.now();
  const total = Math.max(1, d.fim - d.inicio);
  const resta = Math.max(0, d.fim - agora);
  const de = 100 - (resta / total) * 100;
  if (d.pausa) { arco.animate([{ strokeDashoffset: -de }, { strokeDashoffset: -de }], { duration: 1, fill: 'forwards' }); return; }
  arco.animate([{ strokeDashoffset: -de }, { strokeDashoffset: -100 }], { duration: resta, easing: 'linear', fill: 'forwards' });
}

function tickDescanso() {
  const d = descansoAtivo();
  if (!d) { renderDescanso(); return; }
  const resta = d.fim - (d.pausa || Date.now());
  if (resta <= 0 && !d.pausa) { terminarDescanso(d, -resta); return; }
  const seg = Math.max(1, Math.ceil(resta / 1000));
  $('#ex-head').classList.toggle('is-pausado', !!d.pausa);
  $('#desc-pular').textContent = d.pausa ? 'Pausado' : 'Pular';
  if (seg === segundoMostrado) return;
  segundoMostrado = seg;
  const txt = fmtDescanso(seg);
  $('#desc-tempo').textContent = txt;
  $('#ao-vivo-desc-tempo').textContent = txt;
  $('#desc-centro').setAttribute('aria-label', `Descanso: faltam ${seg} segundos${d.pausa ? ', pausado' : ''}. Toque para pular, segure para ${d.pausa ? 'continuar' : 'pausar'}`);
}

function terminarDescanso(d, atrasoMs) {
  store.gravar(CHAVES.descanso, null);
  const aberto = document.visibilityState === 'visible';
  // Acabou com o app aberto (ou há pouco): vibra e toca. Se faz tempo, só avisa há quanto.
  if (aberto && atrasoMs < 3000) { vibrarFim(); tocarSinal(); }
  mostrarAvisoDescanso(d, atrasoMs);
  const head = $('#ex-head');
  if (estado.tela === 'exercicio' && !MOVE_REDUZIDO()) {
    head.classList.add('is-fim-desc');
    setTimeout(() => head.classList.remove('is-fim-desc'), 700);
  }
  renderDescanso();
}

function mostrarAvisoDescanso(d, atrasoMs) {
  const aviso = $('#aviso-desc');
  const feitas = seriesHoje(d.dia, d.exercicio).length;
  const atraso = Math.round(atrasoMs / 1000);
  $('#aviso-desc-tit').textContent = atraso >= 5 ? `Descanso acabou há ${fmtDescanso(atraso)}` : 'Descanso acabou';
  $('#aviso-desc-sub').textContent = `Série ${feitas + 1} · ${d.exercicio}`;
  $('#aviso-desc-ic').dataset.dia = d.dia;
  aviso.dataset.exercicio = d.exercicio;
  aviso.dataset.dia = d.dia;
  $('#aviso-desc-anuncio').textContent = `Descanso acabou. Série ${feitas + 1} de ${d.exercicio}.`;
  clearTimeout(timerAviso);
  aviso.getAnimations().forEach((a) => a.cancel());
  aviso.hidden = false;
  aviso.animate(MOVE_REDUZIDO()
    ? [{ opacity: 0 }, { opacity: 1 }]
    : [{ transform: 'translateY(calc(-100% - 24px))' }, { transform: 'none' }],
  { duration: MOVE_REDUZIDO() ? 160 : 340, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' });
  timerAviso = setTimeout(esconderAvisoDescanso, 4500);
}

function esconderAvisoDescanso() {
  const aviso = $('#aviso-desc');
  clearTimeout(timerAviso);
  if (aviso.hidden) return;
  // Sai pelo mesmo caminho por onde entrou: para cima.
  aviso.animate(MOVE_REDUZIDO()
    ? [{ opacity: 1 }, { opacity: 0 }]
    : [{ transform: 'none' }, { transform: 'translateY(calc(-100% - 24px))' }],
  { duration: 220, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }).finished
    .then(() => { aviso.hidden = true; }).catch(() => {});
}

function ligarDescanso() {
  $('#desc-menos').addEventListener('click', () => ajustarDescanso(-15));
  $('#desc-mais').addEventListener('click', () => ajustarDescanso(15));
  ligarLongPress($('#desc-centro'), alternarPausaDescanso);
  $('#desc-centro').addEventListener('click', () => {
    if ($('#desc-centro').dataset.longpress) { delete $('#desc-centro').dataset.longpress; return; }
    vibrar(8);
    pararDescanso();
  });
  $('#aviso-desc').addEventListener('click', () => {
    const aviso = $('#aviso-desc');
    esconderAvisoDescanso();
    const { exercicio, dia } = aviso.dataset;
    if (exercicio && (estado.tela !== 'exercicio' || estado.exercicio !== exercicio) && !sheetAberto) {
      estado.dia = dia;
      abrirExercicio(exercicio);
    }
  });
  // Arrastar o aviso para cima também fecha.
  let y0 = null;
  $('#aviso-desc').addEventListener('pointerdown', (e) => { y0 = e.clientY; });
  $('#aviso-desc').addEventListener('pointermove', (e) => { if (y0 != null && e.clientY - y0 < -12) { y0 = null; esconderAvisoDescanso(); } });
  document.addEventListener('visibilitychange', () => {
    if (appNaTela()) retomarNaTela(); else pausarForaDaTela();
  });
  window.addEventListener('pagehide', pausarForaDaTela);
  window.addEventListener('pageshow', (e) => { if (e.persisted && appNaTela()) retomarNaTela(); });
}

/* Foto do exercício em tamanho grande, crescendo a partir da miniatura. */
function abrirFotoZoom(origem, src) {
  const zoom = $('#foto-zoom');
  const img = zoom.querySelector('img');
  img.src = src;
  zoom.hidden = false;
  if (MOVE_REDUZIDO()) { zoom.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 }); return; }
  const r = origem.getBoundingClientRect();
  const alvo = img.getBoundingClientRect();
  const dx = r.left + r.width / 2 - (alvo.left + alvo.width / 2);
  const dy = r.top + r.height / 2 - (alvo.top + alvo.height / 2);
  const esc = r.width / alvo.width;
  zoom.animate([{ backgroundColor: 'rgba(17,18,20,0)' }, { backgroundColor: 'rgba(17,18,20,0.82)' }], { duration: 260, easing: 'ease-out' });
  img.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${esc})`, borderRadius: '40%' }, { transform: 'none', borderRadius: '24px' }],
    { duration: 320, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' });
}

function fecharFotoZoom() {
  const zoom = $('#foto-zoom');
  zoom.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'ease-out' }).finished
    .then(() => { zoom.hidden = true; }).catch(() => {});
}


/* =====================================================================
   4d4. RESUMO AO TERMINAR O TREINO
   Ao finalizar, abre um cartão com duração, volume, séries, a variação contra o último
   treino igual e os recordes do dia. "Compartilhar" desenha o cartão numa imagem (canvas)
   e abre o menu do iPhone, de onde dá para salvar nas Fotos ou mandar para alguém.
   ===================================================================== */

let resumoAtual = null;

const rmDe = (s) => (s.carga_kg == null ? 0 : s.carga_kg * (1 + s.repeticoes / 30));

function montarResumo(a, series, fimMs) {
  const chave = chaveData(a.inicio);
  const porEx = new Map();
  [...series].sort((x, y) => x.criado_em.localeCompare(y.criado_em)).forEach((s) => {
    if (!porEx.has(s.exercicio)) porEx.set(s.exercicio, []);
    porEx.get(s.exercicio).push(s);
  });

  const exercicios = [...porEx.entries()].map(([nome, ls]) => {
    const volume = volumeDe(ls);
    const melhor = ls.reduce((m, s) => ((s.carga_kg ?? -1) > (m.carga_kg ?? -1) || ((s.carga_kg ?? -1) === (m.carga_kg ?? -1) && s.repeticoes > m.repeticoes) ? s : m));
    // Recorde: comparado com tudo o que veio antes deste treino, em qualquer treino.
    const antes = cache.filter((s) => s.exercicio === nome && s.criado_em < a.inicio);
    let recorde = null;
    if (antes.length) {
      const cargaHoje = Math.max(...ls.map((s) => s.carga_kg ?? 0));
      const cargaAntes = Math.max(...antes.map((s) => s.carga_kg ?? 0));
      const rmHoje = Math.max(...ls.map(rmDe));
      const rmAntes = Math.max(...antes.map(rmDe));
      const volAntes = Math.max(0, ...sessoesPorData(antes).map((x) => x.volume));
      if (cargaHoje > 0 && cargaHoje > cargaAntes) recorde = { tipo: 'Carga', valor: `${fmtKg(cargaHoje)} kg` };
      else if (rmHoje > 0 && rmHoje > rmAntes + 0.01) recorde = { tipo: '1RM', valor: `${fmtKg(Math.round(rmHoje * 10) / 10)} kg` };
      else if (volume > 0 && volume > volAntes) recorde = { tipo: 'Volume', valor: fmtVolume(volume) };
    }
    return { nome, series: ls.length, volume, melhor, recorde };
  });

  return {
    dia: a.dia,
    chave,
    inicio: Date.parse(a.inicio),
    fim: fimMs,
    duracao: fimMs - Date.parse(a.inicio),
    volume: volumeDe(series),
    series: series.length,
    reps: series.reduce((t, s) => t + s.repeticoes, 0),
    pct: volumeTreinoVsAnterior().get(`${a.dia}|${chave}`),
    exercicios,
    recordes: exercicios.filter((e) => e.recorde),
    plano: a.sessao_id ? resumoDoPlano(a.sessao_id) : null,
  };
}

const fmtDuracao = (ms) => {
  const min = Math.max(1, Math.round(ms / 60000));
  return min >= 60 ? `${Math.floor(min / 60)} h ${pad2(min % 60)}` : `${min} min`;
};
const horaDe = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const fmtMelhor = (s) => (s.carga_kg == null ? `${s.repeticoes} reps` : `${s.repeticoes} × ${fmtKg(s.carga_kg)} kg`);

function textoPct(pct) {
  if (pct == null) return null;
  const n = Math.round(pct);
  return { n, txt: n > 0 ? `▲ ${n}%` : n < 0 ? `▼ ${-n}%` : '= igual', tipo: n > 0 ? 'is-up' : n < 0 ? 'is-down' : '' };
}

function abrirResumo(r, { titulo = 'Treino finalizado' } = {}) {
  resumoAtual = r;
  $('#resumo-title').textContent = titulo;
  const card = $('#resumo-card');
  card.dataset.dia = r.dia;
  $('#resumo-treino').textContent = NOMES_TREINO[r.dia];
  $('#resumo-quando').textContent = `${capitalizar(dataCurta(parseChave(r.chave)))} · ${horaDe(r.inicio)}–${horaDe(r.fim)}`;
  $('#resumo-duracao').textContent = fmtDuracao(r.duracao);
  $('#resumo-volume').textContent = fmtVolume(r.volume);
  $('#resumo-series').textContent = r.series;

  const vs = $('#resumo-vs');
  const p = textoPct(r.pct);
  vs.hidden = !p;
  if (p) {
    vs.className = `resumo-vs ${p.tipo}`;
    vs.innerHTML = '<b></b><span></span>';
    vs.firstChild.textContent = p.txt;
    vs.lastChild.textContent = `vs último ${NOMES_TREINO[r.dia]}`;
  }

  const rec = $('#resumo-recordes');
  rec.hidden = !r.recordes.length;
  rec.replaceChildren();
  if (r.recordes.length) {
    const t = document.createElement('p');
    t.className = 'resumo-rec-tit';
    t.innerHTML = '<span aria-hidden="true">★</span><span></span>';
    t.lastChild.textContent = r.recordes.length === 1 ? '1 recorde' : `${r.recordes.length} recordes`;
    rec.appendChild(t);
    r.recordes.forEach((e) => {
      const l = document.createElement('div');
      l.className = 'resumo-rec';
      l.innerHTML = '<span class="resumo-rec-nome"></span><span class="resumo-rec-tipo"></span><b></b>';
      l.children[0].textContent = e.nome;
      l.children[1].textContent = e.recorde.tipo;
      l.children[2].textContent = e.recorde.valor;
      rec.appendChild(l);
    });
  }

  const exs = $('#resumo-exs');
  exs.replaceChildren();
  r.exercicios.forEach((e) => {
    const l = document.createElement('div');
    l.className = 'resumo-ex';
    l.innerHTML = '<span class="resumo-ex-nome"></span><span class="resumo-ex-melhor"></span><b></b>';
    l.children[0].textContent = e.nome;
    l.children[1].textContent = `${e.series}× · ${fmtMelhor(e.melhor)}`;
    l.children[2].textContent = e.volume ? fmtVolume(e.volume) : `${e.series} séries`;
    exs.appendChild(l);
  });

  renderResumoPlano(r);
  $('#resumo-compartilhar').disabled = false;
  mostrarSheet($('#sheet-resumo'));
  $('#sheet-resumo').scrollTop = 0;
  // Momento raro e de conquista: as partes do cartão entram em sequência.
  if (!MOVE_REDUZIDO()) {
    [...card.children].forEach((el, i) => {
      if (el.hidden) return;
      el.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
        { duration: 360, delay: 120 + i * 60, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'backwards' });
    });
  }
}

/* ---------- A imagem para compartilhar (1080 px de largura, desenhada à mão no canvas) ---------- */

const COR_TREINO = { A: '#F57E20', B: '#0E9AA7', C: '#EF4149', D: '#5B63EE' };

function carregarImagem(src) {
  return new Promise((ok, falha) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = falha;
    i.src = src;
  });
}

// O ícone do treino é uma máscara preta: pinta de branco num canvas à parte.
async function iconeBranco(dia, tam) {
  const img = await carregarImagem(`icons/treino-${dia.toLowerCase()}.svg`);
  const c = document.createElement('canvas');
  c.width = tam; c.height = tam;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, tam, tam);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = '#FFFFFF';
  g.fillRect(0, 0, tam, tam);
  return c;
}

function caixa(g, x, y, w, h, r, cor) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fillStyle = cor;
  g.fill();
}

function textoCortado(g, txt, x, y, max) {
  if (g.measureText(txt).width <= max) { g.fillText(txt, x, y); return; }
  let t = txt;
  while (t.length > 1 && g.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  g.fillText(`${t.trimEnd()}…`, x, y);
}

async function desenharResumo(r) {
  const F = '"Space Grotesk", -apple-system, system-ui, sans-serif';
  await Promise.all(['400', '500', '700'].map((p) => document.fonts.load(`${p} 40px "Space Grotesk"`).catch(() => {})));
  const W = 1080, M = 72;
  const exs = r.exercicios.slice(0, 8);
  const H = 560 + 250 + (r.pct != null ? 120 : 0) + (r.recordes.length ? 110 + r.recordes.slice(0, 4).length * 76 : 0)
    + 90 + exs.length * 92 + (r.exercicios.length > exs.length ? 60 : 0) + 170;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const cor = COR_TREINO[r.dia];

  g.fillStyle = '#F6F5F3';
  g.fillRect(0, 0, W, H);

  // Faixa do treino, com o ícone e o nome
  caixa(g, 0, 0, W, 520, 0, cor);
  g.fillStyle = 'rgba(255,255,255,0.12)';
  g.beginPath(); g.arc(W - 90, 90, 260, 0, Math.PI * 2); g.fill();
  caixa(g, M, 96, 168, 168, 48, 'rgba(255,255,255,0.22)');
  g.drawImage(await iconeBranco(r.dia, 120), M + 24, 120, 120, 120);
  g.fillStyle = '#FFFFFF';
  g.font = `700 92px ${F}`;
  g.fillText(NOMES_TREINO[r.dia], M, 380);
  g.font = `500 40px ${F}`;
  g.globalAlpha = 0.88;
  g.fillText(`${capitalizar(dataCurta(parseChave(r.chave)))} · ${horaDe(r.inicio)}–${horaDe(r.fim)}`, M, 450);
  g.globalAlpha = 1;

  // Três números grandes
  let y = 560;
  const col = (W - 2 * M - 2 * 24) / 3;
  [['Duração', fmtDuracao(r.duracao)], ['Volume', fmtVolume(r.volume)], ['Séries', String(r.series)]].forEach(([rot, val], i) => {
    const x = M + i * (col + 24);
    caixa(g, x, y, col, 210, 40, '#FFFFFF');
    g.fillStyle = 'rgba(22,24,29,0.6)';
    g.font = `500 34px ${F}`;
    g.fillText(rot, x + 36, y + 70);
    g.fillStyle = '#16181D';
    g.font = `700 ${val.length > 7 ? 54 : 66}px ${F}`;
    g.fillText(val, x + 36, y + 160);
  });
  y += 250;

  const p = textoPct(r.pct);
  if (p) {
    const fundo = p.n > 0 ? 'rgba(31,157,74,0.14)' : p.n < 0 ? 'rgba(226,59,68,0.14)' : '#ECEAE6';
    const tinta = p.n > 0 ? '#1F9D4A' : p.n < 0 ? '#E23B44' : '#16181D';
    g.font = `700 46px ${F}`;
    const wTag = g.measureText(p.txt).width + 56;
    caixa(g, M, y, wTag, 84, 42, fundo);
    g.fillStyle = tinta;
    g.fillText(p.txt, M + 28, y + 58);
    g.fillStyle = 'rgba(22,24,29,0.72)';
    g.font = `500 38px ${F}`;
    g.fillText(`vs último ${NOMES_TREINO[r.dia]}`, M + wTag + 24, y + 56);
    y += 120;
  }

  if (r.recordes.length) {
    g.fillStyle = '#F26B1D';
    g.font = `700 46px ${F}`;
    g.fillText(`★ ${r.recordes.length === 1 ? '1 recorde' : `${r.recordes.length} recordes`}`, M, y + 50);
    y += 90;
    r.recordes.slice(0, 4).forEach((e) => {
      g.fillStyle = '#16181D';
      g.font = `500 38px ${F}`;
      textoCortado(g, e.nome, M, y + 44, 560);
      g.fillStyle = 'rgba(22,24,29,0.6)';
      g.font = `500 32px ${F}`;
      g.textAlign = 'right';
      g.fillText(e.recorde.tipo, W - M - 250, y + 44);
      g.fillStyle = '#16181D';
      g.font = `700 40px ${F}`;
      g.fillText(e.recorde.valor, W - M, y + 44);
      g.textAlign = 'left';
      y += 76;
    });
    y += 20;
  }

  // Exercícios do treino
  g.fillStyle = '#16181D';
  g.font = `700 44px ${F}`;
  g.fillText('Exercícios', M, y + 50);
  y += 90;
  caixa(g, M - 24, y - 10, W - 2 * M + 48, exs.length * 92 + 20, 40, '#FFFFFF');
  exs.forEach((e, i) => {
    const ly = y + i * 92;
    if (i) { g.fillStyle = 'rgba(17,18,20,0.08)'; g.fillRect(M, ly, W - 2 * M, 2); }
    g.fillStyle = '#16181D';
    g.font = `500 38px ${F}`;
    textoCortado(g, e.nome, M, ly + 58, 560);
    g.textAlign = 'right';
    g.font = `700 40px ${F}`;
    g.fillText(e.volume ? fmtVolume(e.volume) : `${e.series} séries`, W - M, ly + 58);
    g.textAlign = 'left';
  });
  y += exs.length * 92 + 20;
  if (r.exercicios.length > exs.length) {
    g.fillStyle = 'rgba(22,24,29,0.6)';
    g.font = `500 34px ${F}`;
    g.fillText(`e mais ${r.exercicios.length - exs.length}`, M, y + 44);
    y += 60;
  }

  // Assinatura
  try {
    const logo = await carregarImagem('icons/icon.svg');
    g.drawImage(logo, M, H - 130, 72, 72);
  } catch (e) { /* sem logo, só o nome */ }
  g.fillStyle = '#16181D';
  g.font = `700 40px ${F}`;
  g.fillText('FastRep', M + 92, H - 80);

  return new Promise((ok) => c.toBlob(ok, 'image/png'));
}

async function compartilharResumo() {
  if (!resumoAtual) return;
  const btn = $('#resumo-compartilhar');
  btn.disabled = true;
  vibrar(8);
  try {
    const blob = await desenharResumo(resumoAtual);
    const nome = `fastrep-${resumoAtual.chave}-treino-${resumoAtual.dia.toLowerCase()}.png`;
    const arquivo = new File([blob], nome, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [arquivo] })) {
      await navigator.share({ files: [arquivo], title: `${NOMES_TREINO[resumoAtual.dia]} no FastRep` });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = nome;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
  } catch (e) {
    if (e && e.name !== 'AbortError') console.warn('Não foi possível compartilhar o resumo', e);
  } finally {
    btn.disabled = false;
  }
}

function ligarResumo() {
  ligarArrasteSheet($('#resumo-grab'), $('#sheet-resumo'));
  $('#resumo-fechar').addEventListener('click', fecharSheet);
  $('#resumo-compartilhar').addEventListener('click', compartilharResumo);
}


/* =====================================================================
   4e. TELA LINHA DO TEMPO
   ===================================================================== */

/* Porcentagem de diferença entre o volume de um dia e o da vez anterior. Recebe as séries,
   a chave de agrupamento de cada uma (exercício ou tipo de treino) e devolve "chave|data" → %. */
function volumeVsAnterior(chaveDe) {
  const porChave = new Map();
  cache.forEach((s) => {
    if (s.carga_kg == null) return;
    const c = chaveDe(s);
    if (!porChave.has(c)) porChave.set(c, new Map());
    const porData = porChave.get(c);
    const k = chaveData(s.criado_em);
    porData.set(k, (porData.get(k) ?? 0) + s.repeticoes * s.carga_kg);
  });

  const pct = new Map();
  porChave.forEach((porData, c) => {
    let anterior = 0;
    [...porData.keys()].sort().forEach((k) => {
      const vol = porData.get(k);
      if (anterior > 0) pct.set(`${c}|${k}`, (vol / anterior - 1) * 100);
      if (vol > 0) anterior = vol;
    });
  });
  return pct;
}
const volumeExVsAnterior = () => volumeVsAnterior((s) => s.exercicio);
const volumeTreinoVsAnterior = () => volumeVsAnterior((s) => s.dia_treino);

function criarTagVariacao(pct, doQue = 'da última vez') {
  if (pct == null) return null;
  const n = Math.round(pct);
  const tag = document.createElement('span');
  if (n === 0) {
    tag.className = 'hist-tag';
    tag.textContent = '= igual';
    tag.setAttribute('aria-label', `Volume igual ao ${doQue}`);
  } else if (n > 0) {
    tag.className = 'hist-tag is-up';
    tag.textContent = `▲ ${n}%`;
    tag.setAttribute('aria-label', `Volume ${n}% maior que o ${doQue}`);
  } else {
    tag.className = 'hist-tag is-down';
    tag.textContent = `▼ ${-n}%`;
    tag.setAttribute('aria-label', `Volume ${-n}% menor que o ${doQue}`);
  }
  return tag;
}

/* Cabeçalho de um exercício: nome à esquerda; volume em destaque e variação à direita. */
function criarHistEx(nome, volTxt, tag) {
  const ex = document.createElement('div');
  ex.className = 'hist-ex';
  ex.innerHTML = '<div class="hist-ex-head"><strong></strong><span class="hist-vol"><b></b></span></div><div class="hist-sets"></div>';
  ex.querySelector('strong').textContent = nome;
  const vol = ex.querySelector('.hist-vol');
  if (volTxt) vol.querySelector('b').textContent = volTxt;
  else vol.querySelector('b').remove();
  if (tag) vol.appendChild(tag);
  if (!vol.childElementCount) vol.remove();
  return ex;
}

const volumeDe = (series) => series.reduce((t, s) => t + (s.carga_kg == null ? 0 : s.repeticoes * s.carga_kg), 0);

/* Os exercícios de um treino, na ordem em que foram feitos, cada um com suas séries. */
function preencherTreinoHistorico(corpo, porEx, k) {
  const pend = idsPendentes();
  const vsAnt = volumeExVsAnterior();
  corpo.innerHTML = '';
  [...porEx.entries()].reverse().forEach(([nome, series]) => {
    series.sort((a, b) => a.numero_serie - b.numero_serie);
    const vol = volumeDe(series);
    const ex = criarHistEx(nome, vol ? fmtVolume(vol) : '', criarTagVariacao(vsAnt.get(`${nome}|${k}`)));
    const sets = ex.querySelector('.hist-sets');
    agruparSeries(series).forEach((g) => {
      const el = criarChipSerie(g, 'hist-set');
      if (g.some((s) => pend.has(s.id))) {
        el.insertAdjacentHTML('beforeend', '<span class="pend" title="Aguardando envio" aria-label="aguardando envio"></span>');
      }
      sets.appendChild(el);
    });
    corpo.appendChild(ex);
  });
  complementarTreinoHistorico(corpo, porEx, k);
}

const DIA_MS = 86400000;
const diasEntre = (maisNova, maisVelha) => Math.round((parseChave(maisNova) - parseChave(maisVelha)) / DIA_MS);
function somarDias(chave, n) { const d = parseChave(chave); d.setDate(d.getDate() + n); return chaveData(d); }
const nomeMes = (chave) => {
  const d = parseChave(chave);
  const mes = capitalizar(d.toLocaleDateString('pt-BR', { month: 'long' }));
  return d.getFullYear() === new Date().getFullYear() ? mes : `${mes} ${d.getFullYear()}`;
};
const diaSemanaCurto = (chave) => parseChave(chave).toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');

/* Todos os dias com treino, do mais recente para o mais antigo, presos a uma linha do tempo:
   os dias sem treino aparecem como marcas na linha e o mês entra uma vez, quando muda.
   Cada treino aparece fechado (ícone, nome, séries, tempo e volume); tocar abre os exercícios. */
function renderHistorico() {
  // Vindo da tela inicial com um dia escolhido: esse dia já abre e a lista rola até ele.
  const foco = estado.histFoco;
  estado.histFoco = null;
  if (foco) estado.filtroDia = 'todos';

  const filtro = $('#filtro-dia');
  filtro.value = estado.filtroDia;
  filtro.closest('.filtro-treino').classList.toggle('is-ativo', estado.filtroDia !== 'todos');
  if (foco) {
    new Set(cache.filter((s) => chaveData(s.criado_em) === foco).map((s) => s.dia_treino))
      .forEach((dia) => estado.histAbertos.add(`${foco}|${dia}`));
  }

  montarFiltrosHistorico();
  const extra = filtroExtraHistorico();
  const filtradas = cache
    .filter((s) => (estado.filtroDia === 'todos' || s.dia_treino === estado.filtroDia) && extra(s))
    .slice()
    .sort((a, b) => b.criado_em.localeCompare(a.criado_em));

  // data → dia de treino → exercício → séries
  const porData = new Map();
  filtradas.forEach((s) => {
    const k = chaveData(s.criado_em);
    if (!porData.has(k)) porData.set(k, new Map());
    const porDia = porData.get(k);
    if (!porDia.has(s.dia_treino)) porDia.set(s.dia_treino, new Map());
    const porEx = porDia.get(s.dia_treino);
    if (!porEx.has(s.exercicio)) porEx.set(s.exercicio, []);
    porEx.get(s.exercicio).push(s);
  });

  const vsAnt = volumeTreinoVsAnterior();
  const frag = document.createDocumentFragment();
  const hoje = hojeChave();
  let alvo = null;
  let mesAtual = null;

  const marcarMes = (k) => {
    const m = k.slice(0, 7);
    if (m === mesAtual) return;
    mesAtual = m;
    const el = document.createElement('div');
    el.className = 'hist-mes';
    el.textContent = nomeMes(k);
    frag.appendChild(el);
  };

  // Dias sem treino entre duas datas (exclusive): um por um até uma semana; mais que isso, resumido.
  const folgas = (maisNova, maisVelha) => {
    const n = diasEntre(maisNova, maisVelha) - 1;
    if (n <= 0) return;
    if (n > 7) {
      marcarMes(somarDias(maisNova, -1));
      const el = document.createElement('div');
      el.className = 'hist-folga is-longa';
      el.textContent = `${n} dias sem treino`;
      frag.appendChild(el);
      return;
    }
    for (let i = 1; i <= n; i++) {
      const k = somarDias(maisNova, -i);
      marcarMes(k);
      const el = document.createElement('div');
      el.className = 'hist-folga';
      el.innerHTML = '<span class="hist-folga-num"></span><span></span>';
      el.firstChild.textContent = parseChave(k).getDate();
      el.lastChild.textContent = diaSemanaCurto(k);
      frag.appendChild(el);
    }
  };

  const datas = [...porData.keys()];
  // Hoje sempre no topo da linha: dá a noção de quanto tempo passou desde o último treino.
  if (datas.length && datas[0] !== hoje) {
    marcarMes(hoje);
    const el = document.createElement('div');
    el.className = 'hist-hoje';
    el.textContent = 'Hoje';
    frag.appendChild(el);
    folgas(hoje, datas[0]);
  }

  datas.forEach((k, i) => {
    const porDia = porData.get(k);
    marcarMes(k);
    const partes = partesData(k);
    const h = document.createElement('h2');
    h.className = 'hist-date' + (k === hoje ? ' is-hoje' : '');
    h.innerHTML = '<span class="hist-date-num"></span><strong></strong>';
    h.querySelector('.hist-date-num').textContent = partes.dia;
    h.querySelector('strong').textContent = partes.titulo;
    frag.appendChild(h);
    if (k === foco) alvo = h;

    porDia.forEach((porEx, dia) => {
      const doTreino = [...porEx.values()].flat();
      const volume = volumeDe(doTreino);

      const chave = `${k}|${dia}`;
      const aberto = estado.histAbertos.has(chave);
      const grupo = document.createElement('section');
      grupo.className = 'hist-group' + (aberto ? ' is-aberto' : '');
      grupo.innerHTML = `
        <button type="button" class="hist-group-head">
          <span class="hist-badge" aria-hidden="true"></span>
          <span class="hist-group-title"><strong></strong></span>
          <span class="hist-vol"></span>
          <svg class="hist-seta" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
        </button>
        <div class="hist-group-body"></div>`;
      const head = grupo.querySelector('.hist-group-head');
      const corpo = grupo.querySelector('.hist-group-body');
      grupo.querySelector('.hist-badge').dataset.dia = dia;
      grupo.querySelector('strong').textContent = NOMES_TREINO[dia];
      const volEl = grupo.querySelector('.hist-vol');
      if (volume) {
        volEl.insertAdjacentHTML('beforeend', '<b></b>');
        volEl.firstChild.textContent = fmtVolume(volume);
        const tag = criarTagVariacao(vsAnt.get(`${dia}|${k}`), `do último ${NOMES_TREINO[dia]}`);
        if (tag) volEl.appendChild(tag);
      } else volEl.remove();
      head.setAttribute('aria-expanded', String(aberto));
      corpo.hidden = !aberto;
      if (aberto) preencherTreinoHistorico(corpo, porEx, k);
      ligarLongPress(head, () => abrirEdicaoDia(k, dia));
      head.addEventListener('click', () => {
        if (head.dataset.longpress) { delete head.dataset.longpress; return; }
        const abrir = !estado.histAbertos.has(chave);
        if (abrir) { estado.histAbertos.add(chave); preencherTreinoHistorico(corpo, porEx, k); }
        else estado.histAbertos.delete(chave);
        grupo.classList.toggle('is-aberto', abrir);
        head.setAttribute('aria-expanded', String(abrir));
        corpo.hidden = !abrir;
        vibrar(5);
      });
      frag.appendChild(grupo);
    });

    if (i + 1 < datas.length) folgas(k, datas[i + 1]);
  });

  const lista = $('#hist-list');
  lista.innerHTML = '';
  lista.appendChild(frag);
  if (alvo) requestAnimationFrame(() => alvo.scrollIntoView({ block: 'start' }));

  // A dica de segurar some depois que a edição já foi usada algumas vezes.
  $('#hist-dica').hidden = !filtradas.length || store.ler(CHAVES.dicaEditar, 0) >= 3;

  const vazio = $('#hist-vazio');
  vazio.hidden = filtradas.length > 0;
  if (!filtradas.length) {
    vazio.textContent = !cache.length
      ? 'Nenhuma série registrada ainda. Bora treinar!'
      : 'Nenhum treino com estes filtros.';
  }
}

/* ---------- Editar um treino da Linha do tempo ----------
   Segurar o treino de um dia abre uma folha com as séries dele. Tocar numa série abre as
   roletas para corrigir reps e carga; a lixeira tira a série. Nada vai para o servidor
   antes de "Salvar"; "Cancelar" (ou arrastar para baixo) descarta tudo. */
let rascunhoDia = null;

function abrirEdicaoDia(k, dia) {
  const series = cache.filter((s) => s.dia_treino === dia && chaveData(s.criado_em) === k)
    .sort((a, b) => a.criado_em.localeCompare(b.criado_em) || a.numero_serie - b.numero_serie);
  if (!series.length) return;
  store.gravar(CHAVES.dicaEditar, store.ler(CHAVES.dicaEditar, 0) + 1);
  rascunhoDia = { k, dia, series: series.map((s) => ({ ...s })), removidos: new Set(), aberta: null, mudou: false };
  $('#dia-badge').dataset.dia = dia;
  $('#dia-nome').textContent = NOMES_TREINO[dia];
  $('#dia-data').textContent = capitalizar(dataCurta(parseChave(k)));
  renderListaDia();
  mostrarSheet($('#sheet-dia'));
  $('#sheet-dia').scrollTop = 0;
}

const seriesVivasDia = () => rascunhoDia.series.filter((s) => !rascunhoDia.removidos.has(s.id));

function atualizarTotaisDia() {
  $('#dia-vol').textContent = fmtVolume(volumeDe(seriesVivasDia()));
  $('#dia-lista').querySelectorAll('.dia-ex').forEach((bloco) => {
    const doEx = seriesVivasDia().filter((s) => s.exercicio === bloco.dataset.ex);
    bloco.querySelector('.dia-ex-vol').textContent = volumeDe(doEx) ? fmtVolume(volumeDe(doEx)) : '';
  });
  $('#dia-salvar').disabled = !rascunhoDia.mudou;
}

function renderListaDia() {
  const lista = $('#dia-lista');
  lista.innerHTML = '';
  const porEx = new Map();
  seriesVivasDia().forEach((s) => {
    if (!porEx.has(s.exercicio)) porEx.set(s.exercicio, []);
    porEx.get(s.exercicio).push(s);
  });
  porEx.forEach((series, nome) => {
    const bloco = document.createElement('section');
    bloco.className = 'dia-ex';
    bloco.dataset.ex = nome;
    bloco.innerHTML = '<div class="dia-ex-head"><strong></strong><b class="dia-ex-vol"></b><button type="button" class="dia-lixo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg></button></div>';
    bloco.querySelector('strong').textContent = nome;
    const lixoEx = bloco.querySelector('.dia-lixo');
    lixoEx.setAttribute('aria-label', `Remover ${nome} deste treino`);
    lixoEx.addEventListener('click', () => {
      vibrar(12);
      series.forEach((s) => rascunhoDia.removidos.add(s.id));
      if (series.some((s) => s.id === rascunhoDia.aberta)) rascunhoDia.aberta = null;
      rascunhoDia.mudou = true;
      sumirERedesenhar(bloco);
    });
    series.sort((a, b) => a.numero_serie - b.numero_serie).forEach((s, i) => {
      const linha = document.createElement('div');
      linha.className = 'dia-serie' + (rascunhoDia.aberta === s.id ? ' is-aberta' : '');
      linha.innerHTML = `
        <div class="dia-serie-topo">
          <button type="button" class="dia-serie-linha" aria-expanded="${rascunhoDia.aberta === s.id}">
            <span class="dia-serie-n">${i + 1}</span>
            <span class="dia-serie-val"></span>
          </button>
          <button type="button" class="dia-lixo" aria-label="Remover a série ${i + 1}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg></button>
        </div>`;
      const val = linha.querySelector('.dia-serie-val');
      val.textContent = fmtSerie(s.repeticoes, s.carga_kg);
      linha.querySelector('.dia-serie-linha').addEventListener('click', () => {
        rascunhoDia.aberta = rascunhoDia.aberta === s.id ? null : s.id;
        vibrar(5);
        renderListaDia();
      });
      linha.querySelector('.dia-lixo').addEventListener('click', () => {
        vibrar(12);
        rascunhoDia.removidos.add(s.id);
        if (rascunhoDia.aberta === s.id) rascunhoDia.aberta = null;
        rascunhoDia.mudou = true;
        sumirERedesenhar(series.length === 1 ? bloco : linha);
      });
      if (rascunhoDia.aberta === s.id) {
        const ed = document.createElement('div');
        ed.className = 'dia-serie-edit';
        ed.innerHTML = '<div class="roletas"><div></div><div></div></div>';
        linha.appendChild(ed);
        const [cReps, cCarga] = ed.querySelectorAll('.roletas > div');
        const mudou = () => { rascunhoDia.mudou = true; val.textContent = fmtSerie(s.repeticoes, s.carga_kg); atualizarTotaisDia(); };
        const rReps = criarRoleta(cReps, { valores: VALORES_REPS, fmt: String, unid: 'reps', rotulo: 'Repetições', aoMudar: (v) => { s.repeticoes = v; mudou(); } });
        const rCarga = criarRoleta(cCarga, { valores: VALORES_CARGA, fmt: fmtCargaRoleta, unid: 'kg', rotulo: 'Carga em kg', aoMudar: (v) => { s.carga_kg = v; mudou(); } });
        bloco.appendChild(linha);
        requestAnimationFrame(() => { rReps.definir(s.repeticoes); rCarga.definir(s.carga_kg); });
        return;
      }
      bloco.appendChild(linha);
    });
    lista.appendChild(bloco);
  });
  if (!porEx.size) {
    lista.innerHTML = '<p class="empty">Todas as séries deste treino vão sair ao salvar.</p>';
  }
  $('#dia-remover').hidden = !porEx.size;
  atualizarTotaisDia();
}

/* O que foi tirado some num instante antes de a lista se redesenhar. */
function sumirERedesenhar(el) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { renderListaDia(); return; }
  const sair = el.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(0.97)' }], { duration: 150, easing: 'ease-out', fill: 'forwards' });
  sair.finished.then(renderListaDia).catch(renderListaDia);
}

/* Tira o treino inteiro daquele dia de uma vez, sem passar série por série. */
function removerDiaInteiro() {
  if (!rascunhoDia) return;
  const { k, dia } = rascunhoDia;
  const ids = new Set(rascunhoDia.series.map((s) => s.id));
  const n = ids.size;
  if (!confirm(`Remover o ${NOMES_TREINO[dia]} de ${dataCurta(parseChave(k))}?\n${n} ${n === 1 ? 'série vai sair' : 'séries vão sair'} da linha do tempo.`)) return;
  ids.forEach((id) => enfileirarDelete(id));
  const sessoesAfetadas = cache.filter((s) => ids.has(s.id)).map((s) => s.sessao_id);
  cache = cache.filter((s) => !ids.has(s.id));
  gravarCache();
  recalcularSessoes(sessoesAfetadas);
  estado.histAbertos.delete(`${k}|${dia}`);
  vibrar(20);
  rascunhoDia = null;
  fecharSheet();
  renderHistorico();
  atualizarAoVivo();
  processarFila();
}

/* Grava o rascunho: séries tiradas saem, as que ficaram são renumeradas por exercício
   (S1, S2…) e só as que mudaram vão para a fila. */
function salvarEdicaoDia() {
  if (!rascunhoDia || !rascunhoDia.mudou) { fecharSheet(); return; }
  const original = new Map(cache.map((s) => [s.id, s]));
  const sessoesAfetadas = rascunhoDia.series.map((s) => s.sessao_id);
  rascunhoDia.removidos.forEach((id) => enfileirarDelete(id));
  cache = cache.filter((s) => !rascunhoDia.removidos.has(s.id));

  const porEx = new Map();
  seriesVivasDia().forEach((s) => {
    if (!porEx.has(s.exercicio)) porEx.set(s.exercicio, []);
    porEx.get(s.exercicio).push(s);
  });
  porEx.forEach((series) => {
    series.sort((a, b) => a.numero_serie - b.numero_serie).forEach((s, i) => {
      const o = original.get(s.id);
      if (!o) return;
      const novo = { repeticoes: s.repeticoes, carga_kg: s.carga_kg, numero_serie: i + 1 };
      if (o.repeticoes === novo.repeticoes && o.carga_kg === novo.carga_kg && o.numero_serie === novo.numero_serie) return;
      Object.assign(o, novo);
      enfileirarUpsert(o);
    });
  });
  gravarCache();
  recalcularSessoes(sessoesAfetadas);   // só a recomendação daquele dia; as seguintes não mudam
  vibrar(15);
  rascunhoDia = null;
  fecharSheet();
  renderHistorico();
  atualizarAoVivo();
  processarFila();
}

function ligarHistorico() {
  $('#dia-cancelar').addEventListener('click', fecharSheet);
  $('#dia-salvar').addEventListener('click', salvarEdicaoDia);
  $('#dia-remover').addEventListener('click', removerDiaInteiro);
  ligarArrasteSheet($('#dia-grab'), $('#sheet-dia'));
  $('#filtro-dia').addEventListener('change', (e) => {
    estado.filtroDia = e.target.value;
    vibrar(5);
    renderHistorico();
    $('#hist-scroll').scrollTop = 0;
  });
}


/* =====================================================================
   4f. TELA GRÁFICOS
   Métricas do modelo de planilha: séries, reps, volume, 1RM estimado (Epley),
   recorde, maior carga, evolução e volume contra a sessão anterior.
   ===================================================================== */

// Cores dos gráficos em SVG: seguem o tema do aparelho (claro ou escuro) ao abrir o app.
const TEMA_ESCURO = window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
const COR_LINHA = '#5B63EE', COR_DESTAQUE = '#F26B1D',
  COR_GRADE = TEMA_ESCURO ? 'rgba(255,255,255,0.09)' : 'rgba(17,18,20,0.08)',
  COR_TEXTO = TEMA_ESCURO ? 'rgba(244,243,241,0.62)' : 'rgba(22,24,29,0.52)',
  COR_FUNDO = TEMA_ESCURO ? '#1B1C1F' : '#FFFFFF',
  COR_GUIA = TEMA_ESCURO ? 'rgba(255,255,255,0.28)' : 'rgba(17,18,20,0.22)';

const METRICAS = {
  rm: { rotulo: '1RM', titulo: '1RM estimado', fmt: (v) => `${fmtKg(v)} kg` },
  carga: { rotulo: 'Carga', titulo: 'Maior carga', fmt: (v) => `${fmtKg(v)} kg` },
  volume: { rotulo: 'Volume', titulo: 'Volume', fmt: fmtVolume },
  reps: { rotulo: 'Reps', titulo: 'Total de reps', fmt: (v) => `${fmtKg(v)} reps` },
  series: { rotulo: 'Séries', titulo: 'Séries feitas', fmt: (v) => `${fmtKg(v)} ${v === 1 ? 'série' : 'séries'}` },
};

function resumirSeries(series) {
  const r = { series: series.length, reps: 0, volume: 0, rm: 0, carga: 0 };
  series.forEach((s) => {
    r.reps += s.repeticoes;
    if (s.carga_kg == null) return;
    r.volume += s.repeticoes * s.carga_kg;
    r.carga = Math.max(r.carga, s.carga_kg);
    r.rm = Math.max(r.rm, s.carga_kg * (1 + s.repeticoes / 30));
  });
  return r;
}

/* Uma sessão é um exercício em uma data: as séries daquele dia viram um único ponto. */
function sessoesPorData(series) {
  const porData = new Map();
  series.forEach((s) => {
    const k = chaveData(s.criado_em);
    if (!porData.has(k)) porData.set(k, []);
    porData.get(k).push(s);
  });
  return [...porData.keys()].sort().map((chave) => ({ chave, lista: porData.get(chave), ...resumirSeries(porData.get(chave)) }));
}

function eixoLimpo(min, max) {
  if (min === max) { min = Math.max(0, min - 1); max += 1; }
  const bruto = (max - min) / 3;
  const pot = 10 ** Math.floor(Math.log10(bruto));
  const passo = [1, 2, 2.5, 5, 10].map((m) => m * pot).find((p) => p >= bruto);
  const ini = Math.floor(min / passo) * passo;
  const fim = Math.ceil(max / passo) * passo;
  const marcas = [];
  for (let v = ini; v <= fim + passo / 2; v += passo) marcas.push(v);
  return marcas;
}

const fmtEixo = (v) => (v >= 1000 ? `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}k` : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }));
const larguraGrafico = () => Math.max(220, Math.min(480, $('#graf-scroll').clientWidth) - 64);

function grade(marcas, y, W, esq) {
  return marcas.map((v) => `<line x1="${esq}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="${COR_GRADE}"/>`
    + `<text x="${esq - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="${COR_TEXTO}">${fmtEixo(v)}</text>`).join('');
}

function ligarAlvos(svg, escolher) {
  svg.querySelectorAll('[data-i]').forEach((alvo) => {
    alvo.addEventListener('click', () => escolher(Number(alvo.dataset.i)));
    alvo.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); escolher(Number(alvo.dataset.i)); }
    });
  });
}

const sem = (txt) => txt.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/* ---------- Gráficos ---------- */

/* Barras de volume, uma por treino feito, que deslizam para os lados (começa no mais
   recente). Em cima de cada barra, a variação contra o treino anterior; tocar numa barra
   mostra o volume e a data dela na leitura. `pct` é "data" → % já calculado. */
function criarBarrasDeslizantes(sessoes, pct, { cor = null, recordes = null } = {}) {
  const box = document.createElement('div');
  box.className = 'vb';
  const leitura = document.createElement('p');
  leitura.className = 'gr-leitura vb-leitura';
  const trilho = document.createElement('div');
  trilho.className = 'vb-trilho';
  const max = Math.max(1, ...sessoes.map((s) => s.volume));
  let sel = sessoes.length - 1;
  let semanaAnt = null;

  const ler = () => {
    const s = sessoes[sel];
    leitura.innerHTML = '<strong></strong><span></span>';
    leitura.firstChild.textContent = fmtVolume(s.volume);
    leitura.lastChild.textContent = capitalizar(dataCurta(parseChave(s.chave))) + (s.dia && !cor ? ` · ${NOMES_TREINO[s.dia]}` : '');
    trilho.querySelectorAll('.vb-col').forEach((c, i) => c.classList.toggle('is-sel', i === sel));
  };

  sessoes.forEach((s, i) => {
    // Começo de cada semana marcado com um traço, para se achar ao deslizar.
    const semana = semanaDeslDe(s.chave);
    if (semanaAnt !== null && semana !== semanaAnt) trilho.insertAdjacentHTML('beforeend', '<span class="vb-semana" aria-hidden="true"></span>');
    semanaAnt = semana;

    const col = document.createElement('button');
    col.type = 'button';
    col.className = 'vb-col';
    if (s.dia) col.dataset.dia = s.dia;
    if (cor) col.dataset.dia = cor;
    const p = pct.get(s.chave);
    const n = p == null ? null : Math.round(p);
    const tipo = n == null ? '' : n > 0 ? 'is-up' : n < 0 ? 'is-down' : 'is-eq';
    const d = parseChave(s.chave);
    col.innerHTML = `
      <span class="vb-pct ${tipo}"></span>
      <span class="vb-area"><span class="vb-barra" style="height:${Math.max(3, (s.volume / max) * 100)}%">${recordes && recordes.has(s.chave) ? '<span class="vb-pr" aria-hidden="true">★</span>' : ''}</span></span>
      <span class="vb-data"><b>${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}</b><span>${diaSemanaCurto(s.chave)}</span></span>`;
    col.querySelector('.vb-pct').textContent = n == null ? '' : n > 0 ? `▲${n}%` : n < 0 ? `▼${-n}%` : '=';
    col.setAttribute('aria-label', `${dataCurta(d)}: ${fmtVolume(s.volume)}${recordes && recordes.has(s.chave) ? ', recorde' : ''}${n == null ? '' : n === 0 ? ', igual ao anterior' : `, ${Math.abs(n)}% ${n > 0 ? 'a mais' : 'a menos'} que o anterior`}`);
    col.addEventListener('click', () => { sel = i; vibrar(5); ler(); });
    trilho.appendChild(col);
  });

  box.append(leitura, trilho);
  ler();
  // Abre no treino mais recente, à direita; a borda esmaece onde ainda há barras escondidas.
  const bordas = () => {
    trilho.classList.toggle('tem-antes', trilho.scrollLeft > 4);
    trilho.classList.toggle('tem-depois', trilho.scrollLeft + trilho.clientWidth < trilho.scrollWidth - 4);
  };
  trilho.addEventListener('scroll', bordas, { passive: true });
  requestAnimationFrame(() => { trilho.scrollLeft = trilho.scrollWidth; bordas(); });
  return box;
}

/* Volume de cada data de uma lista de séries, em ordem: [{ chave, volume, dia }]. */
function volumesPorData(series) {
  const porData = new Map();
  series.forEach((s) => {
    if (s.carga_kg == null) return;
    const k = chaveData(s.criado_em);
    const v = porData.get(k) || { chave: k, volume: 0, dia: s.dia_treino };
    v.volume += s.repeticoes * s.carga_kg;
    porData.set(k, v);
  });
  return [...porData.values()].filter((v) => v.volume > 0).sort((a, b) => a.chave.localeCompare(b.chave));
}

/* "chave|data" → % de um mapa de volumeVsAnterior, filtrado para uma chave só. */
function pctDe(mapa, chave) {
  const m = new Map();
  mapa.forEach((v, k) => { const [c, data] = [k.slice(0, k.lastIndexOf('|')), k.slice(k.lastIndexOf('|') + 1)]; if (c === chave) m.set(data, v); });
  return m;
}

/* Evolução de um exercício no tempo: o eixo x respeita a distância real entre as datas. */
function criarLinha(pontos, fmt) {
  const box = document.createElement('div');
  const leitura = document.createElement('p');
  leitura.className = 'gr-leitura';
  box.appendChild(leitura);
  const W = larguraGrafico(), H = 184, esq = 34, dir = 10, topo = 12, base = 24;
  const dias = (k) => parseChave(k).getTime() / 86400000;
  const d0 = dias(pontos[0].chave), d1 = dias(pontos[pontos.length - 1].chave);
  const x = (k) => (d1 === d0 ? (esq + W - dir) / 2 : esq + ((dias(k) - d0) / (d1 - d0)) * (W - esq - dir));
  const marcas = eixoLimpo(Math.min(...pontos.map((p) => p.valor)), Math.max(...pontos.map((p) => p.valor)));
  const y = (v) => topo + (1 - (v - marcas[0]) / (marcas[marcas.length - 1] - marcas[0])) * (H - topo - base);
  const caminho = pontos.map((p, i) => `${i ? 'L' : 'M'}${x(p.chave).toFixed(1)} ${y(p.valor).toFixed(1)}`).join(' ');
  const fundoY = H - base;
  const rotulos = (d1 === d0 ? [pontos[0]] : [pontos[0], pontos[pontos.length - 1]])
    .map((p, i, l) => `<text x="${x(p.chave)}" y="${H - 6}" font-size="11" fill="${COR_TEXTO}" text-anchor="${l.length === 1 ? 'middle' : i ? 'end' : 'start'}">${dataCurtinha(p.chave)}</text>`).join('');

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'gr-svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  let sel = pontos.length - 1;
  const desenhar = () => {
    const atual = pontos[sel];
    const densos = pontos.length > 24;
    const pontosSvg = pontos.map((p, i) => {
      if (densos && !p.pr && i !== sel) return '';
      return `<circle cx="${x(p.chave)}" cy="${y(p.valor)}" r="${i === sel ? 6 : 4}" fill="${p.pr ? COR_DESTAQUE : COR_LINHA}" stroke="${COR_FUNDO}" stroke-width="2"/>`;
    }).join('');
    const alvos = pontos.map((p, i) => {
      const ant = i ? (x(pontos[i - 1].chave) + x(p.chave)) / 2 : 0;
      const prox = i < pontos.length - 1 ? (x(p.chave) + x(pontos[i + 1].chave)) / 2 : W;
      return `<rect data-i="${i}" x="${ant}" y="0" width="${prox - ant}" height="${H}" fill="transparent" tabindex="0" role="button" aria-label="${dataCurtinha(p.chave)}: ${fmt(p.valor)}${p.pr ? ', recorde' : ''}"/>`;
    }).join('');
    svg.innerHTML = grade(marcas, y, W, esq)
      + (pontos.length > 1 ? `<path d="${caminho} L${x(pontos[pontos.length - 1].chave)} ${fundoY} L${x(pontos[0].chave)} ${fundoY} Z" fill="${COR_LINHA}" opacity="0.1"/><path d="${caminho}" fill="none" stroke="${COR_LINHA}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` : '')
      + `<line x1="${x(atual.chave)}" x2="${x(atual.chave)}" y1="${topo}" y2="${fundoY}" stroke="${COR_GUIA}"/>`
      + pontosSvg + rotulos + alvos;
    leitura.innerHTML = '<strong></strong><span></span>';
    leitura.firstChild.textContent = fmt(atual.valor);
    const ant = pontos[sel - 1];
    const vsAnt = ant && ant.valor ? ` · ${atual.valor >= ant.valor ? '+' : ''}${Math.round((atual.valor / ant.valor - 1) * 100)}% vs anterior` : '';
    leitura.lastChild.textContent = `${dataCurtinha(atual.chave)}${atual.pr ? ' · recorde' : ''}${vsAnt}`;
    ligarAlvos(svg, (i) => { sel = i; vibrar(5); desenhar(); });
  };
  desenhar();
  box.appendChild(svg);
  return box;
}

function criarSecao(titulo, sub) {
  const sec = document.createElement('section');
  sec.className = 'gr-card';
  sec.innerHTML = '<h2 class="gr-titulo"></h2>';
  sec.firstChild.textContent = titulo;
  if (sub) {
    const p = document.createElement('p');
    p.className = 'gr-sub';
    p.textContent = sub;
    sec.appendChild(p);
  }
  return sec;
}

function criarChips(opcoes, valor, aoEscolher, rotulo) {
  const grupo = document.createElement('div');
  grupo.className = 'dia-chips';
  grupo.style.setProperty('--n', opcoes.length);
  grupo.setAttribute('role', 'group');
  grupo.setAttribute('aria-label', rotulo);
  opcoes.forEach(([v, texto]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = texto;
    b.setAttribute('aria-pressed', String(v === valor));
    b.addEventListener('click', () => { vibrar(5); aoEscolher(v); renderGraficos(); });
    grupo.appendChild(b);
  });
  return grupo;
}

function criarNumeros(linhas) {
  const dl = document.createElement('dl');
  dl.className = 'gr-grade';
  linhas.forEach(([rot, val]) => {
    const d = document.createElement('div');
    d.innerHTML = '<dt></dt><dd></dd>';
    d.firstChild.textContent = rot;
    d.lastChild.textContent = val;
    dl.appendChild(d);
  });
  return dl;
}

function criarGradeResumo(sessoes, historicas) {
  const prim = sessoes[0], ult = sessoes[sessoes.length - 1], ant = sessoes[sessoes.length - 2];
  const pct = (a, b) => (b ? `${a >= b ? '+' : ''}${(((a / b) - 1) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—');
  const kg = (v) => (v ? `${fmtKg(v)} kg` : '—');
  const vols = sessoes.map((s) => s.volume).filter((v) => v > 0);
  const media = vols.length ? vols.reduce((t, v) => t + v, 0) / vols.length : 0;
  return criarNumeros([
    ['Sessões', sessoes.length],
    ['Séries', sessoes.reduce((t, s) => t + s.series, 0)],
    ['Volume total', fmtVolume(sessoes.reduce((t, s) => t + s.volume, 0))],
    ['Volume médio', media ? fmtVolume(media) : '—'],
    ['Volume última', fmtVolume(ult.volume)],
    ['Última vs anterior', ant ? pct(ult.volume, ant.volume) : '—'],
    ['Maior volume', fmtVolume(Math.max(...sessoes.map((s) => s.volume)))],
    ['Maior carga', kg(Math.max(...sessoes.map((s) => s.carga)))],
    ['1RM atual', kg(ult.rm)],
    ['Recorde 1RM', kg(Math.max(...historicas.map((s) => s.rm)))],
    ['Primeira data', dataCurtinha(prim.chave)],
    ['Última data', dataCurtinha(ult.chave)],
  ]);
}

function vazioGr(texto) {
  const p = document.createElement('p');
  p.className = 'gr-sub';
  p.textContent = texto;
  return p;
}

/* ---------- Busca de exercício (Gráficos) ----------
   Um campo só: ao tocar, a lista de exercícios aparece no lugar dos gráficos e vai
   filtrando a cada letra. Escolher um abre os gráficos dele; o × volta para a visão geral. */

let buscaAberta = false;

// Exercícios já registrados, o mais recente primeiro, com os treinos em que aparecem.
function exerciciosRegistrados() {
  const m = new Map();
  cache.forEach((s) => {
    const e = m.get(s.exercicio) || { nome: s.exercicio, ultimo: '', dias: new Set() };
    if (s.criado_em > e.ultimo) e.ultimo = s.criado_em;
    e.dias.add(s.dia_treino);
    m.set(s.exercicio, e);
  });
  return [...m.values()].sort((a, b) => b.ultimo.localeCompare(a.ultimo) || a.nome.localeCompare(b.nome, 'pt-BR'));
}

/* Cada palavra digitada precisa aparecer no nome (sem acento, sem maiúscula). Quem começa
   com o termo vem primeiro, depois quem tem uma palavra começando por ele. */
function filtrarExercicios(termo) {
  const t = sem(termo.trim()).replace(/\s+/g, ' ');
  const todos = exerciciosRegistrados();
  if (!t) return todos.map((e) => ({ ...e, marcas: [] }));
  const palavras = t.split(' ');
  return todos.map((e, ordem) => {
    const n = sem(e.nome.normalize('NFC'));
    if (!palavras.every((p) => n.includes(p))) return null;
    const rank = n.startsWith(t) ? 0 : (` ${n}`).includes(` ${palavras[0]}`) ? 1 : 2;
    const marcas = palavras.map((p) => {
      const i = (` ${n}`).indexOf(` ${p}`);
      const ini = i >= 0 ? i : n.indexOf(p);
      return [ini, ini + p.length];
    });
    return { ...e, rank, ordem, marcas };
  }).filter(Boolean).sort((a, b) => a.rank - b.rank || a.ordem - b.ordem);
}

// O nome com as partes digitadas em destaque (montado com nós de texto, sem innerHTML).
function nomeMarcado(nome, marcas) {
  const frag = document.createDocumentFragment();
  const txt = nome.normalize('NFC');
  const juntas = [...marcas].sort((a, b) => a[0] - b[0]).reduce((l, m) => {
    const u = l[l.length - 1];
    if (u && m[0] <= u[1]) u[1] = Math.max(u[1], m[1]); else l.push([...m]);
    return l;
  }, []);
  let pos = 0;
  juntas.forEach(([a, b]) => {
    if (a > pos) frag.append(txt.slice(pos, a));
    const mk = document.createElement('mark');
    mk.textContent = txt.slice(a, b);
    frag.append(mk);
    pos = b;
  });
  if (pos < txt.length) frag.append(txt.slice(pos));
  return frag;
}

function termoDaBusca() {
  const v = $('#graf-busca-input').value;
  // Com um exercício escolhido, o nome dele no campo não filtra: mostra todos.
  return estado.grafEx && v === estado.grafEx ? '' : v;
}

function renderResultados() {
  const box = $('#graf-resultados');
  const termo = termoDaBusca();
  const lista = filtrarExercicios(termo);
  box.replaceChildren();
  if (!lista.length) {
    const p = document.createElement('div');
    p.className = 'graf-res-vazio';
    p.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8.5 8.5l5 5M13.5 8.5l-5 5"/></svg><span></span>';
    p.lastChild.textContent = cache.length ? `Nenhum exercício com “${termo.trim()}”` : 'Registre suas séries para buscar aqui.';
    box.appendChild(p);
    return;
  }
  const card = document.createElement('div');
  card.className = 'graf-res-card';
  lista.forEach((e) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'graf-res';
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(e.nome === estado.grafEx));
    b.dataset.nome = e.nome;
    b.innerHTML = '<span class="graf-res-nome"></span><span class="grafico-letras" aria-hidden="true"></span>'
      + (e.nome === estado.grafEx
        ? '<svg class="graf-res-fim is-check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>'
        : '<svg class="graf-res-fim" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>');
    b.firstChild.appendChild(nomeMarcado(e.nome, e.marcas));
    [...e.dias].sort().forEach((d) => {
      const l = document.createElement('b');
      l.dataset.dia = d;
      l.textContent = d;
      b.children[1].appendChild(l);
    });
    card.appendChild(b);
  });
  box.appendChild(card);
}

const MOVE_REDUZIDO = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Troca de conteúdo: entra de leve, de baixo para cima (só opacidade com movimento reduzido).
function animarEntrada(el, dy = 8, ms = 240) {
  el.getAnimations().forEach((a) => a.cancel());
  el.animate(MOVE_REDUZIDO()
    ? [{ opacity: 0 }, { opacity: 1 }]
    : [{ opacity: 0, transform: `translateY(${dy}px)` }, { opacity: 1, transform: 'none' }],
  { duration: MOVE_REDUZIDO() ? 160 : ms, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
}

function atualizarCampoBusca() {
  const input = $('#graf-busca-input');
  $('#graf-busca-limpar').hidden = !input.value;
  $('#graf-busca').classList.toggle('is-escolhido', !!estado.grafEx && input.value === estado.grafEx);
}

function abrirBusca() {
  if (buscaAberta) return;
  buscaAberta = true;
  $('#graf-busca').classList.add('is-aberta');
  $('#graf-busca-cancelar').tabIndex = 0;
  $('#graf-busca-input').setAttribute('aria-expanded', 'true');
  $('#graf-conteudo').hidden = true;
  const box = $('#graf-resultados');
  box.hidden = false;
  renderResultados();
  $('#graf-scroll').scrollTop = 0;
  animarEntrada(box, -6, 200);
}

function fecharBusca() {
  if (!buscaAberta) return;
  buscaAberta = false;
  const input = $('#graf-busca-input');
  $('#graf-busca').classList.remove('is-aberta');
  $('#graf-busca-cancelar').tabIndex = -1;
  input.setAttribute('aria-expanded', 'false');
  input.value = estado.grafEx || '';
  atualizarCampoBusca();
  $('#graf-resultados').hidden = true;
  $('#graf-resultados').replaceChildren();
  $('#graf-conteudo').hidden = false;
}

function escolherExercicio(nome) {
  vibrar(5);
  estado.grafEx = nome;
  const input = $('#graf-busca-input');
  input.value = nome;
  input.blur();
  fecharBusca();
  renderGraficos();
  $('#graf-scroll').scrollTop = 0;
  animarEntrada($('#graf-conteudo'));
}

function voltarAoGeral() {
  estado.grafEx = null;
  $('#graf-busca-input').value = '';
  atualizarCampoBusca();
  renderGraficos();
  $('#graf-scroll').scrollTop = 0;
  animarEntrada($('#graf-conteudo'));
}

function ligarBuscaGraficos() {
  const input = $('#graf-busca-input');
  const box = $('#graf-resultados');

  input.addEventListener('focus', () => {
    abrirBusca();
    // Com um exercício no campo, já fica tudo selecionado: digitar troca o nome.
    if (estado.grafEx && input.value === estado.grafEx) requestAnimationFrame(() => input.select());
  });
  input.addEventListener('input', () => {
    if (!buscaAberta) abrirBusca();
    atualizarCampoBusca();
    renderResultados();
    $('#graf-scroll').scrollTop = 0;
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const primeiro = box.querySelector('.graf-res');
      if (primeiro && termoDaBusca().trim()) escolherExercicio(primeiro.dataset.nome);
      else input.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      input.blur();
      fecharBusca();
    }
  });

  // pointerdown sem foco: tocar no × ou num resultado não fecha o teclado antes da hora.
  const semRoubarFoco = (el) => el.addEventListener('pointerdown', (e) => { if (buscaAberta) e.preventDefault(); });
  semRoubarFoco($('#graf-busca-limpar'));
  $('#graf-busca-limpar').addEventListener('click', () => {
    vibrar(5);
    if (buscaAberta) {
      input.value = '';
      atualizarCampoBusca();
      renderResultados();
      input.focus();
    } else {
      voltarAoGeral();
    }
  });
  $('#graf-busca-cancelar').addEventListener('click', () => {
    vibrar(5);
    input.blur();
    fecharBusca();
  });
  box.addEventListener('click', (e) => {
    const b = e.target.closest('.graf-res');
    if (b) escolherExercicio(b.dataset.nome);
  });
  // Rolar a lista recolhe o teclado, como no iOS.
  $('#graf-scroll').addEventListener('touchmove', () => { if (buscaAberta && document.activeElement === input) input.blur(); }, { passive: true });
}

/* ---------- Mapa do ano: um pontinho por dia, na cor do treino ---------- */

let mapaDaDireita = null;   // distância do scroll até a borda direita, para manter a posição

function diasTreinados() {
  const m = new Map();
  cache.forEach((s) => {
    const k = chaveData(s.criado_em);
    const d = m.get(k) || { chave: k, series: [], porTreino: {} };
    d.series.push(s);
    d.porTreino[s.dia_treino] = (d.porTreino[s.dia_treino] || 0) + 1;
    m.set(k, d);
  });
  m.forEach((d) => {
    d.treinos = Object.keys(d.porTreino).sort((a, b) => d.porTreino[b] - d.porTreino[a] || a.localeCompare(b));
    d.dia = d.treinos[0];
    d.volume = volumeDe(d.series);
  });
  return m;
}

// Semanas seguidas com pelo menos um treino, contando a atual (ou a passada, se esta ainda está vazia).
function semanasSeguidas(dias) {
  const semanas = new Set([...dias.keys()].map(semanaDeslDe));
  let s = semanas.has(0) ? 0 : -1, n = 0;
  while (semanas.has(s)) { n++; s--; }
  return n;
}

function criarMapaAno() {
  const dias = diasTreinados();
  const sec = criarSecao('Frequência');
  sec.classList.add('mapa-card');

  const hoje = new Date(); hoje.setHours(12, 0, 0, 0);
  const kHoje = chaveData(hoje);
  const umAno = new Date(hoje); umAno.setFullYear(umAno.getFullYear() - 1);
  const noAno = [...dias.keys()].filter((k) => k > chaveData(umAno)).length;
  const seguidas = semanasSeguidas(dias);

  const resumo = document.createElement('div');
  resumo.className = 'mapa-resumo';
  resumo.innerHTML = `
    <p><strong></strong><span>treinos no último ano</span></p>
    ${seguidas >= 2 ? '<p class="mapa-seq"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22c4 0 7-2.7 7-6.6 0-3.1-2-5.6-3.6-7.1-.4 1.6-1.3 2.8-2.4 3.4.3-3.3-1.2-6.3-3.8-8.7.1 3.3-1.8 5.4-3.3 7.1C4.9 11.3 5 13 5 15.4 5 19.3 8 22 12 22Z"/></svg><strong></strong><span>semanas seguidas</span></p>' : ''}`;
  resumo.querySelector('strong').textContent = noAno;
  if (seguidas >= 2) resumo.querySelector('.mapa-seq strong').textContent = seguidas;
  sec.appendChild(resumo);

  // Colunas = semanas (segunda no alto). Pelo menos um ano, mais se o histórico for maior.
  const segAtual = new Date(hoje); segAtual.setDate(segAtual.getDate() - (segAtual.getDay() + 6) % 7);
  const chaves = [...dias.keys()].sort();
  const nSemanas = Math.min(260, Math.max(53, chaves.length ? 1 - semanaDeslDe(chaves[0]) : 0));
  const inicio = new Date(segAtual); inicio.setDate(inicio.getDate() - (nSemanas - 1) * 7);

  if (!estado.mapaSel || (!dias.has(estado.mapaSel) && estado.mapaSel > kHoje)) estado.mapaSel = chaves[chaves.length - 1] || kHoje;

  const trilho = document.createElement('div');
  trilho.className = 'mapa-trilho';
  const malha = document.createElement('div');
  malha.className = 'mapa-grade';
  malha.setAttribute('role', 'grid');
  malha.setAttribute('aria-label', 'Dias treinados');
  let mesAnt = -1;
  for (let w = 0; w < nSemanas; w++) {
    const col = document.createElement('div');
    col.className = 'mapa-col';
    col.setAttribute('role', 'row');
    const mes = document.createElement('span');
    mes.className = 'mapa-mes';
    col.appendChild(mes);
    // O nome do mês fica na primeira semana que começa nele (na 1ª coluna, só se couber).
    const seg = new Date(inicio); seg.setDate(seg.getDate() + w * 7);
    if (seg.getMonth() !== mesAnt) {
      if (w > 0 || seg.getDate() <= 14) mes.textContent = seg.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
      mesAnt = seg.getMonth();
    }
    for (let i = 0; i < 7; i++) {
      const d = new Date(inicio); d.setDate(d.getDate() + w * 7 + i);
      const k = chaveData(d);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mapa-dia';
      b.setAttribute('role', 'gridcell');
      b.dataset.k = k;
      const t = dias.get(k);
      if (t) b.dataset.dia = t.dia;
      if (k === kHoje) b.classList.add('is-hoje');
      if (k > kHoje) { b.classList.add('is-futuro'); b.disabled = true; b.tabIndex = -1; }
      if (k === estado.mapaSel) b.classList.add('is-sel');
      b.setAttribute('aria-label', `${dataCurta(d)}${t ? `: treino ${t.treinos.join(' e ')}, ${fmtVolume(t.volume)}` : ': sem treino'}`);
      col.appendChild(b);
    }
    malha.appendChild(col);
  }
  trilho.appendChild(malha);
  sec.appendChild(trilho);

  const leg = document.createElement('div');
  leg.className = 'mapa-leg';
  leg.setAttribute('aria-hidden', 'true');
  DIAS.forEach((d) => { leg.insertAdjacentHTML('beforeend', `<span data-dia="${d}"><i></i>${d}</span>`); });
  sec.appendChild(leg);

  const info = document.createElement('div');
  info.className = 'mapa-info';
  sec.appendChild(info);

  const vsAnt = volumeTreinoVsAnterior();
  const exVsAnt = volumeExVsAnterior();
  const mostrar = (k) => {
    const t = dias.get(k);
    info.replaceChildren();
    const head = document.createElement('div');
    head.className = 'mapa-info-head';
    head.innerHTML = '<span class="hist-badge mapa-badge" aria-hidden="true"></span><div class="mapa-info-tit"><strong></strong><span></span></div>';
    head.querySelector('strong').textContent = capitalizar(dataCurta(parseChave(k)));
    if (!t) {
      head.firstChild.classList.add('is-folga');
      head.firstChild.innerHTML = '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg>';
      head.querySelector('.mapa-info-tit span').textContent = k === kHoje ? 'Ainda sem treino hoje' : 'Descanso';
      info.appendChild(head);
      return;
    }
    head.firstChild.dataset.dia = t.dia;
    head.querySelector('.mapa-info-tit span').textContent = t.treinos.map((d) => NOMES_TREINO[d]).join(' + ');
    const vol = document.createElement('span');
    vol.className = 'hist-vol';
    vol.innerHTML = '<b></b>';
    vol.firstChild.textContent = t.volume ? fmtVolume(t.volume) : `${t.series.length} séries`;
    const tag = criarTagVariacao(vsAnt.get(`${t.dia}|${k}`), `do último ${NOMES_TREINO[t.dia]}`);
    if (tag) vol.appendChild(tag);
    head.appendChild(vol);
    info.appendChild(head);

    // Exercícios do dia, na ordem em que foram feitos; tocar abre os gráficos dele.
    const porEx = new Map();
    [...t.series].sort((a, b) => (a.criado_em < b.criado_em ? -1 : 1)).forEach((s) => {
      if (!porEx.has(s.exercicio)) porEx.set(s.exercicio, []);
      porEx.get(s.exercicio).push(s);
    });
    const lista = document.createElement('div');
    lista.className = 'mapa-exs';
    porEx.forEach((ls, nome) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mapa-ex';
      b.innerHTML = '<span class="mapa-ex-nome"></span><b></b><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
      b.firstChild.textContent = nome;
      const v = volumeDe(ls);
      b.children[1].textContent = v ? fmtVolume(v) : `${ls.reduce((n, s) => n + s.repeticoes, 0)} reps`;
      const tg = criarTagVariacao(exVsAnt.get(`${nome}|${k}`));
      if (tg) { tg.classList.add('mapa-ex-tag'); b.children[1].after(tg); }
      b.addEventListener('click', () => escolherExercicio(nome));
      lista.appendChild(b);
    });
    info.appendChild(lista);
  };
  mostrar(estado.mapaSel);

  malha.addEventListener('click', (e) => {
    const b = e.target.closest('.mapa-dia');
    if (!b || b.disabled || b.dataset.k === estado.mapaSel) return;
    vibrar(5);
    malha.querySelector('.mapa-dia.is-sel')?.classList.remove('is-sel');
    b.classList.add('is-sel');
    estado.mapaSel = b.dataset.k;
    mostrar(b.dataset.k);
  });

  const bordas = () => {
    trilho.classList.toggle('tem-antes', trilho.scrollLeft > 4);
    trilho.classList.toggle('tem-depois', trilho.scrollLeft + trilho.clientWidth < trilho.scrollWidth - 4);
  };
  trilho.addEventListener('scroll', () => {
    mapaDaDireita = trilho.scrollWidth - trilho.clientWidth - trilho.scrollLeft;
    bordas();
  }, { passive: true });
  // Abre em hoje (à direita) ou onde estava antes de redesenhar.
  requestAnimationFrame(() => {
    trilho.scrollLeft = trilho.scrollWidth - trilho.clientWidth - (mapaDaDireita || 0);
    bordas();
  });
  return sec;
}

/* Sem exercício escolhido: o mapa do ano, o volume a cada vez que um treino foi feito e os números totais. */
function renderGraficosGeral(frag, series) {
  frag.appendChild(criarMapaAno());

  // Volume a cada vez que um tipo de treino foi feito, com a variação contra a vez anterior.
  const feitos = DIAS.filter((d) => series.some((s) => s.dia_treino === d && s.carga_kg != null));
  if (feitos.length) {
    if (!feitos.includes(estado.grafTreino)) {
      const ult = series.filter((s) => s.carga_kg != null).reduce((a, b) => (b.criado_em > a.criado_em ? b : a));
      estado.grafTreino = ult.dia_treino;
    }
    const t = estado.grafTreino;
    const secT = criarSecao('Volume por treino');
    secT.classList.add('vb-card');
    const chips = criarChips(DIAS.map((d) => [d, d]), t, (d) => { estado.grafTreino = d; }, 'Tipo de treino');
    chips.classList.add('vb-treinos');
    chips.querySelectorAll('button').forEach((b, i) => {
      b.dataset.dia = DIAS[i];
      b.disabled = !feitos.includes(DIAS[i]);
      b.setAttribute('aria-label', `Treino ${DIAS[i]}, ${NOMES_TREINO[DIAS[i]]}`);
    });
    secT.appendChild(chips);
    const nome = document.createElement('p');
    nome.className = 'vb-nome';
    nome.dataset.dia = t;
    nome.innerHTML = '<span class="hist-badge vb-badge" aria-hidden="true"></span><strong></strong>';
    nome.lastChild.textContent = NOMES_TREINO[t];
    secT.appendChild(nome);
    secT.appendChild(criarBarrasDeslizantes(volumesPorData(series.filter((s) => s.dia_treino === t)), pctDe(volumeTreinoVsAnterior(), t), { cor: t }));
    frag.appendChild(secT);
  }

  const total = resumirSeries(series);
  const treinos = new Set(series.map((s) => `${chaveData(s.criado_em)}|${s.dia_treino}`)).size;
  const num = criarSecao('Desde o começo');
  num.appendChild(criarNumeros([
    ['Treinos', treinos],
    ['Séries', total.series],
    ['Repetições', total.reps.toLocaleString('pt-BR')],
    ['Volume total', fmtVolume(total.volume)],
  ]));
  frag.appendChild(num);
}

/* Com um exercício escolhido: a evolução do volume dele a cada dia, todos os números,
   outras métricas e cada sessão com as séries. */
function renderGraficosExercicio(frag, series) {
  const nome = estado.grafEx;
  const sessoes = sessoesPorData(series);
  const historicas = sessoesPorData(cache.filter((s) => s.exercicio === nome));

  // O nome já está no campo de busca (laranja), então não se repete aqui.

  if (!sessoes.length) {
    const sec = criarSecao('Sem registros');
    sec.appendChild(vazioGr('Este exercício ainda não tem séries.'));
    frag.appendChild(sec);
    return;
  }

  // Recorde de volume: maior que todas as vezes anteriores
  const recordes = new Set();
  let melhor = 0;
  historicas.forEach((s) => { if (melhor > 0 && s.volume > melhor) recordes.add(s.chave); melhor = Math.max(melhor, s.volume); });

  const vol = criarSecao('Volume a cada treino');
  vol.classList.add('vb-card');
  const barras = volumesPorData(series);
  vol.appendChild(barras.length
    ? criarBarrasDeslizantes(barras, pctDe(volumeExVsAnterior(), nome), { recordes })
    : vazioGr('Este exercício não tem carga registrada.'));
  frag.appendChild(vol);

  const num = criarSecao('Resumo');
  num.appendChild(criarGradeResumo(sessoes, historicas));
  frag.appendChild(num);

  const outras = criarSecao('Outras métricas');
  outras.appendChild(criarChips(['rm', 'carga', 'reps', 'series'].map((m) => [m, METRICAS[m].rotulo]), estado.grafMetrica, (m) => { estado.grafMetrica = m; }, 'Métrica'));
  const m = METRICAS[estado.grafMetrica];
  const pts = sessoes.filter((s) => s[estado.grafMetrica] > 0).map((s) => ({ chave: s.chave, valor: s[estado.grafMetrica] }));
  outras.appendChild(pts.length ? criarLinha(pts, m.fmt) : vazioGr('Sem carga registrada: veja Reps ou Séries.'));
  frag.appendChild(outras);

  // Cada sessão, da mais recente para a mais antiga
  const media = volumeExVsAnterior();
  const dias = criarSecao('Dias treinados');
  [...sessoes].reverse().forEach((s) => {
    const ex = criarHistEx(capitalizar(dataCurta(parseChave(s.chave))), s.volume ? fmtVolume(s.volume) : `${s.reps} reps`, criarTagVariacao(media.get(`${nome}|${s.chave}`)));
    ex.classList.add('gr-dia-ex');
    s.lista.sort((a, b) => a.numero_serie - b.numero_serie);
    agruparSeries(s.lista).forEach((g) => ex.querySelector('.hist-sets').appendChild(criarChipSerie(g, 'hist-set')));
    dias.appendChild(ex);
  });
  frag.appendChild(dias);
}

function renderGraficos() {
  // Exercício que sumiu (apagado ou outra conta) sai da busca.
  if (estado.grafEx && !cache.some((s) => s.exercicio === estado.grafEx)) estado.grafEx = null;
  const input = $('#graf-busca-input');
  if (document.activeElement !== input && !buscaAberta) input.value = estado.grafEx || '';
  atualizarCampoBusca();
  if (buscaAberta) renderResultados();

  const frag = document.createDocumentFragment();
  if (!cache.length) {
    const vazio = document.createElement('p');
    vazio.className = 'empty';
    vazio.textContent = 'Registre suas séries para ver a evolução aqui.';
    frag.appendChild(vazio);
  } else if (estado.grafEx) {
    renderGraficosExercicio(frag, cache.filter((s) => s.exercicio === estado.grafEx));
  } else {
    renderGraficosGeral(frag, cache);
  }
  $('#graf-conteudo').replaceChildren(frag);
}


/* =====================================================================
   4h. EXERCÍCIOS CADASTRADOS
   Todos os exercícios, separados por treino, com foto, padrão de reps × kg, descanso e
   notas. Tocar abre o editor; o + cria um novo. A busca filtra a cada letra.
   ===================================================================== */

function criarFotoMini(nome, dia, classe = 'cat-foto') {
  const ext = extrasDe(nome);
  const el = document.createElement('span');
  el.className = classe;
  el.setAttribute('aria-hidden', 'true');
  if (ext.foto) {
    const img = document.createElement('img');
    img.src = ext.foto;
    img.alt = '';
    img.decoding = 'async';
    el.appendChild(img);
  } else {
    el.classList.add('is-vazia');
    el.dataset.dia = dia || 'A';
  }
  return el;
}

function criarLinhaCatalogo(nome, dia, marcas) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'cat-ex';
  b.dataset.nome = nome;
  b.appendChild(criarFotoMini(nome, dia));
  const info = document.createElement('span');
  info.className = 'cat-info';
  const titulo = document.createElement('span');
  titulo.className = 'cat-nome';
  if (marcas) titulo.appendChild(nomeMarcado(nome, marcas)); else titulo.textContent = nome;
  info.appendChild(titulo);

  // Padrão, descanso e nota em ícones, sem frase.
  const p = padraoDe(nome);
  const ext = extrasDe(nome);
  const meta = document.createElement('span');
  meta.className = 'cat-meta';
  const item = (svg, txt, rot) => {
    const s = document.createElement('span');
    s.innerHTML = svg;
    s.append(txt);
    if (rot) s.setAttribute('aria-label', rot);
    meta.appendChild(s);
  };
  const IC_PESO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 7v10M3 9.5v5M18 7v10M21 9.5v5M6 12h12"/></svg>';
  const IC_TEMPO = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/></svg>';
  const IC_NOTA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h10l4 4v12H5z"/><path d="M15 4v4h4M8 12h8M8 16h5"/></svg>';
  if (p.reps != null || p.carga != null) {
    const txt = p.carga == null ? `${p.reps ?? REPS_PADRAO} reps` : `${p.reps ?? REPS_PADRAO} × ${fmtKg(p.carga)} kg`;
    item(IC_PESO, txt, `Padrão ${txt}`);
  }
  const seg = ext.descanso ?? DESCANSO_PADRAO;
  item(IC_TEMPO, fmtDescanso(seg), seg ? `Descanso ${fmtDescanso(seg)}` : 'Sem descanso');
  if (ext.nota) item(IC_NOTA, '', 'Tem nota');
  info.appendChild(meta);
  b.appendChild(info);
  b.insertAdjacentHTML('beforeend', '<svg class="cat-seta" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>');
  return b;
}

function renderCatalogo() {
  const box = $('#cat-lista');
  const termo = sem($('#cat-busca-input').value.trim()).replace(/\s+/g, ' ');
  $('#cat-busca-limpar').hidden = !$('#cat-busca-input').value;
  const todos = todosOsExercicios();
  box.replaceChildren();

  if (!todos.length) {
    box.innerHTML = '<p class="empty">Nenhum exercício ainda.<br>Toque em <strong>+</strong> para cadastrar o primeiro.</p>';
    return;
  }

  if (termo) {
    const palavras = termo.split(' ');
    const achados = todos.map((nome) => {
      const n = sem(nome.normalize('NFC'));
      if (!palavras.every((p) => n.includes(p))) return null;
      const marcas = palavras.map((p) => { const i = (` ${n}`).indexOf(` ${p}`); const ini = i >= 0 ? i : n.indexOf(p); return [ini, ini + p.length]; });
      return { nome, marcas, rank: n.startsWith(termo) ? 0 : 1 };
    }).filter(Boolean).sort((a, b) => a.rank - b.rank || a.nome.localeCompare(b.nome, 'pt-BR'));
    if (!achados.length) {
      const p = document.createElement('div');
      p.className = 'graf-res-vazio';
      p.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8.5 8.5l5 5M13.5 8.5l-5 5"/></svg><span></span>';
      p.lastChild.textContent = `Nenhum exercício com “${$('#cat-busca-input').value.trim()}”`;
      box.appendChild(p);
      return;
    }
    const card = document.createElement('div');
    card.className = 'cat-card';
    achados.forEach((a) => card.appendChild(criarLinhaCatalogo(a.nome, treinosDe(a.nome)[0], a.marcas)));
    box.appendChild(card);
    return;
  }

  const grupos = DIAS.map((d) => ({ dia: d, nomes: exerciciosPorDia[d] || [] }));
  const semTreino = todos.filter((n) => !treinosDe(n).length).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  grupos.push({ dia: null, nomes: semTreino });
  grupos.forEach(({ dia, nomes }) => {
    if (!nomes.length) return;
    const sec = document.createElement('section');
    sec.className = 'cat-grupo';
    const head = document.createElement('h2');
    head.className = 'cat-grupo-tit';
    if (dia) {
      head.dataset.dia = dia;
      head.innerHTML = '<span class="hist-badge cat-badge" aria-hidden="true"></span><span></span><b></b>';
      head.children[1].textContent = NOMES_TREINO[dia];
    } else {
      head.innerHTML = '<span class="cat-badge is-sem" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 7v10M3 9.5v5M18 7v10M21 9.5v5M6 12h12"/></svg></span><span>Sem treino</span><b></b>';
    }
    head.lastChild.textContent = nomes.length;
    sec.appendChild(head);
    const card = document.createElement('div');
    card.className = 'cat-card';
    nomes.forEach((n) => card.appendChild(criarLinhaCatalogo(n, dia)));
    sec.appendChild(card);
    box.appendChild(sec);
  });
}

function ligarCatalogo() {
  const input = $('#cat-busca-input');
  input.addEventListener('input', () => { renderCatalogo(); $('#cat-scroll').scrollTop = 0; });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); input.blur(); } });
  $('#cat-busca-limpar').addEventListener('pointerdown', (e) => e.preventDefault());
  $('#cat-busca-limpar').addEventListener('click', () => { vibrar(5); input.value = ''; renderCatalogo(); });
  $('#cat-novo').addEventListener('click', () => { vibrar(8); abrirSheet(); });
  $('#cat-lista').addEventListener('click', (e) => {
    const b = e.target.closest('.cat-ex');
    if (!b) return;
    vibrar(5);
    input.blur();
    abrirEdicao(b.dataset.nome);
  });
  $('#cat-scroll').addEventListener('touchmove', () => { if (document.activeElement === input) input.blur(); }, { passive: true });
}


/* =====================================================================
   4g. LOGIN
   Email e senha pelo Supabase Auth. Cada conta só enxerga as próprias linhas (RLS no
   banco). A sessão fica guardada no aparelho, então o app abre direto e funciona offline.
   ===================================================================== */

let modoLogin = 'entrar';

/* Há uma sessão guardada? Lido na hora, para o app não piscar a tela de login à toa. */
function temSessaoGuardada() {
  try { return Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k)); } catch (e) { return false; }
}

function trocarModoLogin(modo, { animar = true } = {}) {
  modoLogin = modo;
  const criar = modo === 'criar';
  $('#login-titulo').textContent = criar ? 'Criar conta' : (adicionandoConta ? 'Adicionar conta' : 'Entrar');
  $('#login-sub').textContent = criar ? 'Crie sua conta para guardar seus treinos'
    : (adicionandoConta ? 'Entre com outra conta' : 'Que bom te ver! Entre na sua conta');
  $('#login-btn').textContent = criar ? 'Criar conta' : 'Entrar';
  $('#login-troca-txt').textContent = criar ? 'Já tem conta?' : 'Não tem conta?';
  $('#login-troca').textContent = criar ? 'Entrar' : 'Criar conta';
  $('#login-senha').autocomplete = criar ? 'new-password' : 'current-password';
  $('#login-senha').placeholder = criar ? 'Mínimo de 6 caracteres' : 'Sua senha';
  $('#login-campo-conf').hidden = !criar;
  $('#login-conf').value = '';
  avisoLogin(null);
  if (animar && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    [$('#login-cab'), $('#login-campo-conf')].forEach((el) => {
      if (!el.hidden) el.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
    });
  }
}

function avisoLogin(texto, tipo = 'erro') {
  const el = $('#login-aviso');
  el.hidden = !texto;
  el.textContent = texto || '';
  el.classList.toggle('is-ok', tipo === 'ok');
}

function mensagemErroAuth(err) {
  const m = String((err && err.message) || '').toLowerCase();
  if (!navigator.onLine || m.includes('fetch') || m.includes('network')) return 'Sem conexão. Tente de novo quando estiver online.';
  if (m.includes('invalid login')) return 'Email ou senha incorretos.';
  if (m.includes('already registered') || m.includes('already been registered')) return 'Esse email já tem conta. Entre com ele.';
  if (m.includes('not confirmed')) return 'Confirme seu email pelo link que enviamos e depois entre.';
  if (m.includes('password') && (m.includes('6') || m.includes('short') || m.includes('weak'))) return 'A senha precisa de pelo menos 6 caracteres.';
  if (m.includes('email') && (m.includes('invalid') || m.includes('valid'))) return 'Esse email não parece válido.';
  if (m.includes('sending') && m.includes('email')) return 'O Supabase não conseguiu enviar o email de confirmação. Desligue "Confirm email" no Supabase ou tente mais tarde.';
  if (m.includes('signups not allowed') || m.includes('signup is disabled')) return 'Criar conta está desligado no Supabase (Authentication > Sign In / Providers).';
  if (m.includes('rate') || m.includes('too many')) return 'Muitas tentativas. Espere um pouco e tente de novo.';
  return 'Não deu certo. Tente de novo.';
}

async function enviarLogin(e) {
  e.preventDefault();
  const email = $('#login-email').value.trim().toLowerCase();
  const senha = $('#login-senha').value;
  const marcar = (sel) => { $(sel).closest('.login-input').classList.add('is-invalid'); $(sel).focus(); };
  document.querySelectorAll('.login-input.is-invalid').forEach((x) => x.classList.remove('is-invalid'));
  if (!/^\S+@\S+\.\S+$/.test(email)) { avisoLogin('Digite um email válido.'); marcar('#login-email'); return; }
  if (senha.length < 6) { avisoLogin('A senha precisa de pelo menos 6 caracteres.'); marcar('#login-senha'); return; }
  if (modoLogin === 'criar' && $('#login-conf').value !== senha) { avisoLogin('As senhas não são iguais.'); marcar('#login-conf'); return; }

  const btn = $('#login-btn');
  btn.disabled = true;
  btn.textContent = modoLogin === 'criar' ? 'Criando…' : 'Entrando…';
  avisoLogin(null);
  try {
    if (modoLogin === 'criar') {
      const { data, error } = await sb.auth.signUp({
        email, password: senha,
        options: { emailRedirectTo: location.origin + location.pathname },
      });
      if (error) throw error;
      if (!data.session) {
        // Projeto com confirmação de email: a conta só entra depois do link.
        trocarModoLogin('entrar', { animar: false });
        $('#login-email').value = email;
        avisoLogin(`Enviamos um link para ${email}. Abra o link e depois entre aqui.`, 'ok');
        return;
      }
      entrarNoApp(data.session);
    } else {
      const { data, error } = await sb.auth.signInWithPassword({ email, password: senha });
      if (error) throw error;
      entrarNoApp(data.session);
    }
  } catch (err) {
    console.warn('Login falhou', err);
    avisoLogin(mensagemErroAuth(err));
    vibrar(20);
  } finally {
    btn.disabled = false;
    btn.textContent = modoLogin === 'criar' ? 'Criar conta' : 'Entrar';
  }
}

/* Tudo que este aparelho guardou de uma conta sai antes de outra conta entrar. */
const CHAVES_DA_CONTA = ['cache', 'fila', 'exercicios', 'padroes', 'migrados', 'removidos', 'ativo', 'extras', 'descanso', 'progressao', 'alternativas'];

function limparDadosLocais() {
  CHAVES_DA_CONTA.forEach((k) => {
    try { localStorage.removeItem(CHAVES[k]); } catch (e) { /* sem armazenamento */ }
  });
  cache = [];
  fila = [];
  exerciciosPorDia = { A: [], B: [], C: [], D: [] };
  esquecerProgressaoCarregada();
}

/* Ao trocar de conta, os dados da que sai ficam guardados à parte (inclusive o que ainda
   não foi enviado) e voltam quando ela for usada de novo. */
function guardarDadosDaConta(id) {
  const dados = {};
  CHAVES_DA_CONTA.forEach((k) => {
    try { const v = localStorage.getItem(CHAVES[k]); if (v != null) dados[k] = v; } catch (e) { /* sem armazenamento */ }
  });
  store.gravar(CHAVES.dadosDe + id, dados);
}

function restaurarDadosDaConta(id) {
  const dados = store.ler(CHAVES.dadosDe + id, null);
  if (!dados) return false;
  Object.entries(dados).forEach(([k, v]) => {
    try { localStorage.setItem(CHAVES[k], v); } catch (e) { /* sem armazenamento */ }
  });
  try { localStorage.removeItem(CHAVES.dadosDe + id); } catch (e) { /* sem armazenamento */ }
  cache = lerCache();
  fila = store.ler(CHAVES.fila, []);
  exerciciosPorDia = Object.assign({ A: [], B: [], C: [], D: [] }, store.ler(CHAVES.exercicios, {}));
  esquecerProgressaoCarregada();
  return true;
}

function esquecerDadosDaConta(id) {
  try { localStorage.removeItem(CHAVES.dadosDe + id); } catch (e) { /* sem armazenamento */ }
}

/* Contas entradas neste aparelho. A conta em uso tem a sessão no próprio Supabase; as
   outras guardam aqui a sessão delas para trocar sem digitar a senha de novo. */
const lerContas = () => store.ler(CHAVES.contas, []);
const gravarContas = (contas) => store.gravar(CHAVES.contas, contas);

function lembrarConta(user, session) {
  if (!user) return;
  const contas = lerContas();
  const i = contas.findIndex((c) => c.id === user.id);
  const conta = i >= 0 ? contas[i] : { id: user.id };
  conta.email = user.email || conta.email || '';
  if (session && session.refresh_token) conta.sessao = { access_token: session.access_token, refresh_token: session.refresh_token };
  if (i < 0) contas.push(conta);
  gravarContas(contas);
}

function esquecerConta(id) {
  gravarContas(lerContas().filter((c) => c.id !== id));
  esquecerDadosDaConta(id);
}

const outrasContas = () => lerContas().filter((c) => !usuario || c.id !== usuario.id);
const pendentesDe = (id) => {
  if (usuario && usuario.id === id) return fila.length;
  try { return JSON.parse((store.ler(CHAVES.dadosDe + id, {}) || {}).fila || '[]').length; } catch (e) { return 0; }
};

/* Cliente à parte, sem guardar nada: renova a sessão da conta escolhida sem mexer na
   conta em uso. Se a renovação falhar, a conta atual continua como estava. */
let clienteTroca = null;
function clienteAvulso() {
  return window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'fastrep-troca' },
  });
}

/* Cor fixa de cada conta, para reconhecer de relance. */
const CORES_CONTA = ['#F26B1D', '#0E9AA7', '#5B63EE', '#1F9D4A', '#E23B44', '#B44FD1'];
function corDaConta(id) {
  let h = 0;
  for (const ch of String(id || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return CORES_CONTA[h % CORES_CONTA.length];
}
const inicialDe = (email) => (email || '?').charAt(0).toUpperCase();

function bloquearApp(bloquear) {
  document.querySelectorAll('.view').forEach((v) => { ocultar(v, bloquear); });
  ocultar($('#tabbar'), bloquear || !ABAS.has(estado.tela));
  ocultar($('#ao-vivo'), bloquear);
}

let adicionandoConta = false;   // login aberto por cima de uma conta em uso (dá para voltar)
let trocandoConta = false;      // uma troca de conta em andamento
let silenciarLogin = false;     // saindo de uma conta para entrar em outra: o login não abre no meio

function abrirLogin({ adicionar = false, email = '', aviso = '' } = {}) {
  adicionandoConta = adicionar && !!usuario;
  if (!adicionandoConta) usuario = null;
  if (sheetAberto) fecharSheet();
  const tela = $('#tela-login');
  $('#login-fechar').hidden = !adicionandoConta;
  trocarModoLogin('entrar', { animar: false });
  $('#login-email').value = email;
  $('#login-senha').value = '';
  if (aviso) avisoLogin(aviso, 'ok');
  if (!tela.hidden) return;
  tela.hidden = false;
  tela.scrollTop = 0;
  bloquearApp(true);
  document.body.classList.add('sem-conta');
}

function esconderLogin() {
  const tela = $('#tela-login');
  if (tela.hidden) return;
  if (document.activeElement && tela.contains(document.activeElement)) document.activeElement.blur();
  const sair = () => { tela.hidden = true; tela.classList.remove('is-saindo'); };
  tela.classList.add('is-saindo');
  document.body.classList.remove('sem-conta');
  bloquearApp(false);
  mostrar(estado.tela, { animar: false });   // a tela de baixo volta a ter tamanho: redesenha
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) sair();
  else tela.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(1.02)' }], { duration: 220, easing: 'ease-out' }).finished.then(sair).catch(sair);
  $('#login-senha').value = '';
  $('#login-conf').value = '';
}

/* Desistiu de adicionar outra conta: volta para a que estava em uso, sem perder nada. */
function cancelarAdicionarConta() {
  if (!adicionandoConta) return;
  adicionandoConta = false;
  vibrar(5);
  esconderLogin();
}

/* Primeira vez com conta neste aparelho: o que já estava guardado (de antes do login)
   fica com ela e sobe para o servidor. Trocando de conta, os dados da anterior ficam
   guardados à parte e os da nova voltam (ou começa do zero). */
function entrarNoApp(session) {
  if (!session) return;
  const mesmo = usuario && usuario.id === session.user.id;
  usuario = session.user;
  adicionandoConta = false;
  lembrarConta(usuario, null);
  if (mesmo && $('#tela-login').hidden) { renderConta(); return; }
  const anterior = store.ler(CHAVES.usuario, null);
  if (anterior !== usuario.id) {
    if (anterior) { guardarDadosDaConta(anterior); limparDadosLocais(); }
    if (store.ler(CHAVES.dadosDe + usuario.id, null)) { limparDadosLocais(); restaurarDadosDaConta(usuario.id); }
    geracaoConta++;
    revisaoFila++;
    erroSync = false;
    clearTimeout(retryTimer);
  }
  store.gravar(CHAVES.usuario, usuario.id);
  renderConta();
  esconderLogin();
  atualizarTelaComDados();
  sincronizar();
}

function renderConta() {
  const btn = $('#conta-btn');
  if (!usuario) { btn.textContent = ''; return; }
  btn.textContent = inicialDe(usuario.email);
  btn.style.setProperty('--cor-conta', corDaConta(usuario.id));
  btn.setAttribute('aria-label', `Conta ${usuario.email}`);
  if (sheetAberto === $('#sheet-conta')) renderSheetConta();
}

function avatarConta(conta, grande = false) {
  const el = document.createElement('span');
  el.className = 'conta-avatar' + (grande ? ' is-grande' : '');
  el.style.setProperty('--cor-conta', corDaConta(conta.id));
  el.textContent = inicialDe(conta.email);
  el.setAttribute('aria-hidden', 'true');
  return el;
}

function renderSheetConta() {
  if (!usuario) return;
  const topo = $('#conta-atual-avatar');
  topo.replaceWith(Object.assign(avatarConta(usuario, true), { id: 'conta-atual-avatar' }));
  $('#conta-atual-email').textContent = usuario.email;

  const outras = outrasContas();
  const lista = $('#conta-outras');
  lista.replaceChildren(...outras.map((c) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'conta-linha';
    b.dataset.conta = c.id;
    const n = pendentesDe(c.id);
    const av = avatarConta(c);
    if (n) {
      const p = document.createElement('span');
      p.className = 'conta-pend';
      p.textContent = n > 99 ? '99+' : String(n);
      av.append(p);
    }
    const txt = document.createElement('span');
    txt.className = 'conta-linha-txt';
    txt.textContent = c.email;
    const seta = document.createElement('span');
    seta.className = 'conta-linha-fim';
    seta.setAttribute('aria-hidden', 'true');
    seta.innerHTML = '<svg viewBox="0 0 24 24"><path d="M7 7h11l-3-3M17 17H6l3 3"/></svg>';
    b.append(av, txt, seta);
    b.setAttribute('aria-label', `Trocar para ${c.email}${n ? `, ${n} ${n === 1 ? 'registro' : 'registros'} a enviar` : ''}`);
    return b;
  }));
  $('#conta-trocar').hidden = !outras.length;
  $('#conta-sair-todas').hidden = !outras.length;
  avisoConta(null);
  renderAvisosConta();
}

function avisoConta(texto) {
  const el = $('#conta-aviso');
  el.hidden = !texto;
  el.textContent = texto || '';
}

function abrirSheetConta() {
  if (!usuario) return;
  vibrar(5);
  renderSheetConta();
  mostrarSheet($('#sheet-conta'));
  // Guarda já a sessão em uso: é ela que permite voltar para esta conta depois.
  sb.auth.getSession().then(({ data }) => { if (data.session && usuario && data.session.user.id === usuario.id) lembrarConta(usuario, data.session); }).catch(() => {});
}

async function trocarConta(id) {
  const alvo = lerContas().find((c) => c.id === id);
  if (!alvo || trocandoConta) return;
  if (!alvo.sessao) { abrirLogin({ adicionar: !!usuario, email: alvo.email, aviso: `Entre de novo em ${alvo.email}` }); return; }
  if (!navigator.onLine) { avisoConta('Sem conexão. Conecte-se para trocar de conta.'); vibrar(20); return; }

  const linha = document.querySelector(`.conta-linha[data-conta="${id}"]`);
  if (linha) linha.classList.add('is-carregando');
  avisoConta(null);
  trocandoConta = true;
  try {
    if (usuario) {
      const { data } = await sb.auth.getSession();
      if (data.session) lembrarConta(usuario, data.session);
    }
    clienteTroca = clienteTroca || clienteAvulso();
    const { data, error } = await clienteTroca.auth.refreshSession({ refresh_token: alvo.sessao.refresh_token });
    if (error || !data.session) throw error || new Error('sem sessão');
    const nova = await sb.auth.setSession({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
    if (nova.error || !nova.data.session) throw nova.error || new Error('sem sessão');
    vibrar(12);
    if (sheetAberto) fecharSheet();
    entrarNoApp(nova.data.session);
  } catch (err) {
    console.warn('Troca de conta falhou', err);
    const rede = !navigator.onLine || /fetch|network/i.test(String((err && err.message) || ''));
    if (rede) {
      avisoConta('Sem conexão. Conecte-se para trocar de conta.');
      vibrar(20);
    } else {
      // A sessão guardada venceu ou foi encerrada: pede a senha só desta conta.
      const contas = lerContas();
      const c = contas.find((x) => x.id === id);
      if (c) { delete c.sessao; gravarContas(contas); }
      abrirLogin({ adicionar: !!usuario, email: alvo.email, aviso: `Entre de novo em ${alvo.email}` });
    }
  } finally {
    trocandoConta = false;
    if (linha) linha.classList.remove('is-carregando');
  }
}

function abrirAdicionarConta() {
  vibrar(5);
  // A sessão atual fica guardada antes: entrar com outra conta substitui a do Supabase.
  sb.auth.getSession().then(({ data }) => { if (data.session && usuario) lembrarConta(usuario, data.session); }).catch(() => {});
  abrirLogin({ adicionar: true });
}

function textoPendentes(n) {
  return `${n} ${n === 1 ? 'registro ainda não foi enviado' : 'registros ainda não foram enviados'} e ${n === 1 ? 'vai se perder' : 'vão se perder'} neste aparelho.`;
}

/* Encerra a sessão de uma conta guardada (não a em uso) no servidor, sem esperar muito. */
function encerrarSessaoGuardada(conta) {
  if (!conta.sessao || !navigator.onLine) return Promise.resolve();
  const c = clienteAvulso();
  const tarefa = c.auth.setSession(conta.sessao).then(({ data }) => (data.session ? c.auth.signOut({ scope: 'local' }) : null));
  return Promise.race([tarefa.catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
}

async function sairDaConta() {
  if (!usuario) return;
  const n = fila.length;
  if (!confirm(n ? `Sair da conta ${usuario.email}?\n${textoPendentes(n)}` : `Sair da conta ${usuario.email}?`)) return;
  const saindo = usuario;
  const proxima = outrasContas().find((c) => c.sessao);
  silenciarLogin = !!proxima;
  try { await sb.auth.signOut({ scope: 'local' }); } catch (e) { /* sem conexão: sai só daqui */ }
  esquecerConta(saindo.id);
  limparDadosLocais();
  store.gravar(CHAVES.usuario, null);
  usuario = null;
  renderConta();
  atualizarTelaComDados();
  // Havendo outra conta neste aparelho, segue nela; senão, volta para o login.
  if (proxima) {
    await trocarConta(proxima.id);
    silenciarLogin = false;
    if (!usuario && $('#tela-login').hidden) abrirLogin({ email: proxima.email });
  } else {
    abrirLogin();
  }
}

async function sairDeTodas() {
  if (!usuario) return;
  const contas = lerContas();
  const n = contas.reduce((t, c) => t + pendentesDe(c.id), 0);
  if (!confirm(n ? `Sair de todas as contas?\n${textoPendentes(n)}` : 'Sair de todas as contas deste aparelho?')) return;
  silenciarLogin = true;
  await Promise.all(outrasContas().map(encerrarSessaoGuardada));
  try { await sb.auth.signOut({ scope: 'local' }); } catch (e) { /* sem conexão: sai só daqui */ }
  contas.forEach((c) => esquecerDadosDaConta(c.id));
  gravarContas([]);
  limparDadosLocais();
  store.gravar(CHAVES.usuario, null);
  usuario = null;
  silenciarLogin = false;
  renderConta();
  atualizarTelaComDados();
  abrirLogin();
}

function ligarLogin() {
  $('#login-form').addEventListener('submit', enviarLogin);
  $('#login-troca').addEventListener('click', () => { vibrar(5); trocarModoLogin(modoLogin === 'entrar' ? 'criar' : 'entrar'); });
  $('#login-email').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#login-senha').focus(); } });
  $('#login-olho').addEventListener('click', () => {
    const senha = $('#login-senha');
    const ver = senha.type === 'password';
    // Trocar o tipo não tira o foco nem o teclado: o cursor continua no fim.
    senha.type = ver ? 'text' : 'password';
    $('#login-conf').type = senha.type;
    $('#login-olho').setAttribute('aria-pressed', String(ver));
    $('#login-olho').setAttribute('aria-label', ver ? 'Esconder senha' : 'Mostrar senha');
  });
  document.querySelectorAll('.login-input input').forEach((i) => i.addEventListener('input', () => {
    i.closest('.login-input').classList.remove('is-invalid');
  }));
  $('#login-fechar').addEventListener('click', cancelarAdicionarConta);

  $('#conta-btn').addEventListener('click', abrirSheetConta);
  $('#conta-fechar').addEventListener('click', fecharSheet);
  $('#conta-outras').addEventListener('click', (e) => {
    const b = e.target.closest('.conta-linha');
    if (b) trocarConta(b.dataset.conta);
  });
  $('#conta-adicionar').addEventListener('click', abrirAdicionarConta);
  $('#conta-sair').addEventListener('click', sairDaConta);
  $('#conta-sair-todas').addEventListener('click', sairDeTodas);
  ligarArrasteSheet($('#conta-grab'), $('#sheet-conta'));

  // O Supabase avisa quando a sessão começa (inclusive ao abrir o link de confirmação)
  // e quando acaba. As chamadas ao banco saem do callback para não travar a sessão.
  sb.auth.onAuthStateChange((evento, session) => {
    setTimeout(() => {
      if (session && (evento === 'INITIAL_SESSION' || evento === 'SIGNED_IN')) entrarNoApp(session);
      else if (evento === 'TOKEN_REFRESHED' && session) usuario = session.user;
      else if (silenciarLogin) return;
      else if (evento === 'SIGNED_OUT' || (evento === 'INITIAL_SESSION' && !session)) abrirLogin();
    }, 0);
  });
}


/* =====================================================================
   5. NAVEGAÇÃO, EVENTOS GLOBAIS E SERVICE WORKER
   ===================================================================== */

const PROFUNDIDADE = { inicio: 0, plano: 1, historico: 1, graficos: 1, exercicios: 1, treino: 1, exercicio: 2 };
const ABAS = new Set(['inicio', 'plano', 'historico', 'graficos', 'exercicios']);
const rolagens = {};   // posição de cada tela, para voltar ao mesmo ponto da lista

function listaRolavel(view) { return view.querySelector('.scroll-list, .hist-scroll'); }

function mostrar(tela, { animar = true } = {}) {
  const views = [...document.querySelectorAll('.view')];
  const saindo = views.find((v) => v.dataset.view === estado.tela);
  const entrando = views.find((v) => v.dataset.view === tela);
  const voltando = PROFUNDIDADE[tela] < PROFUNDIDADE[estado.tela];
  const entreAbas = ABAS.has(tela) && ABAS.has(estado.tela);   // trocar de aba não desliza a tela

  const listaSaindo = listaRolavel(saindo);
  rolagens[estado.tela] = { view: saindo.scrollTop, lista: listaSaindo ? listaSaindo.scrollTop : 0 };

  // Uma troca no meio de outra continua da posição em que as telas estão agora.
  const posicoes = new Map();
  views.forEach((v) => {
    const animacoes = v.getAnimations();
    if (animacoes.length) {
      const cs = getComputedStyle(v);
      posicoes.set(v, { transform: cs.transform, opacity: cs.opacity });
    }
    animacoes.forEach((a) => a.cancel());
    v.classList.remove('is-leaving', 'is-topo');
    ocultar(v, false);
    v.hidden = v !== entrando && v !== saindo;
  });

  if (tela !== 'graficos' && buscaAberta) { $('#graf-busca-input').blur(); fecharBusca(); }
  estado.tela = tela;
  document.body.dataset.tela = tela;
  entrando.hidden = false;
  if (tela === 'inicio') renderInicio();
  if (tela === 'treino') renderTreino();
  if (tela === 'exercicio') { renderExercicio(); posicionarRoletas(); }
  if (tela === 'historico') renderHistorico();
  if (tela === 'graficos') renderGraficos();
  if (tela === 'exercicios') renderCatalogo();
  if (tela === 'plano') renderPlano();
  atualizarSync();
  atualizarAoVivo();
  renderDescanso();

  const tabbar = $('#tabbar');
  tabbar.classList.toggle('is-off', !ABAS.has(tela));
  ocultar(tabbar, !ABAS.has(tela));
  tabbar.querySelectorAll('.tab').forEach((b) => {
    if (b.dataset.aba === tela) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });

  const lista = listaRolavel(entrando);
  const salvo = voltando ? rolagens[tela] : null;
  entrando.scrollTop = salvo ? salvo.view : 0;
  if (lista) lista.scrollTop = salvo ? salvo.lista : 0;

  if (saindo === entrando) return;
  if (animar && !entreAbas) animarTroca(saindo, entrando, voltando, posicoes);
  else saindo.hidden = true;
}

/* Como no iOS: avançar entra pela direita e voltar sai por onde entrou. A tela nova já
   responde ao toque durante a animação. */
function animarTroca(saindo, entrando, voltando, posicoes) {
  const opcoes = { duration: 300, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };
  const atras = { transform: 'translateX(-25%)', opacity: 0.5 };
  const fora = { transform: 'translateX(100%)', opacity: 1 };
  const parado = { transform: 'none', opacity: 1 };

  saindo.classList.add('is-leaving');
  saindo.classList.toggle('is-topo', voltando);
  ocultar(saindo, true);

  const reduzido = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduzido) {
    opcoes.duration = 180;
    opcoes.easing = 'ease';
    entrando.animate([{ opacity: 0 }, { opacity: 1 }], opcoes);
  } else {
    entrando.animate([posicoes.get(entrando) || (voltando ? atras : fora), parado], opcoes);
  }
  const fim = reduzido ? { opacity: 0 } : (voltando ? fora : atras);
  const inicio = reduzido ? { opacity: 1 } : (posicoes.get(saindo) || parado);
  saindo.animate([inicio, fim], opcoes).finished.then(() => {
    saindo.hidden = true;
    saindo.classList.remove('is-leaving', 'is-topo');
    ocultar(saindo, false);
  }).catch(() => { /* interrompida por outra troca de tela */ });
}

function irPara(tela) {
  history.pushState({ tela, dia: estado.dia, exercicio: estado.exercicio }, '');
  mostrar(tela);
}

window.addEventListener('popstate', (e) => {
  const s = e.state || { tela: 'inicio' };
  if (sheetAberto) fecharSheet();
  if (s.dia) estado.dia = s.dia;
  if (s.exercicio) estado.exercicio = s.exercicio;
  // Telas que dependem de um dia/exercício caem para o início se faltar contexto
  // Se o próprio navegador já animou o gesto de voltar, não anima de novo.
  const animar = !e.hasUAVisualTransition;
  if ((s.tela === 'treino' && !estado.dia) || (s.tela === 'exercicio' && !estado.exercicio)) {
    mostrar('inicio', { animar });
  } else {
    mostrar(s.tela, { animar });
  }
});

function voltar() {
  if (history.state && history.state.tela !== 'inicio') history.back();
  else mostrar('inicio');
}

let diaVisto = null;
function vigiarVirada() {
  diaVisto = hojeChave();
  if (timerVirada || !appNaTela()) return;
  timerVirada = setInterval(() => {
    if (hojeChave() === diaVisto) return;
    diaVisto = hojeChave();
    if (estado.tela === 'inicio') renderInicio();
  }, 60000);
}

function iniciar() {
  // Sem um listener de toque, o Safari do iPhone não aplica :active e os botões não reagem à pressão.
  document.addEventListener('touchstart', () => {}, { passive: true });

  // Navegação
  document.querySelectorAll('.dia-btn').forEach((b) => b.addEventListener('click', () => escolherDia(b.dataset.dia)));
  document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', voltar));
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.aba === estado.tela) return;
    vibrar(5);
    if (b.dataset.aba === 'inicio') voltar();
    else if (estado.tela === 'inicio') irPara(b.dataset.aba);
    else {
      // Entre abas internas, troca a entrada atual: voltar sempre leva ao início.
      history.replaceState({ tela: b.dataset.aba }, '');
      mostrar(b.dataset.aba);
    }
  }));

  // Novo exercício
  $('#btn-novo-ex').addEventListener('click', abrirSheet);
  $('#btn-treino').addEventListener('click', () => {
    const a = treinoAtivo();
    if (a && a.dia === estado.dia) finalizarTreino();
    else comecarTreino(estado.dia);
  });
  $('#ao-vivo').addEventListener('click', abrirTreinoAtivo);
  $('#sheet-cancelar').addEventListener('click', fecharSheet);
  $('#sheet-backdrop').addEventListener('click', fecharSheet);
  $('#sheet-remover').addEventListener('click', () => removerExercicioDoDia(estado.editando));
  $('#sheet-novo').addEventListener('submit', (e) => {
    e.preventDefault();
    salvarDoEditor();
  });
  ligarEditorExercicio();
  $('#novo-nome').addEventListener('input', () => {
    limparErroNome();
    $('#sheet-salvar').disabled = !normalizarNome($('#novo-nome').value);
  });
  ligarArrasteSheet();
  ligarBuscaGraficos();
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheetAberto) fecharSheet(); });
  if (window.visualViewport) {
    visualViewport.addEventListener('resize', ajustarSheetAoTeclado);
    visualViewport.addEventListener('scroll', ajustarSheetAoTeclado);
  }

  ligarControlesExercicio();
  ligarHistorico();
  ligarDescanso();
  ligarResumo();
  ligarCatalogo();
  ligarPlano();
  ligarAvisos();
  $('#ex-foto').addEventListener('click', () => { vibrar(5); abrirFotoZoom($('#ex-foto'), extrasDe(estado.exercicio).foto); });
  $('#foto-zoom').addEventListener('click', fecharFotoZoom);

  // Conexão
  window.addEventListener('online', sincronizar);
  window.addEventListener('offline', atualizarSync);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      sincronizar();
      if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistration().then((r) => r && r.update()).catch(() => {});
      estado.grafSemana = 0;                          // ao voltar ao app, o gráfico mostra a semana atual
      if (estado.tela === 'inicio') renderInicio(); // a data pode ter mudado
    }
  });
  // Com o app aberto na virada do dia (e de domingo para segunda), a tela inicial se atualiza sozinha.
  vigiarVirada();

  history.replaceState({ tela: 'inicio' }, '');
  mostrar('inicio');
  // Sem sessão guardada, o login já abre por cima; com sessão, o app abre direto
  // e a sincronização começa quando o Supabase confirmar a conta.
  if (!temSessaoGuardada()) abrirLogin();
  ligarLogin();

  if ('serviceWorker' in navigator) {
    // Versão nova assumiu o controle: recarrega para usar o código novo (não na primeira instalação).
    if (navigator.serviceWorker.controller) {
      let recarregando = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (recarregando) return;
        recarregando = true;
        location.reload();
      });
    }
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW não registrado', e));
    });
  }
}

// O plano.js carrega depois deste arquivo: o app começa quando os dois já estão prontos.
document.addEventListener('DOMContentLoaded', iniciar);
