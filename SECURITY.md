# Política de seguridad

## Reportar una vulnerabilidad

**No abras un issue público** para vulnerabilidades. Usa el botón **Security → Report a vulnerability** de este repositorio en GitHub (reporte privado). Intentaremos responder en pocos días.

## Qué cubre

- Autenticación y verificación de tokens (`server.ts`).
- Reglas de Firestore (`firestore.rules`).
- Protección contra SSRF en los motores Open-Source (`server/netSafety.ts`).
- Manejo de claves BYOK (Gemini / Hugging Face): viven en `sessionStorage` y cabeceras HTTPS; nunca van a Firestore. Si el usuario lo permite, se guardan **cifradas (AES-256-GCM)** en el disco del servidor para sincronizarlas entre dispositivos (`server/userData.ts`).
- Almacenamiento de audios por usuario (`DATA_DIR`), aislamiento por cuenta y cuotas.
- API REST pública (`server/publicApi.ts`, `src/components/ApiAccessModal.tsx`):
  - Las claves `rsn_...` son aleatorias de 256 bits y se muestran una sola vez; en disco (`DATA_DIR/api-keys/store.json`) solo se guarda su hash SHA-256.
  - Una clave solo da acceso a `/api/v1`: no permite leer la biblioteca ni los ajustes, y la API nunca devuelve la clave de Gemini.
  - La revocación es inmediata. Las claves **no caducan**: revoca las que no uses.
  - El audio se devuelve en la propia respuesta; no se crea ningún enlace público.
- Conector MCP y servidor OAuth 2.1 (`server/mcpServer.ts`, `server/mcpOAuth.ts`, `src/components/OAuthConsent.tsx`):
  - Un token MCP solo permite llamar a `generate_speech` y `generate_dialogue` (scope `tts`); no da acceso a la biblioteca, a los ajustes ni a las claves guardadas, que el servidor usa internamente y nunca devuelve.
  - Los tokens de acceso son HMAC sin estado (clave derivada de `VAULT_SECRET`), duran 1 h y **no se pueden revocar antes de expirar**. Los refresh tokens duran 30 días, se guardan con hash SHA-256 en `DATA_DIR/oauth/store.json` y rotan en cada uso; `/revoke` los invalida.
  - Los enlaces `/mcp/audio/<id>.wav` son públicos (sin sesión), con id aleatorio no adivinable, y caducan a las 24 h: no compartas el enlace si el audio es sensible.
  - El registro dinámico de clientes (`/register`) se limita a 30 por hora e IP, exige `redirect_uris` `https` (o `http` en localhost) y admite como máximo 5000 clientes. PKCE S256 obligatorio; los códigos de autorización son de un solo uso (5 min).
  - La página de consentimiento (`/oauth/consent`) se sirve con `X-Frame-Options: DENY` contra clickjacking, y requiere iniciar sesión con Google.
  - Con `trust proxy: loopback`, la IP del cliente se toma del proxy local; no expongas el puerto directamente a internet.

## Buenas prácticas al desplegar

- Mantén `ALLOW_SERVER_FALLBACK_KEY=false` en despliegues públicos.
- Publica detrás de HTTPS (túnel o proxy) y deja `HOST=127.0.0.1` si el proxy está en la misma máquina.
- Despliega las reglas de `firestore.rules` y añade solo tus dominios en Firebase Authentication → Authorized domains.
- Nunca subas un archivo `.env` al repositorio.
- Genera un `VAULT_SECRET` propio, respáldalo junto con `DATA_DIR` y no lo compartas. Además de los ajustes cifrados, `VAULT_SECRET` firma los tokens de acceso OAuth: rotarlo invalida todos los tokens de acceso MCP y deja ilegibles los ajustes ya guardados.
- Guarda las claves de la API REST solo en el servidor que las usa (variable de entorno o gestor de secretos), nunca en código de navegador, apps móviles ni repositorios; usa una por sistema.
- Define `PUBLIC_URL` con tu dominio `https` si usas el conector MCP.
