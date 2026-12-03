# gdut-surge

A Surge for iOS module for GDUT's University Town Wi-Fi. It checks the campus portal's sign-in status on network changes and every 10 minutes. Network errors stay silent.

## Install

1. Install from URL in **Modules**:
   `https://raw.githubusercontent.com/Lemonawa/gdut-surge/main/GDUT.remote.sgmodule`
2. Enable **GDUT Wi-Fi Monitor**, join `gdut`, and run `GDUT-Check`. No profile edits are needed.

Already installed? Update the module. Remove the old `GDUT-WiFi` policy if nothing else uses it.

## Optional auto-login

In **Modules > GDUT Wi-Fi Monitor > Edit Parameters**, enter `account` and `password`, then set `auto_login` to `true`. Use Surge iOS 5.21 or later for module parameters. Leave `auto_login` set to `false` for notifications only.

Keep module parameters private. The portal sends credentials over plain HTTP, and Surge may log the request URL. Passwords containing a double quote, backslash, or the text `|GDUT|` are not supported in this form. Use the official portal in that case.

Auto-login requires a Wi-Fi-only request and never confirms billing. Resolve billing or password errors manually, then run `GDUT-Reset`.

Run `node --test` for mocked tests. Live iOS behavior is not covered.
