import { useState } from "react";
import { sendPath } from "../plugins/sendFiles.jsx";
import { pluginSection } from "./useNavigation.js";

// Files sent to a plugin ("Send to <plugin>", plugins/sendFiles.jsx): the plugins they can be sent to, and sending them,
// which opens the plugin's page at its send_files path with the files' refs.
// { target: { id, path, at } | null (what was just sent, for the plugin's page), forget(), sendFilesWith(goTo) (the
// value of SendFilesContext) }
export function useFileSending(plugins) {
  const [target, setTarget] = useState(null);
  const senders = plugins.withPages
    .filter((p) => p.sendFiles)
    .map((p) => ({ id: p.id, name: p.name, label: p.sendFiles.label, kinds: p.sendFiles.kinds, path: p.sendFiles.path }));
  return {
    target,
    forget: () => setTarget(null),
    sendFilesWith: (goTo) => ({
      senders,
      send: (id, refs) => {
        const sender = senders.find((s) => s.id === id);
        if (!sender || !refs.length) return;
        goTo(pluginSection(id));
        setTarget({ id, path: sendPath(sender.path, refs), at: Date.now() });
      },
    }),
  };
}
