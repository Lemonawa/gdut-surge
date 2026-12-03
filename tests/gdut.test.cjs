const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync(require("node:path").join(__dirname, "../gdut.js"), "utf8");
const captive = [null, {status: 302, headers: {location: "http://10.0.3.2:801/eportal/"}}, ""];
const online = [null, {status: 200}, "<HTML><HEAD><TITLE>Success</TITLE></HEAD><BODY>Success</BODY></HTML>"];
const body = value => [null, {status: 200}, value];
const ready = body('dr1003({"code":1,"result":"ok"})');
const wifi = () => ({wifi: {ssid: "GDUT"}, v4: {primaryInterface: "en0", primaryAddress: "10.2.3.4"}});

async function run(responses, opt = {}) {
  const calls = [], notices = [], logs = [];
  const state = opt.state || {};
  const network = opt.network || wifi();
  let done = 0;
  await vm.runInNewContext(source.replace('autoLogin: false, account: "", password: ""', opt.auto
    ? 'autoLogin: true, account: "mock-user", password: "mock & pass?"'
    : 'autoLogin: false, account: "", password: ""'), {
    $network: network, $argument: opt.manual, $done: () => { done++; },
    $persistentStore: {
      read: () => JSON.stringify(state),
      write: data => { if (opt.storeFails) return false; Object.assign(state, JSON.parse(data)); return true; },
    },
    $httpClient: { get(r, cb) {
      const i = calls.push(r) - 1;
      const x = responses[i];
      if (typeof x === "function") cb(...x(network));
      else cb(...(x || ["unexpected"]));
    }},
    $notification: {post: (...args) => notices.push(args)},
    console: {log: (...args) => logs.push(args)},
  });
  assert.equal(done, 1);
  assert.equal(logs.length, 0);
  return {calls, notices, state};
}

test("off-campus or not actually on Wi-Fi: no requests", async () => {
  assert.equal((await run([], {network: {wifi: {ssid:"home"}}})).calls.length, 0);
  assert.equal((await run([], {network: {wifi:{ssid:"gdut"},v4:{primaryInterface:"pdp_ip0"}}})).calls.length, 0);
});
test("default mode: confirmed captive portal gives notification but no login", async () => {
  const r = await run([captive]);
  assert.equal(r.calls.length, 1);
  assert.match(r.notices[0][1], /需要认证/);
});
test("healthy path and unknown failures never send credentials", async () => {
  for (const response of [online, ["timeout"], [null, {status:302, headers:{Location:"http://10.0.3.2.attacker.test/login"}}, ""]]) {
    const r = await run([response], {auto:true});
    assert.equal(r.calls.length, 1);
    assert.equal(r.notices.length, 0);
  }
});
test("billing confirmation blocks login and does not confirm the charge", async () => {
  const r = await run([captive, body('{"code":"1","result":"fail"}')], {auto:true});
  assert.equal(r.calls.length, 2);
  assert.match(r.calls[1].url, /[?&]r=0&/);
  assert.equal(r.state.block, "billing");
  assert.match(r.notices[0][1], /确认计费/);
});
test("invalid billing result or unexpected JSONP callback sends no password", async () => {
  for (const response of [body('{"code":0}'), body('evil({"code":1,"result":"ok"})')]) {
    const r = await run([captive, response], {auto:true});
    assert.equal(r.calls.length, 2);
  }
});
test("success and already online both require independent exit probe", async () => {
  for (const payload of ['{"result":1}', 'dr1004({"result":"0","ret_code":"2"})']) {
    const r = await run([captive, ready, body(payload), online], {auto:true});
    assert.equal(r.calls.length, 4);
    const login = new URL(r.calls[2].url);
    assert.equal(login.origin, "http://10.0.3.2:801");
    assert.equal(login.searchParams.get("user_password"), "mock & pass?");
    assert.equal(login.searchParams.get("wlan_user_ip"), "10.2.3.4");
    assert.equal(login.searchParams.has("wlan_user_mac"), false);
    assert.ok(r.calls.every(c => c.policy === "GDUT-WiFi" && !c["auto-redirect"] && !c["auto-cookie"]));
    assert.match(r.notices[0][1], /已恢复/);
    assert.doesNotMatch(JSON.stringify([r.notices,r.state]), /mock-user|mock & pass/);
  }
});
test("accepted login without verified connectivity is not a recovery", async () => {
  const r = await run([captive, ready, body('{"result":1}'), ["timeout"]], {auto:true});
  assert.match(r.notices[0][1], /出口仍未验证/);
});
test("bad password blocks new auth requests", async () => {
  const r = await run([captive, ready, body('{"result":0,"ret_code":1}')], {auto:true});
  assert.equal(r.state.block, "password");
  assert.equal((await run([captive], {auto:true, manual:"check", state:r.state})).calls.length, 1);
});
test("does not send credentials after moving off the connected Wi-Fi", async () => {
  const r = await run([captive, net => {net.wifi.ssid = "home"; return ready;}], {auto:true});
  assert.equal(r.calls.length, 2);
});
test("cooldown, duplicate event and storage failure do not trigger login", async () => {
  assert.equal((await run([captive], {auto:true, state:{nextAuthAt: Date.now()+600000}})).calls.length, 1);
  assert.equal((await run([], {auto:true, state:{lastCheck: Date.now()}})).calls.length, 0);
  assert.equal((await run([], {auto:true, storeFails:true})).calls.length, 0);
});
