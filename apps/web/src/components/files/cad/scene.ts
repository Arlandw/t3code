import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { observeResize } from "~/lib/observeResize";
import type { CameraView, Model, Point } from "./model";

export type ViewerSettings = {
  wire: boolean;
  hidden: ReadonlySet<number>;
};

export function createViewer(options: {
  container: HTMLElement;
  model: Model;
  saved: CameraView | undefined;
}) {
  const { container, model, saved } = options;
  const q = <E extends HTMLElement = HTMLElement>(k: string) =>
    container.querySelector<E>(`[data-${k}]`)!;
  const canvas = q<HTMLCanvasElement>("canvas");
  const cube = q("cube");
  const cubeFocus = q("cube-focus");
  const zoomReadout = q("readout");
  const view = canvas.ownerDocument.defaultView!;

  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: "low-power",
  });
  renderer.setClearColor(0, 0);

  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
  camera.up.set(0, 0, 1);
  camera.position.set(3, -4, 3);
  const controls = new OrbitControls(camera, canvas);
  // OrbitControls reports spherical angles in Y-up space even for a Z-up camera.
  const fromOrbit = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), camera.up);
  Object.assign(controls, { minZoom: 0.1, maxZoom: 150, zoomToCursor: true });
  controls.saveState();
  if (saved) {
    controls.target.fromArray(saved.target);
    camera.position.fromArray(saved.offset).add(controls.target);
    camera.zoom = saved.zoom;
    controls.update();
  }

  const key = new T.DirectionalLight(0xfff7ed, 2.0);
  key.position.set(4, 4, 3);
  const rim = new T.DirectionalLight(0xd2e2ff, 1.15);
  rim.position.set(-2, 3, -3);
  camera.add(key, rim);
  const skylight = new T.DirectionalLight(0xfffbf5, 1.35);
  skylight.position.set(-1, -2, 5);
  // Normalized geometry fits the light frustum; shadows only update on visibility changes.
  Object.assign(renderer.shadowMap, {
    enabled: model.triangles <= 250_000,
    type: T.PCFShadowMap,
    autoUpdate: false,
  });
  skylight.castShadow = renderer.shadowMap.enabled;
  skylight.shadow.mapSize.set(1024, 1024);
  Object.assign(skylight.shadow, {
    camera: new T.OrthographicCamera(-1.05, 1.05, 1.05, -1.05, 3, 7),
    normalBias: 0.0018,
    bias: -0.0003,
    radius: 3,
  });

  const origin = new T.Vector3(...model.center);
  const scale = 1 / model.radius;
  const modelGroup = new T.Group();
  const parts = model.parts.map((part) => {
    const geometry = new T.BufferGeometry().setAttribute(
      "position",
      new T.BufferAttribute(part.positions, 3),
    );
    const material = new T.MeshStandardMaterial({
      color: 0x7da4d6,
      side: T.DoubleSide,
      flatShading: true,
      roughness: 0.56,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const mesh = new T.Mesh(geometry, material);
    mesh.scale.setScalar(scale);
    mesh.position.copy(origin).multiplyScalar(-scale);
    mesh.castShadow = mesh.receiveShadow = renderer.shadowMap.enabled;
    const wire = new T.Mesh(
      geometry,
      new T.MeshBasicMaterial({
        color: 0x142b49,
        wireframe: true,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
      }),
    );
    mesh.add(wire);
    return { mesh, wire, geometry, material, bounds: part.bounds };
  });

  scene.add(camera, skylight, new T.HemisphereLight(0xf0f6ff, 0xa0b6dc, 0.65), modelGroup);

  let width = 0;
  let height = 0;
  let lastHidden: ReadonlySet<number> | undefined;
  let cubeDrag = { x: 0, y: 0, rotated: false };
  const projected = new T.Vector3();
  const rotation = new T.Matrix4();
  const flip = new T.Matrix4().makeScale(1, -1, 1);
  const lastRotation = new T.Quaternion(0, 0, 0, 0);
  const labels = Array.from(
    q("cube-labels").querySelectorAll<HTMLElement>("[data-direction]"),
    (el) => ({
      el,
      normal: new T.Vector3().fromArray(el.dataset.direction!.split(",").map(Number)),
    }),
  );

  function draw() {
    if (!width || !height) return;
    const ratio = 1.1 / Math.min(width, height);
    Object.assign(camera, {
      right: width * ratio,
      left: -width * ratio,
      top: height * ratio,
      bottom: -height * ratio,
    });
    camera.updateProjectionMatrix();
    const zoom = `${Math.round(camera.zoom * 100)}%`;
    if (zoomReadout.textContent !== zoom) zoomReadout.textContent = zoom;
    if (!lastRotation.equals(camera.quaternion)) {
      lastRotation.copy(camera.quaternion);
      rotation.makeRotationFromQuaternion(camera.quaternion).transpose();
      for (const { el, normal } of labels) {
        const { x, y, z } = projected.copy(normal).applyMatrix4(rotation);
        el.hidden = z < 0.34;
        if (!el.hidden) el.style.transform = `translate(${x * 50}%,${-y * 50}%)`;
      }
      cube.style.transform = `matrix3d(${rotation.premultiply(flip).multiply(flip).elements.join(",")})`;
    }
    renderer.render(scene, camera);
  }

  function frame(target: T.Vector3, zoom: number) {
    camera.position.sub(controls.target).add(target);
    controls.target.copy(target);
    camera.zoom = T.MathUtils.clamp(zoom, controls.minZoom, controls.maxZoom);
    if (!controls.update()) draw();
  }

  function fit() {
    if (!lastHidden?.size) return frame(new T.Vector3(), 1);
    const min = new T.Vector3(Infinity, Infinity, Infinity);
    const max = new T.Vector3(-Infinity, -Infinity, -Infinity);
    parts.forEach(({ bounds }, i) => {
      if (lastHidden!.has(i)) return;
      min.min(new T.Vector3(bounds[0], bounds[1], bounds[2]).sub(origin).multiplyScalar(scale));
      max.max(new T.Vector3(bounds[3], bounds[4], bounds[5]).sub(origin).multiplyScalar(scale));
    });
    frame(min.clone().add(max).multiplyScalar(0.5), 2 / (max.distanceTo(min) || 2));
  }

  const events = new AbortController();
  const sig = { signal: events.signal };
  const stopResize = observeResize(canvas, () => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(view.devicePixelRatio ?? 1, 2));
    renderer.setSize(width, height, false);
    draw();
  });
  controls.addEventListener("change", draw);
  canvas.addEventListener("dblclick", fit, sig);
  cube.addEventListener(
    "focusin",
    (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-face]");
      if (btn) cubeFocus.textContent = btn.ariaLabel;
    },
    sig,
  );
  cube.addEventListener(
    "pointerdown",
    (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      cubeDrag = { x: e.clientX, y: e.clientY, rotated: false };
    },
    sig,
  );
  cube.addEventListener(
    "pointermove",
    (e) => {
      if (!e.isPrimary || !(e.target as HTMLElement).hasPointerCapture(e.pointerId)) return;
      const [dx, dy] = [e.clientX - cubeDrag.x, e.clientY - cubeDrag.y];
      if (!cubeDrag.rotated && Math.hypot(dx, dy) <= 4) return;
      cubeDrag = { x: e.clientX, y: e.clientY, rotated: true };
      if (!height) return;
      const rad = (2 * Math.PI * controls.rotateSpeed) / height;
      camera.position
        .setFromSphericalCoords(
          controls.getDistance(),
          T.MathUtils.clamp(controls.getPolarAngle() - dy * rad, 0, Math.PI),
          controls.getAzimuthalAngle() - dx * rad,
        )
        .applyQuaternion(fromOrbit)
        .add(controls.target);
      controls.update();
    },
    sig,
  );
  cube.addEventListener(
    "click",
    (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-face]");
      if (!btn || (e.detail !== 0 && cubeDrag.rotated)) return;
      const dir = new T.Vector3(...(btn.dataset.face!.split(",").map(Number) as Point));
      camera.position.copy(controls.target).add(dir.multiplyScalar(6));
      if (!controls.update()) draw();
    },
    sig,
  );

  return {
    update({ wire, hidden }: ViewerSettings) {
      if (lastHidden !== hidden) {
        lastHidden = hidden;
        modelGroup.clear();
        parts.forEach(({ mesh }, i) => {
          if (!hidden.has(i)) modelGroup.add(mesh);
        });
        if (renderer.shadowMap.enabled) renderer.shadowMap.needsUpdate = true;
      }
      for (const part of parts) part.wire.visible = wire;
      draw();
    },
    fit,
    view(): CameraView {
      return {
        offset: camera.position.clone().sub(controls.target).toArray(),
        target: controls.target.toArray(),
        zoom: camera.zoom,
      };
    },
    reset() {
      controls.reset();
    },
    zoom(factor: number) {
      camera.zoom = T.MathUtils.clamp(camera.zoom * factor, controls.minZoom, controls.maxZoom);
      draw();
    },
    dispose() {
      events.abort();
      stopResize();
      controls.removeEventListener("change", draw);
      controls.dispose();
      for (const { geometry, material, wire } of parts) {
        geometry.dispose();
        material.dispose();
        wire.material.dispose();
      }
      skylight.shadow.dispose();
      renderer.dispose();
    },
  };
}
