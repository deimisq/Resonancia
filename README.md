<p align="center"><img src="public/logo.svg" width="96" alt="Resonancia"></p>

<h1 align="center">Resonancia</h1>

<p align="center">
  Estudio web de síntesis de voz emotiva con IA: locuciones expresivas, diálogos multi-personaje y lotes de frases descargables.
</p>

<p align="center">
  <a href="https://resonancia.sentrait.com.uy"><b>▶ Usar Resonancia ahora: resonancia.sentrait.com.uy</b></a>
</p>

<p align="center">
  <a href="https://github.com/sponsors/deimisq"><img alt="Apoyar en GitHub Sponsors" src="https://img.shields.io/badge/%E2%99%A5-Apoyar%20el%20proyecto-ea4aaa.svg"></a>
  <a href="LICENSE"><img alt="Licencia MIT" src="https://img.shields.io/badge/licencia-MIT-blue.svg"></a>
  <img alt="Node 22+" src="https://img.shields.io/badge/node-22%2B-339933.svg">
  <img alt="Versión" src="https://img.shields.io/badge/versi%C3%B3n-1.7.0-4f46e5.svg">
</p>

---

## ¿Qué es?

Resonancia es una aplicación **full-stack** (React 19 + TypeScript + Express + Firebase + Gemini TTS) pensada para publicarse en internet con **cuentas separadas por usuario** y arquitectura **BYOK** (*Bring Your Own Key*): cada persona entra con Google y usa **su propia clave de Gemini**, de modo que el servidor no asume costes ni guarda credenciales.

## Úsala sin instalar nada

Hay una instancia pública en **<https://resonancia.sentrait.com.uy>**:

1. Entra con tu cuenta de Google (el correo debe estar verificado).
2. Pega tu propia clave gratuita de [Google AI Studio](https://aistudio.google.com/apikey), o configura un motor Open-Source gratuito (Hugging Face).
3. Genera audios. Tu biblioteca, tus ajustes y tus audios te siguen en cualquier dispositivo donde inicies sesión.

> La instancia pública es un servicio hecho por una persona, sin garantías de disponibilidad. Si te sirve, puedes [apoyar al creador](https://github.com/sponsors/deimisq). Si prefieres control total, instálala en tu propio servidor (más abajo).

## Características

- **Locución expresiva**: 5 voces (`Kore`, `Zephyr`, `Puck`, `Charon`, `Fenrir`), 8 registros emocionales, intensidad y cadencia, marcadores `<breath>`, `<laugh>`, `<gasp>` y mejora prosódica asistida por IA.
- **Diálogos**: hasta 8 personajes con dirección emocional independiente; el servidor agrupa y concatena los fragmentos en un único WAV.
- **Lotes por frases**: detección por numeración o con IA, reintentos ante límites de cuota y descarga en **ZIP** (`.wav`/`.mp3`).
- **Clonación de voz**
  - *Gratuita*: motores **Open-Source** vía Hugging Face Spaces (Chatterbox, F5-TTS) o tu propio endpoint (Google Colab / Gradio / REST) con una muestra de tu voz.
  - *Gemini Voices API*: con frase de consentimiento grabada (requiere clave Gemini de pago, Tier 1+).
- **Reproductor con forma de onda**, velocidad ajustable y descarga.
- **Conector MCP (Claude y ChatGPT)**: genera locuciones y diálogos desde el chat con `<PUBLIC_URL>/mcp` y autenticación OAuth 2.1 (ver [Conectar con Claude y ChatGPT](#conectar-con-claude-y-chatgpt-mcp)).
- **API REST**: genera audio desde otros sistemas con claves API revocables (ver [API REST](#api-rest)).
- **Sincronización entre dispositivos**: biblioteca (Firestore), **audios generados** y **ajustes de API** (claves y motores) disponibles en cualquier PC donde inicies sesión; con caché local en IndexedDB.

## Inicio rápido (local)

Requisitos: **Node.js 22+**, un proyecto de Firebase (ver abajo) y una [clave de Google AI Studio](https://aistudio.google.com/apikey).

```bash
git clone https://github.com/deimisq/Resonancia.git
cd Resonancia
npm install
cp .env.example .env     # en PowerShell: Copy-Item .env.example .env
npm run dev              # http://localhost:3000
```

Otros comandos: `npm run lint` (tipos), `npm test` (tests del servidor), `npm run build`, `npm start` (producción).

## Configurar Firebase

Este repo trae la configuración **pública** del proyecto de su autor en `firebase-applet-config.json`. Si haces un fork o tu propia instancia, crea el tuyo:

1. En la [consola de Firebase](https://console.firebase.google.com) crea un proyecto y registra una **app web** (`</>`); copia el bloque `firebaseConfig`.
2. **Authentication → Sign-in method**: habilita **Google**. En **Settings → Authorized domains** añade tu dominio público.
3. **Firestore Database**: crea la base `(default)` en modo producción.
4. **Reglas**: pega el contenido de [`firestore.rules`](firestore.rules) en la pestaña *Reglas* y publica.
5. **Índice compuesto**: en *Índices → Compuestos* crea `takes` · ámbito *Colección* · `ownerId` ascendente + `createdAt` descendente (equivale a [`firestore.indexes.json`](firestore.indexes.json)). Sin él, la biblioteca falla.
6. Pon tus valores en `firebase-applet-config.json` (o en las variables `VITE_FIREBASE_*` y `FIREBASE_PROJECT_ID`, que tienen prioridad).

> Las claves web de Firebase son públicas por diseño; la protección real son las reglas de Firestore y los dominios autorizados.

## Variables de entorno

| Variable | Por defecto | Para qué sirve |
|---|---|---|
| `PORT` | `3000` | Puerto del servidor |
| `HOST` | `0.0.0.0` | Interfaz de escucha (`127.0.0.1` si hay túnel/proxy local) |
| `FIREBASE_PROJECT_ID` | del `firebase-applet-config.json` | Proyecto con el que se verifican los tokens |
| `ALLOW_SERVER_FALLBACK_KEY` | `false` | Permite usar `GEMINI_API_KEY` del servidor si el usuario no trae la suya. **Déjalo en `false` en público** |
| `GEMINI_API_KEY` | — | Solo si el anterior es `true` |
| `GEMINI_TTS_MODEL`, `GEMINI_TTS_LITE_MODEL`, `GEMINI_TEXT_MODEL` | ver `server.ts` | Sobrescribe los modelos de Gemini si Google los renombra |
| `DATA_DIR` | `./data` | Carpeta de audios y ajustes cifrados de los usuarios (en el LXC: `/var/lib/resonancia`) |
| `VAULT_SECRET` | — | Secreto para cifrar los ajustes de los usuarios (`openssl rand -hex 32`). Sin él, solo se sincronizan los audios, no las claves, y el conector MCP y la API REST quedan desactivados. También firma los tokens de acceso OAuth |
| `PUBLIC_URL` | `http://localhost:PORT` | URL pública del servidor, sin barra final (emisor OAuth y enlaces de audio del conector MCP). En producción debe ser tu dominio `https` |
| `USER_QUOTA_MB` | `300` | Espacio de audio máximo por usuario |
| `VITE_FIREBASE_*` | — | Sobrescriben la config web de Firebase (ver `.env.example`) |

## Despliegue en un servidor Linux (LXC / VM)

Probado en **Ubuntu 24.04** (LXC de 1 GB de RAM). Como root dentro del servidor:

```bash
apt-get update && apt-get install -y curl
curl -fsSL https://raw.githubusercontent.com/deimisq/Resonancia/main/deploy/install.sh | bash
```

[`deploy/install.sh`](deploy/install.sh) es idempotente: instala Node 22, crea el usuario `resonancia`, clona en `/opt/resonancia`, compila, crea `/etc/resonancia.env` (solo si no existe) y registra el servicio systemd [`resonancia`](deploy/resonancia.service). **Para actualizar, vuelve a ejecutarlo.**

```bash
systemctl status resonancia
journalctl -u resonancia -f
```

El instalador también genera `VAULT_SECRET` y crea `/var/lib/resonancia`. **Respalda ambos** (`/etc/resonancia.env` y esa carpeta): ahí viven los audios y los ajustes de los usuarios; sin el secreto, los ajustes guardados no se pueden recuperar (y todos los tokens del conector MCP dejan de ser válidos).

Para el conector MCP añade `PUBLIC_URL=https://tu-dominio` a `/etc/resonancia.env` (o ejecuta el instalador con `PUBLIC_URL=https://tu-dominio bash install.sh`) y reinicia con `systemctl restart resonancia`.

El servicio escucha en `127.0.0.1:3000`. Para publicarlo, apunta un **túnel de Cloudflare** (o cualquier proxy inverso con HTTPS) a `http://localhost:3000` y añade el dominio en *Authorized domains* de Firebase.

## Arquitectura

```
Navegador (React + Vite)
  ├── Firebase Auth (Google, correo verificado obligatorio)
  ├── Cloud Firestore  users/{uid}, users/{uid}/private/info, users/{uid}/takes/{id}
  ├── IndexedDB (caché de audio y muestras, aislada por usuario)
  └── sessionStorage (claves BYOK de la sesión: Gemini / HF / Bearer)
        │  X-Firebase-Auth + X-Gemini-Key / X-HF-Token / X-OpenSource-Token
        ▼
Servidor Express (server.ts)
  ├── Verifica el ID token (firebase-admin) y limita 45 req/min por usuario
  ├── Proxy a Gemini TTS y a motores Open-Source (Gradio / REST)
  ├── Nube del usuario en disco (DATA_DIR): audios + ajustes cifrados con AES-256-GCM
  ├── Servidor MCP (/mcp) + servidor de autorización OAuth 2.1 (si hay VAULT_SECRET)
  ├── API REST (/api/v1) con claves API revocables (si hay VAULT_SECRET)
  └── Sirve el frontend compilado (dist/) en producción
```

```
src/            Frontend (App.tsx, components/, lib/, types/)
server.ts       API Express y rutas
server/         Helpers del servidor: netSafety.ts (anti-SSRF), wav.ts, openSource.ts, userData.ts (nube/cifrado), mcpServer.ts y mcpOAuth.ts (conector MCP y OAuth), publicApi.ts (API REST) y synth.ts (síntesis compartida) + tests
deploy/         Instalador y unidad systemd
public/         Logo, iconos, manifest e imagen para compartir
firestore.rules Reglas de seguridad de Firestore
```

## Seguridad

- Las claves de los usuarios **nunca van a Firestore**. Para que te sigan entre dispositivos, se guardan **cifradas (AES-256-GCM, clave derivada por usuario de `VAULT_SECRET`)** en el disco del servidor y puedes desactivarlo con la casilla *Recordar en todos mis dispositivos* del modal de clave (al desmarcarla se borra la copia). El operador del servidor, que posee `VAULT_SECRET`, técnicamente podría descifrarlas: usa una instancia en la que confíes o instala la tuya.
- El conector MCP usa tokens OAuth que solo permiten llamar a las dos herramientas de voz; ver [SECURITY.md](SECURITY.md).
- Los audios de cada usuario se guardan en el servidor, aislados por cuenta, con cuota por usuario (`USER_QUOTA_MB`).
- Reglas de Firestore por propietario con correo verificado, validación de esquema y de tamaños ([`security_spec.md`](security_spec.md)).
- Defensa contra **SSRF** en los endpoints externos: solo HTTPS, bloqueo de IPs privadas y comprobación de DNS en cada conexión, incluidas redirecciones.
- Los cuerpos JSON se leen **después** de autenticar; cabecera CSP en modo `Report-Only` (actívala cuando verifiques tu dominio).

Para reportar vulnerabilidades, consulta [SECURITY.md](SECURITY.md).

## Licencia y avisos de terceros

El código de Resonancia se publica bajo licencia **[MIT](LICENSE)** © 2026 Deimis Quintanilla. Las dependencias npm de producción usan licencias permisivas (MIT, Apache-2.0, ISC, BSD, 0BSD); no hay componentes copyleft que afecten a la distribución.

Servicios y modelos externos que **no** forman parte de este repositorio y tienen sus propias condiciones:

- **Google Gemini / Firebase**: sujetos a sus términos de uso y a la política de uso aceptable de la IA generativa.
- **Hugging Face Spaces** (Chatterbox, F5-TTS, etc.): cada Space y modelo tiene su propia licencia; algunos modelos (por ejemplo, pesos preentrenados de F5-TTS) pueden ser de **uso no comercial**. Revísalas antes de un uso comercial.
- **Tipografías** (Outfit, Plus Jakarta Sans, JetBrains Mono): SIL Open Font License, cargadas desde Google Fonts.

### Uso responsable de la clonación de voz

Clona **solo tu propia voz** o la de personas que hayan dado su consentimiento expreso. Suplantar la identidad de alguien o producir audio engañoso puede ser ilegal y va contra los términos de los proveedores. Quien opere una instancia es responsable del uso que se haga de ella.

## Apoyar el proyecto

Resonancia es gratuita y de código abierto. Si te resulta útil y quieres ayudar a mantenerla (servidor, tiempo de desarrollo), puedes apoyar al creador en **[GitHub Sponsors](https://github.com/sponsors/deimisq)**. ¡Gracias!

## Contribuir y versiones

Lee [CONTRIBUTING.md](CONTRIBUTING.md). El historial de cambios está en [VERSIONING.md](VERSIONING.md).

## Conectar con Claude y ChatGPT (MCP)

Resonancia expone un servidor MCP remoto (Streamable HTTP, sin estado, solo `POST`) con OAuth 2.1 en `<PUBLIC_URL>/mcp`. En la instancia pública: `https://resonancia.sentrait.com.uy/mcp`.

**Requisitos**: `VAULT_SECRET` definido (si no, el conector no se monta), `PUBLIC_URL` correcta, y que el usuario haya guardado su clave de Gemini en Resonancia con *Recordar en todos mis dispositivos* activado: el conector usa esa clave de la nube cifrada.

- **Claude:** Settings → Connectors → Add custom connector → pega `<PUBLIC_URL>/mcp`.
- **ChatGPT:** Settings → Apps & Connectors → Advanced → Developer mode → Create connector, con autenticación OAuth y la misma URL.

Al conectar se abre la página de consentimiento (`/oauth/consent`): inicia sesión con Google y autoriza el acceso (scope `tts`).

**Herramientas**
- `generate_speech`: `text` (hasta 5000 caracteres), `voice` (`Kore`, `Zephyr`, `Puck`, `Charon`, `Fenrir`), `style` opcional y `lite` opcional.
- `generate_dialogue`: `speakers` (1 a 8) y `lines` (1 a 40, de hasta 2500 caracteres cada una).

**Salida y límites**: devuelve un enlace de descarga `<PUBLIC_URL>/mcp/audio/<id>.wav` válido 24 h (id aleatorio no adivinable, pero accesible sin sesión para quien tenga el enlace) y, si pesa menos de ~4 MB, el audio en línea. Comparte el límite de peticiones por usuario del resto de la API. El token de acceso dura 1 h y se renueva con un refresh token de 30 días (rotativo).

**Endpoints OAuth**: `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource/mcp`, `/register` (registro dinámico, 30/hora por IP), `/authorize` (PKCE S256), `/token` y `/revoke`. Detrás de un proxy, el servidor usa `trust proxy: loopback`, así que el proxy/túnel debe conectar desde la propia máquina.

## API REST

Para que otros sistemas generen audio. Está pensada para usarse **de servidor a servidor** (no envía cabeceras CORS). Base: `<PUBLIC_URL>/api/v1`.

**Requisitos**
- `VAULT_SECRET` definido en el servidor (si no, la API responde 404).
- Tu clave de Gemini guardada en Resonancia con *Recordar en todos mis dispositivos* activado: la API usa esa copia cifrada.

**Crear y revocar claves**: inicia sesión, pulsa **Acceso API**, pon un nombre y crea la clave (`rsn_...`). Se muestra **una sola vez**. Puedes tener hasta 10; al revocar una, deja de funcionar de inmediato.

### Endpoints

Todos requieren `Authorization: Bearer rsn_...`.

| Método y ruta | Cuerpo JSON | Respuesta |
|---|---|---|
| `GET /api/v1/voices` | — | `{"voices":["Kore","Zephyr","Puck","Charon","Fenrir"]}` |
| `POST /api/v1/speech` | `text` (1 a 5000), `voice` (opcional, por defecto `Kore`), `style` (opcional, máx. 500), `lite` (opcional, booleano) | Audio WAV |
| `POST /api/v1/dialogue` | `speakers` (1 a 8: `speaker` de 1 a 40 caracteres y único, `voice`, `style` opcional de máx. 500) y `lines` (1 a 40: `speaker` declarado y `text` de 1 a 2500); 15000 caracteres de texto en total | Audio WAV |

Las respuestas correctas son `200` con los bytes `audio/wav` en el cuerpo y la duración en la cabecera `X-Audio-Duration-Seconds`. Los campos desconocidos se rechazan.

### Ejemplos con curl

```bash
export RESONANCIA_API_KEY="rsn_..."
BASE="https://resonancia.sentrait.com.uy/api/v1"

curl --fail-with-body "$BASE/speech" \
  -H "Authorization: Bearer $RESONANCIA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"text":"Hola desde la API","voice":"Kore","style":"Tono alegre"}' \
  -o voz.wav

curl --fail-with-body "$BASE/dialogue" \
  -H "Authorization: Bearer $RESONANCIA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"speakers":[{"speaker":"Ana","voice":"Kore"},{"speaker":"Luis","voice":"Puck"}],
       "lines":[{"speaker":"Ana","text":"¿Listo?"},{"speaker":"Luis","text":"Listo."}]}' \
  -o dialogo.wav
```

Si la petición falla, el archivo de salida contiene el JSON del error.

### Node 22+

```js
import { writeFile } from "node:fs/promises";

const res = await fetch("https://resonancia.sentrait.com.uy/api/v1/speech", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${process.env.RESONANCIA_API_KEY}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ text: "Hola desde Node" }),
});
if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
await writeFile("voz.wav", Buffer.from(await res.arrayBuffer()));
```

### Python (con `requests`)

```python
import os
import requests

res = requests.post(
    "https://resonancia.sentrait.com.uy/api/v1/speech",
    headers={"Authorization": f"Bearer {os.environ['RESONANCIA_API_KEY']}"},
    json={"text": "Hola desde Python"},
    timeout=300,
)
if not res.ok:
    raise RuntimeError(f"{res.status_code}: {res.text}")
with open("voz.wav", "wb") as f:
    f.write(res.content)
```

### Errores

Se devuelven como JSON `{"error": "...", "retryAfterSeconds": 30}` (`retryAfterSeconds` solo cuando aplica).

| Código | Motivo |
|---|---|
| `400` | Datos no válidos o campos desconocidos |
| `401` | Clave ausente, no válida o revocada |
| `404` | API desactivada en el servidor (falta `VAULT_SECRET`) |
| `409` | No hay una clave de Gemini sincronizada |
| `429` | Límite alcanzado; espera lo que indique la cabecera `Retry-After` |
| `5xx` | Falló la generación |

### Límites

45 peticiones por minuto por usuario, compartidas entre la web, el conector MCP y la API. Un diálogo largo con 3 o más voces se genera por fragmentos y consume varias.

### Seguridad

- Guarda la clave en una variable de entorno o un gestor de secretos; nunca en código de navegador, apps móviles ni repositorios.
- Usa una clave distinta por sistema y revoca las que no uses: no caducan.
- Llama siempre por HTTPS. Más detalles en [SECURITY.md](SECURITY.md).
