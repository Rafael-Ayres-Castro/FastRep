/* =====================================================================
   FastRep — motor de progressão (puro, determinístico, sem IA)
   ---------------------------------------------------------------------
   Tudo aqui é função pura: recebe números, devolve números. Não lê nem grava nada.
   Roda no navegador (window.Progressao) e no Node (require) para os testes:

       node --test tests/

   As cargas são somadas em milésimos de kg (inteiros) para não acumular erro de
   ponto flutuante: 42,5 + 2,5 dá 45 exato, 21,25 + 1,25 dá 22,5 exato.
   ===================================================================== */
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica();
  else raiz.Progressao = fabrica();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VERSAO_ALGORITMO = '2.0.0';

  /* As ações REVIEW_TECHNIQUE, REVIEW_EFFORT, REVIEW_RECOVERY, REVIEW_MIXED_WEIGHTS e
     STOP_AND_REVIEW são da versão 1: só continuam aqui para o histórico antigo ter rótulo. */
  const ACOES = {
    INCREASE_WEIGHT: 'INCREASE_WEIGHT',
    MAINTAIN_WEIGHT: 'MAINTAIN_WEIGHT',
    DECREASE_WEIGHT: 'DECREASE_WEIGHT',
    EQUIPMENT_LIMIT: 'EQUIPMENT_LIMIT',
    REVIEW_LOAD: 'REVIEW_LOAD',
    REVIEW_INCOMPLETE: 'REVIEW_INCOMPLETE',
  };

  const SALTO_MAXIMO = 1.2;      // uma subida nunca passa de 20% (ou de um passo, se for maior)
  const REPS_MINIMAS = 5;        // menos que isso não serve para converter carga nem para recomeçar
  const DIAS_DE_PAUSA = 21;      // parado há tanto tempo: volta à meta inicial da carga
  const MARGEM = 0.01;           // 1RM médio: até 1% de diferença conta como "manteve"
  const EPS = 1e-6;

  /* Como cada decisão aparece para o usuário: rótulo curto e o tom do indicador
     (subir = verde discreto, manter = neutro, revisar = laranja). Nada punitivo. */
  const ROTULOS = {
    INCREASE_WEIGHT: { curto: 'Aumentar', tom: 'up' },
    MAINTAIN_WEIGHT: { curto: 'Manter', tom: 'neutro' },
    DECREASE_WEIGHT: { curto: 'Reduzir', tom: 'revisar' },
    EQUIPMENT_LIMIT: { curto: 'Limite do equipamento', tom: 'up' },
    REVIEW_LOAD: { curto: 'Reavaliar carga', tom: 'revisar' },
    REVIEW_TECHNIQUE: { curto: 'Reavaliar execução', tom: 'revisar' },
    REVIEW_EFFORT: { curto: 'Reavaliar esforço', tom: 'revisar' },
    REVIEW_RECOVERY: { curto: 'Reavaliar recuperação', tom: 'revisar' },
    REVIEW_MIXED_WEIGHTS: { curto: 'Revisar cargas', tom: 'revisar' },
    REVIEW_INCOMPLETE: { curto: 'Incompleto', tom: 'revisar' },
    STOP_AND_REVIEW: { curto: 'Parar e avaliar', tom: 'revisar' },
  };

  const mil = (kg) => Math.round(Number(kg) * 1000);
  const kg = (m) => m / 1000;
  const inteiroNaoNegativo = (r) => Number.isInteger(r) && r >= 0;

  /** Próxima carga válida para cima ou para baixo: da lista do equipamento, se houver;
      senão soma ou subtrai o incremento. Sem carga possível, devolve a mesma. */
  function cargaVizinha(cargaMil, direcao, incrementoMil, disponiveis) {
    const lista = [...new Set((disponiveis || []).map(mil).filter((w) => w > 0))].sort((a, b) => a - b);
    if (lista.length) {
      if (direcao === 'up') {
        const maiores = lista.filter((w) => w > cargaMil);
        return maiores.length ? maiores[0] : cargaMil;
      }
      const menores = lista.filter((w) => w < cargaMil);
      return menores.length ? menores[menores.length - 1] : cargaMil;
    }
    if (direcao === 'up') return cargaMil + incrementoMil;
    return cargaMil - incrementoMil > 0 ? cargaMil - incrementoMil : cargaMil;
  }

  /* ---------- 1RM: a moeda comum entre séries de cargas diferentes ---------- */

  /** 1RM estimado (Epley). É uma estimativa: não é um recorde real de uma repetição. */
  function umRM(carga, reps) {
    if (!(carga > 0) || !(reps > 0)) return 0;
    return carga * (1 + reps / 30);
  }

  /** Quantas repetições um 1RM rende numa carga (com casas decimais; nunca negativo). */
  const repsPrevistas = (rm, carga) => Math.max(0, (rm / carga - 1) * 30);

  const minimoUtil = (cfg) => Math.min(REPS_MINIMAS, cfg.min);

  /** Quanto uma série vale, em repetições, na carga da meta. Série mais pesada com poucas
      repetições (menos de 5) não é convertida: vale só o que foi feito. */
  function repsEquivalentes(carga, reps, cargaMeta, cfg) {
    if (mil(carga) === mil(cargaMeta) || (carga > cargaMeta && reps < minimoUtil(cfg))) return reps;
    return repsPrevistas(umRM(carga, reps), cargaMeta);
  }

  const ehTrabalho = (s) => (s.tipo || 'trabalho') === 'trabalho';
  const serieValida = (s) => s.carga > 0 && Number.isFinite(s.carga) && inteiroNaoNegativo(s.reps);

  /** As séries que contam: só as de trabalho e, se houver mais que o previsto, as de maior 1RM.
      Voltam na ordem em que foram feitas, com `eq` (reps na carga da meta) e `rm`. */
  function seriesQueContam(registros, cfg, cargaMeta) {
    return (registros || []).filter(ehTrabalho)
      .map((s, i) => {
        const eq = repsEquivalentes(s.carga, s.reps, cargaMeta, cfg);
        return { carga: s.carga, reps: s.reps, i, eq, rm: cargaMeta * (1 + eq / 30) };
      })
      .sort((a, b) => b.rm - a.rm || a.i - b.i)
      .slice(0, cfg.series)
      .sort((a, b) => a.i - b.i);
  }

  const mediaRM = (series) => (series.length ? series.reduce((t, s) => t + s.rm, 0) / series.length : 0);

  /** Carga de trabalho da sessão: a que se repete nas séries (a do meio, na dúvida a menor). */
  function cargaDeTrabalho(series) {
    const v = series.map((s) => s.carga || 0).sort((a, b) => a - b);
    return v.length ? v[Math.floor((v.length - 1) / 2)] : null;
  }

  /** Resumo de uma sessão para comparar e desenhar: { rm, carga, completa }. */
  function resumirSessao({ registros, metaCarga }, cfg) {
    const trabalho = (registros || []).filter(ehTrabalho);
    if (!trabalho.length || !trabalho.every(serieValida)) return { rm: null, carga: cargaDeTrabalho(trabalho), completa: false };
    const conta = seriesQueContam(trabalho, cfg, metaCarga > 0 ? metaCarga : cargaDeTrabalho(trabalho));
    return { rm: mediaRM(conta), carga: cargaDeTrabalho(conta), completa: trabalho.length >= cfg.series };
  }

  /** Evolução entre duas sessões pelo 1RM médio. `nova`: a carga subiu e o 1RM ainda não passou. */
  function compararSessoes(atual, anterior) {
    if (!atual || !anterior || !atual.completa || !anterior.completa || !(atual.rm > 0) || !(anterior.rm > 0)) return { tipo: 'novo', pct: null };
    const dif = atual.rm / anterior.rm - 1;
    const pct = dif * 100;
    if (dif > MARGEM) return { tipo: 'sobe', pct };
    if (mil(atual.carga) > mil(anterior.carga)) return { tipo: 'nova', pct };
    return { tipo: dif < -MARGEM ? 'desce' : 'igual', pct };
  }

  /* ---------- Regra de progressão ---------- */

  /** Meta de recomeço numa carga nova. Subindo: o mínimo da faixa, ou as repetições que o 1RM
      prevê, se forem menos (o passo do equipamento foi maior que o ideal). Descendo: a previsão,
      até o máximo. `pesada`: a previsão é baixa demais para valer a troca. */
  function metaInicial(rm, carga, cfg, { descendo = false } = {}) {
    const previstas = Math.floor(repsPrevistas(rm, carga) + EPS);
    const reps = Math.max(1, Math.min(descendo ? cfg.max : cfg.min, previstas));
    return { previstas, reps: Array(cfg.series).fill(reps), pesada: previstas < minimoUtil(cfg) };
  }

  /** Carga em que o 1RM rende o mínimo da faixa (sem arredondar para o equipamento). */
  const cargaIdeal = (rm, cfg) => rm / (1 + cfg.min / 30);

  /** A carga existente mais próxima da ideal, sempre acima da atual e dentro do salto máximo.
      `usadas`: cargas já feitas na sessão, que existem com certeza. Null se não há maior. */
  function proximaCarga(atualMil, idealMil, cfg, usadas = []) {
    const incMil = mil(cfg.incremento);
    const lista = [...new Set((cfg.cargasDisponiveis || []).map(mil))].filter((w) => w > 0);
    const extras = usadas.map(mil);
    const limite = Math.max(atualMil * SALTO_MAXIMO, ...extras);
    let opcoes;
    if (lista.length) opcoes = [...lista, ...extras];
    else {
      opcoes = [...extras, atualMil + incMil];
      for (let w = atualMil + 2 * incMil; w <= limite; w += incMil) opcoes.push(w);
    }
    opcoes = [...new Set(opcoes)].filter((w) => w > atualMil).sort((a, b) => a - b);
    if (!opcoes.length) return null;
    const cabem = opcoes.filter((w) => w <= limite + EPS);
    if (!cabem.length) return opcoes[0];
    return cabem.reduce((m, w) => (Math.abs(w - idealMil) < Math.abs(m - idealMil) - EPS ? w : m));
  }

  /** Mínimo cobrado numa carga: o da faixa, ou a meta com que ela começou, se foi menor.
      `sessoes` em ordem; olha a sequência final feita com essa mesma carga na meta. */
  function pisoDaCarga(sessoes, carga, cfg) {
    let primeira = null;
    for (let i = sessoes.length - 1; i >= 0 && mil(sessoes[i].metaCarga) === mil(carga); i--) primeira = sessoes[i];
    const reps = primeira && Array.isArray(primeira.metaReps) ? primeira.metaReps.filter((r) => r > 0) : [];
    return Math.min(cfg.min, ...reps);
  }

  /** Média de repetições (na carga da meta) abaixo do piso. */
  const abaixoDoPiso = (conta, piso) => conta.reduce((t, s) => t + s.eq, 0) / conta.length < piso - EPS;

  /** A sessão completa anterior, na mesma carga e sem pausa longa no meio, também ficou abaixo? */
  function anteriorAbaixo(historico, sessao, cfg, piso) {
    for (let i = historico.length - 1; i >= 0; i--) {
      const h = historico[i];
      if (mil(h.metaCarga) !== mil(sessao.metaCarga)) return false;
      if (h.data && sessao.data && diasEntre(h.data, sessao.data) >= DIAS_DE_PAUSA) return false;
      const trabalho = (h.registros || []).filter(ehTrabalho);
      if (trabalho.length < cfg.series || !trabalho.every(serieValida)) continue;   // incompleta não conta
      return abaixoDoPiso(seriesQueContam(trabalho, cfg, h.metaCarga), piso);
    }
    return false;
  }

  /** Mantendo a carga: +1 repetição por série sobre o que foi feito, entre o piso e o máximo. */
  const metaMantida = (feitas, cfg, piso) => feitas.map((r) => Math.max(piso, Math.min(cfg.max, Math.floor(r + EPS) + 1)));

  /**
   * O que fazer no próximo treino de um exercício.
   *   sessao:    { registros: [{ tipo, carga, reps }], metaCarga, metaReps, data }
   *   cfg:       { min, max, series, incremento, cargasDisponiveis }
   *   historico: as sessões anteriores do exercício, no mesmo formato e em ordem
   *
   * 1. Cada série vira "repetições na carga da meta", pelo 1RM.
   * 2. Todas valem o máximo da faixa → sobe para a carga em que o 1RM médio rende o mínimo.
   * 3. Média abaixo do piso em 2 treinos seguidos → desce um passo.
   * 4. Senão mantém a carga e pede +1 repetição por série.
   */
  function avaliarSessao(sessao, cfg, historico = []) {
    const trabalho = (sessao.registros || []).filter(ehTrabalho);
    if (!trabalho.length) return null;
    const { min, max, series } = cfg;
    if (
      !(Number.isInteger(series) && series >= 1) || !(mil(cfg.incremento) > 0)
      || !(Number.isInteger(min) && Number.isInteger(max) && min > 0 && min <= max)
      || !trabalho.every(serieValida)
    ) throw new Error('Dados de treino inválidos');

    const reps = trabalho.map((s) => s.reps);
    let meta = kg(mil(sessao.metaCarga > 0 ? sessao.metaCarga : cargaDeTrabalho(trabalho)));
    const piso = pisoDaCarga([...historico, { ...sessao, metaCarga: meta }], meta, cfg);
    const resultado = (extra) => ({
      cargaAtual: cargaDeTrabalho(trabalho), repsAtuais: reps, totalReps: reps.reduce((t, r) => t + r, 0),
      series, requerRevisao: false, rmMedio: null, cargaIdeal: null, piso, versao: VERSAO_ALGORITMO, ...extra,
    });

    if (trabalho.length < series) {
      const alvo = Array.isArray(sessao.metaReps) && sessao.metaReps.length ? [...sessao.metaReps] : Array(series).fill(min);
      return resultado({ acao: ACOES.REVIEW_INCOMPLETE, cargaProxima: meta, repsProximas: alvo, motivo: `Séries feitas: ${trabalho.length} de ${series}. Repete a carga e a meta.` });
    }

    let conta = seriesQueContam(trabalho, cfg, meta);
    const bateu = (l) => l.every((s) => s.eq >= max - EPS);
    const original = meta;
    const usada = conta[0].carga;
    // Trocou de carga por conta própria em todas as séries, e com sobra: a meta passa a ser ela.
    if (bateu(conta) && usada > meta && conta.every((s) => mil(s.carga) === mil(usada))) {
      meta = kg(mil(usada));
      conta = seriesQueContam(trabalho, cfg, meta);
    }
    const rm = mediaRM(conta);
    const base = { cargaAtual: cargaDeTrabalho(conta), rmMedio: rm };

    if (bateu(conta)) {
      const ideal = cargaIdeal(rm, cfg);
      const pesadas = conta.filter((s) => s.carga > meta && s.reps >= minimoUtil(cfg)).map((s) => s.carga);
      const prox = proximaCarga(mil(meta), mil(ideal), cfg, pesadas);
      const inicio = prox == null ? null : metaInicial(rm, kg(prox), cfg);
      if (!inicio || inicio.pesada) {
        return resultado({
          ...base, acao: ACOES.EQUIPMENT_LIMIT, cargaIdeal: ideal, cargaProxima: meta, repsProximas: Array(series).fill(max),
          motivo: inicio ? `Você passou de fase, mas ${fmt(kg(prox))} kg ainda é um salto grande demais.` : 'Você passou de fase, mas não há carga maior cadastrada.',
        });
      }
      return resultado({
        ...base, acao: ACOES.INCREASE_WEIGHT, cargaIdeal: ideal, cargaProxima: kg(prox), repsProximas: inicio.reps,
        motivo: `Todas as séries valem ${max} reps com ${fmt(meta)} kg.`,
      });
    }
    if (mil(meta) > mil(original)) {
      return resultado({
        ...base, acao: ACOES.INCREASE_WEIGHT, cargaIdeal: cargaIdeal(rm, cfg), cargaProxima: meta,
        repsProximas: metaMantida(conta.map((s) => s.eq), cfg, Math.min(min, ...conta.map((s) => s.reps))),
        motivo: `Todas as séries valem ${max} reps com ${fmt(original)} kg.`,
      });
    }

    const abaixo = abaixoDoPiso(conta, piso);
    if (abaixo && anteriorAbaixo(historico, { ...sessao, metaCarga: meta }, cfg, piso)) {
      const menor = cargaVizinha(mil(meta), 'down', mil(cfg.incremento), cfg.cargasDisponiveis);
      if (menor < mil(meta)) {
        return resultado({
          ...base, acao: ACOES.DECREASE_WEIGHT, cargaProxima: kg(menor), repsProximas: metaInicial(rm, kg(menor), cfg, { descendo: true }).reps,
          motivo: `Dois treinos seguidos abaixo de ${piso} reps de média.`,
        });
      }
      return resultado({ ...base, acao: ACOES.REVIEW_LOAD, cargaProxima: meta, repsProximas: Array(series).fill(piso), requerRevisao: true, motivo: 'Dois treinos abaixo da meta e não existe carga menor.' });
    }
    return resultado({
      ...base, acao: ACOES.MAINTAIN_WEIGHT, cargaProxima: meta, repsProximas: metaMantida(conta.map((s) => s.eq), cfg, piso),
      motivo: abaixo
        ? `Média abaixo de ${piso} reps. A carga só desce se repetir no próximo treino.`
        : `Sobe quando todas as séries valerem ${max} reps.`,
    });
  }

  /**
   * A meta de hoje, a partir da última recomendação. Sem histórico: carga inicial e o mínimo da
   * faixa. `diasParado` e `piso`: depois de uma pausa longa, volta à meta inicial da carga.
   */
  function alvoDaSessao(cfg, ultima, { diasParado = 0, piso = cfg.min } = {}) {
    const { series } = cfg;
    if (!ultima) return { carga: cfg.cargaInicial, reps: Array(series).fill(cfg.min), origem: 'inicial', aviso: null };
    const ajustar = (reps) => {
      const l = (reps || []).filter((r) => r > 0).slice(0, series).map((r) => Math.min(cfg.max, r));
      while (l.length < series) l.push(l.length ? l[l.length - 1] : piso);
      return l;
    };
    // Escolha do usuário vale mais que a sugestão.
    if (ultima.cargaEscolhida != null && Array.isArray(ultima.repsEscolhidas) && ultima.repsEscolhidas.length) {
      return { carga: Number(ultima.cargaEscolhida), reps: ajustar(ultima.repsEscolhidas), origem: 'ajustada', aviso: null };
    }
    const carga = Number(ultima.cargaProxima ?? ultima.cargaAtual ?? cfg.cargaInicial);
    const reps = ajustar(ultima.repsProximas || ultima.repsAtuais);
    if (diasParado >= DIAS_DE_PAUSA) {
      return { carga, reps: reps.map((r) => Math.min(r, piso)), origem: 'pausa', aviso: `${diasParado} dias sem este exercício: volta à meta inicial.` };
    }
    return { carga, reps, origem: 'recomendada', aviso: ultima.requerRevisao ? ultima.motivo : null };
  }

  /* ---------- Análise histórica ---------- */

  /**
   * `sessoes`: as sessões de UM exercício em ordem cronológica: [{ carga, rm, valida }]
   *   (valida = séries completas e com carga; rm = 1RM médio da sessão)
   * Devolve { status: 'sem_dados'|'evolucao'|'estavel'|'estagnado'|'regressao', motivo, queda }.
   */
  function analisarHistorico(sessoes, { limiarEstagnacao = 3 } = {}) {
    const v = (sessoes || []).filter((s) => s.valida && s.carga > 0 && s.rm > 0);
    if (v.length < 2) return { status: 'sem_dados', motivo: 'Ainda poucas sessões para comparar.', queda: false };
    const mesma = (a, b) => mil(a.carga) === mil(b.carga);
    const caiu = (de, para) => mesma(de, para) && para.rm < de.rm * (1 - MARGEM);
    const ult = v[v.length - 1], ant = v[v.length - 2];

    // Queda: mesma carga e 1RM menor (depois de subir a carga, cair um pouco é natural).
    const queda = caiu(ant, ult);

    // Estagnação: N sessões seguidas sem passar da primeira, com a mesma carga (N+1 sessões).
    if (v.length >= limiarEstagnacao + 1) {
      const janela = v.slice(-(limiarEstagnacao + 1));
      if (janela.every((s) => mesma(s, janela[0])) && janela.slice(1).every((s) => s.rm <= janela[0].rm * (1 + MARGEM))) {
        return { status: 'estagnado', motivo: `${limiarEstagnacao} sessões seguidas sem progresso com ${fmt(ult.carga)} kg. Vale avaliar sono, recuperação, técnica e programação.`, queda };
      }
    }
    // Regressão: duas quedas seguidas em condições comparáveis.
    if (v.length >= 3 && caiu(v[v.length - 3], ant) && caiu(ant, ult)) {
      return { status: 'regressao', motivo: 'Duas quedas seguidas com a mesma carga. Avalie recuperação antes de insistir.', queda };
    }
    if (mil(ult.carga) > mil(ant.carga)) return { status: 'evolucao', motivo: 'Carga aumentou.', queda };
    if (ult.rm > ant.rm * (1 + MARGEM)) return { status: 'evolucao', motivo: `1RM médio +${fmt1((ult.rm / ant.rm - 1) * 100)}%.`, queda };
    return { status: 'estavel', motivo: 'Desempenho estável.', queda };
  }

  /** Fadiga acumulada: queda ao mesmo tempo em vários exercícios (3 ou mais e pelo menos 40%). */
  function fadigaAcumulada(analises) {
    const comparaveis = analises.filter((a) => a && a.status !== 'sem_dados');
    const quedas = comparaveis.filter((a) => a.queda).length;
    return { alerta: quedas >= 3 && quedas / Math.max(1, comparaveis.length) >= 0.4, quedas, total: comparaveis.length };
  }

  /* ---------- Indicadores ---------- */

  /** % do caminho entre a carga inicial e a meta. Pode passar de 100. Sem caminho, null. */
  function progressoMeta(inicial, atual, meta) {
    if (!(meta > inicial) || atual == null) return null;
    return ((atual - inicial) / (meta - inicial)) * 100;
  }

  /** Referência visual do mês (1–4) por interpolação linear. Nunca decide carga. */
  function referenciaMensal(inicial, meta, mes, meses = 4) {
    return inicial + (meta - inicial) * (mes / meses);
  }

  /** Volume das séries de trabalho concluídas: soma de carga × reps, na convenção cadastrada. */
  function volume(series) {
    return (series || []).reduce((t, s) => t + ((s.tipo || 'trabalho') === 'trabalho' && s.carga > 0 ? kg(mil(s.carga)) * s.reps : 0), 0);
  }

  /* ---------- Plano: tempo, agenda e adesão ---------- */

  const DIA = 86400000;
  const meioDia = (chave) => { const [a, m, d] = chave.split('-').map(Number); return new Date(a, m - 1, d, 12); };
  const chaveDe = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const diasEntre = (de, ate) => Math.round((meioDia(ate) - meioDia(de)) / DIA);
  const somarDias = (chave, n) => { const d = meioDia(chave); d.setDate(d.getDate() + n); return chaveDe(d); };

  /** Data final a partir do início e das semanas: 16 semanas a partir de 21/12/2026 → 11/04/2027. */
  function dataFinal(inicio, semanas) { return somarDias(inicio, semanas * 7 - 1); }

  /**
   * Quantas sessões estavam previstas do início até `ate` (inclusive), pelos dias da semana
   * de cada treino (0 = domingo … 6 = sábado).
   */
  function sessoesPrevistasAte(plano, ate) {
    const fim = ate < plano.fim ? ate : plano.fim;
    if (fim < plano.inicio) return 0;
    const dias = plano.diasSemana || [];
    let n = 0;
    for (let k = plano.inicio; k <= fim; k = somarDias(k, 1)) {
      if (dias.includes(meioDia(k).getDay())) n++;
    }
    return n;
  }

  /** Números de tempo do plano. Três coisas separadas: tempo, adesão e carga. */
  function tempoDoPlano(plano, hoje, realizadas) {
    const total = diasEntre(plano.inicio, plano.fim) + 1;
    const passados = Math.max(0, Math.min(total, diasEntre(plano.inicio, hoje) + 1));
    const semana = hoje < plano.inicio ? 0 : Math.min(plano.semanas, Math.floor(diasEntre(plano.inicio, hoje) / 7) + 1);
    const previstasAteHoje = sessoesPrevistasAte(plano, hoje);
    // O treino de hoje só entra na conta depois de feito: de manhã a adesão não cai.
    const ateOntem = sessoesPrevistasAte(plano, somarDias(hoje, -1));
    const base = Math.max(ateOntem, Math.min(realizadas, previstasAteHoje));
    return {
      semana,
      semanas: plano.semanas,
      diasRestantes: Math.max(0, diasEntre(hoje < plano.inicio ? plano.inicio : hoje, plano.fim) + (hoje < plano.inicio ? 1 : 0)),
      diasParaComecar: hoje < plano.inicio ? diasEntre(hoje, plano.inicio) : 0,
      pctTempo: (passados / total) * 100,
      previstasTotal: plano.semanas * plano.porSemana,
      previstasAteHoje,
      realizadas,
      adesao: base ? Math.min(100, (realizadas / base) * 100) : null,
    };
  }

  /** Próximo treino da rotação (A→B→C→D→A…) depois do último concluído, e a data prevista dele. */
  function proximoTreino(ordem, ultimoCodigo, diaDaSemanaDe, hoje) {
    if (!ordem.length) return null;
    const i = ultimoCodigo ? ordem.indexOf(ultimoCodigo) : -1;
    let codigo = ordem[(i + 1) % ordem.length];
    if (i < 0) {
      // Nenhum treino feito ainda: começa pelo que cai primeiro na semana a partir de hoje.
      const falta = (c) => { const d = diaDaSemanaDe(c); return d == null ? 7 : (d - meioDia(hoje).getDay() + 7) % 7; };
      codigo = ordem.reduce((m, c) => (falta(c) < falta(m) ? c : m), ordem[0]);
    }
    const alvo = diaDaSemanaDe(codigo);
    let data = hoje;
    if (alvo != null) {
      for (let n = 0; n < 7; n++) {
        const k = somarDias(hoje, n);
        if (meioDia(k).getDay() === alvo) { data = k; break; }
      }
    }
    return { codigo, data };
  }

  const fmt = (n) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  const fmt1 = (n) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 1 });

  return {
    VERSAO_ALGORITMO, ACOES, ROTULOS,
    avaliarSessao, alvoDaSessao, metaInicial, metaMantida, pisoDaCarga, cargaVizinha,
    repsEquivalentes, resumirSessao, compararSessoes,
    analisarHistorico, fadigaAcumulada,
    progressoMeta, referenciaMensal, umRM, volume,
    dataFinal, sessoesPrevistasAte, tempoDoPlano, proximoTreino, somarDias, diasEntre,
  };
}));
