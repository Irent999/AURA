import fs from "node:fs";
import path from "node:path";
import basicSsl from "@vitejs/plugin-basic-ssl";
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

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

const customHttps = resolveCustomHttps();
const isManagedReverseProxy = Boolean(
  process.env.K_SERVICE || process.env.CONTROL_PLANE_PORT || process.env.DISABLE_LOCAL_HTTPS,
);
const httpsConfig = customHttps ?? (isManagedReverseProxy ? undefined : (true as never));

const xrHeaders = {
  "Permissions-Policy": "xr-spatial-tracking=(self), accelerometer=(self), gyroscope=(self)",
};

export default defineConfig({
  plugins: customHttps || isManagedReverseProxy ? [] : [basicSsl()],

  vite: {
    server: {
      ...(httpsConfig ? { https: httpsConfig } : {}),
      host: true,
      port: 3000,
      allowedHosts: true,
      headers: xrHeaders,
    },
    preview: {
      ...(httpsConfig ? { https: httpsConfig } : {}),
      host: true,
      port: 3000,
      headers: xrHeaders,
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
