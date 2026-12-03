# gdut-surge

A Surge for iOS module for GDUT's University Town Wi-Fi. It checks the GDUT mirror on network changes and every 10 minutes. A reachable HTTPS mirror suppresses login alerts. By default, only an explicit HTTP redirect to the GDUT portal, followed by a reachable login page, can trigger an alert. Timeouts and ambiguous replies stay silent by default. No external connectivity-check host is used.

## Install

1. Install from URL in **Modules**:
   `https://raw.githubusercontent.com/Lemonawa/gdut-surge/main/GDUT.remote.sgmodule`
2. Enable **GDUT Wi-Fi Monitor**, join `gdut`, and run `GDUT-Check`. No profile edits are needed.

Already installed? Update the module. Remove the old `GDUT-WiFi` policy if nothing else uses it.

## Optional auto-login

In **Modules > GDUT Wi-Fi Monitor > Edit Parameters**, enter `account` and `password`, then set `auto_login` to `true`. Use Surge iOS 5.21 or later for module parameters. Leave `auto_login` set to `false` for notifications only.

Keep module parameters private. The portal sends credentials over plain HTTP, and Surge may log the request URL. Passwords containing a double quote, backslash, or the text `|GDUT|` are not supported in this form. Use the official portal in that case.

Set `retry_on_timeout` to `true` if you also want auto-login when both the HTTPS and HTTP mirror checks time out. A mirror outage or weak signal can then trigger an attempt. This option requires `auto_login=true` and valid credentials; DNS failures, blocked requests, and non-timeout HTTP errors do not qualify.

Auto-login requires a Wi-Fi-only request and never confirms billing. A successful retry is reported only after the mirror responds. Resolve billing or password errors manually, then run `GDUT-Reset`.

## Diagnostics

On Surge iOS, open the policy selection view and tap refresh on **GDUT Diagnostics**. It shows the last two observations and runs a read-only check, even if auto-login is enabled. If a Surge subscription does not include Information Panels, use the script logs instead.

The monitor records checks in Surge's script log and keeps up to 512 recent entries for 72 hours on the device. Run `GDUT-Diagnostics` to print the latest 48 entries in UTC, or `GDUT-Clear-Log` to clear the local history. Neither command makes a network request. On a failed or ambiguous mirror check, and on manual `GDUT-Check`, it also checks the teaching service, campus speed-test landing page (no speed test), and portal as read-only references. The reference probes do not trigger login. The module logs only stage labels, HTTP status codes, and redirect categories, never credentials, addresses, request URLs, or response bodies. These logs are not uploaded automatically.

Run `node --test` for mocked tests. Live iOS behavior, including whether the mirror HTTP request is redirected when signed out, is not covered.
