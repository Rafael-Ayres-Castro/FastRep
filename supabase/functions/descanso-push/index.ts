// FastRep: envia a notificação de fim do descanso.
// Chamada a cada 5 s pelo Supabase Cron (fastrep_disparar_push) só quando há aviso vencendo,
// com os ids já separados. Espera até o segundo certo, confere se o descanso não foi pulado,
// pausado ou adiado nesse meio-tempo e envia para todos os aparelhos inscritos da conta.
// Sem verificação de JWT: só age sobre avisos já separados pelo banco e ainda não entregues.

import { rest, UUID } from './servidor.js';
import { enviarPush } from './webpush.js';

const CONTATO = 'https://rafael-ayres-castro.github.io/FastRep/';
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

let chaves: { publicKey: string; privateJwk: JsonWebKey } | null = null;
async function chavesVapid() {
  if (!chaves) chaves = JSON.parse(await rest('rpc/fastrep_vapid', { method: 'POST', body: {} }));
  return chaves!;
}

// deno-lint-ignore no-explicit-any
async function processar(aviso: any) {
  const falta = Date.parse(aviso.enviar_em) - Date.now();
  if (falta > 0) await esperar(Math.min(falta, 8000));

  const [agora] = await rest(`push_agendados?id=eq.${aviso.id}&select=*`);
  if (!agora) return { id: aviso.id, resultado: 'cancelado' };
  if (agora.entregue_em) return { id: aviso.id, resultado: 'ja-entregue' };
  if (Date.parse(agora.enviar_em) > Date.now() + 1000) {
    // Ganhou mais tempo enquanto esperava: volta para a fila do agendador.
    await rest(`push_agendados?id=eq.${aviso.id}`, { method: 'PATCH', body: { enviado_em: null } });
    return { id: aviso.id, resultado: 'adiado' };
  }
  // Marca antes de enviar: duas chamadas ao mesmo tempo não duplicam a notificação.
  const marcados = await rest(`push_agendados?id=eq.${aviso.id}&entregue_em=is.null`, {
    method: 'PATCH', body: { entregue_em: new Date().toISOString() }, prefer: 'return=representation',
  });
  if (!marcados.length) return { id: aviso.id, resultado: 'ja-entregue' };

  const inscricoes = await rest(`push_inscricoes?user_id=eq.${agora.user_id}&select=*`);
  const mensagem = { titulo: agora.titulo, corpo: agora.corpo, url: agora.url, tag: 'descanso', id: agora.id };
  const vapid = await chavesVapid();
  const envios = await Promise.all(inscricoes.map(async (i: { id: string }) => {
    try {
      const r = await enviarPush(i, mensagem, vapid, { contato: CONTATO });
      // Inscrição que não existe mais (app removido, permissão retirada): sai da lista.
      if (r.status === 404 || r.status === 410) await rest(`push_inscricoes?id=eq.${i.id}`, { method: 'DELETE' });
      return r.status < 300 ? r.status : `${r.status} ${r.texto}`;
    } catch (e) {
      return String((e as Error).message || e);
    }
  }));
  return { id: aviso.id, resultado: 'enviado', envios };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok');
  let ids: string[] = [];
  try {
    ids = ((await req.json()).ids || []).filter((x: string) => UUID.test(x)).slice(0, 50);
  } catch (_) { /* corpo inválido */ }
  if (!ids.length) return Response.json({ resultados: [] });
  const avisos = await rest(`push_agendados?id=in.(${ids.join(',')})&enviado_em=not.is.null&entregue_em=is.null&select=*`);
  const resultados = await Promise.all(avisos.map(processar));
  console.log(JSON.stringify(resultados));
  return Response.json({ resultados });
});
