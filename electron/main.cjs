// main.cjs — Electron-обёртка AURA-RAD.
// Запускает Nitro-сервер (.output/server/index.mjs) в отдельном процессе и открывает окно на нём.
const { app, BrowserWindow, utilityProcess, shell, dialog, session, ipcMain } = require("electron");
const fs = require("node:fs");
const path = require("path");
const { pathToFileURL } = require("node:url");
const net = require("net");

const GLTF_BINARY_MAGIC = 0x46546c67;
const MIN_VALID_GLB_BYTES = 1024;

let mainWindow = null;
let serverProcess = null;
let port = 4173;
let activeAppUrl = null;

// Включение WebXR / OpenXR / WebGL в Chromium для работы с VR-шлемами и контроллерами
try {
  app.commandLine.appendSwitch(
    "enable-features",
    "WebXR,OpenXR,OpenXrExtendedFeatureSupport,WebXRIncubations,WebXROrientationSensorDevice",
  );
  app.commandLine.appendSwitch("disable-features", "XRSandbox");
  app.commandLine.appendSwitch("force-webxr-runtime", "openxr");
  app.commandLine.appendSwitch("enable-webgl");
  app.commandLine.appendSwitch("ignore-gpu-blocklist");
  app.commandLine.appendSwitch("ignore-certificate-errors");
  app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
  console.log(
    `[Electron] WebXR/OpenXR switches configured (Electron ${process.versions.electron}, Chromium ${process.versions.chrome})`,
  );
} catch (err) {
  console.warn("[Electron] Failed to append WebXR/GPU switches:", err);
}

function isLocalOrLanHttps(targetUrl) {
  try {
    const u = new URL(targetUrl);
    if (u.protocol !== "https:") return false;
    const h = u.hostname;
    return (
      h === "localhost" ||
      h === "127.0.0.1" ||
      h === "::1" ||
      h.endsWith(".local") ||
      /^192\.168\.\d+\.\d+$/.test(h) ||
      /^10\.\d+\.\d+\.\d+$/.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h)
    );
  } catch {
    return false;
  }
}

// Только одна копия приложения
if (!app.requestSingleInstanceLock()) {
  app.quit();
}
app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

// Разрешаем локальный самоподписанный HTTPS (dev:https / localhost / LAN VR) без блокировки WebXR
app.on("certificate-error", (event, _webContents, targetUrl, _error, _certificate, callback) => {
  if (isLocalOrLanHttps(targetUrl)) {
    event.preventDefault();
    callback(true);
    return;
  }
  callback(false);
});

// В упакованном виде .output лежит в resources (extraResources), в разработке — в корне проекта
function getAppRoot() {
  return app.isPackaged ? process.resourcesPath : app.getAppPath();
}

function getServerPath() {
  return path.join(getAppRoot(), ".output", "server", "index.mjs");
}

function inspectGlbFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    const size = stat.size;
    const fd = fs.openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(Math.min(128, size));
      fs.readSync(fd, buf, 0, buf.length, 0);
      const preview = buf.toString("utf8").trim();
      if (preview.startsWith("version https://git-lfs.github.com/spec/v1")) {
        return { status: "lfs_pointer", filePath, size };
      }
      if (size < MIN_VALID_GLB_BYTES || buf.length < 12) {
        return { status: "too_small", filePath, size };
      }
      if (buf.readUInt32LE(0) !== GLTF_BINARY_MAGIC) {
        return { status: "invalid", filePath, size };
      }
      return { status: "ok", filePath, size };
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

function resolveLocalAssemblyGlb() {
  const candidates = app.isPackaged
    ? [
        path.join(process.resourcesPath, "assembly.glb"),
        path.join(process.resourcesPath, ".output", "public", "assembly.glb"),
        path.join(path.dirname(app.getPath("exe")), "resources", "assembly.glb"),
        path.join(app.getAppPath(), "public", "assembly.glb"),
      ]
    : [
        path.join(app.getAppPath(), "public", "assembly.glb"),
        path.join(app.getAppPath(), ".output", "public", "assembly.glb"),
      ];

  let firstStub = null;
  for (const candidate of candidates) {
    const info = inspectGlbFile(candidate);
    if (!info) continue;
    if (info.status === "ok") return info;
    if (!firstStub) firstStub = info;
  }
  return firstStub || { status: "missing", filePath: candidates[0], size: 0 };
}

// Предпочитаем 4173; если занят — берём свободный порт
function findFreePort(preferred) {
  return new Promise((resolve) => {
    const tryListen = (p) => {
      const srv = net.createServer();
      srv.once("error", () => (p === 0 ? resolve(preferred) : tryListen(0)));
      srv.once("listening", () => {
        const { port: got } = srv.address();
        srv.close(() => resolve(got));
      });
      srv.listen(p, "127.0.0.1");
    };
    tryListen(preferred);
  });
}

function startServer(assemblyInfo) {
  const serverPath = getServerPath();
  console.log("Starting Nitro server:", serverPath, "port", port);

  serverProcess = utilityProcess.fork(serverPath, [], {
    cwd: getAppRoot(),
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      HOST: "127.0.0.1",
      AURA_RESOURCES_PATH: app.isPackaged ? process.resourcesPath : app.getAppPath(),
      ...(assemblyInfo && assemblyInfo.status === "ok"
        ? { AURA_ASSEMBLY_PATH: assemblyInfo.filePath }
        : {}),
    },
    stdio: "pipe",
  });
  serverProcess.stdout.on("data", (d) => console.log(`[Nitro] ${d}`));
  serverProcess.stderr.on("data", (d) => console.error(`[Nitro] ${d}`));
  serverProcess.on("exit", (code) => console.log(`Nitro exited with code ${code}`));
}

function stopServer() {
  if (serverProcess) {
    serverProcess.kill();
    serverProcess = null;
  }
}

async function waitForServer(url, attempts = 150) {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return true;
    } catch {
      // сервер ещё стартует
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

function configureXrPermissions() {
  try {
    const ses = session.defaultSession;
    const allowedPerms = new Set([
      "fullscreen",
      "pointerLock",
      "media",
      "sensors",
      "xr",
      "webxr",
      "hid",
      "usb",
    ]);
    ses.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(allowedPerms.has(permission));
    });
    ses.setPermissionCheckHandler((_wc, permission) => {
      return allowedPerms.has(permission);
    });
    if (typeof ses.setDevicePermissionHandler === "function") {
      ses.setDevicePermissionHandler(() => true);
    }
    ses.webRequest.onHeadersReceived((details, callback) => {
      const headers = { ...(details.responseHeaders || {}) };
      const hasPolicy = Object.keys(headers).some((k) => k.toLowerCase() === "permissions-policy");
      if (!hasPolicy) {
        headers["Permissions-Policy"] = [
          "xr-spatial-tracking=(self), accelerometer=(self), gyroscope=(self)",
        ];
      }
      callback({ responseHeaders: headers });
    });
  } catch (err) {
    console.warn("[Electron] Failed to configure XR permissions:", err);
  }
}

async function createWindow() {
  configureXrPermissions();

  const assemblyInfo = resolveLocalAssemblyGlb();
  if (assemblyInfo.status === "ok") {
    console.log(
      `[Electron] Local binary assembly.glb ready (${(assemblyInfo.size / 1048576).toFixed(1)} MB): ${assemblyInfo.filePath}`,
    );
  } else if (assemblyInfo.status === "lfs_pointer") {
    console.warn(
      `[Electron] WARNING: Local assembly.glb is a Git LFS pointer (${assemblyInfo.size} B) at ${assemblyInfo.filePath}. Run "git lfs pull" and rebuild.`,
    );
  } else {
    console.warn(
      `[Electron] WARNING: Local binary assembly.glb not found (${assemblyInfo.status}) at ${assemblyInfo.filePath}.`,
    );
  }

  const customUrl = process.env.AURA_APP_URL;
  let url = customUrl;
  if (!url) {
    port = await findFreePort(port);
    startServer(assemblyInfo);
    url = `http://127.0.0.1:${port}`;
    if (!(await waitForServer(url))) {
      dialog.showErrorBox(
        "AURA-RAD",
        "Не удалось запустить внутренний сервер.\nПроверьте, что папка resources\\.output на месте.",
      );
      stopServer();
      app.quit();
      return;
    }
  }

  activeAppUrl = url;

  const electronMeta = {
    isPackaged: app.isPackaged,
    resourcesPath: app.isPackaged ? process.resourcesPath : app.getAppPath(),
    appUrl: activeAppUrl,
    assemblyStatus: assemblyInfo.status,
    assemblySizeBytes: assemblyInfo.size,
    assemblyFileUrl:
      assemblyInfo.status === "ok" && assemblyInfo.filePath
        ? pathToFileURL(assemblyInfo.filePath).href
        : null,
  };

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: "AURA-RAD",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webgl: true,
      preload: path.join(__dirname, "preload.cjs"),
      additionalArguments: [
        `--aura-electron-meta=${encodeURIComponent(JSON.stringify(electronMeta))}`,
      ],
    },
  });

  // Внешние ссылки — в системном браузере, а не внутри приложения
  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//i.test(target)) shell.openExternal(target);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (e, target) => {
    if (!target.startsWith(url)) {
      e.preventDefault();
      if (/^https?:\/\//i.test(target)) shell.openExternal(target);
    }
  });

  mainWindow.webContents.on("did-fail-load", (_e, code, desc, failedUrl) => {
    console.error("did-fail-load:", code, desc, failedUrl);
  });
  mainWindow.webContents.on("render-process-gone", (_e, details) => {
    console.error("render-process-gone:", details);
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(url);
  if (!app.isPackaged) mainWindow.webContents.openDevTools();
}

ipcMain.handle("aura:open-external-vr", async () => {
  if (!activeAppUrl || !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(activeAppUrl)) {
    return false;
  }
  await shell.openExternal(activeAppUrl);
  return true;
});

app.whenReady().then(async () => {
  try {
    await createWindow();
  } catch (error) {
    console.error("Failed to start application:", error);
    dialog.showErrorBox("AURA-RAD", String(error && error.message ? error.message : error));
    stopServer();
    app.quit();
  }
});

app.on("window-all-closed", () => {
  stopServer();
  if (process.platform !== "darwin") app.quit();
});
app.on("before-quit", stopServer);
