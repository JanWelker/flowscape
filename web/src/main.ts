import "./style.css";
import { AmbientLight, DirectionalLight } from "three";
import { Edges } from "./edges";
import { FiltersPanel } from "./filters";
import { GraphState } from "./graph-state";
import { Layout } from "./layout";
import { FlowLens, type Rates } from "./lens";
import { Nodes } from "./nodes";
import { Panel } from "./panel";
import { Particles } from "./particles";
import { Picking, type Pick } from "./picking";
import { Platforms } from "./platforms";
import { SceneHost } from "./scene";
import { DemoTransport } from "./demo-transport";
import { WSClient, type ConnState, type Transport } from "./ws-client";
import type { Message, Status } from "./protocol";

const app = document.getElementById("app")!;
const state = new GraphState(300);
const layout = new Layout();
const compact = matchMedia("(max-width:619px)");
layout.compact = compact.matches;
const host = new SceneHost(app, layout);
const platforms = new Platforms();
const nodes = new Nodes();
const edges = new Edges(nodes);
const particles = new Particles(edges);
const filters = new FiltersPanel(document.getElementById("filters")!, 60, state);
const panel = new Panel(document.getElementById("panel")!, state);
const rates: Rates = new Map();
const lens = new FlowLens(document.getElementById("lens")!, state, rates);
const motion = document.querySelector<HTMLInputElement>("#motion")!;
const rotate = document.getElementById("rotate")!;

host.scene.add(platforms.group, ...nodes.meshes, particles.points);
for (const b of edges.batches) host.scene.add(b.mesh);
host.scene.add(new AmbientLight(0xc2d8ff, 1.96));
const key = new DirectionalLight(0xfffaff, 2.25);
key.position.set(-12, 40, 22);
host.scene.add(key);

let conn: ConnState = "connecting";
let status: Status | null = null;
let clockOffset = 0;
let membershipDirty = false;
compact.addEventListener("change", () => {
  layout.compact = compact.matches;
  membershipDirty = true;
});
let layoutMovingUntil = 0;
let selected: Pick = null;
let gotSnapshot = false;
let pausedSec: number | null = null;
/** Two workloads share a platform in the current grouping. */
const samePlatform = (src: string, dst: string) => {
  const a = state.nodes.get(src);
  const b = state.nodes.get(dst);
  if (!a || !b) return src.split("/")[0] === dst.split("/")[0];
  if (a.ns === "reserved" || b.ns === "reserved") return false;
  return layout.groupOf(a) === layout.groupOf(b);
};
const machines = new Set<string>();

const staticDemo = import.meta.env.VITE_STATIC_DEMO === "1";
const onMessage = (m: Message) => {
  if (m.t === "hello") {
    clockOffset = m.server_time - Date.now();
    state.retention = m.retention_s;
    filters.setMaxWindow(m.retention_s);
    document.title = `Flowscape · ${m.source}`;
  } else if (m.t === "snapshot") {
    state.applySnapshot(m);
    gotSnapshot = true;
  } else {
    state.applyTick(m);
    status = m.status;
    nodes.setUnavailable(m.status.unavailable ?? []);
    if (m.status.unavailable?.length || lastUnavailable)
      filters.syncMachines(machines, m.status.unavailable ?? []);
    lastUnavailable = !!m.status.unavailable?.length;
  }
};
const onState = (s: ConnState) => {
  conn = s;
};
const wsUrl = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
const ws: Transport = staticDemo
  ? new DemoTransport(import.meta.env.BASE_URL, onMessage, onState)
  : new WSClient(wsUrl, onMessage, onState);
if (staticDemo) {
  filters.setBanner(
    "A demo cluster, generated in your browser by the same Go code the server runs. " +
      '<a href="https://github.com/JanWelker/flowscape">Run it against Hubble</a>.',
  );
}
let lastUnavailable = false;
ws.connect();

const nowSec = () => pausedSec ?? Math.floor((Date.now() + clockOffset) / 1000);

function applyChanges(): void {
  const c = state.consume();
  for (const id of c.removedEdges) {
    edges.remove(id);
    synthAcc.delete(id);
  }
  for (const id of c.removedNodes) nodes.remove(id);
  if (
    selected &&
    (selected.kind === "node" ? !state.nodes.has(selected.id) : !state.edges.has(selected.id))
  )
    select(null);
  if (c.addedNodes.length || c.removedNodes.length || c.reset) membershipDirty = true;
  if (c.touchedNodes.length) membershipDirty = true;
  if (membershipDirty) {
    layout.rebuild(state.nodes);
    platforms.sync(layout);
    edges.stacked = layout.stacked;
    host.fit(false);
    machines.clear();
    for (const n of state.nodes.values()) {
      if (n.machine) machines.add(n.machine);
      if (n.ns === "reserved" && n.kind === "node") machines.add(n.name);
    }
    filters.syncMachines(machines, status?.unavailable ?? []);
    filters.syncNamespaces(
      new Set([...state.nodes.values()].filter((n) => n.ns !== "reserved").map((n) => n.ns)),
    );
    edges.setSame(samePlatform, state.edges);
    for (const [id, target] of layout.targets) {
      nodes.sync(state.nodes.get(id)!, target);
    }
    membershipDirty = false;
    layoutMovingUntil = performance.now() + 1500;
  }
  for (const id of c.addedEdges) {
    const e = state.edges.get(id);
    if (e) edges.add(e, samePlatform(e.src, e.dst));
  }
  for (const s of c.sparks) {
    const slot = edges.slots.get(s.e);
    if (
      slot &&
      !slot.hidden &&
      filters.filters.verdicts[s.v] &&
      (s.v !== 0 || Math.random() < 0.14)
    )
      particles.spawn(slot.cp, s.v, s.v !== 0);
  }
}

/** A reserved machine anchor whose machine chip is switched off. */
function machineAnchorHidden(id: string): boolean {
  const n = state.nodes.get(id);
  return (
    n !== undefined &&
    n.ns === "reserved" &&
    n.kind === "node" &&
    filters.filters.machines.has(n.name)
  );
}

let lastRates = 0;
let lastHistory = -1;
function refreshRates(force = false): void {
  const now = performance.now();
  if (!force && now - lastRates < 250) return;
  lastRates = now;
  const f = filters.filters;
  const sec = nowSec();
  rates.clear();
  const historyIds: string[] = [];
  const needsHistory = force || lastHistory !== sec;
  let featured: string | null = null,
    peak = -1;
  nodes.drops.clear();
  for (const e of state.edges.values()) {
    const src = state.nodes.get(e.src),
      dst = state.nodes.get(e.dst);
    const hidden =
      !src ||
      !dst ||
      f.namespaces.has(src.ns) ||
      f.namespaces.has(dst.ns) ||
      f.machines.has(src.machine ?? "") ||
      f.machines.has(dst.machine ?? "") ||
      machineAnchorHidden(e.src) ||
      machineAnchorHidden(e.dst) ||
      f.protocols.has(e.proto) ||
      (f.hideReserved && (src.ns === "reserved" || dst.ns === "reserved")) ||
      (layout.stacked &&
        f.crossOnly &&
        (!src.machine || !dst.machine || src.machine === dst.machine));
    if (hidden) {
      edges.setHidden(e.id, true);
      continue;
    }
    if (needsHistory && (!lens.current || e.src === lens.current || e.dst === lens.current))
      historyIds.push(e.id);
    const r = state.rate(e, f.windowSec, sec);
    const v: [number, number, number, number] = [
      f.verdicts[0] ? r[0] : 0,
      f.verdicts[1] ? r[1] : 0,
      f.verdicts[2] ? r[2] : 0,
      f.verdicts[3] ? r[3] : 0,
    ];
    const total = v[0] + v[1] + v[2] + v[3];
    edges.setHidden(e.id, total === 0);
    if (!total) continue;
    rates.set(e.id, v);
    edges.setRate(e.id, total, v[1] > 0);
    const idle = Math.max(0, sec - e.last / 1000);
    const alpha = 0.18 + 0.82 * Math.exp(-idle / 25);
    edges.setColor(e.id, v[0], v[1], v[2], v[3], alpha);
    if (v[1] > 0)
      nodes.drops.set(dst.id, (nodes.drops.get(dst.id) ?? 0) + Math.round(v[1] * f.windowSec));
    if (total > peak && src.ns !== "reserved") {
      featured = src.id;
      peak = total;
    }
  }
  nodes.featured = featured;
  for (const n of state.nodes.values()) {
    const hidden =
      f.namespaces.has(n.ns) ||
      ((f.hideReserved || (layout.stacked && f.crossOnly)) && n.ns === "reserved") ||
      (n.machine !== undefined && f.machines.has(n.machine)) ||
      machineAnchorHidden(n.id);
    nodes.setHidden(n.id, hidden);
  }
  const focus = state.nodes.get(nodes.hovered ?? nodes.selected ?? featured ?? "");
  for (const p of layout.platforms.values()) {
    platforms.update(
      p.group,
      p.kind === "namespace" ? f.namespaces.has(p.group) : f.machines.has(p.group),
      !!focus && layout.groupOf(focus) === p.group,
    );
  }
  if (needsHistory) {
    const values = state.activity(
      historyIds,
      f.verdicts,
      lens.current ? state.retention : f.windowSec,
      sec,
    );
    filters.drawHistory(values.slice(-f.windowSec));
    if (lens.current) lens.history(values, f.windowSec);
    lastHistory = sec;
  }
  lens.refresh(f.windowSec);
  panel.refresh(sec, f.windowSec);
}

filters.onChange = () => {
  pausedSec = filters.filters.paused ? nowSec() : null;
  ws.setPaused(filters.filters.paused);
  if (layout.groupBy !== filters.filters.groupBy) {
    layout.groupBy = filters.filters.groupBy;
    membershipDirty = true;
    applyChanges();
    host.fit();
  }
  refreshRates(true);
};
filters.onMachineHover = (name) => {
  nodes.emphasisedMachine = name;
};
filters.onFit = () => host.fit();
filters.onView = (elevated) => {
  host.elevated = elevated;
  host.fit();
};
filters.onZoom = (factor) => host.zoom(factor);
filters.onRotate = () => {
  host.controls.autoRotate = !host.controls.autoRotate;
};
filters.onNode = (id) => select({ kind: "node", id });

function select(p: Pick): void {
  selected = p;
  if (!p || p.kind === "node") lens.show(p?.id ?? null);
  host.suspended = !!lens.current;
  const edge = p?.kind === "edge" ? state.edges.get(p.id) : null;
  nodes.selected = p?.kind === "node" ? p.id : (edge?.src ?? null);
  nodes.destination = edge?.dst ?? null;
  edges.selected = p?.kind === "edge" ? p.id : null;
  edges.emphasiseNode(p?.kind === "node" ? p.id : null);
  panel.show(p?.kind === "edge" ? p : null);
  filters.setHelp("");
  refreshRates(true);
}
panel.onClose = () => select(lens.current ? { kind: "node", id: lens.current } : null);
panel.onNavigate = (p) => select(p);
lens.onSelect = select;
lens.onDetails = () => {
  if (lens.current) panel.show({ kind: "node", id: lens.current });
};
filters.onEscape = () => {
  if (document.getElementById("panel")!.hidden) select(null);
  else panel.onClose();
};

const picking = new Picking(
  host.renderer.domElement,
  host.camera,
  nodes,
  edges,
  (p) => {
    nodes.hovered = p?.kind === "node" ? p.id : null;
    edges.hovered = p?.kind === "edge" ? p.id : null;
    if (p?.kind === "node" && !selected) edges.emphasiseNode(p.id);
    else if (!selected) edges.emphasiseNode(null);
    if (p?.kind === "edge") {
      const e = state.edges.get(p.id);
      if (e)
        filters.setHelp(
          `${state.nodes.get(e.src)?.name ?? e.src} → ${state.nodes.get(e.dst)?.name ?? e.dst} ${e.proto}:${e.port}`,
        );
    } else if (p?.kind === "node") {
      const n = state.nodes.get(p.id);
      if (n) filters.setHelp(`${n.ns} / ${n.kind} ${n.name}`);
    } else filters.setHelp("");
  },
  (p) => select(p?.kind === selected?.kind && p?.id === selected?.id ? null : p),
);

// Synthetic sparks keep the density proportional to the rate even though
// the server samples what it sends.
const synthAcc = new Map<string, number>();
function synthesise(dt: number): void {
  for (const [id, r] of rates) {
    const slot = edges.slots.get(id);
    if (!slot || slot.hidden) continue;
    const total = r[0] + r[1] + r[2] + r[3];
    const perSec = Math.min(total, 6) * 0.35;
    const acc = (synthAcc.get(id) ?? Math.random()) + perSec * dt;
    if (acc >= 1) {
      synthAcc.set(id, acc - 1);
      const x = Math.random() * total;
      const v = x < r[1] ? 1 : x < r[1] + r[2] ? 2 : x < r[1] + r[2] + r[3] ? 3 : 0;
      particles.spawn(slot.cp, v);
    } else synthAcc.set(id, acc);
  }
}

let lastStatus = 0;
host.onFrame((dt) => {
  applyChanges();
  refreshRates();
  nodes.update(dt, host.camera.zoom, host.scene, layout.compact, layout.stacked);
  const moving = performance.now() < layoutMovingUntil;
  edges.setResolution(host.resolution.x, host.resolution.y);
  edges.update(state.edges, moving);
  particles.points.visible = motion.checked;
  if (!filters.filters.paused) synthesise(dt);
  particles.update(filters.filters.paused ? 0 : dt);
  if (!host.suspended) picking.update(performance.now());
  rotate.setAttribute("aria-pressed", String(host.controls.autoRotate));
  if (performance.now() - lastStatus > 400) {
    lastStatus = performance.now();
    filters.setStatus(conn, status, particles.count);
  }
  if (gotSnapshot && host.frames > 10 && document.body.dataset.ready !== "true") {
    document.body.dataset.ready = "true";
  }
});
host.start();

if (new URLSearchParams(location.search).has("debug")) {
  const fps = document.createElement("div");
  fps.className = "fps";
  document.body.appendChild(fps);
  let frames = 0;
  let last = performance.now();
  host.onFrame(() => {
    frames++;
    const now = performance.now();
    if (now - last > 1000) {
      fps.textContent = `${frames} fps · ${state.nodes.size} nodes · ${state.edges.size} edges · ${particles.count} sparks`;
      frames = 0;
      last = now;
    }
  });
}

declare global {
  interface Window {
    flowscape: {
      state: GraphState;
      layout: Layout;
      particles: Particles;
      host: SceneHost;
      picking: Picking;
      select: (p: Pick) => void;
    };
  }
}
window.flowscape = { state, layout, particles, host, picking, select };
