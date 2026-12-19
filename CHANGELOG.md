# Changelog — Devnet dVPN for macOS

Entries for builds not yet released. The history of shipped builds is in the public repository's
`CHANGELOG.md` (Sentinel-Bluebuilder/sentinel-solana-dvpn-macos); at the next release this
section moves there under its version.

## 0.3.2 (2026-12-19)

- With a new data folder and another wallet, `device switch` now switches from the wallet the installed service runs for. Before, `device switch` and `device setup` each sent you to the other.
- `agent status` says when open deposits could not be read. Before, they were left out, as if there were none.
- The `sentinel-dvpnd` daemon is the same build as in v0.3.1.
- `agent status` no longer says `connected: true` while the VPN reconnects with the kill switch off. It says `reconnecting` and `trafficDirect`, because traffic then leaves from your own address.
- `nodes list --online` lists only servers that are listed now and answered a recent check. Before, servers gone for weeks were still shown.
