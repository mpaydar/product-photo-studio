import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { licences } from "./licences.ts";

export default defineConfig({
  plugins: [react(), tailwindcss(), licences()],
  server: {
    proxy: {
      "/api": "http://localhost:8000",
    },
  },
});
