import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vitest/config"

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react(), tailwindcss()],
  // The console, and the landing page a visitor gets without it.
  build: isSsrBuild === true ? {} : { rolldownOptions: { input: ["index.html", "landing.html"] } },
  test: { environment: "happy-dom" }
}))
