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

  const VERSAO_ALGORITMO = '1.0.0';

  const ACOES = {
    INCREASE_WEIGHT: 'INCREASE_WEIGHT',
    MAINTAIN_WEIGHT: 'MAINTAIN_WEIGHT',
    DECREASE_WEIGHT: 'DECREASE_WEIGHT',
    EQUIPMENT_LIMIT: 'EQUIPMENT_LIMIT',
    REVIEW_LOAD: 'REVIEW_LOAD',
    REVIEW_TECHNIQUE: 'REVIEW_TECHNIQUE',
    REVIEW_EFFORT: 'REVIEW_EFFORT',
    REVIEW_RECOVERY: 'REVIEW_RECOVERY',
    REVIEW_MIXED_WEIGHTS: 'REVIEW_MIXED_WEIGHTS',
    REVIEW_INCOMPLETE: 'REVIEW_INCOMPLETE',
    STOP_AND_REVIEW: 'STOP_AND_REVIEW',
  };

  /* Como cada decisão aparece para o usuário: rótulo curto e o tom do indicador
     (subir = verde discreto, manter = neutro, revisar = laranja). Nada punitivo. */
  const ROTULOS = {
    INCREASE_WEIGHT: { curto: 'Aumentar', tom: 'up' },
    MAINTAIN_WEIGHT: { curto: 'Manter', tom: 'neutro' },
    DECREASE_WEIGHT: { curto: 'Reduzir', tom: 'revisar' },
    EQUIPMENT_LIMIT: { curto: 'Limite do equipamento', tom: 'revisar' },
    REVIEW_LOAD: { curto: 'Reavaliar carga', tom: 'revisar' },
    REVIEW_TECHNIQUE: { curto: 'Reavaliar execução', tom: 'revisar' },
    REVIEW_EFFORT: { curto: 'Reavaliar esforço', tom: 'revisar' },
    REVIEW_RECOVERY: { curto: 'Reavaliar recuperação', tom: 'revisar' },
    REVIEW_MIXED_WEIGHTS: { curto: 'Revisar cargas', tom: 'revisar' },
    REVIEW_INCOMPLETE: { curto: 'Séries incompletas', tom: 'revisar' },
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

  /** Meta de repetições mantendo a carga: soma `progressao` reps no total, começando pela
      última série abaixo do máximo e passando a sobra para a anterior. Nunca passa do máximo. */
  function distribuirReps(reps, max, progressao) {
    const prox = reps.map((r) => Math.min(max, r));
    let resta = progressao;
    for (let i = prox.length - 1; i >= 0 && resta > 0; i--) {
      const cabe = max - prox[i];
      const soma = Math.min(resta, cabe);
      prox[i] += soma;
      resta -= soma;
    }
    return prox;
  }

  /**
   * Regra de progressão de UMA sessão de um exercício (equivalente à referência em Python).
   * `reps` são as repetições das séries de trabalho, na ordem.
   */
  function calcularProgressao({
    carga,
    reps,
    min = 8,
    max = 12,
    incremento = 2.5,
    progressaoReps = 2,
    tecnica = true,
    cargasDisponiveis = null,
    dor = false,
    fadiga = false,
    cargasMistas = false,
    esforco = true,
    series = 3,
    limiteQueda = 3,
  } = {}) {
    const cargaMil = mil(carga);
    const incMil = mil(incremento);
    if (
      !Array.isArray(reps) || reps.length !== series || series < 1
      || !Number.isFinite(cargaMil) || cargaMil <= 0
      || !Number.isFinite(incMil) || incMil <= 0
      || !(Number.isInteger(min) && Number.isInteger(max) && min > 0 && min <= max)
      || !(Number.isInteger(progressaoReps) && progressaoReps >= 1)
      || !reps.every(inteiroNaoNegativo)
    ) {
      throw new Error('Dados de treino inválidos');
    }

    const total = reps.reduce((t, r) => t + r, 0);
    const abaixoMin = reps.filter((r) => r < min).length;
    let proxMil = cargaMil;
    let proxReps = null;
    let revisar = false;
    let acao;
    let motivo;

    if (dor) {
      acao = ACOES.STOP_AND_REVIEW;
      proxMil = null;
      revisar = true;
      motivo = 'Dor relatada durante o exercício. Interrompa e avalie antes de continuar.';
    } else if (cargasMistas) {
      acao = ACOES.REVIEW_MIXED_WEIGHTS;
      revisar = true;
      motivo = 'Foram usadas cargas diferentes entre as séries. A carga de referência fica a mesma até você confirmar.';
    } else if (!tecnica) {
      acao = ACOES.REVIEW_TECHNIQUE;
      revisar = true;
      motivo = 'Execução marcada como inadequada. Priorize a qualidade do movimento antes de subir a carga.';
    } else if (!esforco) {
      acao = ACOES.REVIEW_EFFORT;
      revisar = true;
      motivo = 'Esforço insuficiente para avaliar a progressão.';
    } else if (reps.every((r) => r >= max)) {
      proxMil = cargaVizinha(cargaMil, 'up', incMil, cargasDisponiveis);
      if (proxMil > cargaMil) {
        acao = ACOES.INCREASE_WEIGHT;
        proxReps = Array(series).fill(min);
        motivo = 'Todas as séries chegaram ao máximo da faixa.';
      } else {
        acao = ACOES.EQUIPMENT_LIMIT;
        proxReps = Array(series).fill(max);
        revisar = true;
        motivo = 'Não existe carga maior cadastrada para este equipamento.';
      }
    } else if (abaixoMin >= 2 || total <= series * min - limiteQueda) {
      if (fadiga) {
        acao = ACOES.REVIEW_RECOVERY;
        revisar = true;
        motivo = 'Queda de desempenho com fadiga relatada. Se foi algo do dia, mantenha a carga.';
      } else {
        proxMil = cargaVizinha(cargaMil, 'down', incMil, cargasDisponiveis);
        if (proxMil < cargaMil) {
          acao = ACOES.DECREASE_WEIGHT;
          proxReps = Array(series).fill(min);
          motivo = 'Desempenho abaixo da faixa de tolerância. Se foi sono ruim ou cansaço, dá para manter a carga.';
        } else {
          acao = ACOES.REVIEW_LOAD;
          revisar = true;
          motivo = 'Não existe carga menor disponível.';
        }
      }
    } else {
      acao = ACOES.MAINTAIN_WEIGHT;
      proxReps = distribuirReps(reps, max, progressaoReps);
      const somou = proxReps.reduce((t, r) => t + r, 0) - reps.reduce((t, r) => t + Math.min(max, r), 0);
      motivo = somou === 1
        ? 'Manter a carga e buscar mais uma repetição.'
        : `Manter a carga e buscar até ${somou} repetições a mais.`;
    }

    return {
      acao,
      cargaAtual: kg(cargaMil),
      repsAtuais: [...reps],
      totalReps: total,
      cargaProxima: proxMil == null ? null : kg(proxMil),
      repsProximas: proxReps,
      series,
      motivo,
      requerRevisao: revisar,
      versao: VERSAO_ALGORITMO,
    };
  }

  /**
   * Avalia o que foi registrado de um exercício numa sessão: separa aquecimento, detecta
   * séries faltando e cargas diferentes, e só então aplica a regra.
   * `registros`: [{ tipo: 'trabalho'|'aquecimento', carga, reps }] na ordem feita.
   * `cfg`: configuração do exercício no plano (min, max, series, incremento…).
   */
  function avaliarExercicio(registros, cfg, flags = {}) {
    const trabalho = (registros || []).filter((s) => (s.tipo || 'trabalho') === 'trabalho');
    const series = cfg.series || 3;
    const base = {
      min: cfg.min, max: cfg.max, incremento: cfg.incremento, progressaoReps: cfg.progressaoReps || 2,
      cargasDisponiveis: cfg.cargasDisponiveis, series, limiteQueda: cfg.limiteQueda ?? 3,
      tecnica: flags.tecnica !== false, esforco: flags.esforco !== false, fadiga: !!flags.fadiga, dor: !!flags.dor,
    };
    if (!trabalho.length) return null;

    const cargas = [...new Set(trabalho.map((s) => mil(s.carga ?? 0)))];
    const reps = trabalho.map((s) => s.reps);
    const cargaRef = cargas.length === 1 ? kg(cargas[0]) : kg(Math.max(...cargas));

    if (flags.dor) return calcularProgressao({ ...base, carga: cargaRef || cfg.cargaReferencia || 1, reps: completar(reps, series), dor: true });

    if (trabalho.length < series) {
      const ref = cfg.cargaReferencia ?? cargaRef;
      return {
        acao: ACOES.REVIEW_INCOMPLETE,
        cargaAtual: cargaRef,
        repsAtuais: reps,
        totalReps: reps.reduce((t, r) => t + r, 0),
        cargaProxima: ref,
        repsProximas: null,
        series,
        motivo: `Foram ${trabalho.length} de ${series} séries de trabalho. A carga e a meta ficam as mesmas.`,
        requerRevisao: true,
        versao: VERSAO_ALGORITMO,
      };
    }
    const usadas = trabalho.slice(0, series);
    const mistas = new Set(usadas.map((s) => mil(s.carga ?? 0))).size > 1;
    if (mistas) {
      const r = calcularProgressao({ ...base, carga: cfg.cargaReferencia || cargaRef, reps: usadas.map((s) => s.reps), cargasMistas: true });
      r.cargaAtual = cargaRef;
      return r;
    }
    return calcularProgressao({ ...base, carga: kg(mil(usadas[0].carga)), reps: usadas.map((s) => s.reps) });
  }

  const completar = (reps, n) => (reps.length >= n ? reps.slice(0, n) : [...reps, ...Array(n - reps.length).fill(0)]);

  /**
   * O que fazer hoje num exercício do plano, a partir da última recomendação válida.
   * Sem histórico: carga inicial e o mínimo da faixa em todas as séries.
   */
  function alvoDaSessao(cfg, ultima) {
    const series = cfg.series || 3;
    const inicial = { carga: cfg.cargaInicial, reps: Array(series).fill(cfg.min), origem: 'inicial', aviso: null };
    if (!ultima) return inicial;
    const ajustar = (reps) => completar(reps.map((r) => Math.max(cfg.min, Math.min(cfg.max, r))), series).map((r) => r || cfg.min);
    // Escolha do usuário vale mais que a sugestão.
    if (ultima.cargaEscolhida != null && Array.isArray(ultima.repsEscolhidas) && ultima.repsEscolhidas.length) {
      return { carga: Number(ultima.cargaEscolhida), reps: ajustar(ultima.repsEscolhidas), origem: 'ajustada', aviso: null };
    }
    const ref = ultima.cargaProxima ?? ultima.cargaAtual ?? cfg.cargaInicial;
    if (ultima.acao === ACOES.STOP_AND_REVIEW) {
      return { carga: ultima.cargaAtual ?? cfg.cargaInicial, reps: Array(series).fill(cfg.min), origem: 'revisar', aviso: 'Houve dor na última vez. Avalie antes de fazer este exercício.' };
    }
    if (Array.isArray(ultima.repsProximas) && ultima.repsProximas.length) {
      return { carga: Number(ref), reps: ajustar(ultima.repsProximas), origem: 'recomendada', aviso: ultima.requerRevisao ? ultima.motivo : null };
    }
    // Revisão manual pendente: repete a carga de referência e as reps da última vez, dentro da faixa.
    return { carga: Number(ref), reps: ajustar(ultima.repsAtuais || []), origem: 'revisar', aviso: ultima.motivo };
  }

  /* ---------- Análise histórica ---------- */

  /**
   * `sessoes`: as sessões de UM exercício em ordem cronológica:
   *   [{ data, carga, reps: [..], valida }]  (valida = mesma carga nas séries, execução ok, sem dor)
   * Devolve { status: 'sem_dados'|'evolucao'|'estavel'|'estagnado'|'regressao', motivo, queda }.
   */
  function analisarHistorico(sessoes, { limiarEstagnacao = 3 } = {}) {
    const v = (sessoes || []).filter((s) => s.valida && s.carga > 0 && s.reps && s.reps.length);
    if (v.length < 2) return { status: 'sem_dados', motivo: 'Ainda poucas sessões para comparar.', queda: false };
    const total = (s) => s.reps.reduce((t, r) => t + r, 0);
    const mesma = (a, b) => mil(a.carga) === mil(b.carga);
    const ult = v[v.length - 1], ant = v[v.length - 2];

    // Queda: mesma carga, menos repetições (depois de subir a carga, cair as reps é natural).
    const queda = mesma(ult, ant) && total(ult) < total(ant);

    // Estagnação: N intervalos seguidos sem progresso, com a mesma carga (N+1 sessões).
    if (v.length >= limiarEstagnacao + 1) {
      const janela = v.slice(-(limiarEstagnacao + 1));
      const mesmaCarga = janela.every((s) => mesma(s, janela[0]));
      const semProgresso = janela.slice(1).every((s, i) => total(s) <= total(janela[i]));
      if (mesmaCarga && semProgresso) {
        return { status: 'estagnado', motivo: `${limiarEstagnacao} sessões seguidas sem progresso com ${fmt(ult.carga)} kg. Vale avaliar sono, recuperação, técnica e programação.`, queda };
      }
    }
    // Regressão: duas quedas seguidas em condições comparáveis.
    if (v.length >= 3) {
      const [a, b, c] = v.slice(-3);
      if (mesma(a, b) && mesma(b, c) && total(b) < total(a) && total(c) < total(b)) {
        return { status: 'regressao', motivo: 'Duas quedas seguidas com a mesma carga. Avalie recuperação antes de insistir.', queda };
      }
    }
    if (mil(ult.carga) > mil(ant.carga)) return { status: 'evolucao', motivo: 'Carga aumentou.', queda };
    if (mesma(ult, ant) && total(ult) > total(ant)) return { status: 'evolucao', motivo: `+${total(ult) - total(ant)} repetições com a mesma carga.`, queda };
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

  /** 1RM estimado (Epley). É uma estimativa: não é um recorde real de uma repetição. */
  function umRM(carga, reps) {
    if (!(carga > 0) || !(reps > 0)) return 0;
    return carga * (1 + reps / 30);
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

  return {
    VERSAO_ALGORITMO, ACOES, ROTULOS,
    calcularProgressao, avaliarExercicio, alvoDaSessao, distribuirReps, cargaVizinha,
    analisarHistorico, fadigaAcumulada,
    progressoMeta, referenciaMensal, umRM, volume,
    dataFinal, sessoesPrevistasAte, tempoDoPlano, proximoTreino, somarDias, diasEntre,
  };
}));
