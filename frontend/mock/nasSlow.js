// Mock only: a NAS that's slow to answer, to see Settings' "The NAS is slow to answer" state (the real API's
// services/nas_wait.py). Off unless MOCK_NAS_SLOW is set (`MOCK_NAS_SLOW=6 npm run mock`): then each visit to Settings
// (its first look after VISIT_GAP_MS without one) is answered slow for that many seconds, then filled in.
const SECONDS = Number(process.env.MOCK_NAS_SLOW) || 0;
const VISIT_GAP_MS = 20000;
export const SLOW = "The NAS is slow to answer. What's shown may be out of date; it fills in once the NAS answers.";
let slowUntil = 0;
let lastLook = 0;

// Is the NAS "slow" for this look? (Both Settings answers share one NAS.)
export function nasSlowNow() {
  if (!SECONDS) return false;
  const now = Date.now();
  if (now - lastLook > VISIT_GAP_MS && now >= slowUntil) slowUntil = now + SECONDS * 1000;
  lastLook = now;
  return now < slowUntil;
}

// A share as the API answers it while the NAS is slow: whether it's connected isn't known yet
export const shareNotKnown = (share) => (share ? { ...share, mounted: null } : share);
