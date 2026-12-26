#!/bin/bash
# 发布桌面版：两种 Mac 芯片一起打包、检查，放到 ProtoHub 的下载目录。装过的人一小时内收到更新。
#   local-patches/publish-desktop.sh            版本号自动递增
#   local-patches/publish-desktop.sh --dry-run  只打包和检查，不发布
# 地址和证书名不进这个公开仓库，写在 ~/.config/ovis-plus/desktop.env：
#   OVIS_PROTOHUB_URL=https://…      登录和更新都走它
#   OVIS_PROTOHUB_FALLBACK_URL=https://…  同一台 ProtoHub 的备用入口，前一个连不上时才用，可不写
#   OVIS_BUILD_RELAY_URL=wss://…     手机中继，可不写
#   OVIS_BUILD_RELAY_APP_URL=https://…
#   CSC_NAME="…"                     签名证书。每一版必须是同一张，否则装过的人更新不了
#   PUBLISH_DIR=/…                   ProtoHub 发安装包的目录
set -euo pipefail
dry=; [ "${1:-}" != --dry-run ] || dry=1
root=$(cd "$(dirname "$0")/.." && pwd); cd "$root"
[ -z "$(git status --porcelain)" ] || { echo "还有没提交的改动" >&2; exit 1; }
set -a; . "$HOME/.config/ovis-plus/desktop.env"; set +a
: "${OVIS_PROTOHUB_URL:?}" "${CSC_NAME:?}" "${PUBLISH_DIR:?}"
unset OVIS_UPDATE_FEED OVIS_BUILD_STAGING OVIS_RELEASE_TAG
feed="${OVIS_PROTOHUB_URL%/}/api/connect/ovis/updates"

# 0.5.19 的第一次发布是 0.5.19001：只改补丁也能递增，上游出 0.5.20 时（0.5.20001）仍然更大
base=$(sed -n 's/^  "version": "\([0-9.]*\)",$/\1/p' package.json)
now=$(sed -n 's/^ *"\{0,1\}version"\{0,1\}: *"\{0,1\}\([0-9.]*\)"\{0,1\},\{0,1\}$/\1/p' "$PUBLISH_DIR/latest-mac.yml" 2>/dev/null | head -1 || true)
first="${base%.*}.$(( ${base##*.} * 1000 + 1 ))"
version=$first
if [ -n "$now" ] && [ "$(printf '%s\n%s\n' "$first" "$now" | sort -t. -k1,1n -k2,2n -k3,3n | tail -1)" = "$now" ]; then
  [ "${now%.*}" = "${base%.*}" ] && [ $(( ${now##*.} / 1000 )) = "${base##*.}" ] || { echo "已发布的 $now 比这份源码（${base}）新" >&2; exit 1; }
  version="${now%.*}.$(( ${now##*.} + 1 ))"
fi
echo "打包 ${version}（线上：${now:-还没有}）"

out=$(mktemp -d "${TMPDIR:-/tmp}/ovis-publish.XXXXXX"); trap 'rm -rf "$out"' EXIT
want=
for arch in arm64 x64; do
  cpu=$([ "$arch" = arm64 ] && echo arm64 || echo x86_64)
  rm -rf apps/desktop/dist
  (cd apps/desktop && OVIS_BUILD_ARCH=$arch OVIS_BUILD_VERSION=$version bun scripts/build.ts) > "$out/$arch.log" 2>&1 || { tail -30 "$out/$arch.log" >&2; exit 1; }
  app=$(ls -d apps/desktop/dist/mac*/Ovis.app); res="$app/Contents/Resources"
  bad() { echo "${arch}：$1" >&2; exit 1; }
  codesign --verify --deep --strict "$app" || bad "签名无效"
  [ "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" = "$version" ] || bad "版本号不对"
  for program in "$app/Contents/MacOS/Ovis" "$res/ovis/server/ovis-server" "$res/ovis/bin/herdr-core" "$res/ovis/server/bin/ovis-pty-sidecar"; do
    lipo "$program" -verify_arch "$cpu" || bad "$program 缺失或不是 $cpu"
  done
  grep -qxF "url: $feed" "$res/app-update.yml" || bad "更新地址不对"
  [ "$(plutil -extract fallback raw "$res/ovis/protohub.json" 2>/dev/null || true)" = "${OVIS_PROTOHUB_FALLBACK_URL:-}" ] || bad "备用入口不对"
  # 装着的版本按这一条认新版：两种芯片、前后两版都得一样
  needs=$(codesign -d -r- "$app" 2>/dev/null | sed -n 's/^designated => //p')
  case "$needs" in *"certificate leaf"*) ;; *) bad "没有用证书签名" ;; esac
  [ -z "$want" ] || [ "$needs" = "$want" ] || bad "两个包的签名身份不一样"
  want=$needs
  mkdir "$out/$arch"
  mv "apps/desktop/dist/Ovis-$version-mac-$arch".{zip,zip.blockmap,dmg} "$out/$arch/"
  mv apps/desktop/dist/latest-mac.yml "$out/$arch.yml"
done
if [ -f "$PUBLISH_DIR/signed-as" ] && [ "$(cat "$PUBLISH_DIR/signed-as")" != "$want" ]; then
  echo "签名身份和上一版不同，装过的人会更新不了。确定要换就先删掉 $PUBLISH_DIR/signed-as" >&2; exit 1
fi
bun apps/desktop/scripts/build.ts merge-feed "$out/latest-mac.yml" "$out/arm64.yml" "$out/x64.yml"
[ -z "$dry" ] || { echo "检查全过，没有发布。"; exit 0; }

# 手机页面得和电脑端同一版
[ ! -f "$HOME/Library/LaunchAgents/com.ovis-plus.relay.plist" ] || local-patches/relay-host/install.sh > "$out/relay.log" 2>&1 || { tail -20 "$out/relay.log" >&2; exit 1; }

mkdir -p "$PUBLISH_DIR"
put() { cp "$1" "$PUBLISH_DIR/.new"; chmod 644 "$PUBLISH_DIR/.new"; xattr -c "$PUBLISH_DIR/.new"; mv -f "$PUBLISH_DIR/.new" "$PUBLISH_DIR/$2"; }
for arch in arm64 x64; do
  name="Ovis-$version-mac-$arch"
  put "$out/$arch/$name.zip" "$name.zip"; put "$out/$arch/$name.zip.blockmap" "$name.zip.blockmap"
  put "$out/$arch/$name.dmg" "Ovis-mac-$arch.dmg"
done
printf '%s\n' "$want" > "$out/signed-as"; put "$out/signed-as" signed-as
# 最后才换它：App 读到新版本号时，要下的文件都已经在了
put "$out/latest-mac.yml" latest-mac.yml
# 上一版的 zip 留给正在下载的人，再早的删掉；.blockmap 很小，全留着，旧版靠它只下改动的部分
for zip in "$PUBLISH_DIR"/Ovis-*-mac-*.zip; do
  case "$zip" in *"/Ovis-$version-mac-"*|*"/Ovis-${now:-none}-mac-"*) ;; *) rm -f "$zip" ;; esac
done
git rev-parse HEAD > "$out/commit"; put "$out/commit" commit
echo "已发布 ${version}：$PUBLISH_DIR"
