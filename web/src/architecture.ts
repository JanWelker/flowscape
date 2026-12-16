import {
  CanvasTexture,
  CylinderGeometry,
  MeshLambertMaterial,
  PlaneGeometry,
  MeshBasicMaterial,
  SRGBColorSpace,
  type BufferGeometry,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

/** Single atlas per building type: roof above, facade below. Keeps each
 * instanced batch at one draw call, even with floor lines and roof ports. */
function texture(paint: (ctx: CanvasRenderingContext2D) => void): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  paint(canvas.getContext("2d")!);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

export function shell(type: "district" | "deck" | "tower" | "database") {
  const slab = type === "district" || type === "deck";
  const geometry: BufferGeometry =
    type === "database"
      ? new CylinderGeometry(0.5, 0.5, 1, 36)
      : new RoundedBoxGeometry(1, 1, 1, 2, slab ? 0.032 : 0.045);
  const { position, normal, uv } = geometry.attributes;
  for (let i = 0; i < uv!.count; i++) {
    if (normal!.getY(i) > 0.7)
      uv!.setXY(i, 0.5 + position!.getX(i) * 0.99, 0.75 - position!.getZ(i) * 0.49);
    else uv!.setY(i, 0.25 + position!.getY(i) * 0.49);
  }
  const map = texture((ctx) => {
    ctx.scale(1, 0.5);
    const roof = ctx.createLinearGradient(0, 0, 450, 512);
    roof.addColorStop(0, "#ffffff");
    roof.addColorStop(1, slab ? "#dce7f8" : "#edf4ff");
    ctx.fillStyle = roof;
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = slab ? "#b3c6e1" : "#cad8ee";
    ctx.lineWidth = slab ? 2 : 6;
    ctx.beginPath();
    if (type === "database") ctx.arc(256, 256, 213, 0, Math.PI * 2);
    else ctx.roundRect(24, 24, 464, 464, 18);
    ctx.stroke();
    if (slab) {
      ctx.fillStyle = "#7a99ce30";
      const cols = type === "deck" ? 24 : 6;
      for (let i = 1; i < cols; i++) ctx.fillRect((i * 512) / cols, 25, 1, 462);
      for (let i = 1; i < 6; i++) ctx.fillRect(25, (i * 512) / 6, 462, 2);
      ctx.fillStyle = "#819bc2";
      for (const x of [41, 471]) for (const y of [41, 471]) ctx.fillRect(x - 4, y - 4, 8, 8);
    } else {
      for (const [r, color] of [
        [92, "#b5ccf7"],
        [78, "#ffffff"],
        [48, "#2558f4"],
      ] as const) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(256, 256, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const wall = ctx.createLinearGradient(0, 512, 0, 1024);
    wall.addColorStop(0, "#ffffff");
    wall.addColorStop(0.85, "#dee9fa");
    wall.addColorStop(1, "#aabedb");
    ctx.fillStyle = wall;
    ctx.fillRect(0, 512, 512, 512);
    const levels = slab ? 1 : type === "database" ? 3 : 5;
    for (let l = 1; l < levels; l++) {
      const y = 512 + (l * 512) / levels;
      ctx.fillStyle = "#93a8c9";
      ctx.fillRect(0, y, 512, 6);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, y + 6, 512, 9);
    }
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i ? "#88a2cd" : "#2a5eed";
      ctx.fillRect(55 + i * 39, slab ? 680 : 552, 18, slab ? 160 : 39);
    }
  });
  return {
    geometry,
    material: new MeshLambertMaterial({
      map,
      transparent: type === "deck",
      opacity: type === "deck" ? 0.76 : 1,
      depthWrite: type !== "deck",
    }),
  };
}

export const shadowGeometry = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
export const shadowMaterial = new MeshBasicMaterial({
  transparent: true,
  depthWrite: false,
  map: texture((ctx) => {
    ctx.shadowColor = "#183965";
    ctx.shadowBlur = 55;
    ctx.fillStyle = "#183965";
    ctx.fillRect(102, 102, 308, 308);
  }),
  opacity: 0.22,
});
