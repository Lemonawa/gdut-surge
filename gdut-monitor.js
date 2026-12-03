// Notification-only by default; optional login requires explicit local opt-in.
const PORTAL = "http://10.0.3.2";
const MIRROR = "https://mirrors.gdut.edu.cn/";
const MIRROR_HTTP = "http://mirrors.gdut.edu.cn/";
const KEY = "gdut-surge-monitor-v1";
const AUTH = PORTAL + ":801/eportal/portal/";
const WI_FI = "direct, interface=en0, allow-other-interface=false";
const LOGIN_DELAY = 10 * 60_000;
const SEP = "|GDUT|";
const MIN_CHECK = 45_000;
const MIN_NOTICE = 30 * 60_000;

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
  if (raw === "check" || raw === "reset") return { manual: raw, credentials: null, retryOnTimeout: false };
  const fields = raw.split(SEP);
  if (fields.length !== 4 && fields.length !== 5) return { manual: "", credentials: null, retryOnTimeout: false };
  const [manual, enable, account, password, timeoutMode] = fields;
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

function captiveRedirect(r) {
  if (!r || ![301, 302, 303, 307, 308].includes(r.status)) return false;
  const key = Object.keys(r.headers).find((name) => name.toLowerCase() === "location");
  const location = key && String(r.headers[key]).trim();
  return !!location && /^https?:\/\/10\.0\.3\.2(?::(?:80|443|801))?(?:\/(?:a79\.htm|eportal(?:\/[^?#\s\\]*)?)?)?(?:[?#][^\s\\]*)?$/i.test(location);
}

// The portal status API and a standalone login form are not evidence of a captive session.
async function campusState(sameLink) {
  const https = await request(MIRROR);
  if (!sameLink()) return "unknown";
  if (mirrorReachable(https)) return "reachable";

  const http = await request(MIRROR_HTTP);
  if (!sameLink()) return "unknown";
  if (https?.timedOut && http?.timedOut) return "double-timeout";
  if (!captiveRedirect(http)) return "unknown";

  // Only contact our fixed portal, never follow a redirect supplied by the network.
  const page = await request(PORTAL);
  if (!sameLink() || page?.status !== 200 ||
      !/(?:<form\b|dr\.com|eportal|a[0-9]+\.js|认证|登[录陆])/i.test(page.body)) return "unknown";

  // If the mirror comes back in the meantime, do not authenticate.
  const second = await request(MIRROR);
  if (!sameLink()) return "unknown";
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
  return sameLink() ? (mirrorReachable(restored) ? "restored" : "manual") : null;
}

async function main() {
  const link = campusLink();
  if (!link) return;
  const sameLink = () => campusLink() === link;
  const { manual, credentials, retryOnTimeout } = settings();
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
  if (!manual && elapsed(state.lastCheck, MIN_CHECK)) return;
  state.lastCheck = now;
  if (!save()) return;

  const status = await campusState(sameLink);
  if (!sameLink() || status === "unknown" ||
      (status === "double-timeout" && (!retryOnTimeout || !credentials))) return;
  if (status === "reachable") {
    if (state.lastNotice !== undefined) {
      delete state.lastNotice;
      save();
    }
    return;
  }
  const notify = (title, message) => {
    if (elapsed(state.lastNotice, MIN_NOTICE)) return;
    state.lastNotice = now;
    if (save()) $notification.post("GDUT Wi-Fi", title, message, { url: PORTAL });
  };
  if (!credentials) {
    notify("Sign-in required", "Tap to open the campus portal.");
    return;
  }
  if (state.block || elapsed(state.lastAttempt, LOGIN_DELAY)) return;
  state.lastAttempt = now;
  if (!save()) return;
  const outcome = await signIn(credentials, link.split("|")[0], sameLink);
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

main().catch(() => {}).finally(() => $done());
