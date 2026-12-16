import { describe, expect, it } from "vitest";
import { Layout } from "./layout";
import type { NodeState } from "./graph-state";

const mk = (id: string, machine?: string): [string, NodeState] => {
  const [ns, kind, name] = id.split("/") as [string, string, string];
  return [id, { id, ns, kind, name, machine, first: 0, last: 0, edges: new Set() }];
};

describe("Layout", () => {
  it("is stable when unrelated nodes appear", () => {
    const l = new Layout();
    l.rebuild(
      new Map([mk("a/Deployment/x"), mk("b/Deployment/y"), mk("reserved/world/github.com")]),
    );
    const x1 = { ...l.targets.get("a/Deployment/x")! };
    l.rebuild(
      new Map([
        mk("a/Deployment/x"),
        mk("b/Deployment/y"),
        mk("b/Deployment/z"),
        mk("reserved/world/github.com"),
      ]),
    );
    const x2 = l.targets.get("a/Deployment/x")!;
    expect(x2).toEqual(x1);
    expect(l.platforms.get("b")!.nodes).toEqual(["b/Deployment/y", "b/Deployment/z"]);
  });

  it("keeps complete footprints inside their district and endpoints outside", () => {
    const l = new Layout();
    const nodes = new Map<string, NodeState>();
    for (let i = 0; i < 12; i++) nodes.set(...mk(`ns/Deployment/w${i}`));
    nodes.set(...mk("reserved/kube-apiserver/kube-apiserver"));
    l.rebuild(nodes);
    const p = l.platforms.get("ns")!;
    for (const id of p.nodes) {
      const t = l.targets.get(id)!;
      expect(Math.abs(t.x - p.center.x) + t.size / 2).toBeLessThan(p.width / 2);
      expect(Math.abs(t.z - p.center.z) + t.size / 2).toBeLessThan(p.depth / 2);
      expect(t.y - t.height).toBeCloseTo(p.center.y);
    }
    const api = l.targets.get("reserved/kube-apiserver/kube-apiserver")!;
    expect(Math.abs(api.x)).toBeGreaterThan(p.width / 2);
  });

  it("regroups by machine and parks the unplaced last", () => {
    const l = new Layout();
    const nodes = new Map<string, NodeState>([
      mk("a/Deployment/x", "w1"),
      mk("b/Deployment/y", "w2"),
      mk("b/Deployment/z", "w1"),
      mk("c/Deployment/q"),
      mk("reserved/node/w1"),
      mk("reserved/node/w2"),
      mk("reserved/kube-apiserver/kube-apiserver"),
    ]);
    l.rebuild(nodes);
    expect([...l.platforms.keys()]).toEqual(["a", "b", "c"]);
    l.groupBy = "machine";
    l.rebuild(nodes);
    expect([...l.platforms.keys()]).toEqual(["w1", "w2", "unplaced"]);
    expect(l.platforms.get("w1")!.nodes).toEqual(["a/Deployment/x", "b/Deployment/z"]);
    expect(l.platforms.get("w1")!.kind).toBe("machine");
    const decks = [...l.platforms.values()];
    expect(decks[0]!.center.y).toBeGreaterThan(decks[1]!.center.y);
    expect(decks[1]!.center.y).toBeGreaterThan(decks[2]!.center.y);
    for (const deck of decks) {
      for (const id of deck.nodes) {
        const t = l.targets.get(id)!;
        expect(t.y - t.height).toBeCloseTo(deck.center.y);
      }
    }
  });
});
