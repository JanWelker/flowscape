import { ArrowLeft, Box, Database, Globe, Info, Server } from "lucide";
import type { GraphState, NodeState } from "./graph-state";
import type { Pick } from "./picking";
import { esc, fmtRate, icon } from "./ui";
import { verdictCssColor } from "./theme";

export type Rates = Map<string, [number, number, number, number]>;

interface Flow {
  id: string;
  peer: NodeState;
  total: number;
  drops: number;
  color: string;
}

/** The focus stays put while live rates change. Endpoints pivot the lens;
 * selecting a ribbon opens the original L7 and verdict inspector. */
export class FlowLens {
  current: string | null = null;
  private expanded = false;
  private linear = false;
  private signature = "";
  private readonly order = new Map<string, number>();
  private readonly rows = new Map<string, HTMLElement>();
  private readonly ribbons = new Map<string, { band: SVGPathElement; pulse: SVGPathElement }>();
  onSelect: (pick: Pick) => void = () => {};
  onDetails: () => void = () => {};

  constructor(
    private root: HTMLElement,
    private state: GraphState,
    private rates: Rates,
  ) {
    root.innerHTML = `
      <header>
        <button class="surface" id="back" aria-label="Back to map">${icon(ArrowLeft)}</button>
        <div class="identity"><h2></h2><div class="sub"></div></div>
        <button id="inspect" aria-label="Workload details">${icon(Info)}</button>
        <div class="segmented surface" id="hops"><button class="on" aria-pressed="true">1 hop</button><button aria-pressed="false">2 hops</button></div>
        <label class="surface scale">Width<select aria-label="Ribbon width"><option>√ flows/s</option><option>flows/s</option></select></label>
      </header>
      <div class="lens-scroll">
        <div class="lens-chart">
          <div class="side incoming"></div>
          <div class="streams">
            <h3>Workload</h3>
            <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true"></svg>
            <button class="focus">${icon(Box)}<strong></strong><small></small></button>
          </div>
          <div class="side outgoing"></div>
        </div>
      </div>
      <div class="timeline"><h3>Activity</h3><canvas width="1600" height="70"></canvas>
        <div><span></span><span>Now</span></div>
      </div>`;
    root.querySelector<HTMLButtonElement>("#back")!.onclick = () => this.onSelect(null);
    root
      .querySelectorAll<HTMLButtonElement>("#inspect,.focus")
      .forEach((b) => (b.onclick = () => this.onDetails()));
    root.querySelectorAll<HTMLButtonElement>("#hops button").forEach((btn, i) => {
      btn.onclick = () => {
        this.expanded = i === 1;
        root.querySelectorAll("#hops button").forEach((b) => {
          b.classList.toggle("on", b === btn);
          b.setAttribute("aria-pressed", String(b === btn));
        });
        this.signature = "";
      };
    });
    root.querySelector("select")!.onchange = (ev) =>
      (this.linear = (ev.target as HTMLSelectElement).selectedIndex === 1);
    root.addEventListener("click", (ev) => {
      const button = (ev.target as Element).closest<HTMLElement>("[data-edge],[data-node]");
      if (button?.dataset.edge) this.onSelect({ kind: "edge", id: button.dataset.edge });
      if (button?.dataset.node) this.onSelect({ kind: "node", id: button.dataset.node });
    });
  }

  show(id: string | null): void {
    this.root.hidden = !id;
    document.body.classList.toggle("inspecting", !!id);
    if (id !== this.current) {
      this.signature = "";
      this.root.querySelector(".lens-scroll")!.scrollTop = 0;
    }
    this.current = id;
  }

  private neighbours(node: NodeState, inbound: boolean): NodeState[] {
    const peers = new Set<NodeState>();
    for (const id of node.edges) {
      const e = this.state.edges.get(id);
      if (!e || !this.rates.has(id) || (inbound ? e.dst : e.src) !== node.id) continue;
      const other = this.state.nodes.get(inbound ? e.src : e.dst);
      if (other && other.id !== this.current) peers.add(other);
    }
    return [...peers];
  }

  private build(sides: Flow[][]): void {
    this.rows.clear();
    this.order.clear();
    this.ribbons.clear();
    const svg = this.root.querySelector<SVGSVGElement>(".streams svg")!;
    svg.innerHTML = `<rect x="494" y="170" width="12" height="660" rx="6" fill="#2347bd"/>`;
    sides.forEach((flows, i) => {
      const side = this.root.querySelector<HTMLElement>(i ? ".outgoing" : ".incoming")!;
      side.innerHTML = `<header><h3>${i ? "Outbound" : "Inbound"}</h3><span></span></header>`;
      if (!flows.length)
        side.insertAdjacentHTML("beforeend", '<p class="empty">No traffic in this window</p>');
      for (const { peer, id } of flows) {
        const edge = this.state.edges.get(id)!;
        const name = peer.fqdn || peer.name;
        const row = document.createElement("div");
        row.className = "flow";
        const symbol =
          peer.kind === "world"
            ? Globe
            : peer.kind === "node"
              ? Server
              : peer.kind === "Cluster"
                ? Database
                : Box;
        row.innerHTML = `<button class="peer" data-node="${esc(peer.id)}" title="${esc(peer.ns + " / " + name)}">
          ${icon(symbol)}<span>${esc(name)}<small>${esc(edge.proto)} ${edge.port}</small></span>
          </button><button class="rate" data-edge="${esc(id)}" aria-label="Inspect connection with ${esc(name)}"></button>`;
        if (this.expanded) {
          const more = document.createElement("div");
          more.className = "neighbours";
          for (const n of this.neighbours(peer, !i)) {
            const b = document.createElement("button");
            b.dataset.node = n.id;
            b.textContent = i ? `→ ${n.name}` : `${n.name} →`;
            b.title = n.ns;
            more.append(b);
          }
          row.append(more);
        }
        this.rows.set(id, row);
        this.order.set(id, this.order.size);
        side.append(row);
        const band = document.createElementNS("http://www.w3.org/2000/svg", "path");
        const pulse = document.createElementNS("http://www.w3.org/2000/svg", "path");
        band.dataset.edge = id;
        pulse.classList.add("pulse");
        svg.append(band, pulse);
        this.ribbons.set(id, { band, pulse });
      }
    });
    this.root.querySelector<HTMLElement>(".lens-chart")!.style.minHeight =
      `${Math.max(...sides.map((rows) => rows.length)) * (this.expanded ? 100 : 62) + 52}px`;
  }

  refresh(windowSec: number): void {
    if (!this.current) return;
    const node = this.state.nodes.get(this.current);
    if (!node) return this.onSelect(null);
    const inbound: Flow[] = [],
      outbound: Flow[] = [];
    for (const id of node.edges) {
      const edge = this.state.edges.get(id),
        r = this.rates.get(id);
      if (!edge || !r) continue;
      const out = edge.src === node.id;
      const peer = this.state.nodes.get(out ? edge.dst : edge.src);
      if (!peer) continue;
      const total = r[0] + r[1] + r[2] + r[3];
      const color = r[1]
        ? verdictCssColor(1)
        : r[3]
          ? verdictCssColor(3)
          : r[2]
            ? verdictCssColor(2)
            : out
              ? "#2451eb"
              : "#648aff";
      (out ? outbound : inbound).push({
        id,
        peer,
        total,
        drops: Math.round(r[1] * windowSec),
        color,
      });
    }
    const sides = [inbound, outbound];
    // Sort on membership changes, never move a target under the pointer on a rate update.
    const signature = JSON.stringify(
      sides.map((rows, i) =>
        rows.map((f) => [
          f.id,
          this.expanded ? this.neighbours(f.peer, !i).map((n) => n.id) : null,
        ]),
      ),
    );
    if (this.signature !== signature) {
      this.signature = signature;
      for (const flows of sides) flows.sort((a, b) => b.total - a.total);
      this.build(sides);
    } else {
      for (const flows of sides)
        flows.sort((a, b) => this.order.get(a.id)! - this.order.get(b.id)!);
    }
    this.root.querySelector("h2")!.textContent = node.name;
    this.root.querySelector(".sub")!.textContent = [node.kind, node.ns, node.machine]
      .filter(Boolean)
      .join("  ·  ");
    this.root.querySelector(".focus strong")!.textContent = node.name;
    this.root.querySelector(".focus small")!.textContent = `${this.rows.size} connections`;
    const weight = (f: Flow) => (this.linear ? f.total : Math.sqrt(f.total));
    // Both halves use a common scale. Leave enough room for the labels on
    // low-rate routes and give the busiest ribbons more vertical space.
    const volume = sides.map((flows) => flows.reduce((sum, f) => sum + weight(f), 0));
    const scale = 460 / Math.max(0.001, ...volume);
    sides.forEach((flows, i) => {
      const side = this.root.querySelector(i ? ".outgoing" : ".incoming")!;
      const sum = flows.reduce((n, f) => n + f.total, 0);
      side.querySelector("header span")!.textContent = `${fmtRate(sum)} flows/s`;
      const steps = flows.map((f) => 660 / flows.length + (340 * weight(f)) / volume[i]!);
      const widths = flows.map((f, j) =>
        Math.min(steps[j]! * 0.83, Math.max(7, weight(f) * scale)),
      );
      const used = widths.reduce((a, b) => a + b, 0);
      const gap = (600 - used) / Math.max(1, flows.length - 1);
      (side as HTMLElement).style.gridTemplateRows = steps.map((n) => `${n}fr`).join(" ");
      let top = 0,
        center = flows.length > 1 ? 200 : 500 - used / 2;
      flows.forEach((f, j) => {
        const row = this.rows.get(f.id)!;
        row.style.setProperty("--flow", f.color);
        const rate = row.querySelector(".rate")!;
        rate.innerHTML = `${fmtRate(f.total)}/s${f.drops ? `<small>${f.drops} dropped</small>` : ""}`;
        const { band, pulse } = this.ribbons.get(f.id)!;
        const x = i ? 1000 : 0,
          c = i ? 755 : 245;
        const step = steps[j]!,
          w = widths[j]! / 2;
        const y = top + step / 2,
          end = center + w;
        top += step;
        center += w * 2 + gap;
        band.setAttribute(
          "d",
          `M${x},${y - w} C${c},${y - w} ${c},${end - w} 500,${end - w}
          v${w * 2} C${c},${end + w} ${c},${y + w} ${x},${y + w}Z`,
        );
        band.setAttribute("fill", f.color);
        pulse.setAttribute(
          "d",
          i
            ? `M500 ${end} C${c} ${end} ${c} ${y} ${x} ${y}`
            : `M${x} ${y} C${c} ${y} ${c} ${end} 500 ${end}`,
        );
        row.style.setProperty("--weight", `${((w * 2) / step) * 100}%`);
      });
    });
  }

  history(values: number[], windowSec: number): void {
    const canvas = this.root.querySelector("canvas")!;
    const ctx = canvas.getContext("2d")!,
      w = canvas.width,
      h = canvas.height;
    const dx = w / values.length;
    let max = 1;
    for (const v of values) max = Math.max(max, v);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#e7eeff";
    ctx.fillRect(w - windowSec * dx, 0, windowSec * dx, h);
    values.forEach((v, i) => {
      ctx.fillStyle = i >= values.length - windowSec ? "#2451eb" : "#afc2eb";
      ctx.fillRect(i * dx, h, Math.max(1, dx * 0.75), (-v * h) / max);
    });
    this.root.querySelector(".timeline span")!.textContent = `−${values.length} s`;
  }
}
