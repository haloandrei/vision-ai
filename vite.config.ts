import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node"
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:3344",
      "/health": "http://localhost:3344"
    }
  }
});
