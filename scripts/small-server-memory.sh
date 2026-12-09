#!/usr/bin/env bash
# Prepares a small Linux server (Ubuntu 22.04+, Debian 12+) to ride out memory
# spikes from builds and agent tools: compressed swap in RAM (zram), a small
# disk swap file behind it, sysctls tuned for zram, and earlyoom so a runaway
# build is stopped before the machine stalls. The T3 Code server's own kill
# policy is `t3 service protect`, run separately as the T3 Code user.
#
#   bash small-server-memory.sh            # same as --check
#   bash small-server-memory.sh --check    # report only; safe without root
#   sudo bash small-server-memory.sh --apply
#   sudo bash small-server-memory.sh --undo
#
# Options:
#   --no-swapfile     do not add the disk swap file
#   --no-earlyoom     do not install or configure earlyoom
#   --user NAME       the account that runs T3 Code (default: $SUDO_USER)
#
# This script only manages what it creates (all names contain "t3code"); it
# never changes a swap device, zram setup, or earlyoom install it did not make.
# A bootstrap shim like scripts/install.sh: plain shell, no Node required.
set -euo pipefail
# Debian leaves the sbin directories (swapon, sysctl, modinfo) off a normal user's PATH.
PATH="$PATH:/usr/local/sbin:/usr/sbin:/sbin"

STATE_DIR=/var/lib/t3code-memory
ZRAM_HELPER=/usr/local/sbin/t3code-zram
ZRAM_UNIT=t3code-zram.service
ZRAM_UNIT_PATH=/etc/systemd/system/$ZRAM_UNIT
ZRAM_RUN_FILE=/run/t3code-zram.dev
SWAPFILE=/t3code.swapfile
SWAPFILE_UNIT=t3code.swapfile.swap # systemd-escape -p --suffix=swap /t3code.swapfile
SWAPFILE_UNIT_PATH=/etc/systemd/system/$SWAPFILE_UNIT
# 99- and "t3code" sort after 99-sysctl.conf (/etc/sysctl.conf), so an old swappiness
# line there does not undo this file at boot.
SYSCTL_FILE=/etc/sysctl.d/99-t3code-memory.conf
EARLYOOM_DROP_IN_DIR=/etc/systemd/system/earlyoom.service.d
EARLYOOM_DROP_IN=$EARLYOOM_DROP_IN_DIR/90-t3code.conf
PROTECT_DROP_IN_NAME=90-t3code-protect.conf

GiB=$((1024 * 1024 * 1024))
MiB=$((1024 * 1024))
SWAPFILE_BYTES=$((2 * GiB))
# Keep this much disk free after the swap file exists.
SWAPFILE_DISK_HEADROOM=$((5 * GiB))

mode=check
want_swapfile=yes
want_earlyoom=yes
t3_user="${SUDO_USER:-}"

usage() {
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --check) mode=check ;;
    --apply) mode=apply ;;
    --undo) mode=undo ;;
    --no-swapfile) want_swapfile=no ;;
    --no-earlyoom) want_earlyoom=no ;;
    --user)
      [ $# -ge 2 ] || { echo "--user needs a name" >&2; exit 2; }
      t3_user="$2"
      shift
      ;;
    -h | --help) usage; exit 0 ;;
    *) echo "Unknown option: $1 (see --help)" >&2; exit 2 ;;
  esac
  shift
done

if [ -z "$t3_user" ] && [ "$(id -u)" -ne 0 ]; then t3_user="$(id -un)"; fi

say() { printf '%s\n' "$*"; }
section() { printf '\n== %s ==\n' "$*"; }
plan() { printf '  - %s\n' "$*"; }
trim() { local v="$1"; printf '%s' "${v% }"; }
fail() { printf '\nsmall-server-memory: %s\n' "$*" >&2; exit 1; }

human() { # bytes -> "1.5 GiB"
  awk -v b="$1" 'BEGIN { if (b >= 1073741824) printf "%.1f GiB", b / 1073741824; else printf "%d MiB", b / 1048576 }'
}

# printf, not print: mawk before 1.3.4-2024 prints values above 2^31 as 4.1e+09.
meminfo_bytes() { awk -v k="$1:" '$1 == k { printf "%.0f\n", $2 * 1024 }' /proc/meminfo; }

kernel_at_least() { # major minor
  local major minor
  IFS=. read -r major minor _ <<<"$(uname -r)"
  minor="${minor%%[!0-9]*}"
  [ "$major" -gt "$1" ] || { [ "$major" -eq "$1" ] && [ "${minor:-0}" -ge "$2" ]; }
}

# ---------------------------------------------------------------------------
# Sizing (also written into the zram helper so a resized VPS resizes at boot)
# ---------------------------------------------------------------------------

# zram holds uncompressed pages; full, it uses about a third to a half of its
# size in RAM. Up to 6 GiB of RAM it matches RAM; above that half of RAM,
# between 4 and 8 GiB.
zram_bytes_for() {
  local ram=$1
  if [ "$ram" -le $((6 * GiB)) ]; then
    echo "$ram"
  else
    local half=$((ram / 2))
    [ "$half" -lt $((4 * GiB)) ] && half=$((4 * GiB))
    [ "$half" -gt $((8 * GiB)) ] && half=$((8 * GiB))
    echo "$half"
  fi
}

# ---------------------------------------------------------------------------
# Detection (read-only)
# ---------------------------------------------------------------------------

detect() {
  ram=$(meminfo_bytes MemTotal)
  os_id=unknown os_version=unknown os_name="unknown Linux"
  if [ -r /etc/os-release ]; then
    # shellcheck disable=SC1091
    os_id=$(. /etc/os-release && echo "${ID:-unknown}")
    # shellcheck disable=SC1091
    os_version=$(. /etc/os-release && echo "${VERSION_ID:-unknown}")
    # shellcheck disable=SC1091
    os_name=$(. /etc/os-release && echo "${PRETTY_NAME:-$os_id}")
  fi
  os_supported=no
  case "$os_id" in
    ubuntu) [ "${os_version%%.*}" -ge 22 ] 2>/dev/null && os_supported=yes ;;
    debian) [ "${os_version%%.*}" -ge 12 ] 2>/dev/null && os_supported=yes ;;
  esac

  container=none
  if command -v systemd-detect-virt >/dev/null 2>&1; then
    container=$(systemd-detect-virt --container 2>/dev/null || true)
    [ -n "$container" ] || container=none
  fi
  # Minimal container images often lack systemd-detect-virt.
  if [ "$container" = none ]; then
    if [ -e /proc/user_beancounters ] && [ ! -e /proc/vz/version ]; then
      container=openvz
    elif [ -e /.dockerenv ]; then
      container=docker
    elif [ -e /run/.containerenv ]; then
      container=podman
    elif [ -s /run/systemd/container ]; then
      container=$(cat /run/systemd/container)
    elif grep -qa '^container=' /proc/1/environ 2>/dev/null; then
      container=$(tr '\0' '\n' </proc/1/environ | sed -n 's/^container=//p' | head -n 1)
    fi
  fi
  virt=$(systemd-detect-virt --vm 2>/dev/null || true)
  [ -n "$virt" ] || virt=none

  has_systemd=no
  [ -d /run/systemd/system ] && has_systemd=yes

  cgroup2=no
  [ "$(stat -fc %T /sys/fs/cgroup 2>/dev/null || true)" = cgroup2fs ] && cgroup2=yes
  psi=no
  [ -r /proc/pressure/memory ] && cat /proc/pressure/memory >/dev/null 2>&1 && psi=yes

  zram_module=no
  if [ -d /sys/module/zram ] || [ -e /sys/class/zram-control ]; then
    zram_module=yes
  elif command -v modinfo >/dev/null 2>&1 && modinfo -n zram >/dev/null 2>&1; then
    zram_module=yes
  fi

  # Active swap, split into what this script made and everything else.
  our_zram_dev=""
  [ -r "$ZRAM_RUN_FILE" ] && our_zram_dev=$(cat "$ZRAM_RUN_FILE")
  foreign_zram="" foreign_disk=""
  while read -r name type; do
    [ -n "$name" ] || continue
    if [ "$name" = "$SWAPFILE" ] || { [ -n "$our_zram_dev" ] && [ "$name" = "$our_zram_dev" ]; }; then
      :
    elif [[ "$name" == /dev/zram* ]]; then
      foreign_zram+="$name "
    else
      foreign_disk+="$name($type) "
    fi
  done < <(swapon --show=NAME,TYPE --noheadings --raw 2>/dev/null || true)

  # zram set up by other tools, even if not active right now.
  foreign_zram_config=""
  for f in /etc/systemd/zram-generator.conf /usr/lib/systemd/zram-generator.conf /usr/local/lib/systemd/zram-generator.conf; do
    [ -e "$f" ] && foreign_zram_config+="$f "
  done
  for f in /etc/systemd/zram-generator.conf.d/*.conf /usr/lib/systemd/zram-generator.conf.d/*.conf; do
    [ -e "$f" ] && foreign_zram_config+="$f "
  done
  for unit in zramswap.service zram-config.service; do
    if systemctl is-enabled "$unit" >/dev/null 2>&1; then foreign_zram_config+="$unit "; fi
  done

  our_zram_installed=no
  [ -e "$ZRAM_UNIT_PATH" ] && our_zram_installed=yes
  our_swapfile_installed=no
  { [ -e "$SWAPFILE_UNIT_PATH" ] || [ -e "$SWAPFILE" ]; } && our_swapfile_installed=yes

  oomd_active=no
  systemctl is-active --quiet systemd-oomd.service 2>/dev/null && oomd_active=yes
  earlyoom_bin=$(command -v earlyoom 2>/dev/null || true)
  earlyoom_active=no
  systemctl is-active --quiet earlyoom.service 2>/dev/null && earlyoom_active=yes
  earlyoom_ours=no
  [ -e "$EARLYOOM_DROP_IN" ] && earlyoom_ours=yes

  root_fs=$(findmnt -no FSTYPE -T / 2>/dev/null || echo unknown)
  root_free=$(df -B1 --output=avail / 2>/dev/null | tail -n 1 | tr -d ' ')
  [ -n "$root_free" ] || root_free=0

  zram_bytes=$(zram_bytes_for "$ram")
}

# Decide what --apply would do. Sets do_* variables and explains each choice.
decide() {
  do_zram=no do_swapfile=no do_sysctl=no do_earlyoom=no
  swapfile_bytes=$SWAPFILE_BYTES

  if [ "$our_zram_installed" = yes ] && [ "$zram_module" = no ]; then
    do_zram=no-module # usually a kernel update without the extra modules package
  elif [ "$our_zram_installed" = yes ]; then
    do_zram=keep
  elif [ -n "$foreign_zram" ] || [ -n "$foreign_zram_config" ]; then
    do_zram=foreign
  elif [ "$zram_module" = no ]; then
    do_zram=unavailable
  else
    do_zram=yes
  fi

  # Without zram the swap file is the only swap, so it grows to match RAM.
  if [ "$do_zram" = unavailable ] && [ "$ram" -gt "$swapfile_bytes" ]; then
    swapfile_bytes=$(((ram + MiB - 1) / MiB * MiB))
  fi
  if [ "$want_swapfile" = no ]; then
    do_swapfile=skipped
  elif [ "$our_swapfile_installed" = yes ]; then
    do_swapfile=keep
  elif [ -n "$foreign_disk" ]; then
    do_swapfile=foreign
  else
    case "$root_fs" in
      ext4 | xfs) ;;
      *) do_swapfile="unsupported-fs" ;;
    esac
    if [ "$do_swapfile" = no ]; then
      if [ "$root_free" -lt $((swapfile_bytes + SWAPFILE_DISK_HEADROOM)) ]; then
        do_swapfile=no-space
      else
        do_swapfile=yes
      fi
    fi
  fi

  case "$do_zram" in
    yes | keep | no-module) do_sysctl=yes ;;
    foreign) [ -n "$foreign_zram" ] && do_sysctl=yes ;;
  esac

  if [ "$want_earlyoom" = no ]; then
    do_earlyoom=skipped
  elif [ "$oomd_active" = yes ]; then
    do_earlyoom=oomd
  elif [ "$earlyoom_ours" = yes ]; then
    do_earlyoom=keep
  elif [ -n "$earlyoom_bin" ]; then
    do_earlyoom=foreign
  elif ! command -v apt-get >/dev/null 2>&1; then
    do_earlyoom=no-apt
  else
    do_earlyoom=yes
  fi
}

swappiness_value() { if kernel_at_least 5 8; then echo 180; else echo 100; fi; }

sysctl_contents() {
  cat <<EOF
# Written by T3 Code's small-server-memory.sh for zram-backed swap. Remove with --undo.
# zram is far cheaper than dropping and re-reading file pages, so prefer swapping
# idle anonymous memory (values above 100 need Linux 5.8+).
vm.swappiness = $(swappiness_value)
# zram has no seek cost; reading ahead only decompresses pages nobody asked for.
vm.page-cluster = 0
# Wake background reclaim earlier so builds stall less in direct reclaim.
vm.watermark_scale_factor = 125
vm.watermark_boost_factor = 0
EOF
}

SYSCTL_KEYS="vm.swappiness vm.page-cluster vm.watermark_scale_factor vm.watermark_boost_factor"

EARLYOOM_AVOID='^(sshd|sshd-session|sshd-auth|systemd|systemd-.*|tailscaled|dbus-daemon|dbus-broker|init|journald)$$'
EARLYOOM_PREFER='^(cc1|cc1plus|rustc|ld|ld.lld|ld.gold|mold|java|kotlin.*|go|cargo|clang.*|esbuild|chrome|chromium|headless_shell)$$'

earlyoom_contents() {
  cat <<EOF
# Written by T3 Code's small-server-memory.sh. Remove with --undo.
# Acts only when both available RAM and free swap are low: SIGTERM at 5% RAM and
# 10% swap, SIGKILL at 3% and 5%. Picks by oom_score, so processes that
# \`t3 service protect\` shields (the T3 Code server, sshd) go last.
[Service]
ExecStart=
ExecStart=$1 -r 3600 -m 5,3 -s 10,5 --avoid '$EARLYOOM_AVOID' --prefer '$EARLYOOM_PREFER'
EOF
}

zram_helper_contents() {
  cat <<'EOF'
#!/bin/sh
# Written by T3 Code's small-server-memory.sh. Creates and removes the zram swap
# device owned by t3code-zram.service; sizes it from RAM at every boot.
set -eu
RUN_FILE=/run/t3code-zram.dev
GiB=1073741824
case "${1:-}" in
  start)
    ram=$(awk '$1 == "MemTotal:" { printf "%.0f\n", $2 * 1024 }' /proc/meminfo)
    if [ "$ram" -le $((6 * GiB)) ]; then size=$ram; else
      size=$((ram / 2))
      [ "$size" -lt $((4 * GiB)) ] && size=$((4 * GiB))
      [ "$size" -gt $((8 * GiB)) ] && size=$((8 * GiB))
    fi
    if ! modprobe zram 2>/dev/null && [ ! -e /sys/class/zram-control ]; then
      echo "no zram kernel module for $(uname -r); the swap file still works" >&2
      exit 1
    fi
    dev=""
    for algorithm in zstd lz4 lzo-rle lzo; do
      dev=$(zramctl --find --size "$size" --algorithm "$algorithm" 2>/dev/null) && break
      dev=""
    done
    [ -n "$dev" ] || dev=$(zramctl --find --size "$size")
    mkswap -L t3code-zram "$dev" >/dev/null
    swapon --priority 100 "$dev"
    echo "$dev" >"$RUN_FILE"
    ;;
  stop)
    [ -r "$RUN_FILE" ] || exit 0
    dev=$(cat "$RUN_FILE")
    swapoff "$dev" 2>/dev/null || true
    zramctl --reset "$dev" 2>/dev/null || true
    rm -f "$RUN_FILE"
    ;;
  *) echo "usage: $0 start|stop" >&2; exit 2 ;;
esac
EOF
}

zram_unit_contents() {
  cat <<EOF
# Written by T3 Code's small-server-memory.sh. Remove with --undo.
[Unit]
Description=T3 Code compressed swap in RAM (zram)
DefaultDependencies=no
After=systemd-modules-load.service
Before=swap.target shutdown.target
Conflicts=shutdown.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=$ZRAM_HELPER start
ExecStop=$ZRAM_HELPER stop

[Install]
WantedBy=swap.target
EOF
}

swapfile_unit_contents() {
  cat <<EOF
# Written by T3 Code's small-server-memory.sh. Remove with --undo.
# Lower priority than zram, so it only fills once zram is full.
[Unit]
Description=T3 Code backstop swap file

[Swap]
What=$SWAPFILE
Priority=10

[Install]
WantedBy=swap.target
EOF
}

# ---------------------------------------------------------------------------
# Reports
# ---------------------------------------------------------------------------

show_memory() {
  say "swapon --show:"
  local swaps
  swaps=$(swapon --show 2>/dev/null || true)
  if [ -n "$swaps" ]; then printf '%s\n' "$swaps" | sed 's/^/  /'; else say "  (no swap)"; fi
  command -v free >/dev/null 2>&1 || return 0 # minimal containers lack procps
  say "free -h:"
  free -h | sed 's/^/  /'
}

t3_user_report() {
  section "T3 Code service ($([ -n "$t3_user" ] && echo "user $t3_user" || echo "user unknown"))"
  if [ -z "$t3_user" ]; then
    say "  Pass --user NAME (or run through sudo) to check the T3 Code account."
    return
  fi
  local uid
  if ! uid=$(id -u "$t3_user" 2>/dev/null); then
    say "  No such user: $t3_user"
    return
  fi
  if [ "$uid" -eq 0 ]; then
    say "  T3 Code should run as a normal user, not root."
    return
  fi
  if [ -e "/var/lib/systemd/linger/$t3_user" ]; then
    say "  Lingering: on (the service starts at boot)"
  else
    say "  Lingering: off. Run: sudo loginctl enable-linger $t3_user"
  fi
  local controllers="/sys/fs/cgroup/user.slice/user-$uid.slice/user@$uid.service/cgroup.controllers"
  if [ -r "$controllers" ]; then
    if grep -qw memory "$controllers"; then
      say "  Memory limits for agents: available (memory controller delegated to the user manager)"
    else
      say "  Memory limits for agents: unavailable (no memory controller for user@$uid.service)"
    fi
  else
    say "  Memory limits for agents: unknown (the user manager is not running)"
  fi
  if [ -e "/etc/systemd/system/user@$uid.service.d/$PROTECT_DROP_IN_NAME" ]; then
    say "  Server protection: on (t3 service protect)"
  else
    say "  Server protection: off. As $t3_user, run: t3 service protect"
  fi
}

report() {
  section "This machine"
  say "  OS: $os_name$([ "$os_supported" = yes ] || echo " (not Ubuntu 22.04+ or Debian 12+; untested)")"
  say "  Kernel: $(uname -r)   Virtualization: $virt   Container: $container"
  say "  RAM: $(human "$ram")   cgroup v2: $cgroup2   Memory pressure info (PSI): $psi"
  say "  zram kernel module: $zram_module   Root filesystem: $root_fs ($(human "$root_free") free)"
  say "  systemd-oomd: $oomd_active   earlyoom: $([ -n "$earlyoom_bin" ] && echo installed || echo "not installed")$([ "$earlyoom_active" = yes ] && echo ", running")"
  section "Current memory"
  show_memory
  section "Current sysctls"
  local key
  for key in $SYSCTL_KEYS; do say "  $key = $(sysctl -n "$key" 2>/dev/null || echo '?')"; done
  t3_user_report
}

zram_module_hint() {
  [ "$os_id" = ubuntu ] || return 0
  # The -generic metapackage keeps the extra modules installed through kernel updates.
  case "$(uname -r)" in
    *-generic) plan "  To add it (about 1 GB of disk): sudo apt install linux-modules-extra-$(uname -r) linux-image-generic" ;;
    *) plan "  It may be in: sudo apt install linux-modules-extra-$(uname -r)" ;;
  esac
  plan "  Then run --apply again."
}

explain_plan() {
  section "What --apply would do"
  case "$do_zram" in
    yes) plan "Add zram swap: $(human "$zram_bytes") (zstd, priority 100), started at every boot by $ZRAM_UNIT." ;;
    keep) plan "zram swap from this script is already set up; keep it." ;;
    foreign) plan "Leave zram alone: another setup exists ($(trim "$foreign_zram$foreign_zram_config"))." ;;
    unavailable)
      plan "Skip zram: this kernel has no zram module."
      zram_module_hint
      ;;
    no-module)
      plan "zram swap from this script is set up, but this kernel has no zram module (a kernel update can do this), so it is off."
      zram_module_hint
      ;;
  esac
  case "$do_swapfile" in
    yes)
      if [ "$do_zram" = yes ] || [ "$do_zram" = keep ]; then
        plan "Add a $(human "$swapfile_bytes") swap file at $SWAPFILE (priority 10, used after zram)."
      else
        plan "Add a $(human "$swapfile_bytes") swap file at $SWAPFILE."
      fi
      ;;
    keep) plan "The swap file from this script is already set up; keep it." ;;
    foreign) plan "Skip the swap file: disk swap already exists ($(trim "$foreign_disk"))." ;;
    skipped) plan "Skip the swap file (--no-swapfile)." ;;
    no-space) plan "Skip the swap file: less than $(human $((swapfile_bytes + SWAPFILE_DISK_HEADROOM))) free on /." ;;
    unsupported-fs) plan "Skip the swap file: / is $root_fs; this script makes swap files on ext4 and xfs only." ;;
  esac
  if [ "$do_sysctl" = yes ]; then
    plan "Write $SYSCTL_FILE:"
    sysctl_contents | grep -v '^#' | sed 's/^/      /'
  else
    plan "Leave sysctls alone (they are tuned for zram, which is not in use)."
  fi
  case "$do_earlyoom" in
    yes) plan "Install earlyoom and add $EARLYOOM_DROP_IN (stops the biggest non-protected process when RAM and swap are both nearly full)." ;;
    keep) plan "earlyoom from this script is already set up; keep it." ;;
    foreign) plan "Leave the existing earlyoom setup alone." ;;
    oomd) plan "Skip earlyoom: systemd-oomd is running, and two killers would compete." ;;
    no-apt) plan "Skip earlyoom: no apt-get on this system." ;;
    skipped) plan "Skip earlyoom (--no-earlyoom)." ;;
  esac
  plan "Change no existing swap device, zram setup, or the T3 Code service itself."
}

# ---------------------------------------------------------------------------
# Apply / undo (root)
# ---------------------------------------------------------------------------

require_root() {
  [ "$(id -u)" -eq 0 ] || fail "--$mode changes system settings. Run it with sudo; --check works without."
  refuse_containers
  [ "$has_systemd" = yes ] || fail "this system is not running systemd."
}

refuse_containers() {
  if [ "$container" != none ]; then
    say ""
    say "This is a $container container. Swap and zram are controlled by the host it runs on,"
    say "so nothing here can add them. Ask your provider for a KVM-based (full VM) plan, or"
    say "for swap on this one. Without swap, keep builds small and run one at a time."
    exit 3
  fi
}

changed=no

write_file() { # path mode contents; sets changed=yes unless the file already matches
  local tmp
  mkdir -p "$(dirname "$1")"
  tmp=$(mktemp "$1.XXXXXX")
  printf '%s\n' "$3" >"$tmp"
  chmod "$2" "$tmp"
  if [ -f "$1" ] && cmp -s "$tmp" "$1" && [ "$(stat -c %a "$1")" = "$2" ]; then
    rm -f "$tmp"
    return 0
  fi
  mv -f "$tmp" "$1"
  changed=yes
}

save_sysctls_once() {
  [ -e "$STATE_DIR/sysctl.before" ] && return
  local key saved=""
  for key in $SYSCTL_KEYS; do saved+="$key = $(sysctl -n "$key")"$'\n'; done
  write_file "$STATE_DIR/sysctl.before" 600 "${saved%$'\n'}"
}

make_swapfile() {
  say "Creating $SWAPFILE ($(human "$swapfile_bytes"))..."
  rm -f "$SWAPFILE"
  install -m 600 /dev/null "$SWAPFILE"
  if ! fallocate -l "$swapfile_bytes" "$SWAPFILE" 2>/dev/null; then
    dd if=/dev/zero of="$SWAPFILE" bs=1M count=$((swapfile_bytes / MiB)) status=none
  fi
  mkswap -L t3code-swap "$SWAPFILE" >/dev/null
  changed=yes
}

# Waits for unattended-upgrades, which often holds the dpkg lock on a fresh server;
# needrestart (Ubuntu) would otherwise print its report into our output.
apt_get() { DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 apt-get -o DPkg::Lock::Timeout=300 "$@"; }

apply() {
  require_root
  explain_plan
  section "Before"
  show_memory
  mkdir -p "$STATE_DIR"
  chmod 700 "$STATE_DIR"

  if [ "$do_zram" = yes ] || [ "$do_zram" = keep ] || [ "$do_zram" = no-module ]; then
    write_file "$ZRAM_HELPER" 755 "$(zram_helper_contents)"
    write_file "$ZRAM_UNIT_PATH" 644 "$(zram_unit_contents)"
    systemctl daemon-reload
    systemctl enable --quiet "$ZRAM_UNIT"
    if [ "$do_zram" = no-module ]; then
      say "zram stays off until this kernel has the zram module; the swap file still works."
    elif ! systemctl is-active --quiet "$ZRAM_UNIT"; then
      systemctl start "$ZRAM_UNIT" || fail "could not start zram swap; see: journalctl -u $ZRAM_UNIT"
      changed=yes
    fi
  fi

  if [ "$do_swapfile" = yes ] || [ "$do_swapfile" = keep ]; then
    [ -e "$SWAPFILE" ] || make_swapfile
    write_file "$SWAPFILE_UNIT_PATH" 644 "$(swapfile_unit_contents)"
    systemctl daemon-reload
    systemctl enable --quiet "$SWAPFILE_UNIT"
    if ! systemctl is-active --quiet "$SWAPFILE_UNIT"; then
      systemctl start "$SWAPFILE_UNIT" || fail "could not turn on $SWAPFILE; see: journalctl -u $SWAPFILE_UNIT"
      changed=yes
    fi
  fi

  if [ "$do_sysctl" = yes ]; then
    save_sysctls_once
    write_file "$SYSCTL_FILE" 644 "$(sysctl_contents)"
    sysctl -q -p "$SYSCTL_FILE"
  fi

  if [ "$do_earlyoom" = yes ] || [ "$do_earlyoom" = keep ]; then
    if [ -z "$earlyoom_bin" ]; then
      say "Installing earlyoom..."
      apt_get install -y -q earlyoom >/dev/null 2>&1 ||
        { apt_get update -q >/dev/null && apt_get install -y -q earlyoom >/dev/null; } ||
        fail "could not install earlyoom (on Ubuntu it is in the universe repository)."
      : >"$STATE_DIR/earlyoom-installed"
      earlyoom_bin=$(command -v earlyoom)
      changed=yes
    fi
    local before=$changed
    changed=no
    write_file "$EARLYOOM_DROP_IN" 644 "$(earlyoom_contents "$earlyoom_bin")"
    if [ "$changed" = yes ] || ! systemctl is-active --quiet earlyoom.service; then
      systemctl daemon-reload
      systemctl enable --quiet earlyoom.service
      systemctl restart earlyoom.service
      changed=yes
    else
      changed=$before
    fi
  fi

  section "After"
  show_memory
  say ""
  if [ "$changed" = no ]; then
    say "Everything was already set up; nothing changed."
  else
    say "Done. T3 Code applies its agent memory limits at the next agent start; no restart needed."
  fi
  if [ -n "$t3_user" ]; then say "If you have not yet, run as $t3_user: t3 service protect"; fi
}

# swapoff must bring every swapped page back into RAM; check both devices up
# front so a busy machine is left exactly as it was.
can_swapoff() {
  local used=0 dev bytes available
  while read -r dev bytes; do
    if [ "$dev" = "$SWAPFILE" ] || { [ -n "$our_zram_dev" ] && [ "$dev" = "$our_zram_dev" ]; }; then
      used=$((used + bytes))
    fi
  done < <(swapon --show=NAME,USED --bytes --noheadings --raw 2>/dev/null || true)
  available=$(meminfo_bytes MemAvailable)
  [ "$used" -eq 0 ] || [ "$used" -lt $((available - 256 * MiB)) ]
}

undo() {
  require_root
  section "Before"
  show_memory

  if ! can_swapoff; then
    say ""
    say "Changed nothing: there is not enough free memory to take back what is swapped out."
    say "Retry when the machine is quieter."
    exit 1
  fi

  if [ -e "$EARLYOOM_DROP_IN" ]; then
    rm -f "$EARLYOOM_DROP_IN"
    rmdir "$EARLYOOM_DROP_IN_DIR" 2>/dev/null || true
    systemctl daemon-reload
    if [ -e "$STATE_DIR/earlyoom-installed" ]; then
      systemctl disable --now --quiet earlyoom.service || true
      apt_get purge -y -q earlyoom >/dev/null || say "Could not remove earlyoom; remove it with apt."
      rm -f "$STATE_DIR/earlyoom-installed"
    elif systemctl is-active --quiet earlyoom.service; then
      systemctl restart earlyoom.service
    fi
    say "Removed the earlyoom settings."
  fi

  if [ -e "$SWAPFILE_UNIT_PATH" ] || [ -e "$SWAPFILE" ]; then
    systemctl disable --now --quiet "$SWAPFILE_UNIT" 2>/dev/null || swapoff "$SWAPFILE" 2>/dev/null || true
    rm -f "$SWAPFILE_UNIT_PATH" "$SWAPFILE"
    systemctl daemon-reload
    say "Removed the swap file."
  fi

  if [ -e "$ZRAM_UNIT_PATH" ]; then
    systemctl disable --now --quiet "$ZRAM_UNIT" || true
    rm -f "$ZRAM_UNIT_PATH" "$ZRAM_HELPER"
    systemctl daemon-reload
    say "Removed zram swap."
  fi

  if [ -e "$SYSCTL_FILE" ]; then
    rm -f "$SYSCTL_FILE"
    if [ -e "$STATE_DIR/sysctl.before" ]; then
      sysctl -q -p "$STATE_DIR/sysctl.before" || true
    fi
    # Other sysctl.d files may set the same keys.
    sysctl -q --system >/dev/null 2>&1 || true
    say "Restored the previous sysctls."
  fi

  rm -rf "$STATE_DIR"
  section "After"
  show_memory
}

# ---------------------------------------------------------------------------

detect
decide
case "$mode" in
  check)
    report
    if [ "$container" != none ]; then
      say ""
      say "This is a $container container: swap and zram are controlled by its host, so --apply cannot add them."
      exit 3
    fi
    explain_plan
    say ""
    say "Nothing was changed. Run with sudo and --apply to make these changes."
    ;;
  apply) apply ;;
  undo) undo ;;
esac
