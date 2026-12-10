import { lazy, Suspense, useEffect, useState } from "react";
import { Logo } from "./components/Logo.tsx";
import { OFFLINE_TEXT, useOfflineState } from "./lib/pwa.ts";
import { Help } from "./pages/Help.tsx";
import { Home } from "./pages/Home.tsx";
import { Receive } from "./pages/Receive.tsx";
import { Send } from "./pages/Send.tsx";
import { SettingsPage } from "./pages/Settings.tsx";

const Lab = lazy(() => import("./pages/Lab.tsx"));

const ROUTES = [
  { path: "/send", label: "Send" },
  { path: "/receive", label: "Receive" },
  { path: "/lab", label: "Lab" },
  { path: "/help", label: "Help" },
  { path: "/settings", label: "Settings" },
];

function useRoute(): string {
  const read = (): string => window.location.hash.replace(/^#/, "") || "/";
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = (): void => {
      setRoute(read());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

export function App() {
  const route = useRoute();
  const offline = useOfflineState();
  const page = route.split("?")[0]!;
  useEffect(() => {
    const label = ROUTES.find((r) => r.path === page)?.label;
    document.title = label ? `${label} - PhotonTransfer` : "PhotonTransfer";
  }, [page]);
  return (
    <div className="shell">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <a className="brand" href="#/" aria-label="PhotonTransfer home">
          <Logo />
          <span>PhotonTransfer</span>
        </a>
        <nav className="nav" aria-label="Main">
          {ROUTES.map((r) => (
            <a key={r.path} href={`#${r.path}`} aria-current={page === r.path ? "page" : undefined}>
              {r.label}
            </a>
          ))}
        </nav>
      </header>
      <main className="main" id="main" tabIndex={-1}>
        {page === "/" && <Home />}
        {page === "/send" && <Send />}
        {page === "/receive" && <Receive />}
        {page === "/lab" && (
          <Suspense fallback={<p className="muted">Loading the lab...</p>}>
            <Lab />
          </Suspense>
        )}
        {page === "/help" && <Help />}
        {page === "/settings" && <SettingsPage />}
        {!["/", ...ROUTES.map((r) => r.path)].includes(page) && (
          <div className="stack">
            <h2>Page not found</h2>
            <a className="btn" href="#/">
              Back to start
            </a>
          </div>
        )}
      </main>
      <footer className="footer">
        <span data-testid="offline-state" data-state={offline}>
          <i className={`dot ${offline}`} aria-hidden="true" />
          {OFFLINE_TEXT[offline]}
        </span>
        <span>No accounts. No uploads. No tracking.</span>
        <span className="mono">POTP v1</span>
      </footer>
    </div>
  );
}
