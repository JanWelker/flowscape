import { Group, Mesh } from "three";
import { CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { Layers, Server } from "lucide";
import { shell, shadowGeometry, shadowMaterial } from "./architecture";
import type { Layout } from "./layout";
import { icon } from "./ui";

const district = shell("district"),
  deck = shell("deck");

export class Platforms {
  readonly group = new Group();
  private readonly items = new Map<string, { mesh: Mesh; label: CSS2DObject }>();

  sync(layout: Layout): void {
    this.group.clear();
    this.items.clear();
    for (const p of layout.platforms.values()) {
      const stacked = layout.stacked;
      const { geometry, material } = stacked ? deck : district;
      const mesh = new Mesh(geometry, material);
      const h = stacked ? 0.27 : 0.48;
      mesh.position.copy(p.center);
      mesh.position.y -= h / 2;
      mesh.scale.set(p.width, h, p.depth);
      if (!stacked) {
        const shadow = new Mesh(shadowGeometry, shadowMaterial);
        shadow.scale.set(1.65, 1, 1.65);
        shadow.position.set(0.055, -0.6, 0.025);
        mesh.add(shadow);
      }
      const el = document.createElement("div");
      el.className = "ns-label" + (stacked ? " machine" : "");
      el.innerHTML = icon(stacked ? Server : Layers);
      el.append(p.group);
      const label = new CSS2DObject(el);
      label.position.copy(p.center);
      if (stacked) label.position.x -= p.width * 0.51;
      else if (!layout.compact && p.center.x + p.center.z < -5) {
        label.position.y += 4.5;
      } else {
        label.position.x += p.width * (layout.compact ? 0 : 0.42);
        label.position.z += p.depth * 0.42;
      }
      this.group.add(mesh, label);
      this.items.set(p.group, { mesh, label });
    }
  }

  update(group: string, dimmed: boolean, active: boolean): void {
    const item = this.items.get(group);
    if (!item) return;
    item.mesh.visible = !dimmed;
    item.label.visible = !dimmed;
    item.label.element.classList.toggle("active", active);
  }
}
