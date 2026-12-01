import { useEffect, useRef, useState } from "react";
import { useMap } from "react-leaflet";
import L from "leaflet";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { Maximize2 } from "lucide-react";
import { analyzeAssemblySite, buildMiniSiteCoreGroup, loadAssemblyGltf } from "./assemblyAnalyzer";

interface SiteMini3DMarkerProps {
  lat: number;
  lon: number;
  onOpenModal: () => void;
}

/**
 * Builds an instant lightweight procedural miniature of the NPP site
 * shown during the first frames while the 123 MiB /assembly.glb loads.
 */
function createProceduralFallbackMini(): THREE.Group {
  const g = new THREE.Group();

  const padMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85 });
  const pad = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.08, 3.6), padMat);
  pad.position.y = -0.04;
  g.add(pad);

  const reactorMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.45 });
  const hallMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.4,
    metalness: 0.3,
  });
  const towerMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.55 });

  for (const x of [-0.65, 0.65]) {
    const reactor = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.62, 16), reactorMat);
    reactor.position.set(x, 0.31, -0.85);
    g.add(reactor);

    const hall = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.32, 0.95), hallMat);
    hall.position.set(x, 0.16, -0.05);
    g.add(hall);

    for (const z of [0.85, 1.38]) {
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.27, 0.52, 16), towerMat);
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

export function SiteMini3DMarker({ lat, lon, onOpenModal }: SiteMini3DMarkerProps) {
  const map = useMap();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const onOpenRef = useRef(onOpenModal);
  onOpenRef.current = onOpenModal;

  const [hovered, setHovered] = useState(false);
  const hoveredRef = useRef(false);
  hoveredRef.current = hovered;

  const [glbReady, setGlbReady] = useState(false);
  const [screenPos, setScreenPos] = useState<{ x: number; y: number }>(() => {
    const pt = map.latLngToContainerPoint([lat, lon]);
    return { x: pt.x, y: pt.y };
  });

  // Keep Leaflet container point strictly locked to (lat, lon) on pan/zoom/coordinate edit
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

  // Prevent Leaflet drag/zoom/click propagation from the mini-3D card
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    L.DomEvent.disableClickPropagation(el);
    L.DomEvent.disableScrollPropagation(el);
  }, []);

  // Self-contained Three.js miniature renderer
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    let cancelled = false;
    const size = 116;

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
    renderer.toneMappingExposure = 1.15;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(36, 1, 0.05, 40);
    camera.position.set(3.2, 2.35, 3.45);
    camera.lookAt(0, 0.15, 0);

    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x1e293b, 0.9);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfffbeb, 1.9);
    sun.position.set(5, 8, 4);
    scene.add(sun);

    const pivot = new THREE.Group();
    scene.add(pivot);

    let fallbackGroup: THREE.Group | null = createProceduralFallbackMini();
    pivot.add(fallbackGroup);

    let glbMiniGroup: THREE.Group | null = null;

    loadAssemblyGltf()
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
        setGlbReady(true);
      })
      .catch(() => {
        // Keep procedural miniature if GLB fails
      });

    let rafId = 0;
    let lastTime = performance.now();
    let frameTimer: number | null = null;

    const tick = () => {
      if (cancelled) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.08);
      lastTime = now;

      const spinSpeed = hoveredRef.current ? 1.15 : 0.42;
      pivot.rotation.y += dt * spinSpeed;
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        frameTimer = window.setTimeout(() => {
          rafId = requestAnimationFrame(tick);
        }, 65);
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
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
        title="Открыть 3D-сборку АЭС и сценарии МЧС"
        className={`group relative flex flex-col items-center rounded-xl border transition-transform duration-200 cursor-pointer select-none ${
          hovered ? "scale-105 border-cyan-400" : "border-cyan-500/55"
        }`}
        style={{
          backgroundColor: "rgba(9, 14, 24, 0.88)",
          boxShadow: hovered ? "0 0 24px rgba(6, 182, 212, 0.45)" : "0 8px 20px rgba(0, 0, 0, 0.6)",
          padding: "4px",
        }}
      >
        <div
          ref={canvasHostRef}
          className="rounded-lg overflow-hidden"
          style={{
            width: 116,
            height: 116,
            background: "radial-gradient(circle at 50% 45%, #16243b 0%, #090e18 100%)",
          }}
        />
        <div className="w-full flex items-center justify-between gap-1 px-1.5 pt-1 pb-0.5 text-[10px] font-mono">
          <span className="text-cyan-300 font-semibold truncate">
            {glbReady ? "3D СБОРКА АЭС" : "3D АЭС…"}
          </span>
          <Maximize2 className="w-3 h-3 text-cyan-400 flex-shrink-0" />
        </div>
        <div className="text-[9px] font-mono text-slate-400 pb-0.5 tabular-nums">
          {lat.toFixed(3)}°, {lon.toFixed(3)}°
        </div>
      </button>
    </div>
  );
}
