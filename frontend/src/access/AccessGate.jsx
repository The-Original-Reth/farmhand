import { useEffect, useState } from "react";
import { getAccess, onSignInNeeded } from "../api.js";
import { LoadingPage } from "../shell/pages.jsx";
import { SignInPage } from "./SignInPage.jsx";

// The sign-in in front of the whole page, when Farmhand has a password and this browser hasn't given it. When it's
// needed later (the password was changed on another computer), it covers the page, which stays as it was underneath, so
// nothing being typed there is lost.
// children({ signIns }): how many times this browser has signed in here, for what failed before it to load again.
export function AccessGate({ children }) {
  const [signIns, setSignIns] = useState(0);
  const [opened, setOpened] = useState(false); // the page has been let in once: it stays
  const [needed, setNeeded] = useState(false);

  useEffect(() => {
    const stop = onSignInNeeded(() => setNeeded(true));
    getAccess()
      .then((a) => (a.signedIn ? setOpened(true) : setNeeded(true)))
      .catch(() => setOpened(true)); // the API can't be reached: the page itself says so, with its Retry
    return stop;
  }, []);

  const letIn = () => {
    setNeeded(false);
    setOpened(true);
    setSignIns((n) => n + 1);
  };
  return (
    <>
      {opened && <div inert={needed ? "" : undefined} style={{ display: needed ? "none" : "contents" }}>{children({ signIns })}</div>}
      {needed ? <SignInPage onSignedIn={letIn} /> : !opened && <LoadingPage />}
    </>
  );
}
