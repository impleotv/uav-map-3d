import test from "node:test";
import assert from "node:assert/strict";
import { connectIon, effectiveToken, source } from "../providers/client.mjs";
import { showImageryCredits } from "../providers/credits.mjs";
import { applySurface } from "../providers/surface.mjs";

test("removal restores only the next authorized default", async () => {
  for (const [administrator, shared, expected] of [
    [true, true, "administrator"],
    [false, true, "shared"],
    [true, false, "administrator"],
    [false, false, undefined],
  ]) {
    const entries = {
      personal: { revision: "p" },
      administrator: { revision: administrator ? "a" : "" },
      shared: { revision: shared ? "s" : "" },
    };
    assert.equal(source(entries), "personal");
    assert.equal(source(entries, "personal"), expected);
    entries.personal.revision = "";
    assert.equal(source(entries), expected);
  }
  const reads = [];
  connectIon(async (q) => {
    if (q.action === "status") return { personal: { revision: "p" }, shared: { revision: "s" } };
    reads.push(q.scope);
    throw Error("unavailable");
  });
  await assert.rejects(effectiveToken);
  assert.deepEqual(reads, ["personal"]);
});

test("display logo and all tile-specific Bing credits while preserving coverage", () => {
  const providers = [{ showOnScreen: false }, { showOnScreen: false }];
  const layer = { credit: { showOnScreen: false }, getTileCredits: (x) => [providers[x]] };
  showImageryCredits(layer);
  assert.equal(layer.credit.showOnScreen, true);
  assert.equal(layer.getTileCredits(1, 0, 3)[0], providers[1]);
  assert.equal(providers[1].showOnScreen, true);
  assert.equal(providers[0].showOnScreen, false);
});

test("Automatic uses explicit credentials, token-free Earth on rejection, and keeps local choices", async (t) => {
  const globals = ["window", "document"];
  const previous = globals.map((k) => globalThis[k]);
  const element = () => ({ style: {}, setAttribute() {}, append() {}, remove() {} });
  globalThis.window = new EventTarget();
  globalThis.document = { getElementById() {}, createElement: element, body: element() };
  const ctl = new AbortController();
  t.after(() => {
    ctl.abort();
    globals.forEach((k, i) => {
      if (previous[i]) globalThis[k] = previous[i];
      else delete globalThis[k];
    });
  });
  let requests = 0,
    earth = 0;
  const configs = [];
  const instance = {
    async configureMap(map) {
      configs.push(map);
      if (map.ion) throw Error("denied");
    },
  };
  connectIon(async (q) => {
    if (q.action === "resolve") {
      requests++;
      assert.equal(q.scope, "personal");
      return { personal: { revision: "p", token: "fixture" } };
    }
    return { personal: { revision: "p" }, shared: { revision: "s" } };
  });
  const apply = (map) =>
    applySurface(
      instance,
      map,
      () => ({}),
      ctl.signal,
      async () => {
        earth++;
      },
    );
  await apply({ imageryMode: "auto", ion: { accessToken: "obsolete" } });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(earth, 1);
  const settings = configs.find((c) => c.ion);
  assert.equal(settings.ion.accessToken, "fixture");
  assert.equal(settings.ion.bingAerial, true);
  assert.equal(settings.ion.worldTerrain, true);
  await apply({ imageryMode: "earth", ion: { accessToken: "obsolete" } });
  await apply({ imageryMode: "auto", offline: true });
  assert.equal(earth, 2);
  assert.equal(requests, 1);
  assert.ok(!JSON.stringify(configs).includes("obsolete"));
});
