import { useState } from "react";
import { signIn } from "../api.js";
import { useAction } from "../hooks/useAction.js";
import { linkButton, monoText, panelBox, primaryButton, uiText } from "../styles.js";
import { c } from "../theme.js";
import { PasswordField } from "./PasswordField.jsx";

export function SignInPage({ onSignedIn }) {
  const [password, setPassword] = useState("");
  const [forgot, setForgot] = useState(false);
  const { busy, error, run } = useAction();
  const submit = async (e) => {
    e.preventDefault();
    if (busy || !password) return;
    if (await run(() => signIn(password))) onSignedIn();
    else setPassword("");
  };
  return (
    <div data-testid="sign-in" style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100dvh", background: c.bg, padding: 16, boxSizing: "border-box" }}>
      <form onSubmit={submit} style={panelBox({ padding: 24, width: 360, maxWidth: "100%", boxSizing: "border-box" })}>
        <style>{"* { box-sizing: border-box; }"}</style>
        <h1 style={uiText(18, c.heading, { fontWeight: 700, margin: "0 0 6px" })}>Farmhand</h1>
        <div style={uiText(13, c.textMuted, { lineHeight: 1.5, marginBottom: 16 })}>
          Type the farm's password. This browser stays signed in afterwards.
        </div>
        <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" autoFocus testId="sign-in-password" />
        {error && <div role="alert" style={uiText(12, c.amber, { marginBottom: 12, lineHeight: 1.5 })}>{error}</div>}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <button type="submit" disabled={busy || !password} style={primaryButton(busy || !password)}>{busy ? "Signing in…" : "Sign in"}</button>
          <button type="button" aria-expanded={forgot} onClick={() => setForgot(!forgot)} style={linkButton(12)}>Forgot it?</button>
        </div>
        {forgot && (
          <div style={uiText(12, c.textMuted, { lineHeight: 1.6, marginTop: 14 })}>
            On the computer Farmhand runs on, in its folder, run:
            <div style={monoText(11, c.textPrimary, { background: c.panelAlt, border: `1px solid ${c.border}`, borderRadius: 4, padding: "8px 10px", margin: "6px 0", overflowWrap: "anywhere", userSelect: "all" })}>
              sudo docker compose exec api python -m app.forget_password
            </div>
            It takes the password away. Reload this page, then set a new one in Settings.
          </div>
        )}
      </form>
    </div>
  );
}
