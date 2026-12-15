// FastRep: atalho "Registrar série" do iPhone (app Atalhos), sem abrir o app.
//
//   GET  …/registrar-serie            → sugestão: exercício atual, nº da série, reps e carga
//   POST …/registrar-serie {reps, carga} → registra a série, agenda o aviso do descanso e
//                                       devolve a mensagem com a próxima meta
//
// Autenticação: o código pessoal gerado no app (cabeçalho x-fastrep-token ou ?t=). Só o hash
// fica no banco. O treino em andamento vem de treino_contexto, que o app atualiza ao começar
// o treino, abrir um exercício ou registrar uma série: lista de exercícios, metas e o atual.
// As recomendações continuam saindo do app (motor de progressão), na próxima sincronização.

import { rest, UUID } from './servidor.js';

const LIMITE_TREINO_MS = 5 * 60 * 60 * 1000;   // igual ao app: treino com mais de 5 h já acabou

// deno-lint-ignore no-explicit-any
type Obj = any;

const kg = (n: number | null) => (n == null ? '' : `${String(Math.round(n * 1000) / 1000).replace('.', ',')} kg`);
const fmtSerie = (reps: number, carga: number | null) => (carga == null ? `${reps} reps` : `${reps} × ${kg(carga)}`);
const fmtTempo = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const trabalho = (s: Obj) => (s.tipo || 'trabalho') === 'trabalho';
const mesmoNome = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function lerNumero(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const n = parseFloat(v.replace(',', '.').replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** Mesmo id do app para (sessão, exercício do plano): nada se duplica. */
function idPar(a: string, b: string) {
  const x = a.replace(/-/g, ''), y = b.replace(/-/g, '');
  let h = '';
  for (let i = 0; i < 32; i++) h += (parseInt(x[i], 16) ^ parseInt(y[(i + 11) % 32], 16)).toString(16);
  h = `${h.slice(0, 12)}4${h.slice(13, 16)}${(8 | (parseInt(h[16], 16) & 3)).toString(16)}${h.slice(17)}`;
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

async function sha256(txt: string) {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt)));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

function resposta(corpo: Obj, status = 200) {
  return new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

/** Erro que o atalho mostra: vem no lugar da pergunta e da mensagem final. */
const aviso = (mensagem: string, status = 200) => resposta({ ok: false, mensagem, titulo: mensagem, reps: null, carga: null }, status);

/** Qual exercício e qual série vêm agora, a partir do contexto e do que já foi feito no treino. */
function proximo(d: Obj, series: Obj[]) {
  const lista: Obj[] = Array.isArray(d.exercicios) ? d.exercicios : [];
  const trabDe = (e: Obj) => series.filter((s) => mesmoNome(s.exercicio, e.nome) && trabalho(s));
  const completo = (e: Obj) => e.series && trabDe(e).length >= e.series;
  let i = lista.findIndex((e) => d.atual && mesmoNome(e.nome, d.atual));
  if (i < 0) i = 0;
  let e = lista[i];
  let trocou = false;
  if (!e) return null;
  if (completo(e)) {
    // Terminou as séries do atual: o próximo do plano que ainda falta, na ordem do treino;
    // com o plano todo feito, um exercício fora do plano que ainda não teve série hoje.
    const ordem = [...lista.slice(i + 1), ...lista.slice(0, i)];
    const prox = ordem.find((x) => x.series && !completo(x)) || ordem.find((x) => !x.series && !trabDe(x).length);
    if (!prox) return { fim: true, ultimo: e };
    e = prox;
    trocou = true;
  }
  const feitas = trabDe(e);
  const k = feitas.length;
  const ult = feitas[k - 1];
  const reps = (Array.isArray(e.reps) && e.reps.length ? e.reps[Math.min(k, e.reps.length - 1)] : null) ?? (ult ? ult.repeticoes : 10);
  const carga = ult ? (ult.carga_kg == null ? null : Number(ult.carga_kg)) : (e.carga ?? null);
  return { e, k, reps, carga, trocou, titulo: `${e.nome} · série ${k + 1}${e.series ? ` de ${e.series}` : ''}` };
}

async function carregar(req: Request, corpo: Obj) {
  const url = new URL(req.url);
  const token = (req.headers.get('x-fastrep-token') || url.searchParams.get('t') || corpo.t || '').trim();
  if (token.length < 20) return { erro: aviso('Código do atalho ausente. Gere um no app: Conta → Avisos e atalho.', 401) };
  const [dono] = await rest(`atalho_tokens?token_hash=eq.${await sha256(token)}&select=user_id`);
  if (!dono) return { erro: aviso('Código do atalho inválido. Gere um novo no app e troque no atalho.', 401) };
  const uid = dono.user_id;
  const [ctx] = await rest(`treino_contexto?user_id=eq.${uid}&select=*`);
  const d = ctx && ctx.dados;
  if (!d || !d.ativo || !d.inicio || Date.now() - Date.parse(d.inicio) > LIMITE_TREINO_MS) {
    return { erro: aviso('Nenhum treino em andamento. Comece o treino no app e depois use o atalho.') };
  }
  const series = await rest(`series?user_id=eq.${uid}&criado_em=gte.${encodeURIComponent(d.inicio)}&select=id,criado_em,exercicio,numero_serie,repeticoes,carga_kg,tipo&order=criado_em`);
  return { uid, ctx, d, series };
}

Deno.serve(async (req) => {
  try {
    let corpo: Obj = {};
    if (req.method === 'POST') {
      const t = await req.text();
      try { corpo = t ? JSON.parse(t) : {}; } catch (_) { corpo = Object.fromEntries(new URLSearchParams(t)); }
    }
    const c = await carregar(req, corpo);
    if (c.erro) return c.erro;
    const { uid, d, series } = c as Obj;
    const agora = proximo(d, series);
    if (!agora) return aviso('O treino em andamento não tem exercícios. Abra um exercício no app.');
    if (agora.fim) return aviso(`Treino completo: todas as séries do plano feitas. Finalize no app.`);

    if (req.method !== 'POST') {
      return resposta({
        ok: true, titulo: agora.titulo, exercicio: agora.e.nome, serie: agora.k + 1, series: agora.e.series ?? null,
        reps: agora.reps, carga: agora.carga, sugestao: fmtSerie(agora.reps, agora.carga),
      });
    }

    // ---------- Registrar ----------
    const reps = Math.round(lerNumero(corpo.reps) ?? NaN);
    const cargaLida = corpo.carga === '' || corpo.carga == null ? agora.carga : lerNumero(corpo.carga);
    if (!(reps >= 1 && reps <= 100)) return aviso('Repetições inválidas: use um número de 1 a 100.', 400);
    if (cargaLida != null && !(cargaLida >= 0 && cargaLida <= 1000)) return aviso('Carga inválida: use um número de 0 a 1000.', 400);
    const carga = cargaLida == null ? null : Math.round(cargaLida * 1000) / 1000;
    const e = agora.e;

    // Toque duplo no atalho: a mesma série nos últimos 8 s não entra de novo.
    const ult = series.filter((s: Obj) => mesmoNome(s.exercicio, e.nome)).at(-1);
    if (ult && Date.now() - Date.parse(ult.criado_em) < 8000 && ult.repeticoes === reps && (ult.carga_kg == null ? null : Number(ult.carga_kg)) === carga) {
      return resposta({ ok: true, duplicada: true, mensagem: `Essa série já estava registrada: ${fmtSerie(reps, carga)}.` });
    }

    const sessao = d.sessao && UUID.test(d.sessao.id) ? d.sessao : null;
    const peId = sessao && e.pe_id && UUID.test(e.pe_id) ? e.pe_id : null;
    const ts = new Date().toISOString();
    if (sessao) {
      await rest('sessoes?on_conflict=id', {
        method: 'POST', prefer: 'resolution=ignore-duplicates',
        body: { ...sessao, user_id: uid, atualizado_em: sessao.atualizado_em || ts },
      });
    }
    if (peId) {
      // Foto das metas do dia, igual à que o app tira na primeira série do exercício.
      await rest('exercicio_sessoes?on_conflict=id', {
        method: 'POST', prefer: 'resolution=ignore-duplicates',
        body: {
          id: idPar(sessao.id, peId), user_id: uid, sessao_id: sessao.id, plano_exercicio_id: peId, plano_id: e.plano_id ?? sessao.plano_id ?? null,
          carga_recomendada: e.carga ?? null, reps_recomendadas: Array.isArray(e.reps) ? e.reps : null,
          tecnica_ok: true, esforco_ok: true, fadiga: false, dor: false, concluido_em: null, notas: null, atualizado_em: ts,
        },
      });
    }
    const serie = {
      id: crypto.randomUUID(), user_id: uid, criado_em: ts, dia_treino: d.dia, exercicio: e.nome,
      numero_serie: series.filter((s: Obj) => mesmoNome(s.exercicio, e.nome)).length + 1,
      repeticoes: reps, carga_kg: carga,
      sessao_id: sessao ? sessao.id : null, plano_exercicio_id: peId, tipo: 'trabalho',
      carga_alvo: peId ? (e.carga ?? null) : null,
      reps_alvo: peId && Array.isArray(e.reps) ? (e.reps[agora.k] ?? null) : null,
    };
    await rest('series', { method: 'POST', body: serie });
    series.push(serie);

    // O exercício atual passa a ser este (o app lê na próxima sincronização).
    await rest(`treino_contexto?user_id=eq.${uid}`, { method: 'PATCH', body: { dados: { ...d, atual: e.nome }, atualizado_em: ts } });
    await rest(`atalho_tokens?user_id=eq.${uid}`, { method: 'PATCH', body: { usado_em: ts } });

    // Próxima meta e aviso do fim do descanso (se a conta tem notificações ligadas).
    const prox = proximo({ ...d, atual: e.nome }, series);
    const feitoTxt = `${e.nome}: série ${agora.k + 1}${e.series ? ` de ${e.series}` : ''} · ${fmtSerie(reps, carga)}`;
    let proxTxt = 'Treino completo. Finalize no app.';
    if (prox && !prox.fim) proxTxt = prox.trocou ? `Próximo: ${prox.titulo} · ${fmtSerie(prox.reps, prox.carga)}.` : `Próxima: ${fmtSerie(prox.reps, prox.carga)}.`;
    const descanso = Number(e.descanso) || 0;
    let descansoTxt = '';
    if (descanso > 0 && prox && !prox.fim) {
      descansoTxt = ` Descanso de ${fmtTempo(descanso)}.`;
      const inscritos = await rest(`push_inscricoes?user_id=eq.${uid}&select=id&limit=1`);
      if (inscritos.length) {
        await rest('push_agendados', {
          method: 'POST',
          body: {
            id: crypto.randomUUID(), user_id: uid, enviar_em: new Date(Date.now() + descanso * 1000).toISOString(),
            titulo: 'Descanso acabou', corpo: `${prox.titulo} · ${fmtSerie(prox.reps, prox.carga)}`,
            url: './?treino=1',
          },
        });
      }
    }
    return resposta({ ok: true, mensagem: `✓ ${feitoTxt}. ${proxTxt}${descansoTxt}`, serie_id: serie.id });
  } catch (err) {
    console.error(err);
    return aviso('Não deu para registrar agora. Tente de novo ou registre no app.', 500);
  }
});
