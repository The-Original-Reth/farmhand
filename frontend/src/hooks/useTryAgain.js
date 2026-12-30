import { useEffect, useRef, useState } from "react";
import { onBack } from "../lib/connection.js";

// For a page that reads something when it opens: a number that goes up when the API is back after being away, if what
// the page read had `failed`. With it among the effect's deps, the page is read again by itself. What did load is left
// alone, so nothing being typed is lost.
export function useTryAgain(failed) {
  const [round, setRound] = useState(0);
  const now = useRef(failed);
  now.current = failed;
  useEffect(() => onBack(() => now.current && setRound((r) => r + 1)), []);
  return round;
}
