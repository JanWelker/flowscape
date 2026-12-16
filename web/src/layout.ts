import type { NodeState } from "./graph-state";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type GroupBy = "namespace" | "machine";

export interface Platform {
  group: string;
  kind: GroupBy;
  center: Vec3;
  width: number;
  depth: number;
  nodes: string[];
}

/** Targets are roof ports, not building centres. */
export interface Target extends Vec3 {
  height: number;
  size: number;
}

export const UNPLACED = "unplaced";

function centered(i: number, count: number): number {
  return i - (count - 1) / 2;
}

/** Two deterministic projections of the same graph. Only membership affects placement. */
export class Layout {
  readonly platforms = new Map<string, Platform>();
  readonly targets = new Map<string, Target>();
  groupBy: GroupBy = "namespace";
  compact = false;
  width = 40;
  height = 24;
  get stacked(): boolean {
    return this.groupBy === "machine";
  }

  get azimuth(): number {
    return this.stacked ? 0.32 : this.compact ? 0.14 : Math.PI / 4;
  }

  groupOf(n: NodeState): string {
    return this.stacked ? n.machine || UNPLACED : n.ns;
  }

  rebuild(nodes: Map<string, NodeState>): void {
    this.platforms.clear();
    this.targets.clear();
    const groups = new Map<string, string[]>();
    const infrastructure: string[] = [];
    const world: string[] = [];
    for (const n of nodes.values()) {
      if (n.ns === "reserved") {
        (n.kind === "world" ? world : infrastructure).push(n.id);
        continue;
      }
      const key = this.groupOf(n);
      const ids = groups.get(key) ?? [];
      ids.push(n.id);
      groups.set(key, ids);
    }
    const names = [...groups.keys()].sort((a, b) =>
      a === UNPLACED ? 1 : b === UNPLACED ? -1 : a.localeCompare(b),
    );
    const count = Math.max(1, names.length);
    const cols = this.compact
      ? Math.max(1, Math.round(Math.sqrt(count * 0.65)))
      : Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / cols);
    const span = (cols * Math.cos(this.azimuth) + rows * Math.sin(this.azimuth)) * 8;
    const length = (rows * Math.cos(this.azimuth) + cols * Math.sin(this.azimuth)) * 8;
    const decks = this.stacked;
    const gap = this.compact ? 6.2 : 4.1;
    this.width = decks ? (this.compact ? 24 : 40) : span;
    this.height = decks ? count * gap + 1 : length;
    names.forEach((group, i) => {
      const ids = groups.get(group)!.sort();
      const row = Math.floor(i / cols);
      const center = decks
        ? { x: 0, y: -centered(i, count) * gap, z: 0 }
        : {
            x: centered(i % cols, Math.min(cols, count - row * cols)) * 8,
            y: 0,
            z: centered(row, rows) * 8,
          };
      const width = decks ? this.width - 4 : 7.4;
      const depth = decks ? 9 : 7.4;
      this.platforms.set(group, { group, kind: this.groupBy, center, width, depth, nodes: ids });
      const across = Math.min(ids.length, Math.ceil(Math.sqrt((ids.length * width) / depth)));
      const deep = Math.ceil(ids.length / across);
      const size = decks ? Math.min(1.95, 24 / across, 6 / deep) : Math.min(2.35, 4.55 / across);
      ids.forEach((id, j) => {
        const line = Math.floor(j / across);
        const cells = Math.min(across, ids.length - line * across);
        // Stagger the footprints so adjacent roofs don't occlude one another.
        const u = centered(j % across, cells) / across;
        const v = centered(line, deep) / deep;
        const height = decks ? 0.64 : size * (1.15 - 0.24 * (j % 3));
        this.targets.set(id, {
          x: center.x + u * width * 0.86,
          z: center.z + v * depth * 0.86 + (decks && deep === 1 ? Math.sin(j * 2.5 + i) * 1.7 : 0),
          y: center.y + height,
          height,
          size,
        });
      });
    });
    // Keep external endpoints on the perimeter, off the workload footprints.
    const sin = Math.sin(this.azimuth),
      cos = Math.cos(this.azimuth);
    for (const ids of [infrastructure, world]) {
      const side = ids === world ? 1 : -1;
      ids.sort().forEach((id, i) => {
        const node = nodes.get(id)!;
        const deck = decks && node.kind === "node" ? this.platforms.get(node.name) : undefined;
        if (deck) {
          this.targets.set(id, {
            x: -deck.width * 0.44,
            y: deck.center.y + 0.25,
            z: 0,
            height: 0,
            size: 0.75,
          });
          return;
        }
        const t = ((i + 0.5) / ids.length) * 2 - 1;
        const x = side * (this.width * (0.5 - (decks || this.compact ? 0 : 0.15 * t * t)) + 1.8);
        const z = decks ? 0 : t * length * 0.44;
        this.targets.set(id, {
          x: x * cos + z * sin,
          z: -x * sin + z * cos,
          y: decks ? -t * this.height * 0.45 : 0.5,
          height: 0,
          size: 0.75,
        });
      });
    }
  }
}
