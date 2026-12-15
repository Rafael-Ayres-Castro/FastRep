/* =====================================================================
   AVISOS E ATALHO
   1. Aviso de fim do descanso (Web Push): ao começar o descanso o app grava no Supabase
      "avisar às HH:MM:SS" (push_agendados). O servidor manda a notificação na hora certa,
      mesmo com o app fechado. Pausar, ajustar ou pular o descanso atualiza ou cancela.
      No iPhone exige iOS 16.4+, o app instalado na tela de início e a permissão.
   2. Atalho "Registrar série" (app Atalhos do iPhone): um código pessoal gerado aqui fica
      dentro do atalho, que chama a Edge Function registrar-serie. Para ela saber o treino
      em andamento, o app publica o contexto (exercícios, metas, exercício atual) em
      treino_contexto sempre que o treino muda.
   ===================================================================== */

const VAPID_PUBLICA = 'BLiLBoOJh85gu_s4plc9-9qczrJlhFrUZgUw1HcTq5VQ9JWFlHWlO0_JZ2_3-0xBTHf0hMrB_kLxt-uvR4S4fTE';
const URL_ATALHO = `${SUPABASE_URL}/functions/v1/registrar-serie`;
const GUIA_ATALHO = 'https://github.com/Rafael-Ayres-Castro/FastRep#atalho-registrar-s%C3%A9rie-iphone';
const CHAVE_PUSH = 'fastrep.push';       // { ligado, conta, endpoint } deste aparelho
const CHAVE_ATALHO = 'fastrep.atalho';   // contas com atalho criado neste aparelho

const lerJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (_) { return d; } };
const gravarJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* cheio */ } };

/* ---------- Aviso do descanso ---------- */

const pushSuportado = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
// iPhone com o app aberto no Safari (não instalado): o push só existe no app da tela de início.
const ehIos = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const instalado = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function pushLigado() {
  const p = lerJson(CHAVE_PUSH, null);
  return !!(p && p.ligado && usuario && p.conta === usuario.id && pushSuportado() && Notification.permission === 'granted');
}

function chaveVapid() {
  const s = VAPID_PUBLICA.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function inscricaoPush({ criar }) {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub && criar) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveVapid() });
  return sub;
}

async function registrarInscricao(sub) {
  const j = sub.toJSON();
  const { error } = await sb.rpc('fastrep_registrar_push', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
  if (error) throw error;
  gravarJson(CHAVE_PUSH, { ligado: true, conta: usuario.id, endpoint: j.endpoint });
}

/** Precisa vir de um toque (o iOS só pede a permissão assim). */
async function ligarPush() {
  if (!pushSuportado()) throw new Error(ehIos() && !instalado() ? 'instalar' : 'sem-suporte');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('negado');
  await registrarInscricao(await inscricaoPush({ criar: true }));
  const d = descansoAtivo();
  if (d && !d.pausa) agendarAvisoDescanso(d);
}

async function desligarPush() {
  const p = lerJson(CHAVE_PUSH, null);
  gravarJson(CHAVE_PUSH, { ...(p || {}), ligado: false });
  const d = descansoAtivo();
  if (d) cancelarAvisoDescanso(d);
  try {
    const sub = await inscricaoPush({ criar: false });
    if (sub) {
      await sb.from('push_inscricoes').delete().eq('endpoint', sub.endpoint);
      await sub.unsubscribe();
    }
  } catch (e) { console.warn('Push: não deu para desligar no servidor', e); }
}

/* Ao entrar (ou trocar de conta), a inscrição deste aparelho passa a ser da conta atual. */
let pushConferido = null;
async function conferirPush() {
  if (!usuario || !pushSuportado() || pushConferido === usuario.id || !navigator.onLine) return;
  const p = lerJson(CHAVE_PUSH, null);
  if (!p || !p.ligado || Notification.permission !== 'granted') return;
  pushConferido = usuario.id;
  try {
    const sub = await inscricaoPush({ criar: true });
    if (sub) await registrarInscricao(sub);
  } catch (e) { pushConferido = null; console.warn('Push: inscrição não confirmada', e); }
}

function textoAvisoDescanso(d) {
  const feitas = seriesHoje(d.dia, d.exercicio).filter((s) => (s.tipo || 'trabalho') === 'trabalho').length;
  const meta = valoresIniciaisPlano(d.exercicio, d.dia);
  const pe = peDoExercicio(d.exercicio, d.dia);
  if (pe && feitas >= pe.series) return `${d.exercicio}: séries do plano completas`;
  const serie = `Série ${feitas + 1}${pe ? ` de ${pe.series}` : ''} · ${d.exercicio}`;
  return meta ? `${serie} · ${fmtSerie(meta.reps, meta.carga)}` : serie;
}

/* Sem fila: um aviso que não chegou ao servidor a tempo não tem mais utilidade. */
function agendarAvisoDescanso(d) {
  if (!d || !d.id || d.pausa || !pushLigado() || !navigator.onLine) return;
  sb.from('push_agendados').upsert({
    id: d.id, enviar_em: new Date(d.fim).toISOString(), titulo: 'Descanso acabou', corpo: textoAvisoDescanso(d),
    url: './', enviado_em: null, entregue_em: null,
  }, { onConflict: 'id' }).then(({ error }) => { if (error) console.warn('Push: aviso não agendado', error); });
}

function cancelarAvisoDescanso(d) {
  if (!d || !d.id || !usuario || !navigator.onLine) return;
  if (!pushLigado() && !lerJson(CHAVE_PUSH, null)) return;
  sb.from('push_agendados').delete().eq('id', d.id).then(({ error }) => { if (error) console.warn('Push: aviso não cancelado', error); });
}

/* ---------- Contexto do treino para o atalho ---------- */

const atalhoNesteAparelho = () => !!(usuario && lerJson(CHAVE_ATALHO, []).includes(usuario.id));
let contextoAtual = null;
let timerContexto = null;

function montarContextoTreino() {
  const a = treinoAtivo();
  if (!a) return { ativo: false };
  const sessao = a.sessao_id ? linhaDe('sessoes', a.sessao_id) : null;
  const p = planoQueGuia();
  const doPlano = p && sessao ? itensDoTreino(p, a.dia).map((it) => it.pe) : [];
  const exercicios = doPlano.map((pe) => {
    const alvo = alvoDe(pe, sessao.id);
    return { nome: pe.nome, pe_id: pe.id, plano_id: pe.plano_id, series: pe.series, reps: alvo.reps, carga: alvo.carga, descanso: pe.descanso_seg };
  });
  const noPlano = new Set(exercicios.map((e) => e.nome.toLowerCase()));
  (exerciciosPorDia[a.dia] || []).filter((n) => !noPlano.has(n.toLowerCase())).forEach((nome) => {
    const ult = ultimaSerieDe(nome);
    const padrao = padraoDe(nome);
    exercicios.push({
      nome, series: null, reps: [padrao.reps ?? (ult ? ult.repeticoes : REPS_PADRAO)],
      carga: padrao.carga ?? (ult ? ult.carga_kg : null), descanso: descansoDe(nome),
    });
  });
  const noExercicio = estado.tela === 'exercicio' && estado.dia === a.dia && estado.exercicio;
  const atual = noExercicio || (contextoAtual && contextoAtual.inicio === a.inicio ? contextoAtual.atual : null) || (exercicios[0] || {}).nome || null;
  let sessaoLinha = null;
  if (sessao) { const { user_id: _u, ...resto } = sessao; sessaoLinha = resto; }
  return { ativo: true, inicio: a.inicio, dia: a.dia, atual, sessao: sessaoLinha, exercicios };
}

/** Chamado quando o treino muda (começar, abrir exercício, registrar, finalizar). */
function publicarContextoTreino() {
  if (!atalhoNesteAparelho()) return;
  clearTimeout(timerContexto);
  timerContexto = setTimeout(async () => {
    if (!usuario || !navigator.onLine) return;
    const dados = montarContextoTreino();
    if (contextoAtual && JSON.stringify(contextoAtual) === JSON.stringify(dados)) return;
    const { error } = await sb.from('treino_contexto').upsert({ user_id: usuario.id, dados, atualizado_em: new Date().toISOString() }, { onConflict: 'user_id' });
    if (error) console.warn('Atalho: contexto do treino não enviado', error);
    else contextoAtual = dados;
  }, 350);
}

/* ---------- Código do atalho ---------- */

async function sha256Hex(txt) {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt)));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

function novoCodigoAtalho() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return 'fr_' + btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function criarCodigoAtalho() {
  const codigo = novoCodigoAtalho();
  const { error } = await sb.from('atalho_tokens').upsert({ user_id: usuario.id, token_hash: await sha256Hex(codigo), criado_em: new Date().toISOString(), usado_em: null }, { onConflict: 'user_id' });
  if (error) throw error;
  const contas = lerJson(CHAVE_ATALHO, []);
  if (!contas.includes(usuario.id)) gravarJson(CHAVE_ATALHO, [...contas, usuario.id]);
  contextoAtual = null;
  publicarContextoTreino();
  return codigo;
}

/* ---------- Tela: Conta → Avisos e atalho ---------- */

let codigoMostrado = null;   // só aparece uma vez, logo depois de criado
const esquecerCodigoAtalho = () => { codigoMostrado = null; };

async function renderAvisosConta() {
  const sw = $('#push-switch');
  const sub = $('#push-sub');
  sw.checked = pushLigado();
  if (!pushSuportado()) {
    sw.disabled = true;
    sub.hidden = false;
    sub.textContent = ehIos() && !instalado() ? 'Instale na tela de início para receber' : 'Este navegador não recebe avisos';
  } else if (Notification.permission === 'denied') {
    sw.disabled = true;
    sub.hidden = false;
    sub.textContent = 'Permita notificações nos Ajustes';
  } else {
    sw.disabled = false;
    sub.hidden = true;
  }

  const painel = $('#atalho-painel');
  painel.hidden = !codigoMostrado;
  if (codigoMostrado) $('#atalho-codigo').textContent = codigoMostrado;
  $('#atalho-sub').textContent = atalhoNesteAparelho() ? 'Ligado' : '';
  if (!usuario || !navigator.onLine) return;
  const { data } = await sb.from('atalho_tokens').select('usado_em').eq('user_id', usuario.id).maybeSingle();
  // Já existe: tocar gera um código novo (o anterior para de funcionar).
  $('#atalho-ic').innerHTML = data
    ? '<svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 4v5h-5"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>';
  $('#atalho-gerar').setAttribute('aria-label', data ? 'Atalho do iPhone: gerar código novo' : 'Atalho do iPhone: criar código');
  if (data) {
    const contas = lerJson(CHAVE_ATALHO, []);
    if (!contas.includes(usuario.id)) { gravarJson(CHAVE_ATALHO, [...contas, usuario.id]); publicarContextoTreino(); }
    $('#atalho-sub').textContent = 'Ligado';
  } else {
    $('#atalho-sub').textContent = '';
  }
}

async function alternarPush() {
  const sw = $('#push-switch');
  vibrar(8);
  sw.disabled = true;
  try {
    if (sw.checked) await ligarPush(); else await desligarPush();
    avisoConta(null);
  } catch (e) {
    sw.checked = false;
    const motivo = String(e && e.message);
    avisoConta(motivo === 'negado' ? 'Notificações bloqueadas. Permita nos Ajustes do iPhone.'
      : motivo === 'instalar' ? 'No iPhone, instale o app na tela de início (Compartilhar → Adicionar à Tela de Início).'
      : 'Não deu para ligar os avisos agora. Tente de novo.');
    vibrar(20);
  }
  renderAvisosConta();
}

async function gerarCodigoAtalho() {
  const btn = $('#atalho-gerar');
  if (!navigator.onLine) { avisoConta('Sem conexão. Conecte-se para criar o código.'); return; }
  vibrar(8);
  btn.classList.add('is-carregando');
  try {
    codigoMostrado = await criarCodigoAtalho();
    avisoConta(null);
  } catch (e) {
    console.warn(e);
    avisoConta('Não deu para criar o código agora. Tente de novo.');
  }
  btn.classList.remove('is-carregando');
  await renderAvisosConta();
  if (codigoMostrado) $('#atalho-painel').scrollIntoView({ block: 'nearest', behavior: MOVE_REDUZIDO() ? 'auto' : 'smooth' });
}

async function copiarTexto(txt, botao) {
  try { await navigator.clipboard.writeText(txt); } catch (_) {
    const t = Object.assign(document.createElement('textarea'), { value: txt });
    document.body.append(t); t.select(); document.execCommand('copy'); t.remove();
  }
  vibrar(10);
  botao.classList.add('is-copiado');
  setTimeout(() => botao.classList.remove('is-copiado'), 1400);
}

function ligarAvisos() {
  $('#push-switch').addEventListener('change', alternarPush);
  $('#atalho-gerar').addEventListener('click', gerarCodigoAtalho);
  $('#atalho-copiar').addEventListener('click', (e) => copiarTexto(codigoMostrado || '', e.currentTarget));
  $('#atalho-copiar-url').addEventListener('click', (e) => copiarTexto(URL_ATALHO, e.currentTarget));
  $('#atalho-guia').href = GUIA_ATALHO;
}
