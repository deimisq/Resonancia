import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import OAuthConsent from "./components/OAuthConsent.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    {window.location.pathname === "/oauth/consent" ? <OAuthConsent /> : <App />}
  </ErrorBoundary>
);
