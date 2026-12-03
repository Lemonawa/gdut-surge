# gdut-surge

A Surge for iOS module for GDUT's University Town `gdut` Wi-Fi. It checks on network changes and every 10 minutes. It notifies only when login is required and the campus portal is reachable.

## Install

1. Add this direct policy to the active profile's `[Proxy]` section. Keep cellular fallback disabled.

   ```ini
   GDUT-WiFi = direct, interface=en0, allow-other-interface=false
   ```

2. In Surge, open **Modules** and install from URL:
   `https://raw.githubusercontent.com/Lemonawa/gdut-surge/main/GDUT.remote.sgmodule`
3. Enable the module, join `gdut`, and run `GDUT-Check` in Surge. Tap a login notification to open the campus portal. Disable the module to stop checks. Enable only one copy.

The remote module needs no local script file and does not take credentials. iOS background checks are best effort.

## Optional local auto-login

Put [GDUT.sgmodule](GDUT.sgmodule) and [gdut.js](gdut.js) in the same unsynced Surge profile directory. Leave notification-only mode on unless you accept that the campus portal sends credentials over plain HTTP and Surge may log the URL. For experimental auto-login, edit the `LOCAL` block in your local script only. Never sync or share that copy. Resolve billing or password errors manually, then run `GDUT-Reset`.

Run `node --test` for mocked tests. Live campus Wi-Fi and iOS background timing are not covered.
