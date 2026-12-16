/**
 * CONFIGURAÇÃO DA API (Google Apps Script Web App)
 * Cole abaixo a URL gerada ao implantar o Code.gs como App da Web.
 * Se deixar vazio (""), o sistema roda em modo local/demonstração para testes.
 */
const API_URL = "https://script.google.com/macros/s/AKfycbxiPPt4LEg5sj0CMsodJfhzFfjB5JUZdLIlJYW9KrImVYZ-s8a09pU5ucmj-Im5pYrNoA/exec";

// Meta semanal padrão: 42 horas = 2520 minutos (5 dias úteis = 8h24m ou 504 min/dia)
const META_SEMANAL_MIN = 42 * 60;
const META_DIARIA_UTIL_MIN = META_SEMANAL_MIN / 5; // 504 minutos (08:24)

// Referência diária parcial solicitada (8h = 480 min) para indicar extra (>8h) ou devendo (<8h) no dia
const REF_DIARIA_PARCIAL_MIN = 8 * 60; // 480 minutos (08:00)

const DIAS_SEMANA_PT = [
  "Domingo",
  "Segunda-feira",
  "Terça-feira",
  "Quarta-feira",
  "Quinta-feira",
  "Sexta-feira",
  "Sábado"
];

let currentUser = null;
let currentCycle = null;
let cycleDays = [];

// Base de exemplo para modo demonstração caso API_URL ainda não esteja configurada
const DEMO_EFETIVO = [
  { matricula: "1001", nome: "João da Silva Santos", cargo: "Analista de Dados", status: "Ativo" },
  { matricula: "1002", nome: "Maria José Oliveira", cargo: "Coordenadora Operacional", status: "Ativo" }
];

// ==========================================
// GERENCIAMENTO DE TEMA (LIGHT / DARK)
// ==========================================

function aplicarTema(tema) {
  document.documentElement.setAttribute("data-theme", tema);
  localStorage.setItem("ponto_theme", tema);

  const isDark = tema === "dark";
  document.querySelectorAll(".btn-theme").forEach(btn => {
    const icon = btn.querySelector(".theme-icon");
    const label = btn.querySelector(".theme-label");
    if (icon) icon.textContent = isDark ? "☀️" : "🌙";
    if (label) {
      label.textContent = btn.id === "btn-theme-login"
        ? (isDark ? "Tema Claro" : "Tema Escuro")
        : (isDark ? "Claro" : "Escuro");
    }
  });
}

function inicializarTema() {
  const salvo = localStorage.getItem("ponto_theme");
  const prefereEscuro = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  aplicarTema(salvo || (prefereEscuro ? "dark" : "light"));

  document.querySelectorAll(".btn-theme").forEach(btn => {
    btn.addEventListener("click", () => {
      const atual = document.documentElement.getAttribute("data-theme");
      aplicarTema(atual === "dark" ? "light" : "dark");
    });
  });
}

inicializarTema();

// ==========================================
// UTILITÁRIOS DE NORMALIZAÇÃO E TEMPO
// ==========================================

function normalizarTexto(texto) {
  if (!texto) return "";
  return String(texto)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

function hhmmParaMinutos(hhmm) {
  if (!hhmm || !hhmm.includes(":")) return null;
  const [h, m] = hhmm.split(":").map(Number);
  if (isNaN(h) || isNaN(m)) return null;
  return h * 60 + m;
}

function minutosParaHHMM(totalMin, mostrarSinal = false) {
  const sinal = totalMin < 0 ? "-" : (mostrarSinal && totalMin > 0 ? "+" : "");
  const abs = Math.abs(Math.round(totalMin));
  const horas = Math.floor(abs / 60);
  const mins = abs % 60;
  return `${sinal}${String(horas).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

function formatarDataISO(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatarDataBR(isoStr) {
  const [y, m, d] = isoStr.split("-");
  return `${d}/${m}/${y}`;
}

function showToast(msg) {
  const toast = document.getElementById("toast");
  toast.textContent = msg;
  toast.classList.remove("hidden");
  setTimeout(() => toast.classList.add("hidden"), 3200);
}

/**
 * Calcula o saldo parcial de um dia:
 * - Se for fim de semana (Sáb/Dom): 100% do tempo é hora extra.
 * - Se for dia útil (Seg a Sex): compara com 8h00 (480 min).
 *   > 8h00 => Extra (+HH:MM)
 *   < 8h00 => Devendo (-HH:MM)
 *   = 8h00 => 00:00 (Ok)
 */
function calcularSaldoParcialDia(totalMin, isWeekend) {
  if (totalMin <= 0) {
    return { diffMin: 0, texto: "00:00", classe: "neutral" };
  }

  if (isWeekend) {
    return {
      diffMin: totalMin,
      texto: `+${minutosParaHHMM(totalMin)} extra (FDS)`,
      classe: "extra-fds"
    };
  }

  const diff = totalMin - REF_DIARIA_PARCIAL_MIN;
  if (diff > 0) {
    return {
      diffMin: diff,
      texto: `+${minutosParaHHMM(diff)} extra`,
      classe: "positive"
    };
  } else if (diff < 0) {
    return {
      diffMin: diff,
      texto: `-${minutosParaHHMM(Math.abs(diff))} devendo`,
      classe: "negative"
    };
  } else {
    return {
      diffMin: 0,
      texto: "00:00 (8h exatas)",
      classe: "neutral"
    };
  }
}

// ==========================================
// CICLOS (DIA 21 DE UM MÊS A DIA 20 DO OUTRO)
// ==========================================

function gerarListaCiclos() {
  const hoje = new Date();
  let anoBase = hoje.getFullYear();
  let mesInicioVig = hoje.getDate() >= 21 ? hoje.getMonth() : hoje.getMonth() - 1;

  const ciclos = [];
  for (let offset = -6; offset <= 2; offset++) {
    const inicio = new Date(anoBase, mesInicioVig + offset, 21);
    const fim = new Date(inicio.getFullYear(), inicio.getMonth() + 1, 20);

    const id = `${formatarDataISO(inicio)}_${formatarDataISO(fim)}`;
    const label = `${formatarDataBR(formatarDataISO(inicio))} a ${formatarDataBR(formatarDataISO(fim))}`;
    ciclos.push({ id, label, inicio, fim, isAtual: offset === 0 });
  }
  return ciclos;
}

function popularSeletorCiclos() {
  const select = document.getElementById("cycle-select");
  const ciclos = gerarListaCiclos();
  select.innerHTML = "";

  ciclos.forEach(c => {
    const opt = document.createElement("option");
    opt.value = c.id;
    opt.textContent = c.isAtual ? `${c.label} (Atual)` : c.label;
    if (c.isAtual) opt.selected = true;
    select.appendChild(opt);
  });

  currentCycle = select.value;
  select.addEventListener("change", async (e) => {
    currentCycle = e.target.value;
    await carregarCicloSelecionado();
  });
}

function construirDiasDoCiclo(cycleId) {
  const [inicioStr, fimStr] = cycleId.split("_");
  const [iy, im, id] = inicioStr.split("-").map(Number);
  const [fy, fm, fd] = fimStr.split("-").map(Number);

  const dataInicio = new Date(iy, im - 1, id);
  const dataFim = new Date(fy, fm - 1, fd);

  const dias = [];
  let cursor = new Date(dataInicio);
  let semanaIndex = 1;

  while (cursor <= dataFim) {
    const dayOfWeek = cursor.getDay();
    if (dayOfWeek === 1 && dias.length > 0) {
      semanaIndex++;
    }

    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    dias.push({
      dataISO: formatarDataISO(cursor),
      dataBR: formatarDataBR(formatarDataISO(cursor)),
      diaSemanaNum: dayOfWeek,
      diaSemanaNome: DIAS_SEMANA_PT[dayOfWeek],
      isWeekend,
      semanaIndex,
      entrada: "",
      almoco: isWeekend ? "00:00" : "01:00",
      saida: "",
      totalMin: 0
    });

    cursor.setDate(cursor.getDate() + 1);
  }

  return dias;
}

// ==========================================
// AUTENTICAÇÃO (MATRÍCULA + NOME FLEXÍVEL)
// ==========================================

document.getElementById("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const matriculaInput = document.getElementById("matricula").value.trim();
  const nomeInput = document.getElementById("nome-completo").value.trim();
  const errorBox = document.getElementById("login-error");
  const btn = document.getElementById("btn-login");

  errorBox.classList.add("hidden");
  btn.disabled = true;
  btn.textContent = "Validando...";

  try {
    let colaborador = null;

    if (API_URL) {
      const url = `${API_URL}?action=login&matricula=${encodeURIComponent(matriculaInput)}&nome=${encodeURIComponent(nomeInput)}`;
      const resp = await fetch(url);
      const data = await resp.json();
      if (!data.success) {
        throw new Error(data.message || "Matrícula ou nome não conferem com o efetivo.");
      }
      colaborador = data.colaborador;
    } else {
      const nomeNorm = normalizarTexto(nomeInput);
      const encontrado = DEMO_EFETIVO.find(
        item =>
          String(item.matricula).trim() === matriculaInput &&
          normalizarTexto(item.nome) === nomeNorm &&
          normalizarTexto(item.status) === "ativo"
      );
      if (!encontrado) {
        throw new Error("Colaborador não encontrado. (Modo Demo: use Matrícula 1001 e Nome 'João da Silva Santos')");
      }
      colaborador = encontrado;
    }

    currentUser = colaborador;
    iniciarPainel();
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Entrar no Sistema";
  }
});

document.getElementById("btn-logout").addEventListener("click", () => {
  currentUser = null;
  document.getElementById("dashboard-view").classList.add("hidden");
  document.getElementById("login-view").classList.remove("hidden");
  document.getElementById("login-form").reset();
});

async function iniciarPainel() {
  document.getElementById("login-view").classList.add("hidden");
  document.getElementById("dashboard-view").classList.remove("hidden");

  document.getElementById("user-name-display").textContent = currentUser.nome;
  document.getElementById("user-meta-display").textContent =
    `Matrícula: ${currentUser.matricula} | Cargo/Setor: ${currentUser.cargo || "Não informado"}`;

  popularSeletorCiclos();
  await carregarCicloSelecionado();
}

// ==========================================
// CONTROLE DO FORMULÁRIO DE DATA ESCOLHIDA
// ==========================================

function configurarLimitsDataCiclo() {
  const [inicioStr, fimStr] = currentCycle.split("_");
  const dateInput = document.getElementById("entry-date");
  dateInput.min = inicioStr;
  dateInput.max = fimStr;

  const hojeISO = formatarDataISO(new Date());
  if (hojeISO >= inicioStr && hojeISO <= fimStr) {
    dateInput.value = hojeISO;
  } else {
    dateInput.value = inicioStr;
  }

  aoAlterarDataFormulario();
}

function aoAlterarDataFormulario() {
  const dataISO = document.getElementById("entry-date").value;
  const previewDiaEl = document.getElementById("entry-day-preview");
  const almocoInput = document.getElementById("entry-almoco");
  const entradaInput = document.getElementById("entry-entrada");
  const saidaInput = document.getElementById("entry-saida");
  const btnAdd = document.getElementById("btn-add-entry");

  const diaObj = cycleDays.find(d => d.dataISO === dataISO);
  if (!diaObj) {
    previewDiaEl.innerHTML = `<span class="text-warning">Fora do ciclo</span>`;
    atualizarPreviewTotalFormulario();
    return;
  }

  const badge = diaObj.isWeekend
    ? `<span class="badge-type badge-extra">Extra (FDS)</span>`
    : `<span class="badge-type badge-normal">Sem. ${diaObj.semanaIndex}</span>`;

  previewDiaEl.innerHTML = `<span>${diaObj.diaSemanaNome}</span> ${badge}`;

  if (diaObj.entrada || diaObj.saida) {
    entradaInput.value = diaObj.entrada;
    almocoInput.value = diaObj.almoco;
    saidaInput.value = diaObj.saida;
    btnAdd.textContent = "Atualizar Horário";
  } else {
    entradaInput.value = "";
    saidaInput.value = "";
    almocoInput.value = diaObj.isWeekend ? "00:00" : "01:00";
    btnAdd.textContent = "Lançar Horário";
  }

  atualizarPreviewTotalFormulario();
}

function atualizarPreviewTotalFormulario() {
  const dataISO = document.getElementById("entry-date").value;
  const diaObj = cycleDays.find(d => d.dataISO === dataISO);
  const isWeekend = diaObj ? diaObj.isWeekend : false;

  const ent = document.getElementById("entry-entrada").value;
  const alm = document.getElementById("entry-almoco").value;
  const sai = document.getElementById("entry-saida").value;

  const totalMin = calcularMinutosValores(ent, alm, sai);
  const saldoInfo = calcularSaldoParcialDia(totalMin, isWeekend);

  const previewEl = document.getElementById("entry-total-preview");
  previewEl.innerHTML = `
    <span>${minutosParaHHMM(totalMin)}</span>
    <small class="saldo-pill ${saldoInfo.classe}">${saldoInfo.texto}</small>
  `;
}

document.getElementById("entry-date").addEventListener("change", aoAlterarDataFormulario);
document.getElementById("entry-entrada").addEventListener("input", atualizarPreviewTotalFormulario);
document.getElementById("entry-almoco").addEventListener("input", atualizarPreviewTotalFormulario);
document.getElementById("entry-saida").addEventListener("input", atualizarPreviewTotalFormulario);

document.getElementById("btn-clear-form").addEventListener("click", () => {
  document.getElementById("entry-entrada").value = "";
  document.getElementById("entry-saida").value = "";
  const dataISO = document.getElementById("entry-date").value;
  const diaObj = cycleDays.find(d => d.dataISO === dataISO);
  document.getElementById("entry-almoco").value = diaObj && diaObj.isWeekend ? "00:00" : "01:00";
  document.getElementById("btn-add-entry").textContent = "Lançar Horário";
  atualizarPreviewTotalFormulario();
});

document.getElementById("entry-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const dataISO = document.getElementById("entry-date").value;
  const entrada = document.getElementById("entry-entrada").value;
  const almoco = document.getElementById("entry-almoco").value || "00:00";
  const saida = document.getElementById("entry-saida").value;

  const diaObj = cycleDays.find(d => d.dataISO === dataISO);
  if (!diaObj) {
    showToast("Selecione uma data válida dentro do ciclo atual.");
    return;
  }

  if (!entrada || !saida) {
    showToast("Informe os horários de entrada e saída.");
    return;
  }

  diaObj.entrada = entrada;
  diaObj.almoco = almoco;
  diaObj.saida = saida;

  recalcularTudo();
  renderizarTabela();
  document.getElementById("save-status").textContent = "Alterações não salvas na planilha";
  document.getElementById("btn-add-entry").textContent = "Atualizar Horário";
  showToast(`Horário registrado para ${diaObj.dataBR} (${diaObj.diaSemanaNome}).`);
});

// ==========================================
// CARREGAMENTO E SALVAMENTO DE REGISTROS
// ==========================================

async function carregarCicloSelecionado() {
  cycleDays = construirDiasDoCiclo(currentCycle);
  let registrosSalvos = [];

  if (API_URL) {
    try {
      const url = `${API_URL}?action=getRegistros&matricula=${encodeURIComponent(currentUser.matricula)}&ciclo=${encodeURIComponent(currentCycle)}`;
      const resp = await fetch(url);
      const data = await resp.json();
      if (data.success && Array.isArray(data.registros)) {
        registrosSalvos = data.registros;
      }
    } catch (err) {
      showToast("Erro ao buscar registros da planilha.");
    }
  } else {
    const key = `ponto_${currentUser.matricula}_${currentCycle}`;
    const raw = localStorage.getItem(key);
    if (raw) registrosSalvos = JSON.parse(raw);
  }

  registrosSalvos.forEach(reg => {
    const dia = cycleDays.find(d => d.dataISO === reg.dataISO);
    if (dia) {
      dia.entrada = reg.entrada || "";
      dia.almoco = reg.almoco || (dia.isWeekend ? "00:00" : "01:00");
      dia.saida = reg.saida || "";
    }
  });

  recalcularTudo();
  renderizarTabela();
  configurarLimitsDataCiclo();
}

document.getElementById("btn-save-all").addEventListener("click", async () => {
  const btn = document.getElementById("btn-save-all");
  const statusEl = document.getElementById("save-status");
  btn.disabled = true;
  statusEl.textContent = "Salvando...";

  const payloadRegistros = cycleDays
    .filter(d => d.entrada && d.saida)
    .map(d => ({
      ciclo: currentCycle,
      matricula: currentUser.matricula,
      nome: currentUser.nome,
      dataISO: d.dataISO,
      dataBR: d.dataBR,
      diaSemana: d.diaSemanaNome,
      entrada: d.entrada,
      almoco: d.almoco,
      saida: d.saida,
      totalHoras: minutosParaHHMM(d.totalMin),
      totalMinutos: d.totalMin,
      tipo: d.isWeekend ? "Extra Fim de Semana" : "Normal"
    }));

  try {
    if (API_URL) {
      const resp = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "saveRegistros",
          matricula: currentUser.matricula,
          ciclo: currentCycle,
          registros: payloadRegistros
        })
      });
      const result = await resp.json();
      if (!result.success) throw new Error(result.message || "Falha ao salvar.");
    } else {
      const key = `ponto_${currentUser.matricula}_${currentCycle}`;
      localStorage.setItem(key, JSON.stringify(payloadRegistros));
    }

    statusEl.textContent = `Salvo às ${new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
    showToast("Registros salvos com sucesso!");
  } catch (err) {
    statusEl.textContent = "Erro ao salvar";
    showToast(err.message);
  } finally {
    btn.disabled = false;
  }
});

// ==========================================
// CÁLCULOS DE META, SEMANA E HORAS EXTRAS
// ==========================================

function calcularMinutosValores(entradaStr, almocoStr, saidaStr) {
  const ent = hhmmParaMinutos(entradaStr);
  const sai = hhmmParaMinutos(saidaStr);
  const alm = hhmmParaMinutos(almocoStr) || 0;

  if (ent === null || sai === null) return 0;
  let diff = sai - ent - alm;
  if (sai < ent) {
    diff = (24 * 60 - ent) + sai - alm;
  }
  return Math.max(0, diff);
}

function recalcularTudo() {
  let diasUteisCount = 0;
  let totalMinNormais = 0;
  let totalMinExtrasFds = 0;
  let totalMinExtrasDiarias = 0;

  const semanasMap = new Map();

  cycleDays.forEach(dia => {
    dia.totalMin = calcularMinutosValores(dia.entrada, dia.almoco, dia.saida);

    if (!dia.isWeekend) {
      diasUteisCount++;
      totalMinNormais += dia.totalMin;
      if (dia.totalMin > REF_DIARIA_PARCIAL_MIN) {
        totalMinExtrasDiarias += (dia.totalMin - REF_DIARIA_PARCIAL_MIN);
      }
    } else {
      totalMinExtrasFds += dia.totalMin;
    }

    if (!semanasMap.has(dia.semanaIndex)) {
      semanasMap.set(dia.semanaIndex, {
        index: dia.semanaIndex,
        inicioBR: dia.dataBR,
        fimBR: dia.dataBR,
        diasUteis: 0,
        minNormais: 0,
        minExtrasFds: 0
      });
    }
    const sem = semanasMap.get(dia.semanaIndex);
    sem.fimBR = dia.dataBR;
    if (!dia.isWeekend) {
      sem.diasUteis++;
      sem.minNormais += dia.totalMin;
    } else {
      sem.minExtrasFds += dia.totalMin;
    }
  });

  const metaCicloMin = Math.round(diasUteisCount * META_DIARIA_UTIL_MIN);
  const saldoCicloMin = totalMinNormais - metaCicloMin;
  const pct = metaCicloMin > 0 ? Math.min(100, Math.round((totalMinNormais / metaCicloMin) * 100)) : 0;

  document.getElementById("dias-uteis-count").textContent = diasUteisCount;
  document.getElementById("meta-ciclo-display").textContent = minutosParaHHMM(metaCicloMin);
  document.getElementById("horas-normais-display").textContent = minutosParaHHMM(totalMinNormais);
  document.getElementById("progresso-ciclo-bar").style.width = `${pct}%`;
  document.getElementById("progresso-ciclo-pct").textContent = `${pct}% da meta concluída`;

  const saldoEl = document.getElementById("saldo-ciclo-display");
  const statusMetaEl = document.getElementById("status-meta-ciclo");
  saldoEl.textContent = minutosParaHHMM(saldoCicloMin, true);

  if (saldoCicloMin >= 0) {
    saldoEl.className = "card-value text-success";
    statusMetaEl.textContent = saldoCicloMin === 0
      ? "Meta exata do ciclo atingida!"
      : `Meta batida! Excedente de ${minutosParaHHMM(saldoCicloMin)}`;
  } else {
    saldoEl.className = "card-value text-warning";
    statusMetaEl.textContent = `Faltam ${minutosParaHHMM(Math.abs(saldoCicloMin))} para bater a meta`;
  }

  const totalExtrasCombinado = totalMinExtrasFds + totalMinExtrasDiarias;
  document.getElementById("horas-extras-total-display").textContent = minutosParaHHMM(totalExtrasCombinado);
  document.getElementById("horas-extras-detalhe").textContent =
    `FDS: ${minutosParaHHMM(totalMinExtrasFds)} | Diário (+8h): ${minutosParaHHMM(totalMinExtrasDiarias)}`;

  renderizarCardsSemanais(Array.from(semanasMap.values()));
}

function renderizarCardsSemanais(semanas) {
  const container = document.getElementById("weekly-cards-container");
  container.innerHTML = "";

  semanas.forEach(sem => {
    const metaSemanaMin = Math.round(sem.diasUteis * META_DIARIA_UTIL_MIN);
    const diff = sem.minNormais - metaSemanaMin;

    let statusHtml = "";
    if (sem.diasUteis === 0) {
      statusHtml = `<span class="text-extra">Apenas fim de semana</span>`;
    } else if (diff >= 0) {
      statusHtml = `<span class="text-success">Meta batida (+${minutosParaHHMM(diff)})</span>`;
    } else {
      statusHtml = `<span class="text-warning">Faltam ${minutosParaHHMM(Math.abs(diff))} (Meta: ${minutosParaHHMM(metaSemanaMin)})</span>`;
    }

    const extraInfo = sem.minExtrasFds > 0
      ? `<div class="week-meta-info text-extra">+ ${minutosParaHHMM(sem.minExtrasFds)} extra (FDS)</div>`
      : "";

    const card = document.createElement("div");
    card.className = "week-card";
    card.innerHTML = `
      <div class="week-card-header">
        <span class="week-title">Semana ${sem.index}</span>
        <span class="week-dates">${sem.inicioBR.slice(0, 5)} a ${sem.fimBR.slice(0, 5)}</span>
      </div>
      <div class="week-hours">${minutosParaHHMM(sem.minNormais)}</div>
      <div class="week-meta-info">${statusHtml}</div>
      ${extraInfo}
    `;
    container.appendChild(card);
  });
}

// ==========================================
// RENDERIZAÇÃO DA LISTA DE DIAS LANÇADOS
// ==========================================

function renderizarTabela() {
  const tbody = document.getElementById("timesheet-body");
  tbody.innerHTML = "";

  const diasLancados = cycleDays.filter(d => d.entrada && d.saida);

  if (diasLancados.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="10" class="empty-state-cell">
          Nenhum horário lançado neste ciclo ainda. Escolha uma data acima para começar.
        </td>
      </tr>
    `;
    return;
  }

  diasLancados.forEach(dia => {
    const tr = document.createElement("tr");
    if (dia.isWeekend) tr.classList.add("row-weekend");

    const badge = dia.isWeekend
      ? `<span class="badge-type badge-extra">Hora Extra (FDS)</span>`
      : `<span class="badge-type badge-normal">Dia Útil</span>`;

    const saldoInfo = calcularSaldoParcialDia(dia.totalMin, dia.isWeekend);

    tr.innerHTML = `
      <td data-label="Data"><strong>${dia.dataBR}</strong></td>
      <td data-label="Dia da Semana">${dia.diaSemanaNome}</td>
      <td data-label="Semana">Semana ${dia.semanaIndex}</td>
      <td data-label="Tipo">${badge}</td>
      <td data-label="Entrada">${dia.entrada}</td>
      <td data-label="Almoço">${dia.almoco}</td>
      <td data-label="Saída">${dia.saida}</td>
      <td data-label="Total do Dia" class="day-total ${dia.isWeekend ? 'text-extra' : ''}">
        ${minutosParaHHMM(dia.totalMin)}
      </td>
      <td data-label="Saldo Dia (Ref. 8h)">
        <span class="saldo-pill ${saldoInfo.classe}">${saldoInfo.texto}</span>
      </td>
      <td data-label="Ações">
        <div class="row-actions">
          <button type="button" class="btn-link-edit" data-iso="${dia.dataISO}">Editar</button>
          <button type="button" class="btn-clear-row" data-iso="${dia.dataISO}">Excluir</button>
        </div>
      </td>
    `;

    tbody.appendChild(tr);
  });

  tbody.querySelectorAll(".btn-link-edit").forEach(btn => {
    btn.addEventListener("click", (e) => {
      const iso = e.target.dataset.iso;
      const dateInput = document.getElementById("entry-date");
      dateInput.value = iso;
      aoAlterarDataFormulario();
      dateInput.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  });

  tbody.querySelectorAll(".btn-clear-row").forEach(btn => {
    btn.addEventListener("click", (e) => {
      const iso = e.target.dataset.iso;
      const diaObj = cycleDays.find(d => d.dataISO === iso);
      if (!diaObj) return;

      diaObj.entrada = "";
      diaObj.saida = "";
      diaObj.almoco = diaObj.isWeekend ? "00:00" : "01:00";

      recalcularTudo();
      renderizarTabela();
      if (document.getElementById("entry-date").value === iso) {
        aoAlterarDataFormulario();
      }
      document.getElementById("save-status").textContent = "Alterações não salvas na planilha";
    });
  });
}
