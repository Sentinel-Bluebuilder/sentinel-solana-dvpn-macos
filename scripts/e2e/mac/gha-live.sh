#!/bin/bash
# ─── gha-live.sh: rc.8 live rows on a GitHub Actions macOS runner (the agent tools macOS test-score row) ───
# Owner of this file: the testing team. Runs ON the runner after the .dmg is installed (job `live`).
# Each row is ONE function `row_<name>`; it calls `record` once. Others (the testing team: clock, launchd,
# keychain, GUI smoke) add rows by defining `row_<name>` functions and listing them in ROWS, or in
# EXTRA_ROWS (env) / a sourced file EXTRA_ROWS_FILE — no edit of the existing rows needed.
# Output: evidence/<row>.out (raw CLI output), evidence/rows.jsonl (one JSON line per row),
# evidence/RESULT.md (PASS / DIFFERS table). The script never prints the key; DVPN_KEYFILE is a path.
# Always ends with `agent down --yes` + `daemon restore-network` (trap EXIT), key mode back to 600.
# Apple's /bin/bash 3.2 compatible: no associative arrays, no ${x,,}.
set -u

# ─── Setup ───
export PATH="/Applications/Devnet dVPN.app/Contents/Resources/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
CLI=${CLI:-devnet-dvpn}
: "${DVPN_KEYFILE:?DVPN_KEYFILE must name the 0600 key file written from the DVPN_TEST_KEY secret}"
export DVPN_KEYFILE
export DVPN_DATA_DIR=${DVPN_DATA_DIR:-$HOME/ddv-data}
EXPECT_VERSION=${EXPECT_VERSION:-0.3.0-rc.8}
SEND_TO=${SEND_TO:-9enW4xCJrmytnEC6VsJYPbcT2ng3QTUwUkAHSrKR9Xrj}   # #28 devnet wallet (previews only, nothing sent)
SYSTEM_PROGRAM=11111111111111111111111111111111
EV=${EVIDENCE_DIR:-evidence}
mkdir -p "$EV" "$DVPN_DATA_DIR"
STATE="$EV/.state"   # key=value shared between rows (home ip, max price, …)
# CLEANUP_ONLY=1 (the workflow's if: always() step, also after a cancel) keeps the rows + state of the run it cleans.
if [ "${CLEANUP_ONLY:-0}" != 1 ]; then : >"$EV/rows.jsonl"; : >"$STATE"; else touch "$EV/rows.jsonl" "$STATE"; fi
# Keys of throwaway wallets the rows funded (wallet_switch B) wait here until their balance is back with the owner
# (lead rc.9: a cancelled run strands 0). Deleted only once empty; a key that could not be emptied stays for ctl.
LEFTOVER=${LEFTOVER_DIR:-${RUNNER_TEMP:-$HOME}/ddv-leftover}
(umask 077; mkdir -p "$LEFTOVER")
HOME_IP=''

# ─── Helpers ───
put() { echo "$1=$2" >>"$STATE"; }
get() { grep "^$1=" "$STATE" | tail -1 | cut -d= -f2-; }

# run <row> <cli args…>: run the CLI with --json, keep stdout+stderr in $EV/<row>.out, set RC and OUT
run() {
  local row=$1; shift
  OUT=$("$CLI" "$@" --json 2>"$EV/$row.err"); RC=$?
  { echo "\$ $CLI $* --json   (exit $RC)"; echo "$OUT"; echo '--- stderr ---'; cat "$EV/$row.err"; } >"$EV/$row.out"
  rm -f "$EV/$row.err"
}

# record <row> <PASS|DIFFERS> <detail>: one JSON line in rows.jsonl
record() {
  local row=$1 verdict=$2 detail=$3
  jq -cn --arg row "$row" --arg verdict "$verdict" --arg detail "$detail" --argjson rc "${RC:-0}" \
    --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '{row:$row,verdict:$verdict,rc:$rc,detail:$detail,at:$at}' >>"$EV/rows.jsonl"
  echo "[$verdict] $row — $detail"
}

# expect <row> <cond-rc> <regex> <pass detail> <differs detail>: PASS when RC matches and OUT matches regex
expect() {
  local row=$1 want=$2 re=$3 okmsg=$4 badmsg=$5
  if { [ "$want" = any ] || [ "$RC" = "$want" ]; } && echo "$OUT" | grep -Eqi -- "$re"; then record "$row" PASS "$okmsg"
  else record "$row" DIFFERS "$badmsg (exit $RC): $(echo "$OUT" | head -c 300)"; fi
}

TX_GAP=${TX_GAP:-7}   # devnet rule: 7 s between transactions
gap() { sleep "$TX_GAP"; }

ipv4() { grep -Eo '([0-9]{1,3}\.){3}[0-9]{1,3}' | head -1; }

# ─── Rows: core flow ───
row_version() {
  run version version
  expect version 0 "$EXPECT_VERSION" "version $EXPECT_VERSION" "version is not $EXPECT_VERSION"
  echo "$OUT" | grep -qi devnet || record version_network DIFFERS "no devnet network/ids in version output"
}

row_home_ip() {
  HOME_IP=$(curl -s --max-time 20 https://api.ipify.org); RC=$?
  echo "$HOME_IP" >"$EV/home_ip.out"; put home_ip "$HOME_IP"
  if echo "$HOME_IP" | ipv4 >/dev/null && [ -n "$HOME_IP" ]; then record home_ip PASS "home IP $HOME_IP"
  else record home_ip DIFFERS "no home IP from api.ipify.org"; fi
}

row_init() { run init daemon init --yes; expect init 0 . "device key created" "daemon init failed"; }

row_setup() {
  run setup device setup --yes
  expect setup 0 . "device set up (grant + fee SOL)" "device setup failed"
}

# rc.8: the plain setup above defaults the allowance to 150 tDVPN and refuses a 60 tDVPN wallet (W91,
# fixed in rc.9: that row must flip to PASS there). This explicit allowance lets install + doctor run.
row_setup_allowance() {
  gap
  run setup_allowance device setup --allowance "${SETUP_ALLOWANCE:-50}" --yes
  expect setup_allowance 0 . "device set up with --allowance ${SETUP_ALLOWANCE:-50}" "device setup --allowance ${SETUP_ALLOWANCE:-50} failed"
}

row_install() {
  run install daemon install --yes
  expect install 0 . "service installed/updated and started" "daemon install failed"
}

row_doctor() {
  run doctor daemon doctor
  if [ "$RC" = 0 ] && ! echo "$OUT" | grep -Eq '"(status|level|result)" *: *"fail"'; then record doctor PASS "no failing check"
  else record doctor DIFFERS "doctor reports a failure (exit $RC): $(echo "$OUT" | head -c 300)"; fi
}

row_up() {
  # The price comes from the preview: its refusal or next line names --max-price when the default cap is hit;
  # otherwise the cheapest online per-GB price from nodes list (rounded up to 6 decimals).
  run up_preview agent up
  local mp
  mp=$(echo "$OUT" | grep -Eo -- '--max-price [0-9.]+' | head -1 | awk '{print $2}')
  if [ -z "$mp" ]; then
    run nodes_list nodes list --online --sort price --limit 5
    mp=$(echo "$OUT" | jq -r '[.. | objects | .pricePerGbText? // .pricePerGbTdvpn? // empty] | .[0] // empty' 2>/dev/null | grep -Eo '[0-9.]+' | head -1)
  fi
  put max_price "${mp:-}"
  gap
  if [ -n "$mp" ]; then run up agent up --max-price "$mp" --yes; else run up agent up --yes; fi
  if [ "$RC" = 0 ]; then record up PASS "connected${mp:+ at --max-price $mp}"
  else record up DIFFERS "tunnel did not start (named finding, no retry) (exit $RC): $(echo "$OUT" | head -c 400)"; fi
  put up_rc "$RC"
}

row_exit_ip() {
  [ "$(get up_rc)" = 0 ] || { RC=1; record exit_ip DIFFERS "skipped: agent up failed"; return; }
  run exit_ip quality ip
  local ip; ip=$(echo "$OUT" | ipv4)
  HOME_IP=${HOME_IP:-$(get home_ip)}
  if [ -n "$ip" ] && [ "$ip" != "$HOME_IP" ]; then record exit_ip PASS "exit IP $ip ≠ home $HOME_IP"
  else record exit_ip DIFFERS "exit IP '$ip' vs home '$HOME_IP'"; fi
}

row_status() {
  [ "$(get up_rc)" = 0 ] || { RC=1; record status DIFFERS "skipped: agent up failed"; return; }
  run status agent status
  expect status 0 '"session"' "agent status shows the session" "agent status has no session"
}

row_down() {
  [ "$(get up_rc)" = 0 ] || { RC=1; record down DIFFERS "skipped: agent up failed"; return; }
  gap
  run down agent down --yes
  expect down 0 . "disconnected, deposits closing" "agent down failed"
  date -u +%Y-%m-%dT%H:%M:%SZ >"$EV/down_at.out"
  run status_after agent status
  local nx; nx=$(echo "$OUT" | jq -r '.next // empty' 2>/dev/null)
  if echo "$nx" | grep -qi settle; then record status_next PASS "next = $nx"
  else record status_next DIFFERS "next is not the settle line: '$nx'"; fi
}

# ─── Rows: edges (no money moves) ───
row_usage_exit3() {
  run usage_exit3 agent up --bogus
  expect usage_exit3 3 . "unknown flag → usage, exit 3" "unknown flag did not exit 3"
}

row_send_above_balance() {
  run send_above_balance wallet send --to "$SEND_TO" --tdvpn 999999
  if [ "$RC" != 0 ] && ! echo "$OUT" | grep -qi '"signature"'; then record send_above_balance PASS "refused, nothing sent"
  else record send_above_balance DIFFERS "not refused (exit $RC): $(echo "$OUT" | head -c 300)"; fi
}

row_send_system_program() {
  run send_system_program wallet send --to "$SYSTEM_PROGRAM" --tdvpn 1
  expect send_system_program any 'system program' "refused: the Solana system program" "system-program send not refused"
}

row_send_sol_no_fees() {
  run wallet_show wallet show
  # wallet show --json gives the owner balance as ownerLamports. send = balance − MARGIN lamports (default 10000):
  # send + its 5000-lamport fee fits, but leaves almost no SOL for later fees → the low-SOL refusal under test. (rc.8 run
  # 44813895933: balance − 1000 hit insufficient-funds first, because send + fee exceeded the balance.)
  local lamports send
  lamports=$(echo "$OUT" | jq -r '.ownerLamports // empty' 2>/dev/null | grep -Eo '^[0-9]+$' | head -1)
  if [ -z "$lamports" ] || [ "$lamports" -le "${SOL_NO_FEE_MARGIN:-10000}" ]; then
    RC=1; record send_sol_no_fees DIFFERS "no ownerLamports above the margin in wallet show: $(echo "$OUT" | head -c 200)"; return
  fi
  send=$(awk -v l="$lamports" -v m="${SOL_NO_FEE_MARGIN:-10000}" 'BEGIN{printf "%.9f", (l-m)/1e9}')
  run send_sol_no_fees wallet send --to "$SEND_TO" --sol "$send"
  expect send_sol_no_fees any 'fees|low-sol-after|allow-empty' "refused: leaves no fee SOL ($send of $lamports lamports)" "SOL send leaving no fees not refused ($send of $lamports lamports)"
}

row_device_plan_above_wallet() {
  run device_plan_above_wallet device plan --allowance 999999
  expect device_plan_above_wallet any 'above|more than|exceed|balance|holds' "plan names the limit above the wallet" "plan does not flag a limit above the wallet"
}

row_keyfile_mode() {
  chmod 644 "$DVPN_KEYFILE"
  run keyfile_mode agent up
  chmod 600 "$DVPN_KEYFILE"
  expect keyfile_mode any 'keyfile-mode|keyfileMode|can be read by other users' "644 key refused (keyfileMode), back to 600" "644 key not refused"
}

# ─── Cleanup: always ───
# A fresh runner makes a NEW device and funds it (~0.044 SOL); its key dies with the runner. So after down +
# restore-network: revoke the device's permission (owner signs), then sweep the device SOL back to the OWNER on the
# runner itself (all but the 5000-lamport fee), signing with soltx.py + OpenSSL 3 like the hub's direct/lib.sh
# sol_send. The device key is read with sudo into a 0600 temp file and rm -P'd; it is never printed or uploaded.
# The deposits stay closing: the owner settles them later from any machine with `settle run --device <D> --yes`
# (settlement.ts runSettlement signs with the OWNER key, no device key needed).
HERE=$(cd "$(dirname "$0")" && pwd)
SOL_RPC=${SOL_RPC:-https://api.devnet.solana.com}
SWEEP_FEE=${SWEEP_FEE:-5000}   # one signature, no compute budget: the exact fee of sol_send_with_key
DEVICE_KEY_DIR=${DEVICE_KEY_DIR:-/Library/Application Support/sentinel-dvpn/c0/keys}
sol_rpc() { curl -s -m 20 "$SOL_RPC" -H 'content-type: application/json' -d "$1"; }
openssl3() {
  local c
  for c in "$(brew --prefix openssl@3 2>/dev/null)/bin/openssl" /opt/homebrew/opt/openssl@3/bin/openssl /usr/local/opt/openssl@3/bin/openssl openssl; do
    [ -x "$c" ] || command -v "$c" >/dev/null 2>&1 || continue
    "$c" version 2>/dev/null | grep -q '^OpenSSL 3' && { echo "$c"; return 0; }
  done
  return 1
}

cleanup_revoke() {
  RC=0
  local dev; dev=$(get device)
  [ -n "$dev" ] || { RC=1; record cleanup_revoke DIFFERS "no device address was recorded; nothing revoked"; return; }
  OUT=$("$CLI" device revoke --yes --json 2>"$EV/cleanup_revoke.err"); RC=$?
  { echo "\$ $CLI device revoke --yes --json   (exit $RC)"; echo "$OUT"; cat "$EV/cleanup_revoke.err"; } >"$EV/cleanup_revoke.out"; rm -f "$EV/cleanup_revoke.err"
  local sig; sig=$(echo "$OUT" | jq -r '.signature // .signatures[0]? // empty' 2>/dev/null)
  if [ "$RC" = 0 ]; then record cleanup_revoke PASS "device $dev permission removed${sig:+, sig $sig}"
  else record cleanup_revoke DIFFERS "device revoke failed: $(echo "$OUT" | head -c 300)"; fi
}

# ─── sol_send_with_key <key file> <from> <to> <lamports> <work dir>: one System transfer, signed with openssl ───
# Exactly one signature and no compute-budget instructions, so the fee is exactly SWEEP_FEE and "balance - fee"
# empties the account to 0 (the CLI adds a priority fee: R10-9). Deletes the key copy in <work> and <work> itself.
# Sets SEND_SIG on success, SEND_ERR on failure (0 / 1).
sol_send_with_key() {
  local key=$1 from=$2 to=$3 amount=$4 work=$5 bh pem pub chk tx res sig st i ossl
  SEND_SIG=''; SEND_ERR=''
  ossl=$(openssl3) || { rm -P "$key" 2>/dev/null; rm -rf "$work"; SEND_ERR="no OpenSSL 3 (LibreSSL cannot sign ed25519 raw)"; return 1; }
  bh=$(sol_rpc '{"jsonrpc":"2.0","id":1,"method":"getLatestBlockhash","params":[{"commitment":"confirmed"}]}' | jq -r '.result.value.blockhash // empty')
  pem="$work/signer.pem"
  if [ -z "$bh" ] || ! (umask 077; python3 -I "$HERE/soltx.py" "$key" "$from" "$bh" "$work" "$pem" sol "$to" "$amount" >/dev/null 2>"$work/build.err"); then
    rm -P "$key" "$pem" 2>/dev/null; rm -rf "$work"; SEND_ERR="could not build the transfer (blockhash '${bh:-none}')"; return 1
  fi
  rm -P "$key" 2>/dev/null || rm -f "$key"
  # W30: decode the built message and compare it with the intended transfer before signing
  if ! chk=$(python3 -I "$HERE/soltx.py" check "$work/msg.bin" "$from" sol "$to" "$amount" 2>&1); then
    rm -P "$pem" 2>/dev/null; rm -rf "$work"; SEND_ERR="built transfer differs from the intent: $chk; nothing signed"; return 1
  fi
  pub=$("$ossl" pkey -in "$pem" -pubout -outform DER | tail -c 32 | od -An -tx1 | tr -d ' 
')
  if [ "$pub" != "$(cat "$work/pub.hex")" ]; then
    rm -P "$pem" 2>/dev/null; rm -rf "$work"; SEND_ERR="openssl derived another public key; not signing"; return 1
  fi
  "$ossl" pkeyutl -sign -inkey "$pem" -rawin -in "$work/msg.bin" -out "$work/sig.bin"
  rm -P "$pem" 2>/dev/null || rm -f "$pem"
  tx=$( (printf ''; cat "$work/sig.bin" "$work/msg.bin") | base64 | tr -d '
')
  rm -rf "$work"
  res=$(sol_rpc "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"sendTransaction\",\"params\":[\"$tx\",{\"encoding\":\"base64\",\"preflightCommitment\":\"confirmed\"}]}")
  sig=$(echo "$res" | jq -r '.result // empty')
  [ -n "$sig" ] || { SEND_ERR="sendTransaction refused: $(echo "$res" | jq -c '.error // .' | cut -c1-300)"; return 1; }
  st=""; i=0
  while [ $i -lt 30 ]; do
    st=$(sol_rpc "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"getSignatureStatuses\",\"params\":[[\"$sig\"]]}" | jq -r '.result.value[0].confirmationStatus // empty')
    case $st in confirmed|finalized) break ;; esac
    sleep "${CONFIRM_POLL_S:-2}"; i=$((i+1))
  done
  case $st in confirmed|finalized) SEND_SIG=$sig; return 0 ;; esac
  SEND_ERR="sent but not confirmed in 60 s, sig $sig"; return 1
}
cleanup_sweep() {
  RC=0
  local dev owner work key bh lamports amount pem pub chk tx res sig st i ossl f kp
  dev=$(get device); owner=$(get owner)
  { [ -n "$dev" ] && [ -n "$owner" ]; } || { RC=1; record cleanup_sweep DIFFERS "device/owner address unknown; nothing swept"; return; }
  ossl=$(openssl3) || { RC=1; record cleanup_sweep DIFFERS "no OpenSSL 3 on the runner (LibreSSL cannot sign ed25519 raw); device $dev SOL left"; return; }
  lamports=$(sol_rpc "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"getBalance\",\"params\":[\"$dev\",{\"commitment\":\"confirmed\"}]}" | jq -r '.result.value // empty')
  [ -n "$lamports" ] || { RC=1; record cleanup_sweep DIFFERS "could not read device $dev balance"; return; }
  [ "$lamports" -gt "$SWEEP_FEE" ] || { record cleanup_sweep PASS "device $dev holds $lamports lamports: nothing to sweep"; return; }
  amount=$((lamports - SWEEP_FEE))
  work=$(umask 077; mktemp -d "${TMPDIR:-/tmp}/sweep.XXXXXX")
  key="$work/device.json"
  # find the device key file whose address is the device (never print a key)
  # the key folder is root-only: list it with sudo (a glob as the runner user would see nothing)
  while IFS= read -r -d '' f; do
    (umask 077; sudo cat "$f" >"$key") && chmod 600 "$key"
    kp=$(python3 -I "$HERE/soltx.py" pubkey "$key" 2>/dev/null || true)
    [ "$kp" = "$dev" ] && break
    rm -P "$key" 2>/dev/null || rm -f "$key"
  done < <(sudo find "$DEVICE_KEY_DIR" -maxdepth 2 -type f -name '*.json' -print0 2>/dev/null)
  if [ ! -f "$key" ]; then rm -rf "$work"; RC=1; record cleanup_sweep DIFFERS "no key under $DEVICE_KEY_DIR is device $dev; $lamports lamports left"; return; fi
  if sol_send_with_key "$key" "$dev" "$owner" "$amount" "$work"; then
    record cleanup_sweep PASS "swept $amount lamports device $dev → owner $owner, sig $SEND_SIG"
  else RC=1; record cleanup_sweep DIFFERS "$SEND_ERR"; fi
}

# sweep_leftovers: every throwaway wallet key in $LEFTOVER sends all its tDVPN, then all its SOL (--allow-empty, less
# the fee) to the owner; the key is deleted only when its balance reads <= LEFTOVER_DUST lamports. Runs 44843609674 and
# 44846196847 stranded 0.039995 + 0.0717962 SOL: the row's SOL return lacked --allow-empty and the key was deleted anyway.
LEFTOVER_DUST=${LEFTOVER_DUST:-10000}
LEFTOVER_TRIES=${LEFTOVER_TRIES:-3}
LEFTOVER_ESCROW_PUB=${LEFTOVER_ESCROW_PUB:-$HERE/leftover-escrow-pub.txt}
sweep_leftovers() {
  local k addr owner d tdv lam w left t n=0 kept=0 esc=0
  owner=$(get owner); [ -n "$owner" ] || owner=$("$CLI" wallet show --json 2>/dev/null | jq -r '.owner // .address // empty' 2>/dev/null)
  for k in "$LEFTOVER"/*.json; do
    [ -f "$k" ] || continue
    n=$((n + 1)); addr=$(basename "$k" .json); addr=${addr#b-}
    [ -n "$owner" ] || { kept=$((kept + 1)); echo "leftover $addr: owner unknown, key kept" >>"$EV/leftover.out"; continue; }
    d=$(mktemp -d "${RUNNER_TEMP:-/tmp}/lo.XXXXXX")
    tdv=$(DVPN_KEYFILE="$k" DVPN_DATA_DIR="$d" "$CLI" agent status --json 2>/dev/null | jq -r '.tdvpn // "0"')
    if [ -n "$tdv" ] && [ "$tdv" != 0 ]; then
      DVPN_KEYFILE="$k" DVPN_DATA_DIR="$d" "$CLI" wallet send --to "$owner" --tdvpn "$tdv" --yes --json >>"$EV/leftover.out" 2>&1 || echo "leftover $addr: tDVPN send exit $?" >>"$EV/leftover.out"
      sleep "$TX_GAP"
    fi
    # M33-15: up to LEFTOVER_TRIES attempts (a fresh balance and blockhash each, backoff TX_GAP * try), so a
    # transient RPC error or an unconfirmed send does not strand the wallet.
    t=1
    while [ "$t" -le "$LEFTOVER_TRIES" ]; do
      lam=$(sol_rpc "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"getBalance\",\"params\":[\"$addr\",{\"commitment\":\"confirmed\"}]}" | jq -r '.result.value // empty')
      [ -n "$lam" ] && [ "$lam" -le "$LEFTOVER_DUST" ] && break
      if [ -n "$lam" ]; then
        # R10-9: our own one-signature transfer of balance - fee, so the account ends at exactly 0 (dust under rent
        # is refused by the chain: InsufficientFundsForRent, run 44862462145).
        w=$(umask 077; mktemp -d "${TMPDIR:-/tmp}/lo-send.XXXXXX"); (umask 077; cp "$k" "$w/key.json")
        if sol_send_with_key "$w/key.json" "$addr" "$owner" "$((lam - SWEEP_FEE))" "$w"; then echo "leftover $addr: try $t: SOL $((lam - SWEEP_FEE)) lamports sent, sig $SEND_SIG" >>"$EV/leftover.out"
        else echo "leftover $addr: try $t: SOL send failed: $SEND_ERR" >>"$EV/leftover.out"; fi
      else echo "leftover $addr: try $t: balance unreadable" >>"$EV/leftover.out"; fi
      sleep $((TX_GAP * t)); t=$((t + 1))
    done
    left=$(sol_rpc "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"getBalance\",\"params\":[\"$addr\",{\"commitment\":\"confirmed\"}]}" | jq -r '.result.value // empty')
    rm -rf -- "$d"
    if [ -n "$left" ] && [ "$left" -le "$LEFTOVER_DUST" ]; then
      rm -P "$k" 2>/dev/null || rm -f "$k"
      echo "leftover $addr: emptied to $owner ($left lamports left), key deleted" >>"$EV/leftover.out"
    else
      kept=$((kept + 1)); echo "leftover $addr: ${left:-unknown} lamports left, key KEPT at $k" >>"$EV/leftover.out"
      # M33-15: say it in the job log NOW, before the runner (and the plain key) goes away
      [ -z "${GITHUB_ACTIONS:-}" ] || echo "::error::throwaway wallet $addr not emptied (${left:-unknown} lamports): escrowing its key to ctl; recover with scripts/ci/leftover-recover.sh"
      # M33-15 last resort: the runner (and $LEFTOVER with it) is destroyed after the job, so put an ENCRYPTED copy
      # in the uploaded evidence. Only ctl holds the private half (~/mac-escrow/escrow.key); ctl sweeps it with
      # scripts/ci/leftover-recover.sh. The plaintext key never enters the evidence.
      if escrow_key "$k" "$addr"; then esc=$((esc + 1)); echo "leftover $addr: key escrowed (encrypted) for ctl" >>"$EV/leftover.out"
      else echo "leftover $addr: ESCROW FAILED: $ESCROW_ERR" >>"$EV/leftover.out"; fi
    fi
  done
  [ "$n" = 0 ] && return 0
  RC=$kept
  if [ "$kept" = 0 ]; then record leftover_sweep PASS "$n throwaway wallet(s) emptied to $owner, keys deleted (see leftover.out)"
  else record leftover_sweep DIFFERS "$kept of $n throwaway wallet(s) not emptied after $LEFTOVER_TRIES tries; $esc of them escrowed (encrypted) to ctl in leftover-escrow/ (see leftover.out)"; fi
}

# ─── escrow_key <key file> <address>: RSA-OAEP(SHA-256) encrypt to the ctl-held public key, into $EV/leftover-escrow ───
# A Solana key file is ~230 bytes, under the 446-byte limit of a single RSA-4096 OAEP-SHA256 block. Sets ESCROW_ERR.
escrow_key() {
  local k=$1 addr=$2 ossl out
  ESCROW_ERR=''
  [ -s "$LEFTOVER_ESCROW_PUB" ] || { ESCROW_ERR="no public key at $LEFTOVER_ESCROW_PUB"; return 1; }
  ossl=$(openssl3) || { ESCROW_ERR='no OpenSSL 3'; return 1; }
  [ "$(wc -c <"$k" | tr -d ' ')" -le 446 ] || { ESCROW_ERR="key file over 446 bytes (one RSA-4096 OAEP block)"; return 1; }
  mkdir -p "$EV/leftover-escrow"; out="$EV/leftover-escrow/b-$addr.json.enc"
  "$ossl" pkeyutl -encrypt -pubin -inkey "$LEFTOVER_ESCROW_PUB" -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256     -in "$k" -out "$out" 2>"$EV/leftover-escrow/.err" || { ESCROW_ERR="encrypt failed: $(head -c 200 "$EV/leftover-escrow/.err")"; rm -f "$out"; return 1; }
  rm -f "$EV/leftover-escrow/.err"
  [ -s "$out" ] || { ESCROW_ERR='empty output'; return 1; }
}

cleanup() {
  [ "$(get cleaned)" = 1 ] && { sweep_leftovers; write_result; verdict_gate; return; }
  chmod 600 "$DVPN_KEYFILE" 2>/dev/null || echo "cleanup: chmod 600 on the key failed" >&2
  "$CLI" agent down --yes --json >"$EV/cleanup_down.out" 2>&1 || echo "cleanup: agent down exit $?" >&2
  "$CLI" daemon restore-network --json >"$EV/cleanup_restore.out" 2>&1 || echo "cleanup: restore-network exit $?" >&2
  # remember device + owner while the wallet is still readable
  local ws; ws=$("$CLI" wallet show --json 2>/dev/null || true)
  [ -n "$(get device)" ] || put device "$(echo "$ws" | jq -r '.device // empty' 2>/dev/null)"
  [ -n "$(get owner)" ] || put owner "$(echo "$ws" | jq -r '.owner // empty' 2>/dev/null)"
  if [ "${SKIP_DEVICE_CLEANUP:-0}" != 1 ]; then
    cleanup_revoke
    sleep "$TX_GAP"
    cleanup_sweep
  fi
  sweep_leftovers
  put cleaned 1
  write_result
  verdict_gate
}

# R10-12 (run 44862462145: "Live rows" was green with 4 DIFFERS; class 8, vacuous pass): print the verdict counts and
# fail the step on any non-PASS row that is not declared. EXPECTED_DIFFERS is EMPTY by default; each entry is
# "<row>=<rc10 row id>:<reason>" separated by ';', and a declared entry with no reason or row id is itself a failure.
verdict_gate() {
  local counts bad r e ok rid why rest
  counts=$(jq -s -c 'group_by(.verdict) | map({(.[0].verdict): length}) | add // {}' "$EV/rows.jsonl" 2>/dev/null)
  echo "VERDICTS: ${counts:-?}"
  bad=0
  # M33-19: no arrays (an empty "${a[@]}" aborts under set -u on Apple's bash 3.2); entries split by tr, read one per line
  while IFS= read -r r; do
    [ -n "$r" ] || continue
    ok=0
    while IFS= read -r e; do
      [ "${e%%=*}" = "$r" ] || continue
      # M33-18: "<row>=<row id>:<reason>", both non-empty; "row=R10-5" (no reason) is refused
      rest=${e#*=}
      case $rest in
        *:*) rid=${rest%%:*}; why=${rest#*:} ;;
        *) rid=''; why='' ;;
      esac
      if [ -n "$rid" ] && [ -n "$why" ]; then ok=1; echo "expected DIFFERS: $r ($rid: $why)"
      else echo "EXPECTED_DIFFERS entry for $r needs <row id>:<reason>: '$e'" >&2; fi
    done < <(printf '%s
' "${EXPECTED_DIFFERS:-}" | tr ';' '
')
    [ "$ok" = 1 ] || { echo "UNEXPECTED non-PASS row: $r" >&2; bad=$((bad + 1)); }
  done < <(jq -r 'select(.verdict != "PASS") | .row' "$EV/rows.jsonl" 2>/dev/null | sort -u)
  [ "$bad" = 0 ] || { echo "verdict gate: $bad unexpected non-PASS row(s): the step fails" >&2; exit 1; }
}
write_result() {
  local pass differs
  pass=$(jq -s '[.[] | select(.verdict=="PASS")] | length' "$EV/rows.jsonl")
  differs=$(jq -s '[.[] | select(.verdict!="PASS")] | length' "$EV/rows.jsonl")
  {
    echo "# macOS GHA live rows — $EXPECT_VERSION"
    echo
    echo "Runner: $(sw_vers -productName 2>/dev/null) $(sw_vers -productVersion 2>/dev/null) $(uname -m) · $(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "Wallet: $("$CLI" wallet show --json 2>/dev/null | jq -r '[.. | objects | .address? // empty] | .[0] // "?"' 2>/dev/null)"
    echo
    echo "**$pass PASS · $differs DIFFERS**"
    echo
    echo '| Row | Verdict | Exit | Detail |'
    echo '|---|---|---|---|'
    jq -r '"| \(.row) | \(.verdict) | \(.rc) | \(.detail | gsub("\\|";"/") | gsub("\n";" ")) |"' "$EV/rows.jsonl"
  } >"$EV/RESULT.md"
  echo "RESULT: $pass PASS, $differs DIFFERS → $EV/RESULT.md"
}
trap cleanup EXIT
# A cancel sends SIGINT then SIGTERM: leave through the EXIT trap (best effort; the workflow's if: always() step runs
# CLEANUP_ONLY=1 afterwards for whatever is still left).
trap 'exit 130' INT
trap 'exit 143' TERM
if [ "${CLEANUP_ONLY:-0}" = 1 ]; then exit 0; fi   # the EXIT trap does the work

# ─── Order ───
ROWS="version home_ip init setup setup_allowance install doctor up exit_ip status down usage_exit3 send_above_balance send_system_program send_sol_no_fees device_plan_above_wallet keyfile_mode"
[ -n "${EXTRA_ROWS_FILE:-}" ] && [ -f "$EXTRA_ROWS_FILE" ] && . "$EXTRA_ROWS_FILE"
ROWS="$ROWS ${EXTRA_ROWS:-}"
for r in ${ONLY_ROWS:-$ROWS}; do
  if declare -F "row_$r" >/dev/null; then "row_$r"
  else RC=1; record "$r" DIFFERS "no function row_$r"; fi
done
