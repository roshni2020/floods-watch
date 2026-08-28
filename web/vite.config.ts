import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// The API base is read from .env at the repo root so the backend and the
// frontend cannot drift onto different ports.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, "..", "");
  return {
    plugins: [react()],
    server: {
      port: 5180,
      proxy: { "/api": env.VITE_API_BASE || "http://localhost:8010" },
    },
  };
});
