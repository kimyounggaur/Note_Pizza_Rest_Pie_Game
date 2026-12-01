import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

// The game's plate data is the sole source of the displayed slices.
// Assets share a circular origin and a one-unit food radius.
const FOOD = Object.freeze({
  whole: ["pizza_whole", 16, "온음표"],
  dottedHalf: ["pizza_dotted_half", 12, "점2분음표"],
  half: ["pizza_half", 8, "2분음표"],
  quarter: ["pizza_quarter", 4, "4분음표"],
  eighth: ["pizza_eighth", 2, "8분음표"],
  sixteenth: ["pizza_sixteenth", 1, "16분음표"],
  wholeRest: ["pie_whole", 16, "온쉼표"],
  dottedHalfRest: ["pie_dotted_half", 12, "점2분쉼표"],
  halfRest: ["pie_half", 8, "2분쉼표"],
  quarterRest: ["pie_quarter", 4, "4분쉼표"],
  eighthRest: ["pie_eighth", 2, "8분쉼표"],
  sixteenthRest: ["pie_sixteenth", 1, "16분쉼표"],
});
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const models = new Map();
const modelRoot = new URL("../assets/remaster-3d/models/", import.meta.url);
let renderer;
let scene;
let camera;
let plateGroup;
let host;
let observer;
let frame = 0;
let generation = 0;
let committed = "";
let current = { screen: "MAIN", mode: "pizza", slices: [] };
let unavailable = false;
let contextLost = false;

function fallback() {
  host?.classList.remove("is-3d-ready");
  if (host) host.dataset.renderer = "fallback";
}

function schedule() {
  if (frame || !renderer || unavailable || contextLost || document.hidden) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    if (current.screen !== "KITCHEN" || !host?.isConnected) return;
    const size = host.getBoundingClientRect();
    if (size.width < 1 || size.height < 1) return;
    const width = Math.round(size.width);
    const height = Math.round(size.height);
    const aspect = width / height;
    const extent = 1.43;
    camera.left = -extent * aspect;
    camera.right = extent * aspect;
    camera.top = extent;
    camera.bottom = -extent;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    try {
      renderer.render(scene, camera);
      if (committed === signature(current)) {
        host.classList.add("is-3d-ready");
        host.dataset.renderer = "3d";
      }
    } catch (_) {
      unavailable = true;
      fallback();
    }
  });
}

function signature(state) {
  return state.mode + ":" + state.slices.join(",");
}

function setup() {
  if (renderer) return true;
  try {
    renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: "low-power",
      preserveDrawingBuffer: false,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    const canvas = renderer.domElement;
    canvas.className = "plate-canvas";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.pointerEvents = "none";
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      contextLost = true;
      generation++;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      fallback();
    });
    canvas.addEventListener("webglcontextrestored", () => {
      contextLost = false;
      committed = "";
      sync({
        screen: current.screen,
        mode: current.mode,
        plates: [{ slices: current.slices }],
      });
    });
    scene = new THREE.Scene();
    camera = new THREE.OrthographicCamera(-1.43, 1.43, 1.43, -1.43, 0.1, 25);
    camera.position.set(0, 8, 3.15);
    camera.lookAt(0, 0.02, 0);
    scene.add(new THREE.HemisphereLight(0xf5f6ff, 0xb99772, 1.65));
    const light = new THREE.DirectionalLight(0xffe8cd, 2.15);
    light.position.set(-2.6, 5.5, 3.4);
    light.castShadow = true;
    light.shadow.mapSize.set(768, 768);
    Object.assign(light.shadow.camera, {
      left: -1.9,
      right: 1.9,
      top: 1.9,
      bottom: -1.9,
      near: 0.1,
      far: 12,
    });
    light.shadow.normalBias = 0.008;
    light.shadow.bias = -0.00015;
    scene.add(light);
    const fill = new THREE.DirectionalLight(0xd8e5ff, 0.7);
    fill.position.set(3, 4, -2);
    scene.add(fill);
    const surface = new THREE.Mesh(
      new THREE.CircleGeometry(1.37, 64),
      new THREE.ShadowMaterial({ opacity: 0.13 }),
    );
    surface.rotation.x = -Math.PI / 2;
    surface.position.y = -0.003;
    surface.receiveShadow = true;
    scene.add(surface);
    plateGroup = new THREE.Group();
    scene.add(plateGroup);
    return true;
  } catch (_) {
    unavailable = true;
    renderer?.dispose();
    renderer = null;
    return false;
  }
}

function attach(nextHost) {
  if (host === nextHost && renderer.domElement.parentNode === nextHost) return;
  observer?.disconnect();
  fallback();
  host = nextHost;
  nextHost.appendChild(renderer.domElement);
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(schedule);
    observer.observe(nextHost);
  }
}

function model(slug) {
  if (!models.has(slug)) {
    // Cache the promise as well as the result so repeated pieces share one request.
    const task = loader.loadAsync(new URL(slug + ".glb", modelRoot).href)
      .then((gltf) => {
        gltf.scene.traverse((object) => {
          if (!object.isMesh) return;
          object.castShadow = true;
          object.receiveShadow = true;
        });
        return gltf.scene;
      });
    models.set(slug, task);
  }
  return models.get(slug);
}

function uprightNotation(slice, sectorAngle) {
  const ink = [];
  const badge = new THREE.Box3();
  slice.updateMatrixWorld(true);
  const toSlice = new THREE.Matrix4().copy(slice.matrixWorld).invert();
  slice.traverse((object) => {
    if (!object.isMesh || Array.isArray(object.material)) return;
    const name = object.material.name;
    if (["Bake · noteink", "Bake · restink", "Bake · line"].includes(name)) {
      ink.push(object);
    } else if (name === "Bake · enamel") {
      object.geometry.computeBoundingBox();
      const transform = new THREE.Matrix4().multiplyMatrices(toSlice, object.matrixWorld);
      badge.union(object.geometry.boundingBox.clone().applyMatrix4(transform));
    }
  });
  if (!ink.length || badge.isEmpty()) return;
  // The enamel stamp is round. Its notation can stay upright while the food
  // rotates into its mathematically correct sector of the plate.
  const pivot = new THREE.Group();
  pivot.name = "Upright music notation";
  badge.getCenter(pivot.position);
  slice.add(pivot);
  slice.updateMatrixWorld(true);
  for (const object of ink) pivot.attach(object);
  pivot.rotation.y = -sectorAngle;
}

async function sync(options = {}) {
  const token = ++generation;
  current = {
    screen: options.screen,
    mode: options.mode || "pizza",
    slices: [...(options.plates?.at(-1)?.slices || [])],
  };
  if (current.screen !== "KITCHEN") {
    observer?.disconnect();
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    return;
  }
  const nextHost = document.querySelector("#screen-kitchen .active-plate");
  if (!nextHost || unavailable || contextLost || !setup()) return;
  attach(nextHost);
  const state = current;
  const key = signature(state);
  const names = state.slices.map((id) => FOOD[id]?.[2]).filter(Boolean);
  host.setAttribute("aria-label", names.length ? `접시에 담은 조각 · ${names.join(", ")}` : "4박 접시, 비어 있음");
  if (key === committed) {
    schedule();
    return;
  }
  fallback();
  const plateName = state.mode === "pie" ? "plate_berry" : "plate_olive";
  try {
    const needed = [...new Set([plateName, ...state.slices.map((id) => FOOD[id]?.[0]).filter(Boolean)])];
    const loaded = new Map(await Promise.all(needed.map(async (name) => [name, await model(name)])));
    if (token !== generation || current.screen !== "KITCHEN" || !host?.isConnected) return;
    const next = new THREE.Group();
    next.add(loaded.get(plateName).clone(true));
    let filled = 0;
    for (const id of state.slices) {
      const entry = FOOD[id];
      if (!entry) continue;
      const [slug, ticks] = entry;
      const slice = loaded.get(slug).clone(true);
      const sectorAngle = -((filled + ticks / 2) * Math.PI / 8);
      uprightNotation(slice, sectorAngle);
      slice.position.y = 0.075;
      slice.rotation.y = sectorAngle;
      next.add(slice);
      filled += ticks;
    }
    plateGroup.clear();
    plateGroup.add(next);
    committed = key;
    renderer.shadowMap.needsUpdate = true;
    schedule();
  } catch (_) {
    // The readable SVG plate remains the active visual for this state.
    if (token === generation) fallback();
  }
}

window.RhythmOven3D = Object.freeze({ sync });
window.addEventListener("resize", schedule, { passive: true });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  } else schedule();
});
if (typeof Game !== "undefined") {
  sync({ screen: Game.state.screen, plates: Game.state.plates, mode: Game.state.mode || "pizza" });
}
