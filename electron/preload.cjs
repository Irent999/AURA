const { contextBridge } = require("electron");

function readElectronMetaFromArgv() {
  const prefix = "--aura-electron-meta=";
  for (const arg of process.argv) {
    if (typeof arg === "string" && arg.startsWith(prefix)) {
      try {
        return JSON.parse(decodeURIComponent(arg.slice(prefix.length)));
      } catch {
        return null;
      }
    }
  }
  return null;
}

const meta = readElectronMetaFromArgv();

contextBridge.exposeInMainWorld("__AURA_ELECTRON__", {
  isElectron: true,
  isPackaged: Boolean(meta && meta.isPackaged),
  resourcesPath: meta && typeof meta.resourcesPath === "string" ? meta.resourcesPath : null,
  assemblyStatus: meta && typeof meta.assemblyStatus === "string" ? meta.assemblyStatus : "unknown",
  assemblySizeBytes:
    meta && typeof meta.assemblySizeBytes === "number" ? meta.assemblySizeBytes : 0,
  assemblyFileUrl: meta && typeof meta.assemblyFileUrl === "string" ? meta.assemblyFileUrl : null,
});
