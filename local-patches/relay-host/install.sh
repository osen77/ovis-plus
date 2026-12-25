#!/bin/bash
# 把自建中继装成这台 Mac 的常驻服务（launchd），重复运行就是更新。换了 Ovis 版本要重跑：手机页面得和电脑端同一版。
#   local-patches/relay-host/install.sh
# 装好后只听 127.0.0.1:8787（中继）和 127.0.0.1:8788（页面），HTTPS 反代自己配，见 serve.ts 开头。
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd); cd "$repo"
home="$HOME/.local/share/ovis-relay"; label=com.ovis-plus.relay; plist="$HOME/Library/LaunchAgents/$label.plist"
bun=$(command -v bun)
bun run build:shell
next="$home/next"; rm -rf "$next"; mkdir -p "$next"
cp -R dist-shell "$next/shell"
bun build local-patches/relay-host/serve.ts --target=bun --outfile="$next/serve.js"
rm -rf "$home/old"; [ ! -d "$home/now" ] || mv "$home/now" "$home/old"; mv "$next" "$home/now"
# 反代在本机，所有连接看着都来自它：信任它报的来源地址，再放宽按地址的上限（同一个出口后面可能有好几个人）
cat > "$plist.tmp" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array>
    <string>$bun</string><string>$home/now/serve.js</string>
    <string>--shell</string><string>$home/now/shell</string><string>--port</string><string>8788</string><string>--relay-port</string><string>8787</string>
    <string>--</string><string>--trusted-proxy</string><string>127.0.0.1,::1</string>
    <string>--per-address-per-minute</string><string>300</string><string>--max-sockets-per-address</string><string>256</string>
  </array>
  <key>WorkingDirectory</key><string>$home</string>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>5</integer>
  <key>StandardOutPath</key><string>$home/relay.log</string><key>StandardErrorPath</key><string>$home/relay.log</string>
</dict></plist>
PLIST
plutil -lint "$plist.tmp" >/dev/null; mv "$plist.tmp" "$plist"
launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
for _ in $(seq 50); do launchctl print "gui/$(id -u)/$label" >/dev/null 2>&1 || break; sleep 0.1; done
launchctl bootstrap "gui/$(id -u)" "$plist"
for _ in $(seq 50); do curl -fsS -m 2 http://127.0.0.1:8787/health >/dev/null 2>&1 && curl -fsS -m 2 -o /dev/null http://127.0.0.1:8788/ && { echo "好了：中继 127.0.0.1:8787，页面 127.0.0.1:8788"; exit 0; }; sleep 0.2; done
echo "没有起来，看 $home/relay.log" >&2; exit 1
