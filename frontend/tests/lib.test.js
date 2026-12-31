// The small helpers every page leans on
import { describe, expect, test } from "vitest";
import { fmtDuration, formatBytes, plural, whatsIn } from "../src/lib/format.js";
import { arranged, moved } from "../src/lib/order.js";
import { suggestPrinter } from "../src/lib/suggestPrinter.js";
import { retryDelay } from "../src/lib/connection.js";

describe("format", () => {
  test("print times are rounded before they're split", () => {
    expect([0, 60, 2520, 11100, 10790].map(fmtDuration)).toEqual(["0m", "1m", "42m", "3h 05m", "3h 00m"]);
  });
  test("sizes", () => {
    expect([null, 0, 512, 3565158, 128849018880].map(formatBytes)).toEqual(["—", "0 B", "512 B", "3.4 MB", "120 GB"]);
  });
  test("counts", () => {
    expect([plural(1, "file"), plural(3, "file"), whatsIn({ stl: 3, threemf: 1 }), whatsIn({})])
      .toEqual(["1 file", "3 files", "3 STLs, 1 3MF", "no files"]);
  });
});

describe("order", () => {
  test("the order kept first, then what's new, without what's gone", () => {
    expect(arranged(["a", "b", "c"], ["c", "gone", "a"])).toEqual(["c", "a", "b"]);
  });
  test("dropped on another, it takes its place", () => {
    expect(moved(["a", "b", "c"], "a", "c")).toEqual(["b", "c", "a"]);
    expect(moved(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
  });
});

test("waits longer after each failed try, up to 15 s", () => {
  expect([0, 1, 2, 3, 4, 9].map(retryDelay)).toEqual([1000, 2000, 4000, 8000, 15000, 15000]);
});

describe("the printer a 3MF belongs to", () => {
  const printers = [
    { id: 1, name: "VT 1190", kind: "Voron", subPrinters: [{ name: "My profile", aliases: ["Old name"] }] },
    { id: 2, name: "Snapmaker", kind: "", subPrinters: [] },
    { id: 3, name: "Snapmaker U1", kind: "", subPrinters: [] },
  ];
  const id = (...names) => suggestPrinter(printers, ...names)?.id ?? null;
  test("by its printer profile, else the longest name that fits, else none", () => {
    expect([id("My profile"), id("Old name"), id("Snapmaker U1 (0.4 nozzle) - Me"), id("Something else"), id(null)])
      .toEqual([1, 1, 3, null, null]);
  });
});
