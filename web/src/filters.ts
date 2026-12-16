import type { ConnState } from "./ws-client";
import type { Status } from "./protocol";
import {
  ArrowDown,
  Box,
  Boxes,
  ChevronDown,
  Layers,
  Minus,
  Pause,
  Play,
  Plus,
  Rotate3d,
  Scan,
  Search,
  Server,
  Settings,
  SlidersHorizontal,
  X,
} from "lucide";
import { chart, esc, icon } from "./ui";
import type { GroupBy } from "./layout";
import type { GraphState } from "./graph-state";

export interface Filters {
  groupBy: GroupBy;
  machines: Set<string>; // hidden machines
  namespaces: Set<string>; // disabled namespaces
  verdicts: [boolean, boolean, boolean, boolean];
  protocols: Set<string>; // disabled protocols
  hideReserved: boolean;
  crossOnly: boolean;
  windowSec: number;
  paused: boolean;
}

const PROTOCOLS = ["TCP", "UDP", "ICMP"];
const VERDICTS = ["forwarded", "dropped", "audit", "error"];

/** The same search, time window and traffic filters drive all three views. */
export class FiltersPanel {
  readonly filters: Filters;
  private readonly root: HTMLElement;
  private readonly chips = new Map<string, HTMLButtonElement>();
  private readonly machineChips = new Map<string, HTMLButtonElement>();
  private readonly nsBox: HTMLElement;
  private readonly machineBox: HTMLElement;
  private readonly pill: HTMLElement;
  private readonly pauseBtn: HTMLButtonElement;
  private readonly windowLabel: HTMLElement;
  private readonly help: HTMLElement;
  onChange: () => void = () => {};
  onFit: () => void = () => {};
  onMachineHover: (name: string | null) => void = () => {};
  onZoom: (factor: number) => void = () => {};
  onRotate: () => void = () => {};
  onView: (elevated: boolean) => void = () => {};
  onNode: (id: string) => void = () => {};
  onEscape: () => void = () => {};
  private readonly history: HTMLCanvasElement;

  constructor(root: HTMLElement, windowSec: number, state: GraphState) {
    this.root = root;
    this.filters = {
      groupBy: "namespace",
      machines: new Set(),
      namespaces: new Set(),
      verdicts: [true, true, true, true],
      protocols: new Set(),
      hideReserved: false,
      crossOnly: false,
      windowSec,
      paused: false,
    };
    root.innerHTML = `
      <header class="top">
        <div class="brand">
          <svg width="32" height="29" viewBox="0 0 34 30" aria-hidden="true">
            <path d="M3 11C12 11 13 3 21 3H31M3 19C12 19 13 11 21 11H31M3 27C12 27 13 19 21 19H31" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>
          </svg>
          <h1>Flowscape</h1>
          <span class="source">${icon(Boxes)}<span id="source"></span></span>
        </div>
        <div class="finder">
          <label>${icon(Search)}<input type="search" aria-label="Find a workload" id="search" placeholder="Find a workload" autocomplete="off"><kbd>/</kbd></label>
          <div class="popover" id="results" hidden></div>
        </div>
        <div class="actions">
          <div id="pill"><span class="dot"></span><span class="text">Connecting</span><span class="speed"></span></div>
          <button id="collapse" aria-label="Filters" title="Filters (h)" aria-controls="drawer">${icon(SlidersHorizontal)}<span>Filters</span></button>
          <button id="settings" aria-label="Display settings" data-popup="preferences">${icon(Settings)}</button>
        </div>
      </header>
      <div class="popover" id="preferences" hidden>
        <h2>Display</h2>
        <label><input type="checkbox" id="labels" checked> Group labels</label>
        <label><input type="checkbox" id="motion" checked> Moving packets</label>
        <h2>Shortcuts</h2>
        <div class="kv"><span>Find workload</span><kbd>/</kbd><span>Pause / resume</span><kbd>Space</kbd>
        <span>Fit view</span><kbd>F</kbd><span>Filters</span><kbd>H</kbd><span>Back</span><kbd>Esc</kbd></div>
      </div>
      <div class="map-only">
        <div class="segmented surface" id="groupby" aria-label="Group by">
          <button data-mode="namespace" class="on" aria-pressed="true">${icon(Layers)}Namespace</button>
          <button data-mode="machine" aria-pressed="false">${icon(Server)}Node</button>
        </div>
        <button class="surface" id="camera" data-popup="angles">${icon(Box)}<span>Isometric</span>${icon(ChevronDown)}</button>
        <div id="angles" class="popover" hidden><button>${icon(Box)}Isometric</button><button>${icon(ArrowDown)}Elevated</button></div>
        <label class="surface" id="cross-only" hidden><input id="cross" type="checkbox">Cross-node only</label>
        <div id="zoom" class="surface">
          <button id="in" aria-label="Zoom in">${icon(Plus)}</button>
          <button id="out" aria-label="Zoom out">${icon(Minus)}</button>
          <button id="fit" aria-label="Fit view" title="Fit view (f)">${icon(Scan)}</button>
          <button id="rotate" aria-label="Auto rotate" aria-pressed="false">${icon(Rotate3d)}</button>
        </div>
        <div id="help" hidden></div>
      </div>
      <div class="popover" id="drawer">
      <header><strong>Filters</strong><button aria-label="Close filters">${icon(X)}</button></header>
      <section><h2>Namespaces</h2><div class="chips" id="ns"></div></section>
      <section><h2>Nodes</h2><div class="chips" id="machines"></div></section>
      <section><h2>Verdicts</h2><div class="chips" id="verdicts"></div></section>
      <section><h2>Protocols</h2><div class="chips" id="protocols"></div></section>
      <section class="row">
        <label><input type="checkbox" id="reserved"> Hide external and cluster endpoints</label>
      </section>
      <p>Alt-click a namespace to isolate it.</p>
      </div>
      <div id="legend"></div>
      <div class="surface" id="time">
        <button id="pause" title="Pause (Space)" aria-label="Pause">${icon(Pause)}</button>
        <canvas id="history" aria-label="Flows per second" width="600" height="64"></canvas>
        <button data-popup="range" aria-label="Time window"><span id="window-label"></span>${icon(ChevronDown)}</button>
        <div id="range" class="popover" hidden><label for="window">Time window</label>
        <input type="range" id="window" min="10" max="300" step="10"></div>
      </div>
    `;
    this.history = root.querySelector("#history")!;
    root.querySelector("#preferences")!.append(document.getElementById("colophon")!);
    const collapse = root.querySelector<HTMLButtonElement>("#collapse")!;
    root.querySelector<HTMLButtonElement>("#drawer button")!.onclick = () =>
      this.setCollapsed(true);
    collapse.onclick = () => this.setCollapsed(!root.classList.contains("collapsed"));
    let collapsed = true;
    try {
      const saved = localStorage.getItem("flowscape.controls");
      if (saved !== null) collapsed = saved === "collapsed";
    } catch {
      // storage unavailable: keep the default
    }
    this.setCollapsed(collapsed, false);
    const search = root.querySelector<HTMLInputElement>("#search")!;
    const results = root.querySelector<HTMLElement>("#results")!;
    const closePopups = () => {
      root
        .querySelectorAll<HTMLElement>(".popover:not(#drawer)")
        .forEach((el) => (el.hidden = true));
      search.blur();
    };
    root.querySelectorAll<HTMLButtonElement>("[data-popup]").forEach((btn) => {
      btn.onclick = () => {
        const popup = document.getElementById(btn.dataset.popup!)!;
        const show = popup.hidden;
        closePopups();
        popup.hidden = !show;
      };
    });
    document.addEventListener("pointerdown", (ev) => {
      const el = ev.target as Element;
      if (!el.closest(".popover,.finder,[data-popup]")) closePopups();
      if (!el.closest("#drawer,#collapse") && !this.root.classList.contains("collapsed"))
        this.setCollapsed(true);
    });
    const find = () => {
      const query = search.value.trim().toLowerCase();
      const matches = [...state.nodes.values()]
        .filter((n) =>
          `${n.ns}/${n.name} ${n.fqdn ?? ""} ${n.machine ?? ""}`.toLowerCase().includes(query),
        )
        .sort(
          (a, b) =>
            Number(a.ns === "reserved") - Number(b.ns === "reserved") ||
            a.name.localeCompare(b.name),
        );
      results.replaceChildren();
      for (const n of matches) {
        const b = document.createElement("button");
        b.innerHTML = `${icon(Box)}<span>${esc(n.fqdn || n.name)}<small>${esc(n.ns)} · ${esc(n.machine || n.kind)}</small></span>`;
        b.onclick = () => {
          search.value = "";
          closePopups();
          this.onNode(n.id);
        };
        results.append(b);
      }
      if (!matches.length) results.textContent = "No matching workloads";
      results.hidden = false;
    };
    search.oninput = find;
    search.onfocus = () => {
      root
        .querySelectorAll<HTMLElement>(".popover:not(#drawer)")
        .forEach((el) => (el.hidden = true));
      this.setCollapsed(true, false);
      find();
    };
    search.onkeydown = (ev) => {
      if (ev.key === "Enter") results.querySelector("button")?.click();
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        results.querySelector("button")?.focus();
      }
    };
    results.onkeydown = (ev) => {
      const b = ev.target as HTMLElement;
      if (ev.key === "ArrowDown") (b.nextElementSibling as HTMLElement | null)?.focus();
      if (ev.key === "ArrowUp")
        ((b.previousElementSibling as HTMLElement | null) ?? search).focus();
    };
    root.querySelectorAll<HTMLButtonElement>("#angles button").forEach((b, i) => {
      b.onclick = () => {
        root.querySelector("#camera span")!.textContent = b.textContent;
        closePopups();
        this.onView(i === 1);
      };
    });
    root.querySelector<HTMLInputElement>("#cross")!.onchange = (ev) => {
      this.filters.crossOnly = (ev.target as HTMLInputElement).checked;
      this.onChange();
    };
    root.querySelector<HTMLInputElement>("#labels")!.onchange = (ev) =>
      document.body.classList.toggle("hide-labels", !(ev.target as HTMLInputElement).checked);
    root.querySelector<HTMLButtonElement>("#in")!.onclick = () => this.onZoom(1.28);
    root.querySelector<HTMLButtonElement>("#out")!.onclick = () => this.onZoom(1 / 1.28);
    root.querySelector<HTMLButtonElement>("#rotate")!.onclick = () => this.onRotate();
    this.nsBox = root.querySelector("#ns")!;
    this.machineBox = root.querySelector("#machines")!;
    root.querySelectorAll<HTMLButtonElement>("#groupby button").forEach((b) => {
      b.onclick = () => {
        this.filters.groupBy = b.dataset.mode as GroupBy;
        root.querySelectorAll("#groupby button").forEach((o) => {
          o.classList.toggle("on", o === b);
          o.setAttribute("aria-pressed", String(o === b));
        });
        root.querySelector<HTMLElement>("#camera")!.hidden = this.filters.groupBy === "machine";
        root.querySelector<HTMLElement>("#cross-only")!.hidden = this.filters.groupBy !== "machine";
        this.onChange();
      };
    });
    this.pill = root.querySelector("#pill")!;
    this.pauseBtn = root.querySelector("#pause")!;
    this.windowLabel = root.querySelector("#window-label")!;
    this.help = root.querySelector("#help")!;
    const vBox = root.querySelector("#verdicts")!;
    VERDICTS.forEach((v, i) => {
      const b = document.createElement("button");
      b.className = `chip on verdict-${i}`;
      b.textContent = v;
      const legend = b.cloneNode(true) as HTMLButtonElement;
      root.querySelector("#legend")!.append(legend);
      legend.onclick = () => b.click();
      b.onclick = () => {
        this.filters.verdicts[i] = !this.filters.verdicts[i];
        b.classList.toggle("on", this.filters.verdicts[i]);
        legend.classList.toggle("on", this.filters.verdicts[i]);
        this.onChange();
      };
      vBox.appendChild(b);
    });
    const pBox = root.querySelector("#protocols")!;
    for (const p of PROTOCOLS) {
      const b = document.createElement("button");
      b.className = "chip on";
      b.textContent = p;
      b.onclick = () => {
        if (this.filters.protocols.has(p)) this.filters.protocols.delete(p);
        else this.filters.protocols.add(p);
        b.classList.toggle("on", !this.filters.protocols.has(p));
        this.onChange();
      };
      pBox.appendChild(b);
    }
    const reserved = root.querySelector<HTMLInputElement>("#reserved")!;
    reserved.onchange = () => {
      this.filters.hideReserved = reserved.checked;
      this.onChange();
    };
    const win = root.querySelector<HTMLInputElement>("#window")!;
    win.value = String(windowSec);
    this.windowLabel.textContent = `${windowSec} s`;
    win.oninput = () => {
      this.filters.windowSec = Number(win.value);
      this.windowLabel.textContent = `${win.value} s`;
      this.onChange();
    };
    this.pauseBtn.onclick = () => this.togglePause();
    root.querySelector<HTMLButtonElement>("#fit")!.onclick = () => this.onFit();
    window.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        if (root.querySelector(".popover:not([hidden]):not(#drawer)")) closePopups();
        else if (!root.classList.contains("collapsed")) this.setCollapsed(true);
        else this.onEscape();
        return;
      }
      if (
        ev.target instanceof HTMLInputElement ||
        ev.target instanceof HTMLSelectElement ||
        ev.metaKey ||
        ev.ctrlKey ||
        ev.altKey
      )
        return;
      if (ev.key === "/") {
        ev.preventDefault();
        search.focus();
      }
      if (ev.code === "Space") {
        ev.preventDefault();
        this.togglePause();
      } else if (ev.key === "f") this.onFit();
      else if (ev.key === "h") this.setCollapsed(!this.root.classList.contains("collapsed"));
    });
  }

  drawHistory(values: number[]): void {
    chart(this.history, values);
  }

  /** The static demo explains its source in the settings menu. */
  setBanner(html: string): void {
    const el = document.createElement("div");
    el.className = "banner";
    el.innerHTML = html;
    this.root.querySelector("#preferences")!.prepend(el);
  }

  /** The drawer floats over the map; switching views preserves its filters. */
  setCollapsed(collapsed: boolean, remember = true): void {
    this.root.classList.toggle("collapsed", collapsed);
    const b = this.root.querySelector<HTMLButtonElement>("#collapse")!;
    b.setAttribute("aria-expanded", String(!collapsed));
    this.root.querySelector<HTMLElement>("#drawer")!.hidden = collapsed;
    if (!remember) return;
    try {
      localStorage.setItem("flowscape.controls", collapsed ? "collapsed" : "open");
    } catch {
      // storage unavailable: nothing to remember
    }
  }

  setMaxWindow(retention: number): void {
    const win = this.root.querySelector<HTMLInputElement>("#window")!;
    win.max = String(retention);
    this.filters.windowSec = Number(win.value);
    this.windowLabel.textContent = `${win.value} s`;
  }

  togglePause(): void {
    this.filters.paused = !this.filters.paused;
    this.pauseBtn.innerHTML = icon(this.filters.paused ? Play : Pause);
    this.pauseBtn.setAttribute("aria-label", this.filters.paused ? "Resume" : "Pause");
    this.pauseBtn.title = this.filters.paused ? "Resume (Space)" : "Pause (Space)";
    this.pauseBtn.classList.toggle("active", this.filters.paused);
    this.onChange();
  }

  /** Keep one chip per namespace currently in the graph. */
  syncNamespaces(names: Iterable<string>): void {
    const want = new Set(names);
    for (const [ns, chip] of this.chips) {
      if (!want.has(ns)) {
        chip.remove();
        this.chips.delete(ns);
      }
    }
    for (const ns of [...want].sort()) {
      if (this.chips.has(ns)) continue;
      const b = document.createElement("button");
      b.className = "chip on ns";
      b.textContent = ns;
      b.classList.toggle("on", !this.filters.namespaces.has(ns));
      b.onclick = (ev) => {
        if (ev.altKey || ev.metaKey) {
          // Solo this namespace.
          const only =
            this.filters.namespaces.size === this.chips.size - 1 &&
            !this.filters.namespaces.has(ns);
          this.filters.namespaces.clear();
          if (!only)
            for (const other of this.chips.keys())
              if (other !== ns) this.filters.namespaces.add(other);
        } else if (this.filters.namespaces.has(ns)) this.filters.namespaces.delete(ns);
        else this.filters.namespaces.add(ns);
        for (const [k, c] of this.chips) c.classList.toggle("on", !this.filters.namespaces.has(k));
        this.onChange();
      };
      this.chips.set(ns, b);
      // Keep alphabetical order.
      const after = [...this.chips.keys()].sort().indexOf(ns);
      this.nsBox.insertBefore(b, this.nsBox.children[after] ?? null);
    }
  }

  /** One chip per machine seen; unavailable ones carry a red dot. */
  syncMachines(names: Iterable<string>, unavailable: string[]): void {
    const want = new Set(names);
    const down = new Set(unavailable);
    for (const [m, chip] of this.machineChips) {
      if (!want.has(m)) {
        chip.remove();
        this.machineChips.delete(m);
      }
    }
    for (const m of [...want].sort()) {
      let b = this.machineChips.get(m);
      if (!b) {
        b = document.createElement("button");
        b.className = "chip on machine";
        b.textContent = m;
        b.classList.toggle("on", !this.filters.machines.has(m));
        const name = m;
        b.onclick = () => {
          if (this.filters.machines.has(name)) this.filters.machines.delete(name);
          else this.filters.machines.add(name);
          b!.classList.toggle("on", !this.filters.machines.has(name));
          this.onChange();
        };
        b.onpointerenter = () => this.onMachineHover(name);
        b.onpointerleave = () => this.onMachineHover(null);
        this.machineChips.set(m, b);
        const after = [...this.machineChips.keys()].sort().indexOf(m);
        this.machineBox.insertBefore(b, this.machineBox.children[after] ?? null);
      }
      b.classList.toggle("down", down.has(m));
      b.title = down.has(m)
        ? `${m}: Hubble Relay cannot reach this node`
        : `${m}: click to hide, hover to highlight`;
    }
  }

  setStatus(conn: ConnState, s: Status | null, particles: number): void {
    const dot = this.pill.querySelector(".dot")!;
    const text = this.pill.querySelector(".text")!;
    let cls = "ok";
    let msg: string;
    if (conn !== "open") {
      cls = "bad";
      msg = conn === "connecting" ? "connecting…" : "disconnected, retrying";
    } else if (!s) {
      cls = "warn";
      msg = "waiting for data";
    } else {
      this.root.querySelector("#source")!.textContent = s.source;
      const parts: string[] = [];
      if (s.relay === "reconnecting") {
        cls = "bad";
        parts.push("relay down");
      } else if (s.unavailable && s.unavailable.length > 0) {
        cls = "warn";
        parts.push(
          `${s.unavailable.length} node${s.unavailable.length > 1 ? "s" : ""} unavailable`,
        );
      }
      if (this.filters.paused) parts.push("Paused");
      if (!parts.length) parts.push("Live");
      msg = parts.join(" · ");
      this.pill.title = s.unavailable?.length
        ? `unavailable: ${s.unavailable.join(", ")}`
        : `${particles} sparks`;
    }
    dot.className = `dot ${cls}`;
    this.pill.querySelector(".speed")!.textContent =
      conn === "open" && s ? `${s.flows_s.toFixed(0)} flows/s` : "";
    text.textContent = msg;
  }

  setHelp(text: string): void {
    this.help.textContent = text;
    this.help.hidden = !text;
  }
}
