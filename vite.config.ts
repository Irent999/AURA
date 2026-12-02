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

function verifyGlbAssetPlugin() {
  return {
    name: "aura-verify-glb-asset",
    closeBundle() {
      const glbPath = path.resolve(process.cwd(), "public", "assembly.glb");
      if (!fs.existsSync(glbPath)) {
        console.warn("[AURA-RAD] WARNING: public/assembly.glb not found.");
        return;
      }
      const stat = fs.statSync(glbPath);
      const fd = fs.openSync(glbPath, "r");
      try {
        const buf = Buffer.alloc(Math.min(128, stat.size));
        fs.readSync(fd, buf, 0, buf.length, 0);
        const preview = buf.toString("utf8").trim();
        if (preview.startsWith("version https://git-lfs.github.com/spec/v1") || stat.size < 1024) {
          console.warn(
            `[AURA-RAD] WARNING: public/assembly.glb is a Git LFS pointer (${stat.size} B). Run "git lfs pull" before Electron/offline packaging.`,
          );
        }
      } finally {
        fs.closeSync(fd);
      }
    },
  };
}

export default defineConfig({
  plugins:
    customHttps || isManagedReverseProxy
      ? [verifyGlbAssetPlugin()]
      : [basicSsl(), verifyGlbAssetPlugin()],

  vite: {
    assetsInclude: ["**/*.glb"],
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
