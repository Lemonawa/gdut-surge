const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../gdut-monitor.js"), "utf8");
const moduleText = fs.readFileSync(path.join(__dirname, "../GDUT.remote.sgmodule"), "utf8");
const mirror = "https://mirrors.gdut.edu.cn/";
const mirrorHttp = "http://mirrors.gdut.edu.cn/";
const portal = "http://10.0.3.2";
const good = {status: 200, body: "GDUT Mirror"};
const timeout = {error: "timeout"};
const redirect = (location) => ({status: 302, headers: {Location: location}});
const captive = redirect(portal + "/eportal/portal/?i=1");
const form = {status: 200, body: "<html><form>Sign in</form></html>"};
const detached = [timeout, captive, form, timeout];
const optin = "check|GDUT|true|GDUT|mock-user|GDUT|mock& pass?";
const ready = {status: 200, body: 'dr1003({"code":1,"result":"ok"});'};
const ack = {status: 200, body: 'dr1004({"result":1});'};
const wifi = () => ({
  wifi: {ssid: "gdut", bssid: "02:00:00:00:00:01"},
  v4: {primaryInterface: "en0", primaryAddress: "192.0.2.2", primaryRouter: "192.0.2.1"},
});

async function run(opt = {}) {
  const requests = [], peers = [], notices = [], logs = [], state = opt.state || {};
  const diagnostics = opt.diagnostics || {};
  const network = opt.network || wifi();
  let done = 0, result;
  await vm.runInNewContext(script, {
    $network: network, $argument: opt.argument ?? (opt.manual === false ? undefined : "check"),
    console: { log: value => logs.push(String(value)) },
    $persistentStore: {
      read: key => key.endsWith('diagnostics-v1') ? (diagnostics.raw || null) : JSON.stringify(state),
      write: (raw, key) => {
        if (key.endsWith('diagnostics-v1')) { diagnostics.raw = raw; return true; }
        if (opt.storeFails) return false;
        for (const key of Object.keys(state)) delete state[key];
        Object.assign(state, JSON.parse(raw));
        return true;
      },
    },
    $httpClient: {get: (req, cb) => {
      const peer = req.url === "http://jxfw.gdut.edu.cn/" ? 0 :
        req.url === "https://speed.gdut.edu.cn/" ? 1 :
        (req.url === portal && peers.length === 2 ? 2 : -1);
      if (peer !== -1) {
        peers.push(req);
        const rs = opt.peerReplies?.[peer] || timeout;
        cb(rs.error || null, {status: rs.status, headers: rs.headers}, rs.body);
        return;
      }
      requests.push(req);
      if (opt.change) opt.change(network, requests.length);
      const rs = opt.replies?.[requests.length - 1] || timeout;
      cb(rs.error || null, {status: rs.status, headers: rs.headers}, rs.body);
    }},
    $notification: {post: (...args) => notices.push(args)},
    $done: value => { done++; result = value; },
  });
  assert.equal(done, 1);
  return {requests, peers, notices, state, logs, diagnostics, result};
}

test("remote manifest supplies parameters and no custom profile policy", () => {
  assert.doesNotMatch(moduleText, /\[Proxy\]|GDUT-WiFi/);
  assert.match(moduleText, /#!arguments=auto_login:false,account:-,password:-/);
  assert.equal((moduleText.match(/script-path=https:\/\/[^,\s]+\/gdut-monitor\.js/g) || []).length, 7);
});

test("regression: a usable campus mirror vetoes a portal false sign-out, even with credentials", async () => {
  const falseStatus = {status: 200, body: 'dr1002({"result":0,"eport":-1,"AC":""})'};
  const r = await run({argument: optin, replies: [good, falseStatus, form]});
  assert.deepEqual(r.requests.map(req => req.url), [mirror]);
  assert.equal(r.notices.length, 0);
  assert.ok(!JSON.stringify(r.state).includes("mock"));
});

test("slow or broken Wi-Fi stays silent and never submits a password", async () => {
  for (const replies of [[timeout, timeout], [timeout, captive, timeout], [timeout, captive, {status:200, body:""}]]) {
    const r = await run({argument: optin, replies});
    assert.equal(r.notices.length, 0);
    assert.ok(r.requests.every(req => !req.url.includes("user_password")));
  }
});

test("HTTP responses, unrelated redirects and hostname lookalikes do not count as captive", async () => {
  for (const r2 of [good, {status: 403}, redirect(mirror), redirect("http://10.0.3.2.evil.test/"),
    redirect("http://10.0.3.2@evil.test/"), redirect("http://10.0.3.2/unrelated")]) {
    const r = await run({argument: optin, replies: [timeout, r2]});
    assert.equal(r.requests.length, 2);
    assert.equal(r.notices.length, 0);
  }
});

test("explicit redirect and reachable portal notify by default, no credentials", async () => {
  const r = await run({replies: detached});
  assert.deepEqual(r.requests.map(req => req.url), [mirror, mirrorHttp, portal, mirror]);
  assert.equal(r.notices.length, 1);
  assert.equal(r.notices[0][3].url, portal);
  for (const request of r.requests) {
    assert.equal(request.policy, "REJECT");
    assert.equal(request["policy-descriptor"], "direct, interface=en0, allow-other-interface=false");
    assert.equal(request["auto-redirect"], false);
    assert.equal(request["auto-cookie"], false);
  }
});

test("a recovered mirror preempts opt-in login", async () => {
  const r = await run({argument: optin, replies: [timeout, captive, form, good]});
  assert.equal(r.requests.length, 4);
  assert.equal(r.notices.length, 0);
});

test("a link change, cellular primary route or unrelated Wi-Fi stays silent", async () => {
  const foreign = wifi(); foreign.wifi.ssid = "other";
  const mobile = wifi(); mobile.v4.primaryInterface = "pdp_ip0";
  for (const network of [foreign, mobile]) assert.equal((await run({network, replies: detached})).requests.length, 0);
  for (const phase of [1, 2, 3, 4, 5]) {
    const r = await run({argument: optin, replies: [...detached, ready], change: (net,i) => {
      if (i === phase) net.v4.primaryInterface = "pdp_ip0";
    }});
    assert.equal(r.notices.length, 0);
    assert.ok(r.requests.every(req => !req.url.includes("user_password")));
  }
});

test("opt-in signs in only after campus redirect, confirms recovery with the TLS mirror", async () => {
  for (const check of [good, timeout]) {
    const r = await run({argument: optin, replies: [...detached, ready, ack, check]});
    assert.equal(r.requests.length, 7);
    assert.equal(r.requests[6].url, mirror);
    assert.equal(new URL(r.requests[4].url).searchParams.get("r"), "0");
    assert.equal(new URL(r.requests[5].url).searchParams.get("user_password"), "mock& pass?");
    assert.equal(r.notices[0][1], check === good ? "Campus sign-in restored" : "Sign-in not confirmed");
    assert.doesNotMatch(JSON.stringify(r.state), /mock-user|mock&/);
  }
});

test("billing confirmation, rejected passwords, or invalid parameters cannot cause repeated logins", async () => {
  for (const [responses, block] of [
    [[{status: 200, body: '{"code":1,"result":"fail"}'}], "billing"],
    [[ready, {status: 200, body: '{"result":0,"ret_code":1}'}], "password"],
  ]) {
    const r = await run({argument: optin, replies: [...detached, ...responses]});
    assert.equal(r.state.block, block);
    assert.equal(r.requests.length, 4 + responses.length);
    assert.equal((await run({argument: optin, state: r.state, replies: [...detached, ...responses]})).requests.length, 4);
    assert.ok(r.requests.every(req => !req.url.includes("r=1")));
  }
  for (const argument of ["check|GDUT|false|GDUT|mock-user|GDUT|mock-pass", 'check|GDUT|true|GDUT|mock-user|GDUT|bad"quote']) {
    assert.equal((await run({argument, replies: [...detached, ready]})).requests.length, 4);
  }
});

test("deduplication and failing storage suppress repeated notices", async () => {
  const t = Date.now();
  assert.equal((await run({state:{lastCheck:t}, manual:false})).requests.length,0);
  assert.equal((await run({state:{lastNotice:t}, replies:detached})).notices.length,0);
  assert.equal((await run({storeFails:true})).requests.length,0);
});

test("explicit dual-timeout opt-in signs in on Wi-Fi, with billing read first", async () => {
  const r = await run({argument: optin + "|GDUT|true", replies: [
    {error: "The request timed out."}, {error: "timeout"}, ready, ack, good,
  ]});
  assert.equal(r.requests.length, 5);
  assert.deepEqual(r.requests.slice(0,2).map(req => req.url), [mirror, mirrorHttp]);
  assert.equal(new URL(r.requests[2].url).searchParams.get("r"), "0");
  assert.equal(new URL(r.requests[3].url).searchParams.get("user_password"), "mock& pass?");
  assert.equal(r.notices[0][1], "Campus sign-in restored");
  assert.ok(r.requests.every(req => req["policy-descriptor"] === "direct, interface=en0, allow-other-interface=false"));
});

test("single timeouts, weak Wi-Fi with portal unreachable, and non-timeout failures do not send a password", async () => {
  for (const replies of [
    [timeout, {error:"Connection rejected"}, ready, ack],
    [{error:"DNS failure"}, timeout, ready, ack],
    [timeout, {status:503}, ready, ack],
    [timeout, timeout, timeout, ack],
    [good, timeout, ready, ack],
  ]) {
    const r = await run({argument: optin + "|GDUT|true", replies});
    assert.ok(r.requests.every(req => !req.url.includes("user_password")));
  }
});

test("timeout opt-in is independent of auto-login and billing consent", async () => {
  const noAuth = "check|GDUT|false|GDUT|mock-user|GDUT|mock-pass|GDUT|true";
  assert.equal((await run({argument:noAuth, replies:[timeout,timeout,ready,ack]})).requests.length,2);
  const pending = '{"code":1,"result":"fail"}';
  const r = await run({argument:optin+"|GDUT|true", replies:[timeout,timeout,{status:200,body:pending},ack]});
  assert.equal(r.requests.length,3);
  assert.equal(r.state.block,"billing");
  assert.ok(r.requests.every(req => !req.url.includes("r=1")));
});

test("diagnostics reports each stage without printing account, password, address, or raw error", async () => {
  const secretError = {error: "timeout while requesting http://192.0.2.3/?secret=abcdef"};
  const r = await run({argument: optin+"|GDUT|true", replies: [secretError, timeout, ready, ack, good]});
  assert.match(r.diagnostics.raw, /mirror-https:timeout.*mirror-http:timeout.*billing-http:200.*sign-in-http:200.*verify-mirror:200.*sign-in:restored/);
  for (const data of [r.diagnostics.raw, r.logs.join("\n")]) {
    assert.doesNotMatch(data, /mock-user|mock&|192\.0\.2\.3|abcdef|eportal|https?:\/\//);
  }
  const out = await run({argument:"diagnostics",diagnostics:r.diagnostics});
  assert.equal(out.requests.length,0);
  assert.match(out.logs.join("\n"), /UTC.*\n.*sign-in:restored/);
  const cleared = await run({argument:"clear-diagnostics",diagnostics:r.diagnostics});
  assert.equal(cleared.requests.length,0);
  assert.equal(cleared.diagnostics.raw,null);
});

test("diagnostics caps storage and export size and prunes old or untrusted records", async () => {
  const now=Date.now();
  const sample = {time:now-1000, mode:"cron", ms:2, stages:"verdict:reachable"};
  const diagnostics = {raw: JSON.stringify([
    {...sample,time:now-73*3600000}, {...sample,stages:"http://private"},
    ...Array(560).fill(sample),
  ])};
  const r = await run({diagnostics,replies:[good]});
  assert.equal(JSON.parse(r.diagnostics.raw).length,512);
  assert.doesNotMatch(r.diagnostics.raw,/private/);
  const exported = await run({diagnostics,argument:"diagnostics"});
  assert.equal(exported.requests.length,0);
  assert.equal(exported.logs.length,49);
});

test("campus diagnostic peers classify redirects without credentials or raw locations", async () => {
  const r = await run({replies: [timeout, timeout], peerReplies: [
    redirect("https://authserver.gdut.edu.cn/path?ticket=drop-this"),
    {status:503},
    redirect("http://10.0.3.2/a79.htm?device=drop-this"),
  ]});
  assert.equal(r.peers.length,3);
  assert.equal(r.requests.length,2);
  assert.equal(r.notices.length,0);
  assert.match(r.diagnostics.raw,/academic:302.*academic-redirect:other-gdut-service.*speed:503.*portal-reference:302.*portal-reference-redirect:campus-portal/);
  assert.doesNotMatch(r.diagnostics.raw,/drop-this|authserver\.gdut/);
  assert.ok(r.peers.every(req => !req["auto-redirect"] && !req["auto-cookie"]));
});

test("info panel renders probe history with no credential handling or notifications", async () => {
  const r = await run({argument:"panel-check", replies:detached, peerReplies:[
    redirect("https://authserver.gdut.edu.cn/path?ticket=not-for-display"), {status:503}, form,
  ]});
  assert.match(moduleText, /\[Panel\][\s\S]+script-name=GDUT-Panel/);
  assert.equal(r.result.title,"GDUT Diagnostics");
  assert.match(r.result.content,/Mirror HTTPS timeout.*HTTP 302.*campus-portal/);
  assert.match(r.result.content,/Academic 302.*other-gdut-service.*Speed 503/);
  assert.match(r.result.content,/Portal 200/);
  assert.doesNotMatch(r.result.content,/not-for-display|https?:\/\//);
  assert.equal(r.notices.length,0);
  assert.ok(r.requests.every(req => !req.url.includes("user_password")));
});

test("info panel reports off-campus gracefully with no network requests", async () => {
  const network = wifi(); network.wifi.ssid = "home";
  const r = await run({argument:"panel-check", network});
  assert.match(r.result.content,/not-campus-wifi/);
  assert.equal(r.requests.length,0);
  assert.equal(r.peers.length,0);
});
