import { useId } from "react";
import { fieldBox, uiText } from "../styles.js";
import { c } from "../theme.js";

// A password's box and its label. autoComplete tells a password manager which it is: "current-password" or "new-password"
export function PasswordField({ label, value, onChange, autoComplete, autoFocus = false, testId }) {
  const id = useId();
  return (
    <div style={{ marginBottom: 12 }}>
      <label htmlFor={id} style={uiText(12, c.textMuted, { display: "block", marginBottom: 5 })}>{label}</label>
      <input
        id={id} type="password" value={value} autoComplete={autoComplete} autoFocus={autoFocus} data-testid={testId}
        onChange={(e) => onChange(e.target.value)}
        style={{ ...fieldBox(), width: "100%", padding: "8px 10px" }}
      />
    </div>
  );
}
