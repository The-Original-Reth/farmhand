// What's around every page: the phone's menu, the plugins' pages and files sent to them, the API going away.
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { addPlugin, switchBuiltinPlugin } from "../src/api.js";
import { openAt, watchErrors } from "./open.jsx";
import { API, asPhone, settled } from "./setup.js";

let noErrors;
beforeEach(() => { noErrors = watchErrors(); });
afterEach(() => noErrors());

const click = async (el) => {
  fireEvent.click(el);
  await settled();
};

const until = async (is) => {
  for (let i = 0; i < 200 && !is(); i++) await act(() => new Promise((done) => setTimeout(done, 50)));
  expect(!!is()).toBe(true);
};

test("on a phone the menu opens from its button, and closes when a page is chosen", async () => {
  asPhone(true);
  await openAt("/models");
  const menu = screen.getByTestId("sidebar");
  expect(menu.getAttribute("aria-hidden")).toBe("true");
  await click(screen.getByTestId("menu-open"));
  expect(menu.getAttribute("aria-hidden")).toBeNull();
  await click(within(menu).getByText("Printers"));
  expect(menu.getAttribute("aria-hidden")).toBe("true");
  screen.getByText("Add printer");
});

test("on a computer the menu is always there, with no button for it", async () => {
  await openAt("/models");
  expect(screen.queryByTestId("menu-open")).toBeNull();
});

test("a plugin's page fills the page, at its own address", async () => {
  await openAt("/plugin/hello");
  expect(document.querySelector("iframe").getAttribute("src")).toMatch(/^\/plugins\/hello\//);
});

test("a plugin that isn't there says so", async () => {
  await openAt("/plugin/nothing-here");
  screen.getByText("There's no such plugin");
});

test("Stream control has its page once it's switched on", async () => {
  await switchBuiltinPlugin("stream-control", true);
  await openAt("/plugin/stream-control");
  expect(screen.queryByTestId("stream-control-off")).toBeNull();
  await switchBuiltinPlugin("stream-control", false);
});

test("a model sent to the slicer opens the slicer's page with it", async () => {
  await addPlugin({ address: "http://192.168.10.201:8960", permissions: ["printers:read", "library:read"], onlyFromAddress: false });
  await openAt("/models");
  await click(screen.getByText("Flexi-Starfish.stl"));
  await click(screen.getByTestId("model-send"));
  expect(window.location.pathname).toBe("/plugin/web-boss");
  expect(document.querySelector("iframe").getAttribute("src")).toMatch(/^\/plugins\/web-boss\/farmhand\/open\?file=model%3A\d+$/);
  // from the menu again: its own page, without the file
  await click(within(screen.getByTestId("plugin-menu")).getByText("Slicer"));
  expect(document.querySelector("iframe").getAttribute("src")).toBe("/plugins/web-boss/farmhand/");
});

test("when the API goes away the page says so, and carries on once it's back", async () => {
  await openAt("/models");
  await fetch(`${API}/__outage?seconds=2`, { method: "POST" });
  fireEvent.click(within(screen.getByTestId("sidebar")).getByText("Statistics"));
  await until(() => screen.queryByTestId("reconnecting"));
  await until(() => !screen.queryByTestId("reconnecting"));
  await settled();
  expect(document.body.textContent).toContain("Utilization is printing time");
});
