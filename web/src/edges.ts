import {
  Box3,
  Color,
  type InterleavedBuffer,
  type InterleavedBufferAttribute,
  Sphere,
  Vector3,
} from "three";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import type { EdgeState } from "./graph-state";
import type { Nodes } from "./nodes";
import { theme, verdictColor } from "./theme";

export const SEGMENTS = 24;
const CAPACITY = 2048; // per width batch
const WIDTHS = [1.1, 1.9, 3.2];

interface Batch {
  geom: LineSegmentsGeometry;
  mesh: LineSegments2;
  pos: Float32Array;
  col: Float32Array;
  posBuf: InterleavedBuffer;
  colBuf: InterleavedBuffer;
  free: number[];
  posDirty: boolean;
  colDirty: boolean;
}

export interface EdgeSlot {
  id: string;
  batch: number;
  index: number;
  /** Global slot for the particles. */
  cp: number;
  same: boolean;
  color: Color;
  alpha: number;
  hidden: boolean;
  rate: number;
  dashed: boolean;
}

const a = new Vector3();
const b = new Vector3();
const tint = new Color();
const mist = new Color("#e0e9f8");

/** Arcs between nodes, batched into three fat-line meshes by width. */
export class Edges {
  readonly batches: Batch[] = [];
  readonly slots = new Map<string, EdgeSlot>();
  stacked = false;
  readonly cpValid = new Uint8Array(CAPACITY * WIDTHS.length);
  readonly bySlot: (EdgeSlot | undefined)[] = new Array(CAPACITY * WIDTHS.length);
  selected: string | null = null;
  hovered: string | null = null;
  private emphasisedNode: string | null = null;

  constructor(private readonly nodes: Nodes) {
    for (let w = 0; w < WIDTHS.length; w++) {
      const pos = new Float32Array(CAPACITY * SEGMENTS * 6);
      const col = new Float32Array(CAPACITY * SEGMENTS * 6);
      const geom = new LineSegmentsGeometry();
      geom.setPositions(pos);
      geom.setColors(col);
      geom.instanceCount = 0;
      // Segments are rewritten in place; the bounds computed from zeros
      // would make every raycast miss.
      geom.boundingSphere = new Sphere(new Vector3(), 1e4);
      geom.boundingBox = new Box3(new Vector3(-1e4, -1e4, -1e4), new Vector3(1e4, 1e4, 1e4));
      const mat = new LineMaterial({
        linewidth: WIDTHS[w]!,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        worldUnits: false,
        opacity: 0.84,
        alphaToCoverage: true,
      });
      const mesh = new LineSegments2(geom, mat);
      mesh.renderOrder = 2;
      mesh.frustumCulled = false;
      mesh.userData.batch = w;
      const free: number[] = [];
      for (let i = CAPACITY - 1; i >= 0; i--) free.push(i);
      this.batches.push({
        geom,
        mesh,
        pos,
        col,
        posBuf: (geom.getAttribute("instanceStart") as InterleavedBufferAttribute).data,
        colBuf: (geom.getAttribute("instanceColorStart") as InterleavedBufferAttribute).data,
        free,
        posDirty: false,
        colDirty: false,
      });
    }
  }

  setResolution(w: number, h: number): void {
    for (const bt of this.batches) bt.mesh.material.resolution.set(w, h);
  }

  add(e: EdgeState, sameNamespace: boolean): void {
    if (this.slots.has(e.id)) return;
    this.place(e.id, 0, sameNamespace);
  }

  private place(id: string, batch: number, same: boolean): EdgeSlot | undefined {
    const bt = this.batches[batch]!;
    const index = bt.free.pop();
    if (index === undefined) return undefined;
    const cp = batch * CAPACITY + index;
    bt.geom.instanceCount = Math.max(bt.geom.instanceCount, (index + 1) * SEGMENTS);
    const slot: EdgeSlot = {
      id,
      batch,
      index,
      cp,
      same,
      color: new Color(),
      alpha: 1,
      hidden: false,
      rate: 0,
      dashed: false,
    };
    this.slots.set(id, slot);
    this.bySlot[cp] = slot;
    return slot;
  }

  remove(id: string): void {
    const slot = this.slots.get(id);
    if (!slot) return;
    this.slots.delete(id);
    this.clear(slot);
  }

  private clear(slot: EdgeSlot): void {
    const bt = this.batches[slot.batch]!;
    bt.pos.fill(0, slot.index * SEGMENTS * 6, (slot.index + 1) * SEGMENTS * 6);
    bt.col.fill(0, slot.index * SEGMENTS * 6, (slot.index + 1) * SEGMENTS * 6);
    bt.posDirty = bt.colDirty = true;
    bt.free.push(slot.index);
    this.cpValid[slot.cp] = 0;
    this.bySlot[slot.cp] = undefined;
  }

  idAt(batch: number, segmentIndex: number): string | null {
    const index = Math.floor(segmentIndex / SEGMENTS);
    const slot = this.bySlot[batch * CAPACITY + index];
    return slot && !slot.hidden ? slot.id : null;
  }

  /** Move an edge to the width batch its rate calls for. */
  setRate(id: string, rate: number, dashed: boolean): void {
    const slot = this.slots.get(id);
    if (!slot) return;
    slot.rate = rate;
    if (slot.dashed !== dashed) {
      slot.dashed = dashed;
      this.cpValid[slot.cp] = 0;
    }
    const want = dashed ? 1 : rate < 1 ? 0 : rate < 20 ? 1 : 2;
    if (want === slot.batch || !this.batches[want]!.free.length) return;
    const same = slot.same;
    const color = slot.color.clone();
    this.slots.delete(id);
    this.clear(slot);
    const moved = this.place(id, want, same);
    if (moved) {
      moved.color.copy(color);
      moved.alpha = slot.alpha;
      moved.hidden = slot.hidden;
      moved.rate = rate;
      moved.dashed = dashed;
    }
  }

  /** Re-evaluate which arcs stay low after the platforms regroup. */
  setSame(same: (src: string, dst: string) => boolean, edges: Map<string, EdgeState>): void {
    for (const slot of this.slots.values()) {
      const e = edges.get(slot.id);
      if (!e) continue;
      slot.same = same(e.src, e.dst);
      this.cpValid[slot.cp] = 0;
    }
  }

  setColor(id: string, f: number, d: number, a: number, e: number, alpha: number): void {
    const slot = this.slots.get(id);
    if (!slot) return;
    verdictColor(f, d, a, e, slot.color);
    slot.alpha = alpha;
    this.batches[slot.batch]!.colDirty = true;
  }

  setHidden(id: string, h: boolean): void {
    const slot = this.slots.get(id);
    if (slot && slot.hidden !== h) {
      slot.hidden = h;
      this.cpValid[slot.cp] = 0;
      const bt = this.batches[slot.batch]!;
      if (h) bt.pos.fill(0, slot.index * SEGMENTS * 6, (slot.index + 1) * SEGMENTS * 6);
      bt.posDirty = bt.colDirty = true;
    }
  }

  /** Highlight every edge touching a node; null clears. */
  emphasiseNode(id: string | null): void {
    this.emphasisedNode = id;
    for (const bt of this.batches) bt.colDirty = true;
  }

  update(edges: Map<string, EdgeState>, layoutMoving: boolean): void {
    const anyEmphasis =
      this.selected !== null || this.hovered !== null || this.emphasisedNode !== null;
    for (const slot of this.slots.values()) {
      const e = edges.get(slot.id);
      if (!e || slot.hidden) continue;
      const bt = this.batches[slot.batch]!;
      if (layoutMoving || !this.cpValid[slot.cp]) {
        if (!this.nodes.positionOf(e.src, a) || !this.nodes.positionOf(e.dst, b)) continue;
        const dist = Math.hypot(b.x - a.x, b.z - a.z);
        const lift = this.stacked
          ? slot.same
            ? 0.6
            : 0
          : slot.same
            ? 0.62 + dist * 0.09
            : 1.25 + dist * 0.15;
        this.cpValid[slot.cp] = 1;
        const base = slot.index * SEGMENTS * 6;
        // On decks, keep the central run vertical and bend at the ports.
        for (let s = 0; s <= SEGMENTS; s++) {
          const t = s / SEGMENTS;
          const u = this.stacked && !slot.same ? 0.5 + 4 * (t - 0.5) ** 3 : t;
          const v = this.stacked && !slot.same ? t * t * (3 - 2 * t) : t;
          const x = a.x + (b.x - a.x) * u,
            z = a.z + (b.z - a.z) * u;
          const y = a.y + (b.y - a.y) * v + 4 * lift * t * (1 - t);
          const p = base + s * 6;
          if (s > 0) {
            bt.pos[p - 3] = x;
            bt.pos[p - 2] = y;
            bt.pos[p - 1] = z;
          }
          if (s < SEGMENTS) {
            bt.pos[p] = x;
            bt.pos[p + 1] = y;
            bt.pos[p + 2] = z;
          }
          if (slot.dashed && s % 2 === 0 && s > 0) bt.pos.copyWithin(p - 3, p - 6, p - 3);
        }
        bt.posDirty = true;
      }
      if (bt.colDirty || anyEmphasis) {
        const emphasised =
          slot.id === this.selected ||
          slot.id === this.hovered ||
          (this.emphasisedNode !== null &&
            (e.src === this.emphasisedNode || e.dst === this.emphasisedNode));
        const normal = slot.color.equals(theme.forwarded);
        const k = anyEmphasis
          ? emphasised
            ? 1
            : 0.09
          : normal
            ? slot.alpha * (0.47 + 0.16 * slot.batch)
            : 1;
        tint.copy(mist).lerp(slot.color, k);
        const base = slot.index * SEGMENTS * 6;
        for (let s = 0; s < SEGMENTS; s++) {
          const p = base + s * 6;
          tint.toArray(bt.col, p);
          tint.toArray(bt.col, p + 3);
        }
        bt.colDirty = true;
      }
    }
    for (const bt of this.batches) {
      if (bt.posDirty) bt.posBuf.needsUpdate = true;
      if (bt.colDirty) bt.colBuf.needsUpdate = true;
      bt.posDirty = bt.colDirty = false;
    }
  }

  /** Follow the exact rendered polyline in either projection. */
  sample(cp: number, t: number, out: Float32Array, index: number): void {
    const slot = this.bySlot[cp]!;
    const data = this.batches[slot.batch]!.pos;
    const s = t * SEGMENTS,
      i = Math.floor(s);
    const p = (slot.index * SEGMENTS + i) * 6;
    const next = slot.dashed && i % 2 === 1 && i < SEGMENTS - 1 ? 6 : 3;
    for (let j = 0; j < 3; j++)
      out[index + j] = data[p + j]! + (s - i) * (data[p + j + next]! - data[p + j]!);
  }
}
