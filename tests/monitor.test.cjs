const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../gdut-monitor.js"), "utf8");
const moduleText = fs.readFileSync(path.join(__dirname, "../GDUT.remote.sgmodule"), "utf8");

const wifi = () => ({
  wifi: { ssid: "gdut", bssid: "02:00:00:00:00:01" },
  v4: { primaryInterface: "en0", primaryAddress: "192.0.2.2", primaryRouter: "192.0.2.1" },
});

async function run(opt = {}) {
  const requests = [], notices = [];
  const state = opt.state || {};
  const network = opt.network || wifi();
  let completed = 0;
  await vm.runInNewContext(script, {
    $network: network,
    $argument: opt.manual === false ? undefined : "check",
    $persistentStore: {
      read: () => JSON.stringify(state),
      write: (raw) => {
        if (opt.storeFails) return false;
        for (const key of Object.keys(state)) delete state[key];
        Object.assign(state, JSON.parse(raw));
        return true;
      },
    },
    $httpClient: { get: (request, cb) => {
      requests.push(request);
      if (opt.change) opt.change(network);
      cb(opt.error || null, { status: opt.status || 200 }, opt.body);
    }},
    $notification: { post: (...args) => notices.push(args) },
    $done: () => completed++,
  });
  assert.equal(completed, 1);
  return { requests, notices, state };
}

test("remote manifest has no custom policy and only calls the monitor", () => {
  assert.doesNotMatch(moduleText, /\[Proxy\]|GDUT-WiFi/);
  assert.equal((moduleText.match(/script-path=https:\/\/[^,\s]+\/gdut-monitor\.js/g) || []).length, 3);
});

test("explicit signed-out reply notifies; only the local status endpoint is contacted", async () => {
  const r = await run({ body: 'dr1002({"result":0});' });
  assert.equal(r.requests.length, 1);
  assert.equal(r.requests[0].url, "http://10.0.3.2/drcom/chkstatus?callback=dr1002");
  assert.equal(r.requests[0].policy, "DIRECT");
  assert.equal(r.requests[0]["auto-redirect"], false);
  assert.equal(r.requests[0]["auto-cookie"], false);
  assert.equal(r.notices.length, 1);
  assert.equal(r.notices[0][3].url, "http://10.0.3.2");
});

test("direct JSON and string status are accepted", async () => {
  assert.equal((await run({ body: '{"result":"0"}' })).notices.length, 1);
});

test("signed-in response clears notification state without logging returned identity", async () => {
  const state = { lastNotice: Date.now() };
  const r = await run({ state, body: 'dr1002({"result":1,"uid":"mock-only"});' });
  assert.equal(r.notices.length, 0);
  assert.equal(state.lastNotice, undefined);
  assert.equal(JSON.stringify(state).includes("mock-only"), false);
});

test("timeouts, redirects, captive HTML and unknown results stay silent", async () => {
  for (const opt of [
    { error: "timeout" }, { status: 302, body: '{"result":0}' },
    { body: "<html>Login</html>" }, { body: "other({\"result\":0});" },
    { body: '{"result":false}' }, { body: '{"result":2}' },
    { body: '{}'}, { body: 'dr1002({"result":0}); runSomething()' },
    { body: " ".repeat(8193) },
  ]) assert.equal((await run(opt)).notices.length, 0);
});

test("other SSIDs, cellular primary routes and link changes stay silent", async () => {
  const foreign = wifi(); foreign.wifi.ssid = "other";
  const mobile = wifi(); mobile.v4.primaryInterface = "pdp_ip0";
  for (const network of [foreign, mobile]) {
    assert.equal((await run({ network, body: '{"result":0}' })).requests.length, 0);
  }
  for (const change of [
    n => { n.v4.primaryAddress = "192.0.2.5"; },
    n => { n.wifi.bssid = "02:00:00:00:00:02"; },
    n => { n.v4.primaryInterface = "pdp_ip0"; },
  ]) assert.equal((await run({ change, body: '{"result":0}' })).notices.length, 0);
});

test("deduplication and failing storage suppress repeated work and notices", async () => {
  const t = Date.now();
  assert.equal((await run({ state: { lastCheck: t }, manual: false })).requests.length, 0);
  assert.equal((await run({ state: { lastNotice: t }, body: '{"result":0}' })).notices.length, 0);
  assert.equal((await run({ storeFails: true })).requests.length, 0);
});
