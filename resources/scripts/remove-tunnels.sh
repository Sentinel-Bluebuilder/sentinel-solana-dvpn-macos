#!/bin/bash
# ─── Restore network: remove what a dead or failed sentinel-dvpnd session left holding the network ─
# Run as root by "Restore network" (src/main/system/tunnels.ts), only when the daemon has no live
# session. Only ours: never `pfctl -F all`, never `pfctl -d`, never a user's own tunnels.
#   - the daemon's pf anchor `sentinel-dvpn-c0` (kill switch) flushed and its pf enable token released
#   - the wg-quick link dvpn-c0 (its wireguard-go / amneziawg-go process); cb33 uses one interface per
#     instance for every protocol
#   - hysteria2 / v2ray / xray run from our folders; openvpn run with the daemon's config
#   - DNS servers the daemon set through networksetup, put back from the daemon's own backup file
# Args: [--BinRoot <app bin dir>] [--DaemonHome] [--ServiceDown 1] --Result
set -uo pipefail
source "$(cd -P "$(dirname "$0")" && pwd -P)/_lib.sh"
parse_args "$@"
BIN_ROOT="${ARG_BinRoot:-}"; HOME_DIR="${ARG_DaemonHome:-$DAEMON_ROOT/c0}"
under "$HOME_DIR" "$DAEMON_ROOT" || die "daemon home must be under $DAEMON_ROOT"
removed=()
dns_failed=()   # M11: network services whose DNS could not be put back (their backup is kept)
ours_exe() { # path → true when it is one of our binaries
  case "$1" in
    "$LIB"/*|/Applications/Devnet\ dVPN.app/*) return 0 ;;
  esac
  [ -n "$BIN_ROOT" ] && [[ "$1" == "$BIN_ROOT"/* ]]
}

# --ServiceDown 1: the VPN service does not answer. A version of it that knows "kill-switch release" lifts the block by
# itself, but only while the service is stopped. An older version is left as it is. The service starts again at the end.
DVPND="$LIB/sentinel-dvpnd"
ks_note=''
# An unknown subcommand can print the help of its parent and end with 0: only the command's own usage line counts.
knows_release() { local h; h="$("$DVPND" kill-switch release --help 2>&1)" && grep -qE '^[[:space:]]*sentinel-dvpnd kill-switch release( |$)' <<< "$h"; }
if [ "${ARG_ServiceDown:-}" = 1 ] && [ -x "$DVPND" ] && knows_release; then
  trap 'svc_start >/dev/null 2>&1' EXIT
  svc_stop
  # macOS has no timeout(1): perl's alarm ends a release that hangs
  ks_out="$(/usr/bin/perl -e 'alarm shift; exec @ARGV' 20 "$DVPND" kill-switch release --instance c0 2>&1)" || ks_note="; kill switch release failed: $(printf '%s' "$ks_out" | tr -s '[:space:]' ' ')"
  [ -n "$ks_note" ] || grep -qx 'kill switch released' <<< "$ks_out" || ks_note='; kill switch release failed: it was not confirmed'
fi

# processes first: a live protocol process keeps its utun and routes
for pid in $(pgrep -x 'hysteria2|v2ray|xray' 2>/dev/null); do
  exe="$(ps -p "$pid" -o comm= 2>/dev/null)"
  if ours_exe "$exe"; then kill -TERM "$pid" 2>/dev/null && removed+=("$(basename "$exe"):$pid"); fi
done
for pid in $(pgrep -x openvpn 2>/dev/null); do
  if ps -p "$pid" -o args= 2>/dev/null | grep -qE '/(private/)?(Library/Application Support/sentinel-dvpn|var/db/dvpnd)/'; then
    kill -TERM "$pid" 2>/dev/null && removed+=("openvpn:$pid")
  fi
done
# wg-quick on macOS: /var/run/{wireguard,amneziawg}/<name>.name holds the utun the userspace
# process serves; removing its control socket makes that process exit and the utun go away.
for rd in /var/run/wireguard /var/run/amneziawg; do
  for n in dvpn-c0; do
    nf="$rd/$n.name"
    [ -f "$nf" ] || continue
    u="$(tr -d '[:space:]' < "$nf")"
    if [[ "$u" =~ ^utun[0-9]+$ ]]; then
      rm -f "$rd/$u.sock"
      for _ in $(seq 1 25); do ifconfig "$u" >/dev/null 2>&1 || break; sleep 0.2; done
      removed+=("link $n ($u)")
    fi
    rm -f "$nf"
  done
done
[ ${#removed[@]} -gt 0 ] && sleep 2

# kill switch: our anchor and the pf enable reference we took (pf stays on if anything else holds it)
if [ -n "$(pfctl -a sentinel-dvpn-c0 -s rules 2>/dev/null)" ]; then pfctl -a sentinel-dvpn-c0 -F all >/dev/null 2>&1 && removed+=('kill switch (pf anchor sentinel-dvpn-c0)'); fi
# upgrade cleanup: the pre-cb33 app named its kill-switch anchor 'dvpnd'; clear it too if left attached
if [ -n "$(pfctl -a dvpnd -s rules 2>/dev/null)" ]; then pfctl -a dvpnd -F all >/dev/null 2>&1 && removed+=('legacy kill switch (pf anchor dvpnd)'); fi
# AUDIT-FINAL-MACOS M5: the flush empties the anchor but leaves its attach line in the main ruleset, and a left
# attach makes the next kill-switch connect fail closed. Drop only our line (_lib.sh pf_drop_our_attach).
if pf_has_our_attach; then pf_drop_our_attach && removed+=('pf anchor attach line'); fi
for tf in "$HOME_DIR/client/firewall-pf.token" "$HOME_DIR/firewall-pf.token"; do
  [ -f "$tf" ] && [ ! -L "$tf" ] || continue
  tok="$(tr -d '[:space:]' < "$tf")"
  if [[ "$tok" =~ ^[0-9]{1,20}$ ]]; then pfctl -X "$tok" >/dev/null 2>&1; removed+=("pf token $tok"); fi
  rm -f "$tf"
done

# DNS: dvpnd's backup = {"<network service>": ["server", ...] | []}; [] means "Empty"
for bf in "$HOME_DIR/client/dns-networksetup-backup.json" "$HOME_DIR/dns-networksetup-backup.json"; do
  [ -f "$bf" ] && [ ! -L "$bf" ] || continue
  lines="$(/usr/bin/osascript -l JavaScript -e 'function run(a){var o=JSON.parse($.NSString.stringWithContentsOfFileEncodingError(a[0],4,null).js);return Object.keys(o).map(function(k){return k+"\t"+((o[k]&&o[k].length)?o[k].join(" "):"Empty")}).join("\n")}' "$bf" 2>/dev/null)" || die "could not read the DNS backup $bf"
  while IFS=$'\t' read -r svc servers; do
    [ -n "$svc" ] || continue
    # shellcheck disable=SC2086 # servers is a space-separated list of addresses or "Empty"
    # AUDIT-FINAL-MACOS M11: a failed set (service renamed/removed) is kept, and so is the backup, never deleted
    if networksetup -setdnsservers "$svc" $servers >/dev/null 2>&1; then removed+=("dns $svc"); else dns_failed+=("$svc"); fi
  done <<< "$lines"
  [ ${#dns_failed[@]} -eq 0 ] && rm -f "$bf"
  dscacheutil -flushcache 2>/dev/null; killall -HUP mDNSResponder 2>/dev/null
done

left=()
[ -n "$(pfctl -a sentinel-dvpn-c0 -s rules 2>/dev/null)" ] && left+=('pf anchor sentinel-dvpn-c0')
pf_has_our_attach && left+=('pf anchor attach line')
for rd in /var/run/wireguard /var/run/amneziawg; do
  for n in dvpn-c0; do [ -f "$rd/$n.name" ] && left+=("$n"); done
done
if [ ${#left[@]} -gt 0 ]; then die "still present: ${left[*]}$ks_note"; fi
dns_note=''
[ ${#dns_failed[@]} -gt 0 ] && dns_note="; dns not restored on: $(IFS=','; echo "${dns_failed[*]}" | sed 's/,/, /g') (backup kept)"
if [ ${#removed[@]} -gt 0 ]; then write_result ok "removed: $(IFS=','; echo "${removed[*]}" | sed 's/,/, /g')$dns_note$ks_note"; else write_result ok "none left$dns_note$ks_note"; fi
