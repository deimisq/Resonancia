import React, { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { AlertTriangle, Check, Copy, ExternalLink, Loader2, Terminal, Trash2, X } from "lucide-react";
import { ApiKeyInfo, createApiKey, listApiKeys, revokeApiKey } from "../lib/cloudSync";

interface ApiAccessModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User;
  hasSyncedKey: boolean;
}

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "Error inesperado. Inténtalo de nuevo.";

export const ApiAccessModal: React.FC<ApiAccessModalProps> = ({
  isOpen,
  onClose,
  user,
  hasSyncedKey,
}) => {
  // `undefined` = loading, `null` = API disabled on the server.
  const [keys, setKeys] = useState<ApiKeyInfo[] | null | undefined>(undefined);
  const [listError, setListError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [newKey, setNewKey] = useState<{ id: string; key: string } | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const loadKeys = async () => {
    setKeys(undefined);
    setListError(null);
    try {
      setKeys(await listApiKeys(user));
    } catch (error) {
      setListError(errorText(error));
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    loadKeys();
  }, [isOpen, user.uid]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setActionError(null);
    try {
      const { key, ...info } = await createApiKey(user, name.trim());
      setNewKey({ id: info.id, key });
      setCopyState("idle");
      setName("");
      // If the list never loaded, reload it instead of showing only the new key.
      if (keys) setKeys([...keys, info]);
      else await loadKeys();
    } catch (error) {
      setActionError(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (id: string) => {
    if (confirmId !== id) {
      setConfirmId(id);
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      await revokeApiKey(user, id);
      setKeys((prev) => prev?.filter((k) => k.id !== id));
      // Hide the one-time key only if it is the one just revoked: it cannot be shown again.
      setNewKey((prev) => (prev?.id === id ? null : prev));
    } catch (error) {
      setActionError(errorText(error));
    } finally {
      setConfirmId(null);
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!newKey) return;
    try {
      await navigator.clipboard.writeText(newKey.key);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  };

  const curlExample = `curl --fail-with-body ${window.location.origin}/api/v1/speech \\
  -H "Authorization: Bearer $RESONANCIA_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"text":"Hola desde la API","voice":"Kore"}' \\
  -o audio.wav`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="api-access-modal-title"
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full shadow-lg overflow-hidden my-auto max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-blue-50 text-blue-700 shrink-0">
              <Terminal className="w-4 h-4" />
            </div>
            <div>
              <h2 id="api-access-modal-title" className="text-base font-semibold text-slate-900">
                Acceso API
              </h2>
              <p className="text-xs text-slate-500">
                Genera audio desde otros sistemas, de servidor a servidor.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto flex-1">
          {keys === null ? (
            <p role="alert" className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5">
              La API no está activada en este servidor (falta VAULT_SECRET).
            </p>
          ) : (
            <>
              {!hasSyncedKey && (
                <div className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5 leading-relaxed">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    La API usa tu clave de Gemini guardada en el servidor. Guárdala en{" "}
                    <strong>Gestionar clave Gemini</strong> con la casilla{" "}
                    <strong>Recordar en todos mis dispositivos</strong> marcada.
                  </span>
                </div>
              )}

              <form onSubmit={handleCreate}>
                <label htmlFor="api-key-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Nombre de la nueva clave
                </label>
                <div className="flex gap-2">
                  <input
                    id="api-key-name"
                    type="text"
                    required
                    maxLength={60}
                    autoFocus
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="p. ej. Servidor de producción"
                    className="flex-1 min-w-0 px-3 py-2 text-sm text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={busy || !name.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Crear clave</span>
                  </button>
                </div>
              </form>

              {actionError && (
                <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2.5">
                  {actionError}
                </p>
              )}

              {newKey && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3.5 space-y-2">
                  <label htmlFor="api-new-key" className="block text-xs font-semibold text-emerald-900">
                    Tu nueva clave API
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="api-new-key"
                      readOnly
                      value={newKey.key}
                      onFocus={(e) => e.target.select()}
                      className="flex-1 min-w-0 px-3 py-2 text-xs font-mono text-slate-900 bg-white border border-emerald-200 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors cursor-pointer"
                    >
                      {copyState === "copied" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copyState === "copied" ? "Copiada" : "Copiar"}</span>
                    </button>
                  </div>
                  {copyState === "failed" && (
                    <p role="alert" className="text-xs text-red-700">
                      No se pudo copiar. Selecciona la clave y cópiala manualmente.
                    </p>
                  )}
                  <p className="text-xs text-emerald-900">
                    Cópiala ahora y guárdala en un lugar seguro: <strong>no se volverá a mostrar</strong>.
                  </p>
                </div>
              )}

              <section className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-700">Tus claves</h3>
                {listError ? (
                  <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2.5 space-y-1">
                    <p>{listError}</p>
                    <button type="button" onClick={loadKeys} className="font-semibold underline cursor-pointer">
                      Reintentar
                    </button>
                  </div>
                ) : keys === undefined ? (
                  <p className="text-xs text-slate-500 flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Cargando claves...</span>
                  </p>
                ) : keys.length === 0 ? (
                  <p className="text-xs text-slate-500">Todavía no tienes claves API.</p>
                ) : (
                  <ul className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                    {keys.map((k) => (
                      <li key={k.id} className="flex items-center justify-between gap-3 px-3 py-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-800 truncate">{k.name}</p>
                          <p className="text-xs text-slate-500">
                            <span className="font-mono">{k.prefix}…</span> · creada el{" "}
                            {new Date(k.createdAt).toLocaleDateString("es")}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRevoke(k.id)}
                          disabled={busy}
                          aria-label={`${confirmId === k.id ? "Confirmar revocación de" : "Revocar"} ${k.name}`}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                            confirmId === k.id ? "text-white bg-red-700 hover:bg-red-800" : "text-red-700 hover:bg-red-50"
                          }`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{confirmId === k.id ? "Confirmar" : "Revocar"}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {confirmId && (
                  <p role="alert" className="text-xs text-red-700">
                    Pulsa «Confirmar» para revocarla. Las aplicaciones que la usen dejarán de funcionar de inmediato.
                  </p>
                )}
              </section>

              <section className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-700">Ejemplo</h3>
                <pre className="text-[11px] leading-relaxed font-mono bg-slate-900 text-slate-100 rounded-lg p-3 overflow-x-auto">
                  {curlExample}
                </pre>
              </section>
            </>
          )}

          <a
            href="https://github.com/deimisq/Resonancia#api-rest"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
          >
            <span>Documentación: sección «API REST» del README</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>
    </div>
  );
};
