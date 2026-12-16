import { expect, test } from "@playwright/test";

test("the static demo runs the Go source in the browser", async ({ page }) => {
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
  await page.goto("./");
  await page.waitForFunction(() => document.body.dataset.ready === "true", null, {
    timeout: 120_000,
  });
  // The rarer conversations (drops, ICMP, the seldom-called world names)
  // take a few seconds to appear.
  await page.waitForFunction(
    () => {
      const edges = [...window.flowscape.state.edges.values()];
      const nodes = [...window.flowscape.state.nodes.values()];
      return (
        edges.some((e) => e.proto === "ICMP") &&
        edges.some((e) => e.drops) &&
        edges.some((e) => e.totals[2] > 0) &&
        nodes.filter((n) => n.kind === "world" && n.fqdn).length >= 5 &&
        window.flowscape.particles.count > 0
      );
    },
    null,
    { timeout: 60_000 },
  );
  const stats = await page.evaluate(() => ({
    nodes: window.flowscape.state.nodes.size,
    edges: window.flowscape.state.edges.size,
    sparks: window.flowscape.particles.count,
    source: document.querySelector("#source")?.textContent,
    banner: document.querySelector("#filters .banner")?.textContent ?? "",
    wasm: typeof window.flowscapeDemoStart,
  }));
  expect(stats.wasm).toBe("function");
  expect(stats.nodes).toBeGreaterThan(20);
  expect(stats.edges).toBeGreaterThan(30);
  expect(stats.sparks).toBeGreaterThan(0);
  expect(stats.source).toBe("demo");
  expect(stats.banner).toContain("in your browser");
  expect(errors).toEqual([]);

  // The demo contract: everything the UI can show, the demo cluster shows.
  // A feature that adds a field here without teaching the demo source to
  // produce it fails this test, and the live demo would silently lack it.
  const coverage = await page.evaluate(() => {
    const s = window.flowscape.state;
    const nodes = [...s.nodes.values()];
    const edges = [...s.edges.values()];
    const sum = (i: number) => edges.reduce((a, e) => a + e.totals[i]!, 0);
    return {
      namespaces: new Set(nodes.filter((n) => n.ns !== "reserved").map((n) => n.ns)).size,
      placed: nodes.filter((n) => n.ns !== "reserved" && n.machine).length,
      unplaced: nodes.filter((n) => n.ns !== "reserved" && !n.machine).length,
      machineAnchors: nodes.filter((n) => n.kind === "node").length,
      worldNames: nodes.filter((n) => n.kind === "world" && n.fqdn).length,
      ingress: nodes.some((n) => n.kind === "ingress"),
      apiserver: nodes.some((n) => n.kind === "kube-apiserver"),
      http: edges.filter((e) => e.l7?.http).length,
      dns: edges.filter((e) => e.l7?.dns).length,
      dropped: sum(1),
      audit: sum(2),
      drops: edges.filter((e) => e.drops).length,
      protocols: [...new Set(edges.map((e) => e.proto))].sort(),
    };
  });
  expect(coverage.namespaces).toBeGreaterThanOrEqual(8);
  expect(coverage.placed).toBeGreaterThan(15);
  expect(coverage.unplaced).toBe(0);
  expect(coverage.machineAnchors).toBeGreaterThanOrEqual(3);
  expect(coverage.worldNames).toBeGreaterThanOrEqual(5);
  expect(coverage.ingress).toBe(true);
  expect(coverage.apiserver).toBe(true);
  expect(coverage.http).toBeGreaterThan(3);
  expect(coverage.dns).toBeGreaterThan(1);
  expect(coverage.dropped).toBeGreaterThan(0);
  expect(coverage.audit).toBeGreaterThan(0);
  expect(coverage.drops).toBeGreaterThan(0);
  expect(coverage.protocols).toEqual(["ICMP", "TCP", "UDP"]);

  // All three views must work from the WASM graph, without an API server.
  await page.locator("#camera").click();
  await page.getByRole("button", { name: "Elevated" }).click();
  await expect(page.locator("#camera")).toContainText("Elevated");
  const initial = await page.evaluate(() => window.flowscape.host.camera.zoom);
  await page.locator("#in").click();
  expect(await page.evaluate(() => window.flowscape.host.camera.zoom)).toBeGreaterThan(initial);
  await page.locator("#out").click();
  await page.locator("#fit").click();
  await page.locator("#rotate").click();
  await expect(page.locator("#rotate")).toHaveAttribute("aria-pressed", "true");
  await page.locator("#rotate").click();
  await page.locator("#settings").click();
  await page.locator("#labels").uncheck();
  await expect(page.locator(".ns-label").first()).toBeHidden();
  await page.locator("#labels").check();
  await page.locator("#motion").uncheck();
  await expect
    .poll(() => page.evaluate(() => window.flowscape.particles.points.visible))
    .toBe(false);
  await page.locator("#motion").check();
  await page.keyboard.press("Escape");
  await page.locator('[data-mode="machine"]').click();
  await page.locator("#cross").check();
  const decks = await page.evaluate(() =>
    [...window.flowscape.layout.platforms.values()].map((p) => p.center.y),
  );
  expect(new Set(decks).size).toBeGreaterThanOrEqual(3);
  await page.locator("#cross").uncheck();
  await page.locator("#pause").click();
  await expect(page.locator("#pill")).toContainText("Paused");
  await page.getByRole("button", { name: "Time window" }).click();
  await page.locator("#window").fill("30");
  await expect(page.locator("#window-label")).toHaveText("30 s");
  await page.keyboard.press("Escape");
  await page.locator("#search").fill("nextcloud");
  await page.locator("#results button").first().click();
  await expect(page.locator("#lens h2")).toHaveText("nextcloud");
  await expect(page.locator(".streams [data-edge]").first()).toBeVisible();
  await page.locator(".scale select").selectOption({ index: 1 });
  await page.getByRole("button", { name: "2 hops" }).click();
  await expect(page.locator(".neighbours button").first()).toBeVisible();
  await page.getByRole("button", { name: "1 hop", exact: true }).click();
  await page.locator("#inspect").click();
  await expect(page.locator("#panel .edge-row").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("#legend .verdict-0").click();
  await expect(page.locator(".outgoing .peer").filter({ hasText: "nextcloud-db" })).toHaveCount(0);
  await page.locator("#legend .verdict-0").click();
  await page.locator(".outgoing .peer").filter({ hasText: "nextcloud-db" }).click();
  await expect(page.locator("#lens h2")).toHaveText("nextcloud-db");
  await page.locator("#back").click();
  await expect(page.locator('[data-mode="machine"]')).toHaveAttribute("aria-pressed", "true");
  await page.locator("#pause").click();
  await expect(page.locator("#pill")).toContainText("Live");
  expect(errors).toEqual([]);
});
