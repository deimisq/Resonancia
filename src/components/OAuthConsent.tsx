import { useEffect, useState } from "react";
import { onAuthStateChanged, User } from "firebase/auth";
import { Loader2, LogIn } from "lucide-react";
import { auth, signInWithGoogle } from "../lib/firebase";

const btn = "px-5 py-2.5 text-sm font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-60";

export default function OAuthConsent() {
  const reqId = new URLSearchParams(window.location.search).get("req") || "";
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [info, setInfo] = useState<{ clientName: string; redirectHost: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => onAuthStateChanged(auth, setUser), []);

  const call = async (path: string, init?: RequestInit) => {
    const res = await fetch(path, {
      ...init,
      headers: { Authorization: `Bearer ${await user!.getIdToken()}`, "Content-Type": "application/json" },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Error inesperado.");
    return data;
  };

  useEffect(() => {
    if (!user || !reqId) return;
    call(`/api/oauth/request/${encodeURIComponent(reqId)}`).then(setInfo).catch((e) => setError(e.message));
  }, [user]);

  const decide = async (action: "approve" | "deny") => {
    setBusy(true);
    try {
      const { redirectUrl } = await call(`/api/oauth/${action}`, { method: "POST", body: JSON.stringify({ req: reqId }) });
      window.location.href = redirectUrl;
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  let body;
  if (!reqId) body = <p className="text-sm text-red-600">Solicitud no válida.</p>;
  else if (error) body = <p className="text-sm text-red-600">{error}</p>;
  else if (user === undefined || (user && !info)) body = <Loader2 className="w-5 h-5 animate-spin text-slate-400" />;
  else if (!user)
    body = (
      <button type="button" className={`${btn} inline-flex items-center gap-2 text-white bg-blue-600 hover:bg-blue-700`} onClick={() => signInWithGoogle().catch((e) => setError(e.message))}>
        <LogIn className="w-4 h-4" /> Continuar con Google
      </button>
    );
  else
    body = (
      <>
        <p className="text-sm text-slate-700">
          <strong>{info!.clientName}</strong> quiere generar audio con tu cuenta de Resonancia (usará tu clave de Gemini sincronizada).
        </p>
        <p className="text-xs text-slate-500">Volverás a: {info!.redirectHost}</p>
        <div className="flex gap-3 pt-2">
          <button type="button" disabled={busy} className={`${btn} text-white bg-blue-600 hover:bg-blue-700`} onClick={() => decide("approve")}>Autorizar</button>
          <button type="button" disabled={busy} className={`${btn} text-slate-700 bg-white border border-slate-200 hover:border-slate-300`} onClick={() => decide("deny")}>Cancelar</button>
        </div>
      </>
    );

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-3">
        <h1 className="font-semibold text-slate-900">Conectar con Resonancia</h1>
        {body}
      </div>
    </div>
  );
}
