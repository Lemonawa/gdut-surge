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
    $argument: opt.argument ?? (opt.manual === false ? undefined : "check"),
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
      const body = opt.replies ? opt.replies[requests.length - 1] : opt.body;
      cb(opt.error || null, { status: opt.status || 200 }, body);
    }},
    $notification: { post: (...args) => notices.push(args) },
    $done: () => completed++,
  });
  assert.equal(completed, 1);
  return { requests, notices, state };
}

test("remote manifest has no custom policy and only calls the monitor", () => {
  assert.doesNotMatch(moduleText, /\[Proxy\]|GDUT-WiFi/);
  assert.match(moduleText, /#!arguments=auto_login:false,account:-,password:-/);
  assert.equal((moduleText.match(/script-path=https:\/\/[^,\s]+\/gdut-monitor\.js/g) || []).length, 4);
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

const sep = "|GDUT|";
const auth = ["check", "true", "mock-user", "mock& pass?"].join(sep);
const signedOut = '{"result":0}';
const signedIn = '{"result":1}';
const billingReady = 'dr1003({"code":1,"result":"ok"});';
const ack = 'dr1004({"result":1});';

test("only opt-in plus a second Wi-Fi-only status check allows login", async () => {
  const r = await run({ argument: auth, replies: [signedOut, signedOut, billingReady, ack, signedIn] });
  assert.equal(r.requests.length, 5);
  assert.equal(r.requests[0].policy, "DIRECT");
  for (const request of r.requests.slice(1)) {
    assert.equal(request.policy, "REJECT");
    assert.equal(request["policy-descriptor"], "direct, interface=en0, allow-other-interface=false");
    assert.equal(request["auto-redirect"], false);
    assert.equal(request["auto-cookie"], false);
  }
  assert.equal(new URL(r.requests[2].url).searchParams.get("r"), "0");
  assert.equal(new URL(r.requests[3].url).searchParams.get("user_password"), "mock& pass?");
  assert.equal(r.notices[0][1], "Campus sign-in restored");
  assert.doesNotMatch(JSON.stringify(r.state), /mock-user|mock&/);
});

test("no secrets are sent when the temporary policy fails, status is online, or fields are disabled", async () => {
  for (const replies of [[signedOut], [signedOut, signedIn], [signedIn]]) {
    const r = await run({ argument: auth, replies });
    assert.ok(r.requests.length <= 2);
    assert.ok(r.requests.every(request => /chkstatus/.test(request.url)));
  }
  for (const argument of [
    ["check", "false", "mock-user", "mock-pass"].join(sep),
    ["check", "true", "mock-user", "-"].join(sep),
    ["check", "true", "mock-user", 'bad"quote'].join(sep),
    ["check", "true", "mock-user", "pass|GDUT|word"].join(sep),
  ]) assert.equal((await run({ argument, body: signedOut })).requests.length, 1);
});

test("billing confirmation and rejected passwords stop later automatic attempts", async () => {
  for (const [replies, target] of [
    [[signedOut, signedOut, '{"code":1,"result":"fail"}'], "billing"],
    [[signedOut, signedOut, billingReady, '{"result":0,"ret_code":1}'], "password"],
  ]) {
    const r = await run({ argument: auth, replies });
    assert.equal(r.requests.length, replies.length);
    assert.equal(r.state.block, target);
    assert.ok(r.requests.every(req => !req.url.includes("r=1")));
    assert.equal((await run({ argument: auth, state: r.state, body: signedOut })).requests.length, 1);
    const reset = ["reset", "true", "mock-user", "mock& pass?"].join(sep);
    assert.equal((await run({ argument: reset, state: r.state, replies: [signedOut, signedOut, billingReady, ack, signedIn] })).requests.length, 5);
  }
});

test("a network switch during billing stops before password submission", async () => {
  let n = 0;
  const r = await run({ argument: auth, replies: [signedOut, signedOut, billingReady], change: network => {
    if (++n === 3) network.v4.primaryInterface = "pdp_ip0";
  }});
  assert.equal(r.requests.length, 3);
  assert.ok(r.requests.every(req => !req.url.includes("user_password")));
  assert.equal(r.notices.length, 0);
});
