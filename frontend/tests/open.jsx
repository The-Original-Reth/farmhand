// The whole page, opened at an address as a browser would, once everything on it has loaded
import { cleanup, render, screen } from "@testing-library/react";
import { expect, vi } from "vitest";
import App from "../src/App.jsx";
import { settled } from "./setup.js";

export async function openAt(address) {
  window.history.replaceState(null, "", address);
  const page = render(<App />);
  await settled();
  return page;
}

// What a component throwing, or React warning about one, says: none is allowed
export function watchErrors() {
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  return () => {
    const errors = said.mock.calls.map((c) => c.map(String).join(" ").slice(0, 400));
    said.mockRestore();
    const crashed = !!screen.queryByText("Something went wrong displaying this page.");
    cleanup(); // before saying so: one page's failure isn't the next one's
    expect({ crashed, errors }).toEqual({ crashed: false, errors: [] });
  };
}
