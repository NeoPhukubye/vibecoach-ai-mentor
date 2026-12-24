// TanStack Start configuration for the Replit preview and Node deployment.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

const baseConfig = defineConfig({
  tanstackStart: {
    server: { entry: "server" },
  },
  nitro: {
    preset: "node-server",
  },
  vite: {
    server: {
      host: "0.0.0.0",
      port: 5000,
      strictPort: true,
      allowedHosts: true,
      proxy: { "/api": "http://127.0.0.1:8000" },
    },
  },
});

function dropPlugin(pluginOrGroup: unknown, pluginName: string): unknown {
  if (Array.isArray(pluginOrGroup)) {
    return pluginOrGroup
      .map((plugin) => dropPlugin(plugin, pluginName))
      .filter((plugin) => !(Array.isArray(plugin) && plugin.length === 0));
  }
  return (pluginOrGroup as { name?: string } | null)?.name === pluginName ? null : pluginOrGroup;
}

export default async (env: Parameters<typeof baseConfig>[0]) => {
  const config = await baseConfig(env);
  if (Array.isArray(config.plugins)) {
    config.plugins = (
      dropPlugin(config.plugins, "@tanstack/devtools:inject-source") as typeof config.plugins
    ).filter((plugin) => plugin != null);
  }
  return config;
};