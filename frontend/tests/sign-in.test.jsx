// The one shared password: nothing is shown before it's given, a wrong one says so, the right one opens the page.
import { fireEvent, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { openAt } from "./open.jsx";
import { API, forgetSignIn, settled } from "./setup.js";

const PASSWORD = "sample-farm-1"; // made up for this test's own sample farm

test("the password is asked for, and opens the page", async () => {
  await fetch(`${API}/access/password`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: PASSWORD }),
  });
  forgetSignIn();
  const { container } = await openAt("/models");
  expect(screen.queryByTestId("sidebar")).toBeNull();
  expect(container.textContent).not.toContain("Flexi-Starfish");

  const give = async (text) => {
    const box = container.querySelector("input[type=password]");
    fireEvent.change(box, { target: { value: text } });
    fireEvent.submit(box.closest("form"));
    await settled();
  };
  await give("not-the-password");
  expect(container.textContent).toContain("That's not the password.");
  await give(PASSWORD);
  screen.getByTestId("sidebar");
  screen.getByText("Flexi-Starfish.stl");
});
