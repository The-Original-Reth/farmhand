import { useEffect, useState } from "react";
import { errorText } from "../api.js";
import { useTryAgain } from "./useTryAgain.js";

// Something the page reads when it opens, and again when one of `deps` changes: `load()` is asked, and its answer is
// `data` (null until the first one), or why it failed, as the page shows it, `error` (cleared by the next answer).
// What was read stays shown while it's read again, and an answer that comes after `deps` changed, or after the page
// closed, is dropped. One that failed is read again by itself when the API is back after being away.
export function useLoad(load, deps) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const again = useTryAgain(!!error);
  useEffect(() => {
    let live = true;
    load().then(
      (d) => live && (setData(d), setError(null)),
      (e) => live && setError(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [...deps, again]);
  return { data, error };
}
