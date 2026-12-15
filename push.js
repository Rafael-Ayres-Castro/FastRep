/* =====================================================================
   AVISO DE FIM DO DESCANSO (Web Push)
   Ao começar o descanso o app grava no Supabase "avisar às HH:MM:SS" (push_agendados).
   O servidor manda a notificação na hora certa, mesmo com o app fechado. Pausar, ajustar
   ou pular o descanso atualiza ou cancela. No iPhone exige iOS 16.4+, o app instalado na
   tela de início e a permissão.
   ===================================================================== */

const VAPID_PUBLICA = 'BLiLBoOJh85gu_s4plc9-9qczrJlhFrUZgUw1HcTq5VQ9JWFlHWlO0_JZ2_3-0xBTHf0hMrB_kLxt-uvR4S4fTE';
const CHAVE_PUSH = 'fastrep.push';       // { ligado, conta, endpoint } deste aparelho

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

/* ---------- Tela: Conta → Aviso do descanso ---------- */

function renderAvisosConta() {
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

function ligarAvisos() {
  $('#push-switch').addEventListener('change', alternarPush);
}
