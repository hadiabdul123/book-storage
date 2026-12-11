import type { Session } from "@supabase/supabase-js";
import { repairSignIn, withDeadline } from "./authRecovery";
import { UpdateNotice } from "./UpdateNotice";
import { type ReactNode, lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  HashRouter,
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import {
  BookOpen,
  LibraryBig,
  Menu,
  Search,
  Highlighter,
  Settings2,
  Cloud,
  CloudOff,
  RefreshCw,
  X,
  ArrowRight,
  NotebookPen,
} from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  cloud,
  startSync,
  subscribeSync,
  syncSnapshot,
  synchronize,
} from "./sync";
import { db } from "./db";
import { Library } from "./Library";
import { Notes } from "./Notes";
import { Settings } from "./Settings";
import { Reader } from "./Reader";
import { messageOf } from "./components";
import { connectionFailure } from "./accessPolicy";
import { authStorageKey } from "./authRecovery";
import { startResearchQueue } from "./research";
const Notebooks = lazy(() => import("./Notebooks").then(m => ({ default: m.Notebooks })));
const AffineTrial = lazy(() => import("./AffineTrial").then(m => ({ default: m.AffineTrial })));
const signInUnavailable = "Leafmark could not reach the sign-in service. Try again when the connection is available.";

export default function App() {
  return <HashRouter><AccessGate /><UpdateNotice /></HashRouter>;
}
function AccessGate() {
  const [authenticated, setAuthenticated] = useState(!cloud);
  const [checking, setChecking] = useState(!!cloud);
  const [authError, setAuthError] = useState("");
  const [localAccess, setLocalAccess] = useState<"" | "offline" | "unavailable" | "expired">("");
  const retryConnection = useRef(false);
  const generation = useRef(0);
  const authorizedUser = useRef<string | null>(null);
  const verify = useCallback(async (session: Session | null, unavailable = false) => {
    const request = ++generation.current;
    try {
      const bound = await db.meta.get("owner");
      if (request !== generation.current) return;
      // Check identity before offline fallback, including the cached identity
      // when refresh failed. A different account must never open this library.
      let cachedUser: string | undefined;
      try { cachedUser = JSON.parse(localStorage.getItem(authStorageKey) || "null")?.user?.id; } catch { /* No cached session. */ }
      const userId = session?.user.id || cachedUser;
      if (bound && userId && bound.value !== userId)
        throw new Error("This device contains another account's private library. Use the original account to keep your saved books.");
      const denied = (await db.meta.get("access-denied"))?.value === bound?.value;
      if (request !== generation.current) return;
      const allowLocal = !!bound?.value && !denied;
      if (allowLocal && (!navigator.onLine || !session)) {
        const reason = !navigator.onLine ? "offline" : unavailable ? "unavailable" : "expired";
        authorizedUser.current = null;
        retryConnection.current = reason !== "expired";
        setAuthenticated(true);
        setAuthError("");
        setLocalAccess(reason);
        return;
      }
      if (!session) { authorizedUser.current = null; setAuthenticated(false); return; }
      if (bound && bound.value !== session.user.id)
        throw new Error("This device contains another account's private library. Use the original account to keep your saved books.");
      const { data, error, status } = await cloud!.rpc("is_library_owner")
        .abortSignal(AbortSignal.timeout(12000));
      if (request !== generation.current) return;
      if (error) throw Object.assign(error, { status });
      if (data !== true) {
        await db.meta.put({ key: "access-denied", value: session.user.id });
        throw new Error("This account is not the configured library owner.");
      }
      await db.meta.put({ key: "owner", value: session.user.id });
      await db.meta.delete("access-denied");
      if (request !== generation.current) return;
      authorizedUser.current = session.user.id;
      retryConnection.current = false;
      setAuthError("");
      setAuthenticated(true);
      setLocalAccess("");
    } catch (error) {
      if (request === generation.current) {
        const bound = await db.meta.get("owner");
        const deniedOwner = (await db.meta.get("access-denied"))?.value;
        if (request !== generation.current) return;
        if (bound?.value && connectionFailure(error) && deniedOwner !== bound.value) {
          authorizedUser.current = null;
          retryConnection.current = true;
          setAuthenticated(true);
          setLocalAccess("unavailable");
          setAuthError("");
          return;
        }
        authorizedUser.current = null;
        retryConnection.current = false;
        setAuthenticated(false);
        setAuthError(connectionFailure(error) ? signInUnavailable : messageOf(error));
        throw error;
      }
    } finally {
      if (request === generation.current) setChecking(false);
    }
  }, []);
  useEffect(() => {
    if (!cloud) return;
    let active = true;
    let checkingSession = false;
    const check = async () => {
      if (checkingSession) return;
      checkingSession = true;
      const started = generation.current;
      try {
        const bound = await db.meta.get("owner");
        if (!navigator.onLine && bound?.value) {
          if (active) await verify(null);
          return;
        }
        const { data: { session }, error } = await withDeadline(cloud!.auth.getSession());
        if (error) throw error;
        if (active && started === generation.current) await verify(session);
      } catch (error) {
        if (active && started === generation.current) {
          // Refresh can reject an expired token or time out before verify runs.
          // verify(null) still checks the bound/cached account and denial marker.
          const bound = await db.meta.get("owner");
          if (!active || started !== generation.current) return;
          if (bound?.value) await verify(null, connectionFailure(error)).catch(() => {});
          else {
            setAuthError(connectionFailure(error) ? signInUnavailable : messageOf(error));
            setChecking(false);
          }
        }
      } finally {
        checkingSession = false;
      }
    };
    void check();
    const { data: { subscription } } = cloud.auth.onAuthStateChange((event, session) => {
      // Use the supplied session. Re-reading it after every event can race a
      // newer sign-in, and token refresh must not repeatedly gate the reader.
      if (event === "INITIAL_SESSION" || (event === "TOKEN_REFRESHED" && !retryConnection.current)) return;
      if (event === "SIGNED_IN" && session?.user.id === authorizedUser.current) return;
      setTimeout(() => { if (active) void verify(session).catch(() => {}); }, 0);
    });
    window.addEventListener("online", check);
    const retry = () => {
      if (retryConnection.current && navigator.onLine && document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", retry);
    window.addEventListener("focus", retry);
    const retryTimer = window.setInterval(retry, 30000);
    const offline = () => { if (active) void verify(null).catch(() => {}); };
    window.addEventListener("offline", offline);
    return () => {
      active = false;
      generation.current++;
      subscription.unsubscribe();
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", retry);
      window.removeEventListener("focus", retry);
      window.clearInterval(retryTimer);
      window.removeEventListener("offline", offline);
    };
  }, [verify]);
  const cloudReady = authenticated && !localAccess;
  useEffect(() => { if (cloudReady) { const stopSync = startSync(); const stopResearch = startResearchQueue(); return () => { stopSync(); stopResearch(); }; } }, [cloudReady]);
  if (checking) return <div className="boot"><BookOpen size={32} /><p>Opening your reading space…</p></div>;
  if (!authenticated) return <SignIn error={authError} setError={setAuthError} onSignIn={verify} />;
  const notices = {
    offline: "Offline. Your downloaded books and writing are available.",
    unavailable: "Sync temporarily unavailable. Changes are saved on this device. Leafmark will retry automatically.",
    expired: "Your saved library is open. Sign in to resume synchronization and research.",
  };
  return <Shell accessNotice={localAccess && <div className="local-access-banner" role="status"><span>{notices[localAccess]}</span>{localAccess === "expired" && <button onClick={() => { setAuthenticated(false); setLocalAccess(""); }}>Sign in to sync</button>}</div>} />;
}
function Shell({ accessNotice }: { accessNotice: ReactNode }) {
  const location = useLocation(),
    reading = location.pathname.startsWith("/read/");
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [location.pathname, location.search]);
  useEffect(() => {
    if (!menu) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest(".common-header")) setMenu(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [menu]);
  const notebookParams = new URLSearchParams(location.search);
  const originalView = ["note", "view", "notebook", "section", "q", "np", "thread", "book", "drawing", "media"].some(key => notebookParams.has(key));
  const research = location.pathname === "/notebooks" && new URLSearchParams(location.search).get("view") === "research";
  const sync = useSyncExternalStore(subscribeSync, syncSnapshot);
  const conflicts = useLiveQuery(() => db.conflicts.count(), []) || 0;
  const [toast, setToast] = useState("");
  const notify = useCallback((message: string) => setToast(message), []);
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(""), 6500);
      return () => clearTimeout(t);
    }
  }, [toast]);
  return (
    <div className={reading ? "app reading" : "app"}>
      {!reading && (
        <aside className="sidebar common-header" data-menu={menu || undefined} onKeyDown={event => { if (event.key === "Escape") { setMenu(false); event.currentTarget.querySelector<HTMLButtonElement>(".workspace-nav-toggle")?.focus(); } }}>
          <button className="workspace-nav-toggle" aria-label="Navigation" aria-expanded={menu} aria-controls="workspace-navigation" onClick={() => setMenu(!menu)}><Menu size={21}/></button>
          <NavLink to="/" className="brand">
            Leafmark
          </NavLink>
          <nav id="workspace-navigation" aria-label="Workspace">
            {([
              ["/", LibraryBig, "Library", location.pathname === "/"],
              ["/notes", Highlighter, "Highlights", location.pathname === "/notes"],
              ["/notebooks", NotebookPen, "Notebooks", location.pathname.startsWith("/notebooks") && !research],
              ["/notebooks?view=research", Search, "Research", research],
              ["/settings", Settings2, "Settings", location.pathname === "/settings"],
            ] as const).map(([path, Icon, label, active]) =>
              <Link key={path} to={path} aria-current={active ? "page" : undefined} className={active ? "current" : "workspace-link"} onClick={() => setMenu(false)}>
                <Icon size={18}/><span>{label}</span>{label === "Settings" && conflicts > 0 && <b>{conflicts}</b>}
              </Link>)}
          </nav>
          <div className="sidebar-bottom">
            <button
              className={`sync-status ${sync.state}`}
              onClick={() => void synchronize()}
              title={sync.message}
            >
              {sync.state === "syncing" ? (
                <RefreshCw className="spin" size={16} />
              ) : sync.state === "offline" || sync.state === "local" ? (
                <CloudOff size={17} />
              ) : (
                <Cloud size={17} />
              )}
              <span>{sync.message}</span>
            </button>
          </div>
        </aside>
      )}
      <div className="app-content">
        {accessNotice}
        <Routes>
          <Route path="/notebooks/trial" element={<Navigate replace to={"/notebooks" + (location.search || "?resume=1")} />} />
          <Route path="/" element={<Library notify={notify} />} />
          <Route path="/notes" element={<Notes />} />
          <Route path="/notebooks" element={<Suspense fallback={<p className="notice" role="status">Opening notebooks…</p>}>{originalView ? <Notebooks /> : <AffineTrial key={notebookParams.get("copy") ?? notebookParams.get("resume") ?? ""} />}</Suspense>} />
          <Route path="/settings" element={<Settings notify={notify} />} />
          <Route path="/read/:id" element={<Reader notify={notify} />} />
          <Route path="*" element={<Library notify={notify} />} />
        </Routes>
      </div>
      {toast && (
        <div className="toast" role="status">
          <span>{toast}</span>
          <button
            className="icon-button"
            aria-label="Dismiss notification"
            onClick={() => setToast("")}
          >
            <X size={16} />
          </button>
        </div>
      )}

    </div>
  );
}
function SignIn({ error, setError, onSignIn }: {
  error: string;
  setError: (error: string) => void;
  onSignIn: (session: Session | null) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="brand">
          <span className="brand-icon">
            <BookOpen size={24} />
          </span>
          Leafmark
        </div>
        <h1>Open your library</h1>
        <p className="muted">
          Sign in to your private library. Your books, notes, and place will be
          right here.
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            const form = new FormData(e.currentTarget);
            try {
              const { data, error } = await withDeadline(cloud!.auth.signInWithPassword({
                email: String(form.get("email")).trim(),
                password: String(form.get("password")),
              }));
              if (error) throw error;
              await onSignIn(data.session);
            } catch (e) {
              setError(connectionFailure(e) ? signInUnavailable : messageOf(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Email
            <input type="email" name="email" autoComplete="username" required />
          </label>
          <label>
            Password
            <input
              type="password"
              name="password"
              autoComplete="current-password"
              required
            />
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="primary" disabled={busy}>
            {busy ? "Signing in…" : "Open my library"}
            <ArrowRight size={18} />
          </button>
        </form>
        <button type="button" className="text-button" disabled={busy} onClick={repairSignIn}>
          Repair sign-in on this device
        </button>
        <small>Repair keeps downloaded books and notes. You will sign in again.</small>
        <small>Private access · One reader · All your devices</small>
      </div>
    </main>
  );
}
