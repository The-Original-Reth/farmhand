import { useEffect, useState } from "react";
import { getAccess, setPassword, signOut } from "../api.js";
import { Badge } from "../components/common/ui.jsx";
import { useAction } from "../hooks/useAction.js";
import { useTryAgain } from "../hooks/useTryAgain.js";
import { buttonRow, cancelButton, panelBox, primaryButton, toolButton, uiText } from "../styles.js";
import { c } from "../theme.js";
import { PasswordField } from "./PasswordField.jsx";

const SHORTEST = 8; // as the backend's services/access.py

const EMPTY = { current: "", next: "", again: "" };

// Settings' Password card: set the farm's one password, change it, take it away, or sign this browser out
export function PasswordCard() {
  const [isSet, setIsSet] = useState(null); // null: not known yet
  const [form, setForm] = useState(null); // null | "set" | "change" | "remove"
  const [typed, setTyped] = useState(EMPTY);
  const [done, setDone] = useState(null);
  const { busy, error, setError, run } = useAction();
  useEffect(() => {
    run(async () => setIsSet((await getAccess()).passwordSet));
  }, [useTryAgain(isSet == null && !!error)]);

  const open = (which) => {
    setForm(which);
    setTyped(EMPTY);
    setError(null);
    setDone(null);
  };
  const type = (key) => (value) => setTyped((t) => ({ ...t, [key]: value }));
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (form !== "remove") {
      if (typed.next.length < SHORTEST) return setError(`Choose a password of at least ${SHORTEST} characters.`);
      if (typed.next !== typed.again) return setError("The two new passwords aren't the same.");
    }
    const was = form;
    const ok = await run(async () => setIsSet((await setPassword(was === "remove" ? null : typed.next, typed.current)).passwordSet));
    if (!ok) return;
    open(null);
    setDone({
      set: "Password set. Every other browser is asked for it once.",
      change: "Password changed. Every other browser has to sign in again.",
      remove: "Password removed. Anyone on your network can open Farmhand.",
    }[was]);
  };
  const leave = () => run(async () => {
    await signOut();
    window.location.reload();
  });

  return (
    <div data-testid="password-card" style={panelBox({ padding: 16 })}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 4 }}>
        <div style={uiText(15, c.heading, { fontWeight: 700 })}>Password</div>
        {isSet != null && <Badge tone={isSet ? "green" : "amber"}>{isSet ? "on" : "not set"}</Badge>}
      </div>
      <div style={uiText(12, c.textFaint, { lineHeight: 1.6, marginBottom: 12 })}>
        {isSet === false && "Anyone on your network can open Farmhand, change your printers and delete files. "}
        One password for the whole farm: each browser is asked for it once. Plugins and streams keep working without it.
        Use one you don't use anywhere else, as your network can carry it unencrypted.
      </div>
      {form ? (
        <form onSubmit={submit} style={{ maxWidth: 360 }}>
          {form !== "set" && <PasswordField label="Current password" value={typed.current} onChange={type("current")} autoComplete="current-password" autoFocus testId="password-current" />}
          {form !== "remove" && (
            <>
              <PasswordField label={`New password (at least ${SHORTEST} characters)`} value={typed.next} onChange={type("next")} autoComplete="new-password" autoFocus={form === "set"} testId="password-new" />
              <PasswordField label="New password again" value={typed.again} onChange={type("again")} autoComplete="new-password" testId="password-again" />
            </>
          )}
          <div style={buttonRow()}>
            <button type="submit" disabled={busy} style={primaryButton(busy)}>
              {busy ? "Saving…" : { set: "Set password", change: "Change password", remove: "Remove password" }[form]}
            </button>
            <button type="button" disabled={busy} onClick={() => open(null)} style={cancelButton(busy)}>Cancel</button>
          </div>
        </form>
      ) : isSet != null && (
        <div style={buttonRow()}>
          {isSet ? (
            <>
              <button type="button" onClick={() => open("change")} style={toolButton(13)}>Change password…</button>
              <button type="button" onClick={() => open("remove")} style={toolButton(13)}>Remove password…</button>
              <button type="button" disabled={busy} onClick={leave} style={toolButton(13)}>Sign out this browser</button>
            </>
          ) : (
            <button type="button" onClick={() => open("set")} style={primaryButton()}>Set a password…</button>
          )}
        </div>
      )}
      {error && <div role="alert" style={uiText(12, c.amber, { marginTop: 10, lineHeight: 1.5 })}>{error}</div>}
      {done && <div role="status" style={uiText(12, c.green, { marginTop: 10, lineHeight: 1.5 })}>{done}</div>}
    </div>
  );
}
