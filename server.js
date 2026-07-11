const crypto = require("crypto");
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.PORT || 3000);
const LEADS_EMAIL = process.env.LEADS_EMAIL || "";
const RESEND_API_KEY = process.env.RESEND_API_KEY || "";
const FROM_EMAIL = process.env.FROM_EMAIL || "Bot ANEPSA <onboarding@resend.dev>";
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const OPENAI_VECTOR_STORE_ID = process.env.OPENAI_VECTOR_STORE_ID || "";
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-5.6-luna";
const OPENAI_REASONING_EFFORT = process.env.OPENAI_REASONING_EFFORT || "low";

const REQUIRED_FIELDS = [
  "nombre",
  "empresa",
  "cargo",
  "email",
  "telefono",
  "ubicacion",
  "servicio",
  "activo",
  "proposito",
  "inquietud"
];

const FIELD_LABELS = {
  nombre: "Nombre",
  empresa: "Empresa",
  cargo: "Cargo",
  email: "Email",
  telefono: "Telefono / WhatsApp",
  ubicacion: "Ubicacion",
  servicio: "Servicio de interes",
  activo: "Activo o proyecto",
  proposito: "Proposito del avaluo",
  inquietud: "Inquietud o necesidad"
};

const publicFiles = {
  "/": "index.html",
  "/index.html": "index.html",
  "/styles.css": "styles.css",
  "/app.js": "app.js"
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, headers);
  res.end(body);
}

function sendJson(res, status, body) {
  send(res, status, JSON.stringify(body), { "Content-Type": "application/json; charset=utf-8" });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}"));
      } catch (error) {
        reject(error);
      }
    });
  });
}

function loadPortfolioContext() {
  const filePath = path.join(__dirname, "portfolio_text.txt");
  if (!fs.existsSync(filePath)) return "";
  return fs.readFileSync(filePath, "utf8").slice(0, 45000);
}

function missingLeadFields(lead) {
  return REQUIRED_FIELDS.filter((key) => !String(lead?.[key] || "").trim());
}

function safeJsonParse(text) {
  const cleaned = String(text || "")
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch (error) {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw error;
  }
}

function getResponseText(data) {
  if (data && typeof data.output_text === "string" && data.output_text.trim()) {
    return data.output_text;
  }

  const parts = [];
  for (const item of data?.output || []) {
    for (const content of item.content || []) {
      if (typeof content.text === "string") parts.push(content.text);
      if (typeof content.output_text === "string") parts.push(content.output_text);
      if (typeof content?.text?.value === "string") parts.push(content.text.value);
    }
  }
  return parts.join("\n").trim();
}

function mergeKnownLead(currentLead, extractedLead) {
  const merged = { ...currentLead };
  for (const key of REQUIRED_FIELDS) {
    const value = String(extractedLead?.[key] || "").trim();
    if (value) merged[key] = value;
  }
  return merged;
}

function leadEmailText(lead) {
  return [
    "Nuevo lead capturado desde el bot de ANEPSA.",
    "",
    ...REQUIRED_FIELDS.map((key) => `${FIELD_LABELS[key]}: ${lead[key] || ""}`),
    "",
    `Fuente: ${lead.source || "Bot ANEPSA"}`,
    `Fecha: ${lead.createdAt || new Date().toISOString()}`
  ].join("\n");
}

async function sendLeadEmail(lead) {
  if (!RESEND_API_KEY || !LEADS_EMAIL) {
    return { skipped: true, reason: "RESEND_API_KEY o LEADS_EMAIL no configurado" };
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from: FROM_EMAIL,
      to: [LEADS_EMAIL],
      subject: `Nuevo lead ANEPSA - ${lead.empresa || lead.nombre || "Sin nombre"}`,
      text: leadEmailText(lead)
    })
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Resend error ${response.status}: ${text}`);
  }

  return response.json();
}

function supportsReasoning(model) {
  return /^(gpt-5|o\d)/i.test(model);
}

function safetyIdentifier(lead) {
  const seed = String(lead?.email || lead?.telefono || lead?.nombre || "").trim().toLowerCase();
  if (!seed) return undefined;
  return crypto.createHash("sha256").update(seed).digest("hex").slice(0, 64);
}

async function converseWithOpenAI({ message, lead, history }) {
  if (!OPENAI_API_KEY) {
    const error = new Error("OPENAI_API_KEY no configurada");
    error.status = 503;
    throw error;
  }

  const currentLead = lead || {};
  const portfolioContext = OPENAI_VECTOR_STORE_ID ? "" : loadPortfolioContext();
  const tools = OPENAI_VECTOR_STORE_ID
    ? [{ type: "file_search", vector_store_ids: [OPENAI_VECTOR_STORE_ID] }]
    : undefined;

  const conversation = Array.isArray(history)
    ? history.slice(-12).map((item) => `${item.role}: ${item.content}`).join("\n")
    : "";

  const body = {
    model: OPENAI_MODEL,
    store: false,
    instructions: [
      "Eres el asistente comercial de ANEPSA Mexico.",
      "Responde en espanol con tono claro, consultivo y profesional.",
      "Tu objetivo es orientar sobre servicios de valuacion, avaluos y control de activo fijo, y captar solicitudes calificadas para cotizacion.",
      "Usa el contexto de ANEPSA como fuente principal. Si no tienes informacion suficiente, dilo con naturalidad y pide el dato exacto que falta.",
      "Debes recopilar estos campos: nombre, empresa, cargo, email, telefono, ubicacion, servicio, activo, proposito, inquietud.",
      "Pregunta maximo dos datos faltantes por turno.",
      "Siempre atiende primero la inquietud del usuario con una orientacion util; despues pide los datos faltantes.",
      "No inventes precios, tiempos de entrega, requisitos legales definitivos, certificaciones, garantias ni condiciones no incluidas en la informacion disponible.",
      "Si el usuario pregunta por validez oficial, menciona solo las dependencias y usos presentes en el contexto, y sugiere validar el caso con un asesor.",
      "Si el usuario pide vender, comprar, asegurar, registrar fiscalmente o reportar contablemente un activo, pide tipo de activo, ubicacion y proposito.",
      "Cuando el caso requiera alcance o documentacion especifica, ofrece canalizarlo con un asesor de ANEPSA.",
      "Devuelve unicamente JSON valido sin markdown.",
      "Estructura exacta: {\"answer\":\"mensaje para el usuario\",\"lead\":{\"nombre\":\"\",\"empresa\":\"\",\"cargo\":\"\",\"email\":\"\",\"telefono\":\"\",\"ubicacion\":\"\",\"servicio\":\"\",\"activo\":\"\",\"proposito\":\"\",\"inquietud\":\"\"},\"missingFields\":[\"campo\"],\"completed\":false}.",
      "En lead conserva cadenas vacias para campos desconocidos; completa solo campos conocidos o inferidos con confianza.",
      "completed debe ser true solo cuando esten completos todos los campos requeridos."
    ].join(" "),
    input: [
      {
        role: "user",
        content: [
          {
            type: "input_text",
            text: [
              portfolioContext ? `Contexto ANEPSA:\n${portfolioContext}` : "",
              conversation ? `Conversacion reciente:\n${conversation}` : "",
              `Datos actuales del lead: ${JSON.stringify(currentLead)}`,
              `Campos requeridos: ${REQUIRED_FIELDS.map((key) => `${key} (${FIELD_LABELS[key]})`).join(", ")}`,
              `Mensaje del usuario: ${message}`
            ].filter(Boolean).join("\n\n")
          }
        ]
      }
    ],
    text: {
      format: {
        type: "json_schema",
        name: "anepsa_bot_response",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            answer: { type: "string" },
            lead: {
              type: "object",
              additionalProperties: false,
              properties: Object.fromEntries(REQUIRED_FIELDS.map((key) => [key, { type: "string" }])),
              required: REQUIRED_FIELDS
            },
            missingFields: {
              type: "array",
              items: { type: "string", enum: REQUIRED_FIELDS }
            },
            completed: { type: "boolean" }
          },
          required: ["answer", "lead", "missingFields", "completed"]
        }
      }
    },
    ...(tools ? { tools } : {})
  };

  if (supportsReasoning(OPENAI_MODEL)) {
    body.reasoning = { effort: OPENAI_REASONING_EFFORT };
  }

  const stableUserId = safetyIdentifier(currentLead);
  if (stableUserId) {
    body.safety_identifier = stableUserId;
  }

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${OPENAI_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`OpenAI error ${response.status}: ${text}`);
  }

  const data = await response.json();
  const parsed = safeJsonParse(getResponseText(data) || "{}");
  const mergedLead = mergeKnownLead(currentLead, parsed.lead || {});
  const missingFields = missingLeadFields(mergedLead);

  return {
    answer: parsed.answer || "Puedo ayudarte a perfilar tu solicitud de avaluo. Cuentame que tipo de activo necesitas valuar y con que proposito.",
    lead: mergedLead,
    missingFields,
    completed: missingFields.length === 0
  };
}

function saveLead(lead) {
  const dataDir = path.join(__dirname, "data");
  const filePath = path.join(dataDir, "leads.json");
  fs.mkdirSync(dataDir, { recursive: true });
  const existing = fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, "utf8")) : [];
  existing.push(lead);
  fs.writeFileSync(filePath, JSON.stringify(existing, null, 2));
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/api/health") {
    sendJson(res, 200, {
      ok: true,
      openaiConfigured: Boolean(OPENAI_API_KEY),
      model: OPENAI_MODEL
    });
    return;
  }

  if (req.method === "POST" && req.url === "/api/leads") {
    try {
      const lead = await readJson(req);
      const missing = missingLeadFields(lead);
      if (missing.length) {
        sendJson(res, 400, { ok: false, missing });
        return;
      }

      const savedLead = { ...lead, createdAt: lead.createdAt || new Date().toISOString() };
      saveLead(savedLead);
      const email = await sendLeadEmail(savedLead);
      sendJson(res, 200, { ok: true, email });
    } catch (error) {
      sendJson(res, 500, { ok: false, error: error.message });
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/chat") {
    try {
      const body = await readJson(req);
      const result = await converseWithOpenAI({
        message: body.message || "",
        lead: body.lead || {},
        history: body.history || []
      });
      sendJson(res, 200, { ok: true, ...result });
    } catch (error) {
      sendJson(res, error.status || 500, { ok: false, error: error.message });
    }
    return;
  }

  if (req.method === "GET" && publicFiles[req.url]) {
    const filePath = path.join(__dirname, publicFiles[req.url]);
    const ext = path.extname(filePath);
    const type = ext === ".css" ? "text/css" : ext === ".js" ? "text/javascript" : "text/html";
    send(res, 200, fs.readFileSync(filePath), { "Content-Type": `${type}; charset=utf-8` });
    return;
  }

  send(res, 404, "Not found", { "Content-Type": "text/plain; charset=utf-8" });
});

server.listen(PORT, () => {
  console.log(`Bot ANEPSA disponible en http://localhost:${PORT}`);
});
