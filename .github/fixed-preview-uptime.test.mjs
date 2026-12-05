import assert from "node:assert/strict";
import test from "node:test";
import { checkHost, previewReady } from "./fixed-preview-uptime.mjs";

function mockReady(url) {
  switch (new URL(url).pathname) {
    case "/readyz":
      return Response.json({ status: "ready" });
    case "/api/v1/bootstrap":
      return Response.json({ error: { code: "UNAUTHENTICATED" } }, { status: 401 });
    case "/login":
      return new Response('<title>우리반 허브</title><script src="/assets/index-example.js"></script>');
    case "/assets/index-example.js":
      return new Response("import './login.js'", { headers: { "Content-Type": "application/javascript" } });
    default:
      throw Error("Unexpected request");
  }
}

test("requires the rendered login form before reporting recovery", async () => {
  let checks = 0;
  const check = () => { checks++; return false; };
  assert.equal(await previewReady(mockReady, async () => {}, check), false);
  assert.equal(checks, 3);
  assert.equal(await previewReady(mockReady, async () => {}, () => true), true);
});

const time = 1800000000000;
const marker = (at) => ({name: "classhub-poweroff-" + at, description: "ClassHub planned PC shutdown"});

test("a shutdown received during probing silences only the outage notification, even days later", async () => {
  let labels = [];
  const api = args => {
    assert(args.at(-1).includes("/labels?"));
    return [[], labels];
  };
  const result = await checkHost("owner/repo", "run", () => {
    labels = [marker(time - 7 * 86400000)];
    return false;
  }, api, () => time);
  assert.match(result, /직접 종료/);
});

test("a missing, invalid or unreadable shutdown signal preserves the normal outage alert", async () => {
  for (const labels of [[], [marker(time + 120000)], [{...marker(time), description: "other"}], null]) {
    const calls = [];
    const api = args => {
      if (args.at(-1).includes("/labels?")) {
        if (labels === null) throw new Error("no signal");
        return [labels];
      }
      if (args[0] === "--paginate") return [[]];
      calls.push(args[1]);
      return {number: 12};
    };
    assert.match(await checkHost("owner/repo", "run", () => false, api, () => time), /장애 발생/);
    assert.deepEqual(calls, ["POST"]);
  }
});

test("verified recovery closes an existing incident and retires only the older power marker", async () => {
  const old = marker(time - 360000);
  const fresh = marker(time);
  const writes = [];
  const api = args => {
    if (args.at(-1).includes("/labels?")) return [[old, fresh]];
    if (args[0] === "--paginate") return [[{number: 3, user: {login: "github-actions[bot]"}, body: "<!-- uriban-fixed-preview-uptime:v1 -->\nincident"}]];
    writes.push(args.slice(1, 3));
  };
  assert.match(await checkHost("owner/repo", "run", () => true, api, () => time), /복구/);
  assert.deepEqual(writes, [["DELETE", "repos/owner/repo/labels/" + old.name], ["PATCH", "repos/owner/repo/issues/3"]]);
});
