# Bot ANEPSA

Bot web para captar solicitudes de avaluos y servicios de ANEPSA. Esta version trabaja directo con OpenAI: no incluye modo demo ni respuestas locales inventadas.

## Que hace

- Conversa con el visitante sobre servicios de ANEPSA.
- Captura datos del lead: contacto, empresa, ubicacion, servicio, activo/proyecto y proposito.
- Usa OpenAI Responses API con salida JSON estructurada.
- Guarda leads completos en `data/leads.json`.
- Puede enviar leads por correo con Resend si se configura `RESEND_API_KEY`.

## Probar localmente

Configura las variables necesarias y arranca el servidor:

```bash
set OPENAI_API_KEY=tu_clave
set OPENAI_MODEL=gpt-5.6-luna
npm start
```

Luego abre:

```text
http://localhost:3000
```

Sin `OPENAI_API_KEY`, el chat respondera con error de configuracion.

## Variables para Render

Minimas:

```text
OPENAI_API_KEY=pegar_en_render_no_en_github
OPENAI_MODEL=gpt-5.6-luna
OPENAI_REASONING_EFFORT=low
```

Para envio automatico de leads:

```text
LEADS_EMAIL=correo_destino
RESEND_API_KEY=clave_de_resend
FROM_EMAIL=Bot ANEPSA <onboarding@resend.dev>
```

Opcional para busqueda documental:

```text
OPENAI_VECTOR_STORE_ID=vs_xxxxxxxxx
```

Si no se configura `OPENAI_VECTOR_STORE_ID`, el bot usa `portfolio_text.txt` como contexto base de ANEPSA.

## GitHub

Repositorio remoto previsto:

```text
https://github.com/dnietot/BOTANEPSA.git
```

No subas claves a GitHub. Las claves deben ir en variables de entorno de Render.
