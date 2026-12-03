// This remote module only reads the portal's status. It never submits credentials.
const PORTAL = "http://10.0.3.2";
const CALLBACK = "dr1002";
const STATUS = PORTAL + "/drcom/chkstatus?callback=" + CALLBACK;
const KEY = "gdut-surge-monitor-v1";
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

function checkStatus() {
  return new Promise((resolve) => {
    $httpClient.get({
      url: STATUS, policy: "DIRECT", timeout: 5,
      "auto-redirect": false, "auto-cookie": false,
      headers: { "Cache-Control": "no-cache, no-store", Pragma: "no-cache" },
    }, (error, response, body) => {
      if (error || Number(response?.status) !== 200 ||
          typeof body !== "string" || body.length > 8192) return resolve(null);
      const raw = body.trim();
      const jsonp = /^dr1002\(\s*([\s\S]+?)\s*\)\s*;?$/.exec(raw);
      try {
        const status = JSON.parse(jsonp ? jsonp[1] : raw);
        if (!status || Array.isArray(status) ||
            !Object.prototype.hasOwnProperty.call(status, "result")) return resolve(null);
        if (status.result === 1 || status.result === "1") return resolve(true);
        if (status.result === 0 || status.result === "0") return resolve(false);
      } catch (_) {}
      resolve(null);
    });
  });
}

async function main() {
  const link = campusLink();
  if (!link) return;
  let state;
  try { state = JSON.parse($persistentStore.read(KEY) || "{}"); } catch (_) {}
  if (!state || typeof state !== "object" || Array.isArray(state)) state = {};
  const now = Date.now();
  const save = () => $persistentStore.write(JSON.stringify(state), KEY);
  const elapsed = (then, span) => Number.isFinite(then) && now >= then && now - then < span;

  if ((typeof $argument === "undefined" || $argument !== "check") &&
      elapsed(state.lastCheck, MIN_CHECK)) return;
  state.lastCheck = now;
  if (!save()) return;

  const status = await checkStatus();
  if (campusLink() !== link || status === null) return;
  if (status) {
    if (state.lastNotice !== undefined) {
      delete state.lastNotice;
      save();
    }
    return;
  }
  if (elapsed(state.lastNotice, MIN_NOTICE)) return;
  state.lastNotice = now;
  if (!save()) return;
  $notification.post("GDUT Wi-Fi", "Sign-in required", "Tap to open the campus portal.", { url: PORTAL });
}

main().catch(() => {}).finally(() => $done());
