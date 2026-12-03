// Notification-only by default; optional login requires explicit local opt-in.
const PORTAL = "http://10.0.3.2";
const MIRROR = "https://mirrors.gdut.edu.cn/";
const MIRROR_HTTP = "http://mirrors.gdut.edu.cn/";
const DIAGNOSTIC_PEERS = [
  ["academic", "jxfw.gdut.edu.cn", "http://jxfw.gdut.edu.cn/"],
  ["speed", "speed.gdut.edu.cn", "https://speed.gdut.edu.cn/"],
  ["portal-reference", "10.0.3.2", PORTAL],
];
const KEY = "gdut-surge-monitor-v1";
const AUTH = PORTAL + ":801/eportal/portal/";
const WI_FI = "direct, interface=en0, allow-other-interface=false";
const LOGIN_DELAY = 10 * 60_000;
const SEP = "|GDUT|";
const MIN_CHECK = 45_000;
const MIN_NOTICE = 30 * 60_000;

const LOG_KEY = "gdut-surge-diagnostics-v1";
const LOG_LIMIT = 512;
const LOG_AGE = 72 * 3600_000;
const VERSION = "0.4.3";
const started = Date.now();
const trace = [];
let mode = "auto";

function note(stage, outcome) {
  // These fields are generated only from fixed labels and numeric HTTP status codes.
  if (trace.length < 18) trace.push(stage + ":" + outcome);
}

function responseCode(r) {
  if (r?.timedOut) return "timeout";
  return Number.isInteger(r?.status) && r.status >= 100 && r.status <= 599
    ? String(r.status) : "no-response";
}

function readLog(now) {
  try {
    const rows = JSON.parse($persistentStore.read(LOG_KEY) || "[]");
    if (!Array.isArray(rows)) return [];
    return rows.filter(row => row &&
      Number.isSafeInteger(row.time) && row.time > now - LOG_AGE && row.time <= now &&
      ["auto","event","cron","check","reset"].includes(row.mode) &&
      typeof row.stages === "string" && row.stages.length <= 600 &&
      /^[a-z0-9:_ |\-]+$/.test(row.stages) &&
      Number.isSafeInteger(row.ms) && row.ms >= 0 && row.ms <= 60_000).slice(-LOG_LIMIT);
  } catch (_) { return []; }
}

function showLog() {
  const rows = readLog(Date.now()).slice(-48);
  console.log("GDUT diagnostics " + VERSION + " (UTC, newest last; " + rows.length + " records)");
  for (const row of rows) {
    console.log(new Date(row.time).toISOString() + " [" + row.mode + "] " +
      row.stages + " (" + row.ms + "ms)");
  }
}

function panelResult() {
  const rows = readLog(Date.now()).slice(-2).reverse();
  if (!rows.length) return { title: "GDUT Diagnostics", content: "No recent log. Tap refresh while on gdut Wi-Fi.", style: "info" };
  const content = rows.map(row => {
    const stage = Object.fromEntries(row.stages.split(" | ").map(x => x.split(":", 2)));
    const at = new Date(row.time + 8 * 3600_000).toISOString().slice(5, 19).replace("T", " ");
    const format = (key) => [stage[key], stage[key + "-redirect"]].filter(Boolean).join(" → ") || "not checked";
    const summary = stage.verdict || stage.link || stage.check || stage.script || "unknown";
    return at + " (UTC+8) • " + summary + "\n" +
      "Mirror HTTPS " + format("mirror-https") + " | HTTP " + format("mirror-http") + "\n" +
      "Academic " + format("academic") + " | Speed " + format("speed") + "\n" +
      "Portal " + format("portal-reference");
  }).join("\n\n");
  return { title: "GDUT Diagnostics", content, style: "info" };
}

function saveLog() {
  if (!trace.length) return;
  const now = Date.now();
  const entry = { time: now, mode, stages: trace.join(" | "), ms: Math.min(60_000, Math.max(0, now - started)) };
  console.log("GDUT " + VERSION + " " + new Date(now).toISOString() + " [" + mode + "] " +
    entry.stages + " (" + entry.ms + "ms)");
  const rows = readLog(now);
  rows.push(entry);
  $persistentStore.write(JSON.stringify(rows.slice(-LOG_LIMIT)), LOG_KEY);
}

function campusLink() {
  const wifi = $network.wifi || {};
  const v4 = $network.v4 || {};
  const ip = String(v4.primaryAddress || "");
  if (String(wifi.ssid || "").toLowerCase() !== "gdut" ||
      v4.primaryInterface !== "en0" ||
      !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip)) return null;
  return [ip, wifi.bssid || "", v4.primaryRouter || ""].join("|");
}

function settings() {
  const raw = typeof $argument === "string" ? $argument : "";
  if (raw === "check" || raw === "reset" || raw === "panel-check") {
    mode = raw === "panel-check" ? "check" : raw;
    return { manual: mode, credentials: null, retryOnTimeout: false };
  }
  const fields = raw.split(SEP);
  if (fields.length !== 4 && fields.length !== 5) return { manual: "", credentials: null, retryOnTimeout: false };
  const [manual, enable, account, password, timeoutMode] = fields;
  if (["event", "cron", "check", "reset"].includes(manual)) mode = manual;
  const valid = (x) => x !== "-" && x.length > 0 && x.length <= 256 &&
    !/["\\\u0000-\u001f\u007f]/.test(x);
  return {
    manual: manual === "check" || manual === "reset" ? manual : "",
    retryOnTimeout: timeoutMode === "true",
    credentials: enable === "true" && valid(account) && valid(password)
      ? { account, password } : null,
  };
}

function request(url) {
  return new Promise((resolve) => {
    $httpClient.get({
      url, policy: "REJECT", "policy-descriptor": WI_FI,
      timeout: 5, "auto-redirect": false, "auto-cookie": false,
      headers: { "Cache-Control": "no-cache, no-store", Pragma: "no-cache" },
    }, (error, response, body) => {
      if (error) {
        const errorText = typeof error === "string" ? error : String(error.message || "");
        return resolve(/(?:\btimeout\b|\btimed\s+out\b|超时|NSURLErrorDomain[^\n]*-1001\b)/i.test(errorText)
          ? { timedOut: true } : null);
      }
      if (!response) return resolve(null);
      resolve({ status: Number(response.status), headers: response.headers || {},
        body: typeof body === "string" ? body : "" });
    });
  });
}

async function reply(url, callback) {
  const r = await request(url);
  note(callback === "dr1003" ? "billing-http" : "sign-in-http", responseCode(r));
  if (!r || r.status !== 200 || r.body.length > 8192) return null;
  const raw = r.body.trim();
  const jsonp = /^([a-z0-9]+)\(\s*([\s\S]+?)\s*\)\s*;?$/i.exec(raw);
  if (jsonp && jsonp[1] !== callback) return null;
  try {
    const value = JSON.parse(jsonp ? jsonp[2] : raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch (_) { return null; }
}

function mirrorReachable(r) {
  return r?.status >= 200 && r.status < 300;
}

function locationOf(r) {
  if (!r || ![301, 302, 303, 307, 308].includes(r.status)) return "";
  const key = Object.keys(r.headers).find((name) => name.toLowerCase() === "location");
  return key ? String(r.headers[key]).trim() : "";
}

function captiveRedirect(r) {
  const location = locationOf(r);
  return !!location && /^https?:\/\/10\.0\.3\.2(?::(?:80|443|801))?(?:\/(?:a79\.htm|eportal(?:\/[^?#\s\\]*)?)?)?(?:[?#][^\s\\]*)?$/i.test(location);
}

function noteRedirect(stage, r, origin) {
  if (![301, 302, 303, 307, 308].includes(r?.status)) return;
  const location = locationOf(r);
  if (!location) { note(stage, "no-location"); return; }
  if (captiveRedirect(r)) { note(stage, "campus-portal"); return; }
  const fullHost = /^(?:https?:)?\/\/([a-z0-9.-]+)(?::[0-9]+)?(?:[/?#]|$)/i.exec(location);
  const host = fullHost && fullHost[1].toLowerCase();
  if (/^\/(?![/\\])/.test(location) || host === origin) note(stage, "same-service");
  else if (host && host.endsWith(".gdut.edu.cn")) note(stage, "other-gdut-service");
  else note(stage, "other");
}

async function collectPeers(sameLink) {
  if (!sameLink()) return;
  const answers = await Promise.all(DIAGNOSTIC_PEERS.map(async ([stage, host, url]) => {
    try { return [stage, host, await request(url)]; } catch (_) { return [stage, host, null]; }
  }));
  if (!sameLink()) { note("peer-link", "changed"); return; }
  for (const [stage, host, response] of answers) {
    note(stage, responseCode(response));
    noteRedirect(stage + "-redirect", response, host);
  }
}

// The portal status API and a standalone login form are not evidence of a captive session.
async function campusState(sameLink) {
  const https = await request(MIRROR);
  note("mirror-https", responseCode(https));
  noteRedirect("mirror-https-redirect", https, "mirrors.gdut.edu.cn");
  if (!sameLink()) { note("link", "changed"); return "unknown"; }
  if (mirrorReachable(https)) return "reachable";

  const http = await request(MIRROR_HTTP);
  note("mirror-http", responseCode(http));
  noteRedirect("mirror-http-redirect", http, "mirrors.gdut.edu.cn");
  if (!sameLink()) { note("link", "changed"); return "unknown"; }
  if (https?.timedOut && http?.timedOut) return "double-timeout";
  if (!captiveRedirect(http)) return "unknown";
  note("redirect", "campus-portal");

  // Only contact our fixed portal, never follow a redirect supplied by the network.
  const page = await request(PORTAL);
  note("portal", responseCode(page));
  if (!sameLink() || page?.status !== 200 ||
      !/(?:<form\b|dr\.com|eportal|a[0-9]+\.js|认证|登[录陆])/i.test(page.body)) return "unknown";

  // If the mirror comes back in the meantime, do not authenticate.
  const second = await request(MIRROR);
  note("mirror-recheck", responseCode(second));
  if (!sameLink()) { note("link", "changed"); return "unknown"; }
  return mirrorReachable(second) ? "reachable" : "captive";
}

function query(fields) {
  return Object.entries(fields).map(([name, value]) => name + "=" + encodeURIComponent(value)).join("&");
}

async function signIn(credentials, ip, sameLink) {
  const billing = await reply(AUTH + "custom/operator?" + query({
    callback: "dr1003", account: credentials.account, r: 0, jsVersion: "4.1.3", lang: "en",
  }), "dr1003");
  if (!sameLink()) return null;
  if (String(billing?.code) !== "1" || billing.result !== "ok") {
    return String(billing?.code) === "1" && billing.result === "fail" ? "billing" : "manual";
  }
  const ack = await reply(AUTH + "login?" + query({
    callback: "dr1004", login_method: 1, user_account: credentials.account,
    user_password: credentials.password, wlan_user_ip: ip, wlan_user_ipv6: "",
    wlan_ac_ip: "172.16.254.2", wlan_ac_name: "", jsVersion: "4.1.3", terminal_type: 2,
    lang: "zh-cn", v: 2041,
  }), "dr1004");
  if (!sameLink()) return null;
  if (String(ack?.result) === "0" && String(ack.ret_code) === "1") return "password";
  if (String(ack?.result) !== "1" &&
      !(String(ack?.result) === "0" && String(ack.ret_code) === "2")) return "manual";
  const restored = await request(MIRROR);
  note("verify-mirror", responseCode(restored));
  return sameLink() ? (mirrorReachable(restored) ? "restored" : "manual") : null;
}

async function main() {
  const { manual, credentials, retryOnTimeout } = settings();
  const link = campusLink();
  if (!link) {
    if (manual) note("link", "not-campus-wifi");
    return;
  }
  const sameLink = () => campusLink() === link;
  note("auto-login", credentials ? "enabled" : "off-or-incomplete");
  note("timeout-retry", retryOnTimeout ? "enabled" : "off");
  let state;
  try { state = JSON.parse($persistentStore.read(KEY) || "{}"); } catch (_) {}
  if (!state || typeof state !== "object" || Array.isArray(state)) state = {};
  const now = Date.now();
  const save = () => $persistentStore.write(JSON.stringify(state), KEY);
  const elapsed = (then, span) => Number.isFinite(then) && now >= then && now - then < span;

  if (manual === "reset") {
    delete state.block;
    delete state.lastAttempt;
    delete state.lastNotice;
  }
  if (!manual && elapsed(state.lastCheck, MIN_CHECK)) { note("check", "debounced"); return; }
  state.lastCheck = now;
  if (!save()) return;

  const status = await campusState(sameLink);
  note("verdict", status);
  if ((status !== "reachable" || manual === "check") && sameLink()) await collectPeers(sameLink);
  if (!sameLink() || status === "unknown" ||
      (status === "double-timeout" && (!retryOnTimeout || !credentials))) return;
  if (status === "reachable") {
    if (state.lastNotice !== undefined) {
      delete state.lastNotice;
      save();
    }
    return;
  }
  if (typeof $argument === "string" && $argument === "panel-check") return;
  const notify = (title, message) => {
    if (elapsed(state.lastNotice, MIN_NOTICE)) return;
    state.lastNotice = now;
    if (save()) $notification.post("GDUT Wi-Fi", title, message, { url: PORTAL });
  };
  if (!credentials) {
    notify("Sign-in required", "Tap to open the campus portal.");
    return;
  }
  if (state.block) { note("sign-in", "blocked"); return; }
  if (elapsed(state.lastAttempt, LOGIN_DELAY)) { note("sign-in", "cooldown"); return; }
  state.lastAttempt = now;
  if (!save()) return;
  const outcome = await signIn(credentials, link.split("|")[0], sameLink);
  note("sign-in", outcome || "link-changed");
  if (outcome === null) return;
  if (outcome === "billing" || outcome === "password") {
    state.block = outcome;
    if (!save()) return;
  }
  if (outcome === "restored") {
    delete state.lastNotice;
    notify("Campus sign-in restored", "The GDUT mirror is reachable over Wi-Fi.");
  } else if (outcome === "billing") {
    notify("Billing confirmation required", "Confirm on the official portal, then run GDUT-Reset.");
  } else if (outcome === "password") {
    notify("Sign-in rejected", "Check your module parameters, then run GDUT-Reset.");
  } else {
    notify("Sign-in not confirmed", "Tap to sign in manually.");
  }
}

const command = typeof $argument === "string" ? $argument : "";
if (command === "diagnostics" || command === "clear-diagnostics") {
  try {
    if (command === "diagnostics") showLog();
    else {
      const cleared = $persistentStore.write(null, LOG_KEY);
      console.log(cleared ? "GDUT diagnostics cleared." : "Unable to clear GDUT diagnostics.");
    }
  } finally { $done(); }
} else {
  main().catch(() => note("script", "unexpected-error")).finally(() => {
    try { saveLog(); } catch (_) {}
    if (command === "panel-check") $done(panelResult());
    else $done();
  });
}
