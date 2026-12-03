// SecureShare - entry point of the website
//  - /s/<token>  : public page of a share link (no account needed)
//  - anything else: login / register (axis 1), then the files page
import { useState, useEffect } from "react";
import { io } from "socket.io-client";
import FilesPage from './FilesPage.jsx'
import SharedLinkPage from './SharedLinkPage.jsx'
import SecurityPage from './SecurityPage.jsx'
import { API_URL } from './api.js'
import './Auth.css'

function AuthApp() {
  const [mode, setMode] = useState("login");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [needsCode, setNeedsCode] = useState(false);
  const [code, setCode] = useState("");
  const [session, setSession] = useState(null);
  const [page, setPage] = useState("files");
  const [securityAlert, setSecurityAlert] = useState(null);

  // Connexion WebSocket pour écouter les alertes en temps réel (Axe 4)
  useEffect(() => {
    if (!session) return;

    const socket = io(API_URL);

    socket.on('connect', () => {
      console.log('Connecté au serveur WebSocket, ID:', socket.id);
    });

    socket.on('security_alert', (data) => {
      console.log('Alerte de sécurité reçue :', data);
      setSecurityAlert(data.message || 'Une alerte de sécurité a été déclenchée !');
      
      // Faire disparaître l'alerte au bout de 6 secondes
      setTimeout(() => setSecurityAlert(null), 6000);
    });

    return () => {
      socket.disconnect();
    };
  }, [session]);

  async function handleSubmit(e) {
    e.preventDefault();
    setMessage("");
    setLoading(true);

    const endpoint =
      mode === "register" ? "/api/auth/register" : "/api/auth/login";

    const payload =
      mode === "register"
        ? { username, email, password }
        : { email, password, code };

    try {
      const response = await fetch(API_URL + endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (data.requiresCode) setNeedsCode(true);
      if (!response.ok) {
        throw new Error(data.message || "Something went wrong");
      }

      if (mode === "register") {
        setMessage("Account created successfully! Please log in.");
        setMode("login");
        setPassword("");
      } else {
        setSession({ user: data.user, token: data.token, twoFactorEnabled: data.twoFactorEnabled });
        setCode("");
        setNeedsCode(false);
        setPassword("");
        setMessage("");
      }
    } catch (error) {
      setMessage(error.message || "Unable to connect to the server.");
    } finally {
      setLoading(false);
    }
  }

  function logout() {
    setSession(null);
    setPage("files");
    setEmail("");
    setPassword("");
    setMessage("");
  }

  if (session) {
    return (
      <>
        {securityAlert && (
          <div style={{ background: '#ef4444', color: 'white', padding: '12px 24px', fontWeight: 'bold', textAlign: 'center', zIndex: 1000, position: 'relative' }}>
            🚨 Alerte de sécurité en direct : {securityAlert}
          </div>
        )}
        {session.user.role === "admin" && (
          <div className="admin-bar">
            <button onClick={() => setPage("security")}>Security</button>
          </div>
        )}
        {page === "security" ? (
          <SecurityPage session={session} onBack={() => setPage("files")} onLogout={logout} />
        ) : (
          <FilesPage session={session} onLogout={logout} onFactorEnabled={() => setSession(previous => previous && ({ ...previous, twoFactorEnabled: true }))} />
        )}
      </>
    );
  }

  const registering = mode === "register";
  function switchMode() {
    setMode(registering ? "login" : "register");
    setPassword("");
    setShowPassword(false);
    setNeedsCode(false);
    setCode("");
    setMessage("");
  }

  return (
    <main className="account-page">
      {securityAlert && (
        <div style={{ background: '#ef4444', color: 'white', padding: '12px 24px', fontWeight: 'bold', textAlign: 'center' }}>
          🚨 Alerte de sécurité en direct : {securityAlert}
        </div>
      )}
      <div className="account-form">
        <p className="account-name">SecureShare</p>
        <h1>{registering ? "Create an account" : "Sign in"}</h1>
        <form onSubmit={handleSubmit}>
          {registering && <label>Username
            <input autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} required />
          </label>}
          <label>Email
            <input type="email" autoComplete={registering ? "email" : "username"} value={email} onChange={e => setEmail(e.target.value)} required />
          </label>
          <label>Password
            <input type={showPassword ? "text" : "password"} autoComplete={registering ? "new-password" : "current-password"} value={password} onChange={e => setPassword(e.target.value)} required />
          </label>
          <label className="account-check"><input type="checkbox" checked={showPassword} onChange={e => setShowPassword(e.target.checked)} /> Show password</label>
          {registering && <small>Use at least 12 characters with uppercase, lowercase, a number, and a symbol.</small>}
          {needsCode && !registering && <label>Authenticator or recovery code
            <input autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value.trim())} required autoFocus />
          </label>}
          {message && <p role="status">{message}</p>}
          <button className="account-submit" disabled={loading}>{loading ? "Please wait…" : registering ? "Create account" : "Sign in"}</button>
        </form>
        <button type="button" className="account-link" disabled={loading} onClick={switchMode}>{registering ? "Back to sign in" : "Create an account"}</button>
      </div>
    </main>
  );
}

/** Chooses the page from the address: a share link, or the login + files pages. */
export default function App () {
  const match = window.location.pathname.match(/^\/s\/([A-Za-z0-9_-]+)$/)
  if (match) return <SharedLinkPage token={match[1]} />
  return <AuthApp />
}