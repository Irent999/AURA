const fs = require("node:fs");
const path = require("node:path");

const GLTF_BINARY_MAGIC = 0x46546c67; // "glTF" little-endian
const MIN_VALID_GLB_BYTES = 1024;
const strictMode = process.argv.includes("--strict");

const rootDir = path.resolve(__dirname, "..");
const sourceGlb = path.join(rootDir, "public", "assembly.glb");
const outputPublicDir = path.join(rootDir, ".output", "public");
const outputGlb = path.join(outputPublicDir, "assembly.glb");

function inspectGlb(filePath) {
  if (!fs.existsSync(filePath)) {
    return { status: "missing", size: 0 };
  }
  const stat = fs.statSync(filePath);
  const size = stat.size;
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(Math.min(128, size));
    fs.readSync(fd, buf, 0, buf.length, 0);
    const preview = buf.toString("utf8").trim();
    if (preview.startsWith("version https://git-lfs.github.com/spec/v1")) {
      return { status: "lfs_pointer", size };
    }
    if (size < MIN_VALID_GLB_BYTES || buf.length < 12) {
      return { status: "too_small", size };
    }
    const magic = buf.readUInt32LE(0);
    if (magic !== GLTF_BINARY_MAGIC) {
      return { status: "invalid_magic", size };
    }
    return { status: "ok", size };
  } finally {
    fs.closeSync(fd);
  }
}

const srcInfo = inspectGlb(sourceGlb);

if (srcInfo.status !== "ok") {
  const mbOrBytes = srcInfo.size > 0 ? `${srcInfo.size} B` : "0 B";
  const reason =
    srcInfo.status === "lfs_pointer"
      ? `is a Git LFS pointer (${mbOrBytes})`
      : `status=${srcInfo.status} (${mbOrBytes})`;

  const message =
    `[AURA-RAD] public/assembly.glb ${reason} instead of a binary GLB (~122 MB).\n` +
    `Run locally before building Electron/offline bundle:\n` +
    `  git lfs install\n` +
    `  git lfs pull\n` +
    `Then verify public/assembly.glb size (~128 MB) and re-run npm run build / npm run electron:build.`;

  if (strictMode) {
    console.error(message);
    process.exit(1);
  } else {
    console.warn(message);
    process.exit(0);
  }
}

// Ensure .output/public/assembly.glb also holds the full binary if .output exists
if (fs.existsSync(outputPublicDir)) {
  const outInfo = inspectGlb(outputGlb);
  if (outInfo.status !== "ok" || outInfo.size !== srcInfo.size) {
    fs.copyFileSync(sourceGlb, outputGlb);
    console.log(
      `[AURA-RAD] Synced binary assembly.glb (${(srcInfo.size / (1024 * 1024)).toFixed(1)} MB) -> .output/public/assembly.glb`,
    );
  }
}

console.log(
  `[AURA-RAD] Verified binary public/assembly.glb (${(srcInfo.size / (1024 * 1024)).toFixed(1)} MB)`,
);
