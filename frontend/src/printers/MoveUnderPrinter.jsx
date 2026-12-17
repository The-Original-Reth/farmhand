import { useEffect, useState } from "react";
import { c } from "../theme.js";
import { cancelButton, primaryButton, uiText } from "../styles.js";
import { errorText, makePrinterProfile, previewPrinterProfile } from "../api.js";
import { useData } from "../data.jsx";
import { useAction } from "../hooks/useAction.js";
import { suggestPrinter } from "../lib/suggestPrinter.js";

import { Modal } from "../components/common/dialogs.jsx";
import { FieldSelect } from "../components/common/fields.jsx";

// The printers this one can become a printer profile of: every other one in use
export const printersToMoveUnder = (printer, printers) => printers.filter((p) => p.id !== printer.id && !p.decommissioned);

function Lines({ title, lines, color = c.textMuted, testId }) {
  if (!lines.length) return null;
  return (
    <div data-testid={testId} style={{ marginBottom: 14 }}>
      <div style={uiText(12, c.heading, { fontWeight: 600, marginBottom: 4 })}>{title}</div>
      <ul style={uiText(13, color, { margin: 0, paddingLeft: 18, lineHeight: 1.6, overflowWrap: "anywhere" })}>
        {lines.map((line) => <li key={line}>{line}</li>)}
      </ul>
    </div>
  );
}

// Make a printer a printer profile of another: picked from a list, with what moves and what's lost (the server says)
// before it's confirmed. onMoved(the other printer's id): once it's done.
export function MoveUnderPrinter({ printer, onClose, onMoved }) {
  const { printers } = useData();
  const choices = printersToMoveUnder(printer, printers);
  const [targetId, setTargetId] = useState(() => String(suggestPrinter(choices, printer.name)?.id ?? (choices.length === 1 ? choices[0].id : "")));
  const [plan, setPlan] = useState(null); // { moves, lost, blockers } for the printer picked; null while it's asked for
  const [planError, setPlanError] = useState(null);
  const { busy, error, setError, run } = useAction();
  const target = choices.find((p) => String(p.id) === targetId);

  useEffect(() => {
    setPlan(null);
    setPlanError(null);
    setError(null);
    if (!targetId) return undefined;
    let current = true; // another printer picked meanwhile: this answer isn't for it
    previewPrinterProfile(printer.id, Number(targetId)).then(
      (p) => current && setPlan(p),
      (e) => current && setPlanError(errorText(e)),
    );
    return () => { current = false; };
  }, [printer.id, targetId]); // eslint-disable-line react-hooks/exhaustive-deps

  const blocked = !!plan?.blockers.length;
  const ready = plan && target && !blocked && !busy;
  const move = () => run(async () => onMoved((await makePrinterProfile(printer.id, target.id)).id));

  return (
    <Modal title="Move under another printer" onClose={busy ? () => {} : onClose} width={520}>
      <div style={uiText(13, c.textMuted, { lineHeight: 1.6, marginBottom: 14 })}>
        For a printer that’s really a preset of another one. <b style={{ color: c.heading }}>{printer.name}</b> becomes a
        printer profile of the printer you pick, with its 3MF files, and stops being a printer of its own.
      </div>
      <FieldSelect
        label="Move it under"
        placeholder="Select a printer…"
        value={targetId}
        onChange={setTargetId}
        options={choices.map((p) => ({ value: String(p.id), label: p.name }))}
      />
      {targetId && !plan && !planError && <div style={uiText(12, c.textFaint, { marginBottom: 14 })}>Checking what would move…</div>}
      {blocked && <Lines title="It can’t be moved" lines={plan.blockers} color={c.danger} testId="move-under-blockers" />}
      {plan && !blocked && (
        <>
          <Lines title={`What moves to ${target?.name}`} lines={plan.moves} testId="move-under-moves" />
          <Lines title="What’s deleted" lines={plan.lost} color={c.amber} testId="move-under-lost" />
          <div style={uiText(12, c.textFaint, { marginBottom: 14 })}>This can’t be undone.</div>
        </>
      )}
      {(error || planError) && <div style={uiText(12, c.danger, { marginBottom: 10, lineHeight: 1.5 })}>{error || planError}</div>}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button onClick={onClose} disabled={busy} style={cancelButton(busy)}>{blocked ? "Close" : "Cancel"}</button>
        {!blocked && (
          <button data-testid="move-under-confirm" onClick={move} disabled={!ready} style={primaryButton(!ready)}>
            {busy ? "Moving…" : target ? `Move under ${target.name}` : "Move"}
          </button>
        )}
      </div>
    </Modal>
  );
}
