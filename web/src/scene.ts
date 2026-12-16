import { OrthographicCamera, Scene, Vector2, WebGLRenderer } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import type { Layout } from "./layout";

type FrameFn = (dt: number) => void;

/** Orthographic projection keeps every district and every deck at the same scale. */
export class SceneHost {
  readonly scene = new Scene();
  readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 2000);
  readonly renderer = new WebGLRenderer({ antialias: true, alpha: true });
  readonly labels = new CSS2DRenderer();
  readonly controls: OrbitControls;
  readonly resolution = new Vector2();
  private readonly frameFns: FrameFn[] = [];
  private last = performance.now();
  private manual = false;
  frames = 0;
  elevated = false;
  suspended = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly layout: Layout,
  ) {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.labels.domElement.className = "labels";
    container.append(this.renderer.domElement, this.labels.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minZoom = 0.25;
    this.controls.maxZoom = 14;
    this.controls.addEventListener("start", () => {
      this.manual = true;
      this.controls.autoRotate = false;
    });
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
  }

  private resize(): void {
    const w = this.container.clientWidth,
      h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
    this.resolution.set(w, h);
    this.fit();
  }

  zoom(factor: number): void {
    this.manual = true;
    this.camera.zoom = Math.min(
      this.controls.maxZoom,
      Math.max(this.controls.minZoom, this.camera.zoom * factor),
    );
    this.camera.updateProjectionMatrix();
  }

  /** Reframe on membership changes only until the operator takes control. */
  fit(force = true): void {
    if (!force && this.manual) return;
    const { width, height, azimuth, stacked } = this.layout;
    const w = this.resolution.x,
      h = this.resolution.y;
    const portrait = w < 620;
    const slope = stacked
      ? portrait
        ? 0.27
        : 0.166
      : this.elevated
        ? 0.94
        : portrait
          ? 0.75
          : 0.49;
    const scale = Math.min(
      (w - (portrait ? 20 : 100)) / (width + 5),
      Math.max(100, h - (portrait ? 190 : 145)) / (stacked ? height : height * slope + 4),
    );
    const camera = this.camera;
    this.manual = false;
    this.controls.target.set(0, stacked ? 0.3 : 1.2, 0);
    camera.position
      .set(
        Math.sin(azimuth) * Math.sqrt(1 - slope * slope),
        slope,
        Math.cos(azimuth) * Math.sqrt(1 - slope * slope),
      )
      .multiplyScalar(500)
      .add(this.controls.target);
    camera.zoom = 1;
    camera.right = w / (2 * scale);
    camera.left = -camera.right;
    camera.top = h / (2 * scale);
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    this.controls.update();
    camera.updateMatrixWorld();
  }

  onFrame(fn: FrameFn): void {
    this.frameFns.push(fn);
  }

  start(): void {
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      for (const fn of this.frameFns) fn(dt);
      if (!this.suspended) {
        this.controls.update();
        this.renderer.render(this.scene, this.camera);
        this.labels.render(this.scene, this.camera);
      }
      this.frames++;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
}
