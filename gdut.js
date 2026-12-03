// 仅在本机副本编辑。先用默认的只检测模式验证 Wi-Fi 出口和回包。
const LOCAL = { autoLogin: false, account: "", password: "" };

const PORTAL = "http://10.0.3.2:801/eportal/portal/";
const PORTAL_PAGE = "http://10.0.3.2";
const PROBE = "http://captive.apple.com/hotspot-detect.html";
const SSID = "gdut";
const AC = "172.16.254.2";
const KEY = "gdut-surge-state-v1";

function onCampus() {
  return String($network.wifi?.ssid || "").toLowerCase() === SSID &&
    $network.v4?.primaryInterface === "en0" &&
    /^(?:\d{1,3}\.){3}\d{1,3}$/.test($network.v4.primaryAddress || "");
}

function request(url) {
  return new Promise((resolve) => {
    $httpClient.get({
      url, policy: "GDUT-WiFi", timeout: 5,
      "auto-redirect": false, "auto-cookie": false,
    }, (error, response, data) => resolve(error || !response ? null : ({
      status: Number(response.status), headers: response.headers || {}, body: String(data || ""),
    })));
  });
}

function probeResult(r) {
  if (!r) return "unknown";
  const location = Object.keys(r.headers).find((k) => k.toLowerCase() === "location");
  if ([301, 302, 303, 307, 308].includes(r.status) && location &&
      /^https?:\/\/10\.0\.3\.2(?::(?:80|443|801))?(?=[/?#]|$)/i.test(String(r.headers[location]))) {
    return "captive";
  }
  if (r.status === 200 && /<title>\s*Success\s*<\/title>/i.test(r.body) &&
      /<body>\s*Success\s*<\/body>/i.test(r.body)) return "online";
  return "unknown";
}

function payload(r, callback) {
  if (!r || r.status !== 200 || r.body.length > 65536) return null;
  const raw = r.body.trim();
  const wrapped = raw.match(/^([a-z0-9]+)\(\s*([\s\S]*)\s*\)\s*;?$/i);
  if (wrapped && wrapped[1] !== callback) return null;
  try {
    const value = JSON.parse(wrapped ? wrapped[2] : raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch (_) { return null; }
}

function query(fields) {
  return Object.keys(fields).map((key) => key + "=" + encodeURIComponent(fields[key])).join("&");
}

function loadState() {
  try { return JSON.parse($persistentStore.read(KEY) || "{}") || {}; }
  catch (_) { return {}; }
}

function save(s) { return $persistentStore.write(JSON.stringify(s), KEY); }

function report(s, code, title, message) {
  const now = Date.now();
  if (s.lastNotice !== code || now - (s.noticeAt || 0) >= 30 * 60 * 1000) {
    s.lastNotice = code;
    s.noticeAt = now;
    $notification.post("GDUT Wi-Fi", title, message, { url: PORTAL_PAGE });
  }
}

async function main(manual) {
  if (!onCampus()) return;
  const ip = $network.v4.primaryAddress;
  const sameLink = () => onCampus() && $network.v4.primaryAddress === ip;
  const s = loadState();
  const now = Date.now();
  if (manual === "reset") {
    delete s.block; delete s.nextAuthAt; delete s.failures; delete s.lastNotice;
  }
  if (!manual && now - (s.lastCheck || 0) < 45000) return;
  s.lastCheck = now;
  if (!save(s)) return; // 无法维持重试边界时一律不发送凭据
  const result = probeResult(await request(PROBE));
  if (!sameLink()) return;
  if (result === "online") {
    s.failures = 0;
    if (!s.block) { delete s.lastNotice; delete s.noticeAt; }
    save(s);
    return;
  }
  if (result !== "captive") {
    s.failures = (s.failures || 0) + 1;
    if (manual || s.failures >= 2) report(s, "unknown", "校园网无响应", "未确认是退登，没有发送账号密码。");
    save(s);
    return;
  }
  s.failures = 0;
  if (!LOCAL.autoLogin || !LOCAL.account || !LOCAL.password) {
    report(s, "captive", "校园网需要认证", "点通知打开学校登录页。");
    save(s);
    return;
  }
  if (s.block || now < (s.nextAuthAt || 0)) return;
  s.nextAuthAt = now + 10 * 60 * 1000;
  if (!save(s)) return;

  const billing = payload(await request(PORTAL + "custom/operator?" + query({
    callback: "dr1003", account: LOCAL.account, r: 0, jsVersion: "4.1.3", lang: "en",
  })), "dr1003");
  if (!sameLink()) return;
  if (String(billing?.code) !== "1" || billing.result !== "ok") {
    if (String(billing?.code) === "1" && billing.result === "fail") {
      s.block = "billing";
      report(s, "billing", "需要本人确认计费", "去学校认证页确认，再手动运行 GDUT-Reset。");
    } else {
      report(s, "portal", "认证服务没有正常回应", "未提交密码。");
    }
    save(s);
    return;
  }
  const ack = payload(await request(PORTAL + "login?" + query({
    callback: "dr1004", login_method: 1, user_account: LOCAL.account,
    user_password: LOCAL.password, wlan_user_ip: ip, wlan_user_ipv6: "",
    wlan_ac_ip: AC, wlan_ac_name: "", jsVersion: "4.1.3", terminal_type: 2, lang: "zh-cn", v: 2041,
  })), "dr1004");
  if (!sameLink()) return;
  if (String(ack?.result) === "0" && String(ack.ret_code) === "1") {
    s.block = "password";
    report(s, "password", "校园网登录被拒绝", "检查本机配置，修好后手动运行 GDUT-Reset。");
  } else if (String(ack?.result) === "1" ||
      (String(ack?.result) === "0" && String(ack.ret_code) === "2")) {
    const verified = probeResult(await request(PROBE));
    if (!sameLink()) return;
    if (verified === "online") report(s, "restored", "校园网已恢复", "已通过 Wi-Fi 出口复测。");
    else report(s, "verify", "认证有回应，出口仍未验证", "可能是校园网出口或本机路由故障。");
  } else {
    report(s, "login", "没有完成校园网认证", "暂缓重试，点通知可手动登录。");
  }
  save(s);
}

const manual = typeof $argument === "undefined" ? "" : $argument;
main(manual).catch(() => {
  // 不输出异常内容：底层异常可能含 URL 或凭据。
}).finally(() => $done());
