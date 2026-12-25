#!/bin/sh
# [local patch: protohub-connect] ph-cli（ProtoHub 命令行）和它的 skill：从登录的那台 ProtoHub 下载，同 ph-cli 的 INSTALL.md。
#   install-ph-cli.sh <ProtoHub 地址>
# 不登录：令牌由 Ovis 从标准输入交给 ph-cli auth login。
set -eu
base="$1"; from="$base/api/public/skills/ph-cli"
case "$(uname -s)" in Darwin) goos=darwin ;; Linux) goos=linux ;; *) echo "没有适合这个系统的 ph-cli。" >&2; exit 1 ;; esac
case "$(uname -m)" in arm64|aarch64) goarch=arm64 ;; x86_64|amd64) goarch=amd64 ;; *) echo "没有适合这个处理器的 ph-cli。" >&2; exit 1 ;; esac
get() { curl -fsSL --connect-timeout 15 --max-time 300 "$@"; }
version=$(get "$from/VERSION" | tr -d '[:space:]')
case "$version" in *[!0-9.]*|""|.*|*.) echo "ProtoHub 给出的 ph-cli 版本不对：$version" >&2; exit 1 ;; esac

dir="$HOME/.protohub/bin"; mkdir -p "$dir" "$HOME/.local/bin"
if [ "$(PH_CLI_NO_AUTO_UPDATE=1 "$dir/ph-cli" --version 2>/dev/null | awk '{ print $1 }')" != "$version" ]; then
  tmp="$dir/.ph-cli.download-$$"; trap 'rm -f "$tmp"' EXIT
  get -o "$tmp" "$from/bin/$goos-$goarch/ph-cli"
  chmod 755 "$tmp"
  got=$(PH_CLI_NO_AUTO_UPDATE=1 "$tmp" --version | awk '{ print $1 }')
  [ "$got" = "$version" ] || { echo "下载的 ph-cli 是 $got，应为 $version。" >&2; exit 1; }
  mv -f "$tmp" "$dir/ph-cli"
fi
# 命令链接和 skill；已有的同名普通文件它不覆盖
"$dir/ph-cli" setup --server "$base"
