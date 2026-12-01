import fs from "node:fs";
import path from "node:path";
import basicSsl from "@vitejs/plugin-basic-ssl";
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

const useHttps = process.env.VITE_HTTPS === "true" || process.env.HTTPS === "true";

function resolveCustomHttps(): { key: Buffer; cert: Buffer } | undefined {
  const keyPath = process.env.SSL_KEY_FILE;
  const certPath = process.env.SSL_CERT_FILE;
  if (!keyPath || !certPath) return undefined;
  const resolvedKey = path.resolve(keyPath);
  const resolvedCert = path.resolve(certPath);
  if (fs.existsSync(resolvedKey) && fs.existsSync(resolvedCert)) {
    return {
      key: fs.readFileSync(resolvedKey),
      cert: fs.readFileSync(resolvedCert),
    };
  }
  return undefined;
}

const customHttps = useHttps ? resolveCustomHttps() : undefined;

const xrHeaders = {
  "Permissions-Policy": "xr-spatial-tracking=(self), accelerometer=(self), gyroscope=(self)",
};

export default defineConfig({
  plugins: useHttps && !customHttps ? [basicSsl()] : [],

  vite: {
    server: {
      host: "0.0.0.0",
      port: 3000,
      allowedHosts: true,
      headers: xrHeaders,
      ...(customHttps ? { https: customHttps } : {}),
    },
    preview: {
      host: "0.0.0.0",
      port: 3000,
      headers: xrHeaders,
      ...(customHttps ? { https: customHttps } : {}),
    },
  },

  tanstackStart: {
    server: {
      entry: "server",
    },
  },

  nitro: {
    preset: "node-server",
  },
});
