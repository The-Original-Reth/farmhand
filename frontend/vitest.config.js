import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// `npm test`: the page's own code against the mockup's sample farm (tests/setup.js). No API, browser or Docker needed.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    environmentOptions: { jsdom: { url: "http://localhost:3636/" } },
    include: ["tests/**/*.test.{js,jsx}"],
    setupFiles: ["tests/setup.js"],
    css: false,
    testTimeout: 20000,
  },
});
