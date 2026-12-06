// The STL section's Move… dialogs: one STL put in another of the project's sub-components, or several picked at once
import { useState } from "react";
import { Folder, FolderOpen } from "lucide-react";
import { moveProjectStls, setProjectStlCounts } from "../api.js";
import { c } from "../theme.js";
import { useData } from "../data.jsx";
import { useAction } from "../hooks/useAction.js";
import { Modal, ModalActions } from "../components/common/dialogs.jsx";
import { TextField } from "../components/common/fields.jsx";
import { primaryButton, toolButton, uiText } from "../styles.js";
import { plural } from "../lib/format.js";
import { shown } from "./stlComponents.js";

// Moving an STL to another sub-component: one of the project's, picked, or a new one typed ("Body / Fins" for one
// inside another); left blank, it's in none
export function MoveDialog({ project, item, components, onClose }) {
  const { putProject } = useData();
  const [name, setName] = useState(item.component ? shown(item.component) : "");
  const { busy, error, run } = useAction();
  const move = () =>
    run(async () => {
      putProject(await setProjectStlCounts(project.id, item.kind, item.id, { component: name.trim() || null }));
      onClose();
    });
  return (
    <Modal title={`Move ${item.name}`} onClose={onClose}>
      {components.length > 0 && (
        <div style={{ marginBottom: 14 }}>
          <div style={uiText(12, c.textFaint, { marginBottom: 6 })}>The project's sub-components</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {components.map((comp) => (
              <button
                key={comp}
                data-testid="stl-move-pick"
                onClick={() => setName(shown(comp))}
                style={toolButton(12, shown(comp) === name.trim() ? { borderColor: c.amber, color: c.heading } : {})}
              >
                <Folder size={12} />
                {shown(comp)}
              </button>
            ))}
          </div>
        </div>
      )}
      <TextField label="Sub-component (a / puts one inside another: Body / Fins)" value={name} onChange={setName} placeholder="e.g. Fins" />
      <div style={uiText(12, c.textFaint, { marginBottom: 12, lineHeight: 1.5 })}>
        Type a new name to start a sub-component, or leave it blank to take {item.name} out of any.
      </div>
      <ModalActions onClose={onClose} onSubmit={move} actionLabel="Move" submitting={busy} submittingLabel="Moving…" errorMsg={error} />
    </Modal>
  );
}

// Where several STLs go: "in Body / Fins", or "to the project's top level"
const whereTo = (component) => (component ? `to ${shown(component)}` : "to the project's top level");

// Moving several picked STLs at once: to one of the project's sub-components, a new one typed, or the project's top
// level. The server checks them all, moves each it can, and says why it left any where they were (already there, or
// another STL of that name is there: nothing is ever replaced). When all moved it closes; otherwise it lists those
// left, and only they stay picked.
export function BatchMoveDialog({ project, items: pickedNow, components, onClose, onDone }) {
  const { putProject } = useData();
  const [items] = useState(pickedNow); // as they were when it opened (only those left stay picked after the move)
  const [name, setName] = useState("");
  const [top, setTop] = useState(false); // the project's top level picked
  const [result, setResult] = useState(null); // { moved, skipped, where } once some were left where they were
  const { busy, error, run } = useAction();
  const typed = name.trim();
  const move = () =>
    run(async () => {
      if (!top && !typed) throw new Error("Pick a sub-component, type a new one, or pick the project's top level.");
      const target = top ? null : typed;
      const r = await moveProjectStls(project.id, items.map(({ kind, id }) => ({ kind, id })), target);
      putProject(r.project);
      const where = whereTo(target && r.moved[0] ? componentOf(r.project, r.moved[0]) : target);
      onDone(r.moved, r.skipped, where);
      if (r.skipped.length === 0) onClose();
      else setResult({ moved: r.moved, skipped: r.skipped, where });
    });
  const pick = (comp) => {
    setTop(comp === null);
    setName(comp === null ? "" : shown(comp));
  };
  const chosen = (comp) => (comp === null ? top : !top && shown(comp) === typed);
  const pickStyle = (on) => toolButton(12, on ? { borderColor: c.amber, color: c.heading } : {});
  if (result) {
    return (
      <Modal title={`Move ${plural(items.length, "STL")}`} onClose={onClose}>
        <div data-testid="stl-batch-move-result" style={uiText(13, c.textPrimary, { lineHeight: 1.6, marginBottom: 10 })}>
          {result.moved.length ? `Moved ${plural(result.moved.length, "STL")} ${result.where}.` : "None of them were moved."}{" "}
          {plural(result.skipped.length, "STL was", "STLs were")} left where {result.skipped.length === 1 ? "it was" : "they were"}:
        </div>
        <ul style={{ margin: "0 0 14px", paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4 }}>
          {result.skipped.map((s) => (
            <li key={`${s.kind}${s.id}`} data-testid="stl-batch-move-skipped" style={uiText(12, c.textMuted, { lineHeight: 1.5 })}>
              <strong style={{ color: c.heading }}>{s.name || labelOf(items, s)}</strong>: {s.reason}
            </li>
          ))}
        </ul>
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button data-testid="stl-batch-move-close" onClick={onClose} style={primaryButton()}>Close</button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title={`Move ${plural(items.length, "STL")}`} onClose={onClose}>
      <div style={uiText(12, c.textFaint, { marginBottom: 12, lineHeight: 1.5, wordBreak: "break-word" })}>
        {items.slice(0, 4).map((i) => i.name).join(", ")}
        {items.length > 4 ? ` and ${items.length - 4} more` : ""}
      </div>
      <div style={{ marginBottom: 14 }}>
        <div style={uiText(12, c.textFaint, { marginBottom: 6 })}>Move them to</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          <button data-testid="stl-batch-move-top" onClick={() => pick(null)} style={pickStyle(chosen(null))}>
            <FolderOpen size={12} />
            The project's top level
          </button>
          {components.map((comp) => (
            <button key={comp} data-testid="stl-batch-move-pick" onClick={() => pick(comp)} style={pickStyle(chosen(comp))}>
              <Folder size={12} />
              {shown(comp)}
            </button>
          ))}
        </div>
      </div>
      <TextField
        label="Or a new sub-component (a / puts one inside another: Body / Fins)"
        value={name}
        onChange={(v) => {
          setName(v);
          setTop(false);
        }}
        placeholder="e.g. Fins"
      />
      <div style={uiText(12, c.textFaint, { marginBottom: 12, lineHeight: 1.5 })}>
        Only where they're shown in the project changes: the files stay as they are. An STL already there, or with the
        same name as one already there, is left where it is, and you're told.
      </div>
      <ModalActions onClose={onClose} onSubmit={move} actionLabel="Move" submitting={busy} submittingLabel="Moving…" errorMsg={error} />
    </Modal>
  );
}

// The sub-component a moved STL is in now, as the server tidied the typed name ("Body/Fins")
function componentOf(project, { kind, id }) {
  if (kind === "model") return project.source_models.find((m) => m.id === id)?.component || null;
  return project.stl_files.find((f) => f.id === id)?.component || null;
}

// A skipped STL's name when the server didn't know it (gone from the project): as it was shown
const labelOf = (items, s) => items.find((i) => i.kind === s.kind && i.id === s.id)?.name || "An STL";
