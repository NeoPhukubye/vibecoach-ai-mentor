// Static build for GitHub Pages. The API runs separately on Render.
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  base: "/vibecoach-ai-mentor/",
  plugins: [tsconfigPaths(), tailwindcss(), react()],
});
