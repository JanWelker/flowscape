import {
  Color,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Object3D,
  Sphere,
  SphereGeometry,
  Vector3,
} from "three";
import { CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import type { NodeState } from "./graph-state";
import type { Target } from "./layout";
import { shell, shadowGeometry, shadowMaterial } from "./architecture";
import { theme } from "./theme";

const CAPACITY = 2048;
const white = new Color("#ffffff");
const blue = new Color("#3263ff");
const muted = new Color("#bdcde7");
const hidden = new Matrix4().makeScale(0, 0, 0);
const dummy = new Object3D();
const tower = shell("tower"),
  database = shell("database");

interface Slot {
  index: number;
  target: Target;
  position: Vector3;
  node: NodeState;
  mesh: InstancedMesh;
  hidden: boolean;
  label?: CSS2DObject;
}

/** A workload keeps the same pick id as it moves between districts and decks. */
export class Nodes {
  private readonly towers = new InstancedMesh(tower.geometry, tower.material, CAPACITY);
  private readonly databases = new InstancedMesh(database.geometry, database.material, CAPACITY);
  private readonly anchors = new InstancedMesh(
    new SphereGeometry(0.39, 16, 12),
    new MeshBasicMaterial(),
    CAPACITY,
  );
  private readonly shadows = new InstancedMesh(shadowGeometry, shadowMaterial, CAPACITY);
  readonly pickable = [this.towers, this.databases, this.anchors];
  readonly meshes = [...this.pickable, this.shadows];
  private readonly slots = new Map<string, Slot>();
  private readonly byIndex: (Slot | undefined)[] = [];
  private readonly free = Array.from({ length: CAPACITY }, (_, i) => CAPACITY - i - 1);
  private unavailable = new Set<string>();
  selected: string | null = null;
  destination: string | null = null;
  hovered: string | null = null;
  emphasisedMachine: string | null = null;
  featured: string | null = null;
  readonly drops = new Map<string, number>();

  constructor() {
    for (const m of this.meshes) {
      m.frustumCulled = false;
      m.boundingSphere = new Sphere(new Vector3(), 1e4);
      m.count = 0;
    }
  }

  sync(node: NodeState, target: Target): void {
    const slot = this.slots.get(node.id);
    if (slot) {
      slot.target = target;
      slot.node = node;
      return;
    }
    const index = this.free.pop();
    if (index === undefined) return;
    const mesh =
      node.ns === "reserved"
        ? this.anchors
        : node.kind === "Cluster"
          ? this.databases
          : this.towers;
    const item = { node, target, mesh, index, position: new Vector3().copy(target), hidden: false };
    this.slots.set(node.id, item);
    this.byIndex[index] = item;
    for (const m of this.meshes) {
      m.count = Math.max(m.count, index + 1);
      m.setMatrixAt(index, hidden);
    }
  }

  remove(id: string): void {
    const slot = this.slots.get(id);
    if (!slot) return;
    this.slots.delete(id);
    this.byIndex[slot.index] = undefined;
    this.free.push(slot.index);
    slot.label?.removeFromParent();
    for (const m of this.meshes) m.setMatrixAt(slot.index, hidden);
  }

  idAt(index: number): string | null {
    const slot = this.byIndex[index];
    return slot && !slot.hidden ? slot.node.id : null;
  }

  positionOf(id: string, out: Vector3): boolean {
    const slot = this.slots.get(id);
    if (!slot) return false;
    out.copy(slot.position);
    return true;
  }

  setHidden(id: string, value: boolean): void {
    const slot = this.slots.get(id);
    if (slot) slot.hidden = value;
  }

  setUnavailable(names: string[]): void {
    this.unavailable = new Set(names);
  }

  update(dt: number, zoom: number, root: Object3D, compact: boolean, stacked: boolean): void {
    const k = Math.min(1, dt * 8);
    let budget = 36;
    for (const slot of this.slots.values()) {
      const { index, target, position, mesh, node } = slot;
      position.lerp(target, k);
      const anchor = mesh === this.anchors;
      const focus =
        node.id === this.hovered || node.id === this.selected || node.id === this.destination;
      const onMachine =
        this.emphasisedMachine !== null &&
        (node.machine === this.emphasisedMachine ||
          (anchor && node.name === this.emphasisedMachine));
      const lit =
        focus || onMachine || (!this.hovered && !this.selected && node.id === this.featured);
      const size = target.size;
      const h = target.height;
      dummy.position.copy(position);
      dummy.position.y -= h / 2;
      dummy.scale.set(size, anchor ? size : h, size);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, slot.hidden ? hidden : dummy.matrix);
      const unavailable = anchor && this.unavailable.has(node.name);
      const drops = this.drops.get(node.id);
      mesh.setColorAt(
        index,
        unavailable || drops
          ? theme.dropped
          : lit
            ? blue
            : anchor || this.emphasisedMachine
              ? muted
              : white,
      );
      if (!anchor) {
        dummy.position.set(position.x + 0.1, position.y - h + 0.015, position.z + 0.13);
        dummy.scale.set(size * 1.9, 1, size * 1.9);
        dummy.updateMatrix();
        this.shadows.setMatrixAt(index, slot.hidden ? hidden : dummy.matrix);
      }
      const landmark =
        anchor &&
        (!compact || zoom > 1.4) &&
        (node.kind !== "world" || !!drops) &&
        !(stacked && node.kind === "node");
      const named = focus || unavailable || landmark || onMachine || zoom > (anchor ? 1.35 : 1.9);
      if (!slot.hidden && named && (focus || budget-- > 0)) {
        if (!slot.label) {
          const el = document.createElement("div");
          el.textContent = node.fqdn || node.name;
          el.className = "node-label";
          slot.label = new CSS2DObject(el);
          slot.label.center.set(0.5, 1.45);
          root.add(slot.label);
        }
        slot.label.position.copy(position);
        const el = slot.label.element;
        const name = node.fqdn || node.name;
        const text = drops
          ? `${name.length > 18 ? name.slice(0, 15) + "…" : name} · ${drops} dropped`
          : name;
        if (el.textContent !== text) el.textContent = text;
        slot.label.center.set(drops ? 0.78 : 0.5, 1.45);
        el.classList.toggle("down", unavailable || !!drops);
        slot.label.element.classList.toggle("active", focus);
      } else if (slot.label) {
        slot.label.removeFromParent();
        slot.label = undefined;
      }
    }
    for (const m of this.meshes) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }
}
