# gdut-surge

A Surge for iOS module for GDUT's University Town Wi-Fi. It checks the campus portal's sign-in status on Wi-Fi changes and every 10 minutes, and notifies only when the portal explicitly reports that you are signed out.

## Install

1. Open **Modules** in Surge and install from URL:
   `https://raw.githubusercontent.com/Lemonawa/gdut-surge/main/GDUT.remote.sgmodule`
2. Enable **GDUT Wi-Fi Monitor**, join `gdut`, and run `GDUT-Check` in Surge. Tap a notification to open the portal.

No profile edits, internet probe, or credentials are needed. Timeouts and unexpected replies stay silent. A signed-in response confirms portal status, not internet access. iOS background checks are best effort.

If you used an earlier remote version, update it in Surge. You can remove the old `GDUT-WiFi` policy if no other config uses it.

## Optional local auto-login

Use [GDUT.sgmodule](GDUT.sgmodule) and [gdut.js](gdut.js) together in an unsynced local profile directory. This legacy option requires the `GDUT-WiFi` policy and is experimental. The portal submits credentials over plain HTTP, and Surge may log the URL. Keep credentials local; never sync or share the edited script. Enable only one module.

```ini
# Legacy option only, under [Proxy]
GDUT-WiFi = direct, interface=en0, allow-other-interface=false
```

Run `node --test` for mocked tests. Live iOS behavior is not covered.
