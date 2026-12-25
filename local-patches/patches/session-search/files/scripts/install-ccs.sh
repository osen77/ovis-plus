#!/bin/sh
# [local patch: session-search] 装插件时顺带装上 ccs（https://github.com/osen77/cc-session，MIT），搜索会话靠它。
# 已经有 ccs 就不动；没有才下载最新发布包，核对 SHA-256 后放进 ~/.local/bin。
# 装不上只提示，不让 Ovis 的安装失败。OVIS_SKIP_CCS=1 跳过。
set -u
NEED=0.6.5
BASE=${OVIS_CCS_URL:-https://github.com/osen77/cc-session/releases/latest/download}
HELP="手动安装：https://github.com/osen77/cc-session"
[ "${OVIS_SKIP_CCS:-}" != 1 ] || exit 0

# 和搜索功能找 ccs 的位置一致（apps/host/panes/session-search.ts）
PATH="$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin"
if have=$(command -v ccs); then
  version=$("$have" --version 2>/dev/null | awk '{ print $2 }')
  oldest=$(printf '%s\n%s\n' "$NEED" "$version" | sort -t. -k1,1n -k2,2n -k3,3n | head -n 1)
  [ "$oldest" = "$NEED" ] || echo "ccs ${version:-版本未知} 太旧，搜索会话需要 $NEED 或更新。$HELP" >&2
  exit 0
fi

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) name=ccs-macos-aarch64 ;;
  Darwin-x86_64) name=ccs-macos-x86_64 ;;
  Linux-x86_64) name=ccs-linux-x86_64-musl ;;
  *) echo "没有适合这台电脑的 ccs，搜索会话暂时用不了。$HELP" >&2; exit 0 ;;
esac

tmp=$(mktemp -d) || exit 0
trap 'rm -rf "$tmp"' EXIT
get() { curl -fsSL --connect-timeout 15 --max-time 120 -o "$tmp/$1" "$BASE/$1"; }
sum() { if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1"; else sha256sum "$1"; fi | awk '{ print $1 }'; }
if get "$name.tar.gz" && get "$name.tar.gz.sha256" \
  && [ "$(sum "$tmp/$name.tar.gz")" = "$(awk '{ print $1 }' "$tmp/$name.tar.gz.sha256")" ] \
  && tar -xzf "$tmp/$name.tar.gz" -C "$tmp" ccs && chmod 755 "$tmp/ccs" && "$tmp/ccs" --version >/dev/null 2>&1 \
  && mkdir -p "$HOME/.local/bin" && mv "$tmp/ccs" "$HOME/.local/bin/ccs"; then
  echo "已装好 ccs：~/.local/bin/ccs"
else
  echo "ccs 没装上，Ovis 不受影响，只是搜索会话用不了。$HELP" >&2
fi
exit 0
