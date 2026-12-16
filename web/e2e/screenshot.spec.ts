import { expect, test } from "@playwright/test";

test("renders the demo cluster and takes the README screenshot", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().includes("favicon")) errors.push(m.text());
  });
  // The visit counter loads nothing on localhost; should that change, the tests
  // still never reach the homelab.
  await page.route("https://analytics.k8s.wlkr.ch/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.goto("/");
  await page.waitForFunction(() => document.body.dataset.ready === "true", null, {
    timeout: 120_000,
  });
  await page.waitForFunction(
    () => window.flowscape.state.edges.size > 40 && window.flowscape.particles.count > 0,
  );

  const stats = await page.evaluate(() => {
    const f = window.flowscape;
    const gl = document.querySelector("canvas")?.getContext("webgl2");
    return {
      webgl: gl !== null && gl !== undefined,
      nodes: f.state.nodes.size,
      edges: f.state.edges.size,
      platforms: f.layout.platforms.size,
      sparks: f.particles.count,
      frames: f.host.frames,
    };
  });
  expect(stats.webgl).toBe(true);
  expect(stats.nodes).toBeGreaterThan(20);
  expect(stats.edges).toBeGreaterThan(30);
  expect(stats.platforms).toBeGreaterThan(5);
  expect(stats.sparks).toBeGreaterThan(0);
  expect(stats.frames).toBeGreaterThan(10);

  // Picking: the node under its projected position is that node.
  const picked = await page.evaluate(() => {
    const f = window.flowscape;
    const id = [...f.state.nodes.keys()].find((k) =>
      k.startsWith("nextcloud/Deployment/nextcloud"),
    )!;
    const t = f.layout.targets.get(id)!;
    const cam = f.host.camera;
    const e = cam.matrixWorldInverse.elements;
    const q = cam.projectionMatrix.elements;
    const x = e[0]! * t.x + e[4]! * t.y + e[8]! * t.z + e[12]!;
    const y = e[1]! * t.x + e[5]! * t.y + e[9]! * t.z + e[13]!;
    const z = e[2]! * t.x + e[6]! * t.y + e[10]! * t.z + e[14]!;
    const w = e[3]! * t.x + e[7]! * t.y + e[11]! * t.z + e[15]!;
    const cx = q[0]! * x + q[4]! * y + q[8]! * z + q[12]! * w;
    const cy = q[1]! * x + q[5]! * y + q[9]! * z + q[13]! * w;
    const cw = q[3]! * x + q[7]! * y + q[11]! * z + q[15]! * w;
    const r = document.querySelector("canvas")!.getBoundingClientRect();
    const sx = ((cx / cw + 1) / 2) * r.width + r.left;
    const sy = ((1 - cy / cw) / 2) * r.height + r.top;
    return { id, pick: f.picking.pick(sx, sy), sx, sy };
  });
  expect(picked.pick).toEqual({ kind: "node", id: picked.id });

  await page.mouse.click(picked.sx, picked.sy);
  await expect(page.locator("#lens h2")).toHaveText("nextcloud");
  await expect(page.locator(".outgoing .peer").filter({ hasText: "nextcloud-db" })).toBeVisible();
  await page.locator(".incoming .rate").first().click();
  await expect(page.locator("#panel h2")).toContainText("nextcloud");
  await page.keyboard.press("Escape");
  await expect(page.locator("#panel")).toBeHidden();
  await expect(page.locator("#lens")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#lens")).toBeHidden();

  // Machines: chips, and the grouping switch regroups the platforms.
  const before = await page.evaluate(() => window.flowscape.layout.platforms.size);
  await page.locator("#collapse").click();
  await expect(page.locator("#machines .chip").first()).toBeVisible();
  const chips = await page.locator("#machines .chip").count();
  expect(chips).toBeGreaterThanOrEqual(3);
  await page.keyboard.press("h");
  await expect(page.locator("#filters")).toHaveClass(/collapsed/);
  await expect(page.locator("#filters #ns")).toBeHidden();
  await page.locator('#groupby button[data-mode="machine"]').click();
  const after = await page.evaluate(() => ({
    platforms: window.flowscape.layout.platforms.size,
    kinds: [...window.flowscape.layout.platforms.values()].map((p) => p.kind),
    anchors: [...window.flowscape.state.nodes.values()].filter((n) => n.kind === "node").length,
  }));
  expect(after.platforms).not.toBe(before);
  expect(after.kinds.every((k) => k === "machine")).toBe(true);
  expect(after.anchors).toBeGreaterThanOrEqual(3);
  await page.locator('#groupby button[data-mode="namespace"]').click();
  await page.locator("#collapse").click();
  await expect(page.locator("#filters")).not.toHaveClass(/collapsed/);
  await expect(page.locator("#filters #ns")).toBeVisible();

  await page.locator("#collapse").click();
  await page.mouse.move(0, 0);
  await page.waitForFunction(() =>
    [...window.flowscape.state.edges.values()].some((e) => e.totals[1] > 0),
  );
  await page.screenshot({ path: "../docs/districts.png" });
  expect(errors).toEqual([]);
});
