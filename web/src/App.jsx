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
        : { email, password };

    try {
      const response = await fetch(API_URL + endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Something went wrong");
      }

      if (mode === "register") {
        setMessage("Account created successfully! Please log in.");
        setMode("login");
        setPassword("");
      } else {
        setSession({ user: data.user, token: data.token });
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
          <FilesPage session={session} onLogout={logout} />
        )}
      </>
    );
  }

  return (
    <main className="app-shell">
      {securityAlert && (
        <div style={{ background: '#ef4444', color: 'white', padding: '12px 24px', fontWeight: 'bold', textAlign: 'center' }}>
          🚨 Alerte de sécurité en direct : {securityAlert}
        </div>
      )}
      <nav className="navbar">
        <div className="brand">
          <span className="brand-icon">S</span>
          SecureShare
        </div>
        <span className="nav-tag">SECURE FILE MANAGEMENT</span>
      </nav>

      <section className="auth-layout">
        <div>
          <div className="auth-card">
            <div className="auth-heading">
              <div className="auth-icon">✦</div>
              <h2>
                {mode === "login" ? "Welcome back" : "Create your account"}
              </h2>
              <p>
                {mode === "login"
                  ? "Enter your credentials to access your workspace."
                  : "Use 12 or more characters with uppercase, lowercase, a number and a symbol."}
              </p>
            </div>

            <div className="auth-tabs">
              <button
                className={mode === "login" ? "active" : ""}
                onClick={() => {
                  setMode("login");
                  setMessage("");
                }}
                type="button"
              >
                Sign in
              </button>

              <button
                className={mode === "register" ? "active" : ""}
                onClick={() => {
                  setMode("register");
                  setMessage("");
                }}
                type="button"
              >
                Create account
              </button>
            </div>

            <form onSubmit={handleSubmit}>
              {mode === "register" && (
                <div className="form-group">
                  <label htmlFor="username">Username</label>
                  <input
                    id="username" type="text"
                    placeholder="Enter your username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                  />
                </div>
              )}

              <div className="form-group">
                <label htmlFor="email">Email address</label>
                <input
                  id="email" type="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>

              <div className="form-group">
                <label htmlFor="password">Password</label>
                <div className="password-input">
                  <input
                    id="password" type={showPassword ? "text" : "password"}
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
              </div>

              {message && (
                <div className="message" role="alert">
                  {message}
                </div>
              )}

              <button className="submit-button" type="submit" disabled={loading}>
                {loading
                  ? "Please wait..."
                  : mode === "login"
                    ? "Sign in securely →"
                    : "Create account →"}
              </button>
            </form>

            <div className="security-note">
              <span>🔒</span>
              Your credentials are processed by the SecureShare API.
            </div>
          </div>

          <p className="copyright">
            © 2026 SecureShare · Identity & Access Management
          </p>
        </div>
      </section>
    </main>
  );
}

/** Chooses the page from the address: a share link, or the login + files pages. */
export default function App () {
  const match = window.location.pathname.match(/^\/s\/([A-Za-z0-9_-]+)$/)
  if (match) return <SharedLinkPage token={match[1]} />
  return <AuthApp />
}