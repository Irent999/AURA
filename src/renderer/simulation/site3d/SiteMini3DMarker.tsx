import { useEffect, useRef, useState } from "react";
import { useMap } from "react-leaflet";
import L from "leaflet";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  analyzeAssemblySite,
  buildMiniSiteCoreGroup,
  isSiteModalActive,
  loadAssemblyGltf,
  subscribeSiteModalActive,
} from "./assemblyAnalyzer";

interface SiteMini3DMarkerProps {
  lat: number;
  lon: number;
  onOpenModal: () => void;
}

/**
 * Compact procedural miniature silhouette shown immediately while /assembly.glb loads.
 */
function createProceduralFallbackMini(): THREE.Group {
  const g = new THREE.Group();

  const padMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.85 });
  const pad = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.08, 3.4), padMat);
  pad.position.y = -0.04;
  g.add(pad);

  const reactorMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.45 });
  const hallMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.4,
    metalness: 0.3,
  });
  const towerMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.55 });

  for (const x of [-0.65, 0.65]) {
    const reactor = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.62, 14), reactorMat);
    reactor.position.set(x, 0.31, -0.82);
    g.add(reactor);

    const hall = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.32, 0.92), hallMat);
    hall.position.set(x, 0.16, -0.04);
    g.add(hall);

    for (const z of [0.82, 1.34]) {
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.27, 0.52, 14), towerMat);
      tower.position.set(x, 0.26, z);
      g.add(tower);
    }
  }
  return g;
}

function disposeLocalSubtree(root: THREE.Object3D, disposeGeomsAndMats: boolean) {
  if (!disposeGeomsAndMats) return;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry?.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) m?.dispose();
    }
  });
}

/**
 * Compact 52x52 px interactive 3D miniature icon anchored to (lat, lon) on the Leaflet map.
 * Replaces the oversized dark square card; clicking opens the full 3D assembly modal.
 */
export function SiteMini3DMarker({ lat, lon, onOpenModal }: SiteMini3DMarkerProps) {
  const map = useMap();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const onOpenRef = useRef(onOpenModal);
  onOpenRef.current = onOpenModal;

  const [hovered, setHovered] = useState(false);
  const hoveredRef = useRef(false);
  hoveredRef.current = hovered;

  const [screenPos, setScreenPos] = useState<{ x: number; y: number }>(() => {
    const pt = map.latLngToContainerPoint([lat, lon]);
    return { x: pt.x, y: pt.y };
  });

  useEffect(() => {
    const syncPosition = () => {
      const pt = map.latLngToContainerPoint([lat, lon]);
      setScreenPos({ x: pt.x, y: pt.y });
    };

    syncPosition();
    map.on("move", syncPosition);
    map.on("zoom", syncPosition);
    map.on("viewreset", syncPosition);
    map.on("resize", syncPosition);

    return () => {
      map.off("move", syncPosition);
      map.off("zoom", syncPosition);
      map.off("viewreset", syncPosition);
      map.off("resize", syncPosition);
    };
  }, [map, lat, lon]);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    L.DomEvent.disableClickPropagation(el);
    L.DomEvent.disableScrollPropagation(el);
  }, []);

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    let cancelled = false;
    const size = 52;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });

    const glCtx = renderer.getContext();
    const debugExt = glCtx.getExtension("WEBGL_debug_renderer_info");
    const rendererStr = debugExt
      ? String(glCtx.getParameter(debugExt.UNMASKED_RENDERER_WEBGL))
      : "";
    const isSoftwareGl = /swiftshader|llvmpipe|softpipe/i.test(rendererStr);

    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(size, size);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 40);
    camera.position.set(3.0, 2.25, 3.25);
    camera.lookAt(0, 0.12, 0);

    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x334155, 1.0);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfffbeb, 2.0);
    sun.position.set(5, 8, 4);
    scene.add(sun);

    const pivot = new THREE.Group();
    scene.add(pivot);

    let fallbackGroup: THREE.Group | null = createProceduralFallbackMini();
    pivot.add(fallbackGroup);

    let glbMiniGroup: THREE.Group | null = null;

    loadAssemblyGltf({ allowRemoteFallback: false })
      .then((gltf) => {
        if (cancelled) return;
        const analysis = analyzeAssemblySite(gltf);
        const mini = buildMiniSiteCoreGroup(gltf, analysis);
        if (fallbackGroup) {
          pivot.remove(fallbackGroup);
          disposeLocalSubtree(fallbackGroup, true);
          fallbackGroup = null;
        }
        glbMiniGroup = mini;
        pivot.add(mini);
      })
      .catch(() => {
        // Keep lightweight miniature on error
      });

    let rafId = 0;
    let lastTime = performance.now();
    let frameTimer: number | null = null;
    let pausedForModal = isSiteModalActive();

    const tick = () => {
      if (cancelled || pausedForModal) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.08);
      lastTime = now;

      const spinSpeed = hoveredRef.current ? 1.25 : 0.45;
      pivot.rotation.y += dt * spinSpeed;
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        frameTimer = window.setTimeout(() => {
          rafId = requestAnimationFrame(tick);
        }, 70);
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };

    const unsubModal = subscribeSiteModalActive((active) => {
      pausedForModal = active;
      if (active) {
        cancelAnimationFrame(rafId);
        if (frameTimer !== null) {
          window.clearTimeout(frameTimer);
          frameTimer = null;
        }
      } else if (!cancelled) {
        lastTime = performance.now();
        cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(tick);
      }
    });

    if (!pausedForModal) {
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      cancelled = true;
      unsubModal();
      cancelAnimationFrame(rafId);
      if (frameTimer !== null) window.clearTimeout(frameTimer);
      if (fallbackGroup) {
        disposeLocalSubtree(fallbackGroup, true);
      }
      if (glbMiniGroup) {
        pivot.remove(glbMiniGroup);
      }
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={wrapperRef}
      style={{
        position: "absolute",
        left: `${screenPos.x}px`,
        top: `${screenPos.y}px`,
        transform: "translate(-50%, -50%)",
        zIndex: 650,
        pointerEvents: "auto",
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOpenRef.current();
        }}
        title={`Открыть 3D-сборку АЭС (${lat.toFixed(3)}° N, ${lon.toFixed(3)}° E)`}
        aria-label="Открыть 3D-сборку АЭС"
        className={`relative flex items-center justify-center rounded-full border-2 transition-transform duration-150 cursor-pointer select-none ${
          hovered ? "scale-110 border-cyan-300" : "border-cyan-400/80"
        }`}
        style={{
          width: 56,
          height: 56,
          padding: 2,
          backgroundColor: "rgba(15, 23, 42, 0.72)",
          boxShadow: hovered
            ? "0 0 18px rgba(6, 182, 212, 0.55)"
            : "0 4px 12px rgba(0, 0, 0, 0.55)",
        }}
      >
        <div
          ref={canvasHostRef}
          className="rounded-full overflow-hidden"
          style={{ width: 52, height: 52 }}
        />
        <span className="absolute -bottom-1 -right-1 px-1 rounded text-[9px] font-mono font-bold leading-tight border border-cyan-400/70 bg-slate-950 text-cyan-300">
          3D
        </span>
      </button>
    </div>
  );
}
