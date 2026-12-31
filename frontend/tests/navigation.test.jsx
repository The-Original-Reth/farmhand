// Moving around: the menu, the addresses, going into a model, a printer and a project, and back out.
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { version } from "../package.json";
import { openAt, watchErrors } from "./open.jsx";
import { settled } from "./setup.js";

let noErrors;
beforeEach(() => { noErrors = watchErrors(); });
afterEach(() => noErrors());

const menu = () => within(screen.getByTestId("sidebar"));
const click = async (el) => {
  fireEvent.click(el);
  await settled();
};

test("the menu opens each page at its own address, and Back returns", async () => {
  await openAt("/models");
  await click(menu().getByText("Printers"));
  expect(window.location.pathname).toBe("/printers");
  screen.getByText("Add printer");
  await click(menu().getByText("Projects"));
  screen.getByText("New project");
  await act(async () => {
    window.history.back();
    await new Promise((done) => window.addEventListener("popstate", done, { once: true }));
  });
  await settled();
  expect(window.location.pathname).toBe("/printers");
  screen.getByText("Add printer");
});

test("old addresses open what they did, and an unknown one the models", async () => {
  await openAt("/storage");
  expect(window.location.pathname).toBe("/settings");
  document.body.innerHTML = "";
  await openAt("/no-such-page");
  screen.getByText("Upload 3MF");
});

test("the release is under Farmhand's name", async () => {
  await openAt("/models");
  expect(screen.getByTestId("release").textContent).toBe(`v${version}`);
});

test.each([
  ["/models", "MMMini_GreatWhiteShark_v01.stl", "Scan STL folder"],
  ["/printers", "VT 1190", "Add printer"],
  ["/printers", "Core One", "Add printer"],
  ["/projects", "Aquarium shop order", "New project"],
])("%s: into %s and back to the list", async (address, name, onList) => {
  await openAt(address);
  await click(screen.getAllByText(name).at(-1));
  expect(screen.queryByText(onList)).toBeNull();
  expect(screen.getAllByText(name).length).toBeGreaterThan(0);
  await click(menu().getByText({ "/models": "Models", "/printers": "Printers", "/projects": "Projects" }[address]));
  screen.getByText(onList);
});
