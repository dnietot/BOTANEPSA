const leadFields = [
  { key: "nombre", label: "Nombre" },
  { key: "empresa", label: "Empresa" },
  { key: "cargo", label: "Cargo" },
  { key: "email", label: "Email" },
  { key: "telefono", label: "Telefono / WhatsApp" },
  { key: "ubicacion", label: "Ubicacion" },
  { key: "servicio", label: "Servicio de interes" },
  { key: "activo", label: "Activo o proyecto" },
  { key: "proposito", label: "Proposito del avaluo" },
  { key: "inquietud", label: "Inquietud o necesidad" }
];

const state = {
  lead: {},
  history: [],
  completed: false,
  leadSubmitted: false,
  busy: false
};

const messages = document.querySelector("#messages");
const chatForm = document.querySelector("#chatForm");
const chatInput = document.querySelector("#chatInput");
const sendButton = document.querySelector("#sendButton");
const leadSummary = document.querySelector("#leadSummary");
const resetButton = document.querySelector("#resetButton");
const submitLeadButton = document.querySelector("#submitLeadButton");
const downloadButton = document.querySelector("#downloadButton");
const leadStatus = document.querySelector("#leadStatus");

function addMessage(role, text) {
  const node = document.createElement("div");
  node.className = `message ${role}`;
  node.textContent = text;
  messages.appendChild(node);
  messages.scrollTop = messages.scrollHeight;
}

function missingFields() {
  return leadFields.filter((field) => !String(state.lead[field.key] || "").trim());
}

function renderLead() {
  leadSummary.innerHTML = "";
  leadFields.forEach((field) => {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    const desc = document.createElement("dd");
    term.textContent = field.label;
    desc.textContent = state.lead[field.key] || "Pendiente";
    row.append(term, desc);
    leadSummary.appendChild(row);
  });

  const missing = missingFields();
  state.completed = missing.length === 0;
  submitLeadButton.disabled = !state.completed || state.leadSubmitted || state.busy;
  leadStatus.textContent = state.leadSubmitted
    ? "Lead enviado."
    : state.completed
      ? "Lead completo."
      : `Pendiente: ${missing.slice(0, 3).map((field) => field.label).join(", ")}${missing.length > 3 ? "..." : ""}`;
}

function setBusy(value) {
  state.busy = value;
  chatInput.disabled = value;
  sendButton.disabled = value;
  resetButton.disabled = value;
  submitLeadButton.disabled = value || !state.completed || state.leadSubmitted;
}

async function postJson(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Error HTTP ${response.status}`);
  }
  return data;
}

async function submitLeadToServer() {
  const payload = {
    ...state.lead,
    source: "Bot ANEPSA",
    createdAt: new Date().toISOString()
  };

  const data = await postJson("/api/leads", payload);
  state.leadSubmitted = true;
  renderLead();
  return data;
}

async function chatWithOpenAI(text) {
  setBusy(true);
  try {
    const data = await postJson("/api/chat", {
      message: text,
      lead: state.lead,
      history: state.history.slice(-12)
    });

    state.lead = { ...state.lead, ...(data.lead || {}) };
    state.completed = Boolean(data.completed) || missingFields().length === 0;
    renderLead();

    state.history.push({ role: "user", content: text });
    state.history.push({ role: "assistant", content: data.answer });
    addMessage("bot", data.answer);

    if (state.completed && !state.leadSubmitted) {
      try {
        await submitLeadToServer();
        addMessage("bot", "He registrado la solicitud para seguimiento del equipo de ANEPSA.");
      } catch (error) {
        addMessage("system", `El lead esta completo, pero no pude guardarlo: ${error.message}`);
      }
    }
  } catch (error) {
    addMessage("system", error.message);
  } finally {
    setBusy(false);
    chatInput.focus();
  }
}

function downloadLead() {
  const blob = new Blob([JSON.stringify(state.lead, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `lead-anepsa-${Date.now()}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

function resetConversation() {
  state.lead = {};
  state.history = [];
  state.completed = false;
  state.leadSubmitted = false;
  state.busy = false;
  messages.innerHTML = "";
  renderLead();
  addMessage("bot", "Hola, soy el asistente virtual de ANEPSA. Cuentame que necesitas valuar y con que proposito; con eso perfilo tu solicitud para cotizacion.");
  chatInput.focus();
}

chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const value = chatInput.value.trim();
  if (!value || state.busy) return;
  addMessage("user", value);
  chatInput.value = "";
  chatWithOpenAI(value);
});

resetButton.addEventListener("click", resetConversation);

submitLeadButton.addEventListener("click", async () => {
  if (!state.completed || state.leadSubmitted || state.busy) return;
  setBusy(true);
  try {
    await submitLeadToServer();
    addMessage("bot", "Lead enviado para seguimiento.");
  } catch (error) {
    addMessage("system", error.message);
  } finally {
    setBusy(false);
  }
});

downloadButton.addEventListener("click", downloadLead);

resetConversation();
