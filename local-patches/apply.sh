#!/bin/bash
# 把 local-patches/patches/ 里的补丁按名字顺序打到一份干净的 Ovis 源码上。
#   local-patches/apply.sh <Ovis 源码目录> [补丁名…]      不写补丁名就全打
# 每个补丁：files/ 原样复制，change.patch 用 git apply 打上，edit.sh 按代码内容接到上游文件里；对不上就报错停下，不会硬改。
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
src=${1:?用法：apply.sh <Ovis 源码目录> [补丁名…]}
shift
src=$(cd "$src" && pwd)
[ -f "$src/apps/web/src/App.tsx" ] || { echo "$src 不是 Ovis 0.5.17 及以后的源码" >&2; exit 1; }
[ $# -gt 0 ] || set -- $(ls "$here/patches")
for name in "$@"; do [ -d "$here/patches/$name" ] || { echo "没有这个补丁：$name" >&2; exit 1; }; done
for name in "$@"; do
  p="$here/patches/$name"
  [ ! -d "$p/files" ] || cp -R "$p/files/." "$src/"
  # 源码放在别的 git 仓库里面时，不限制的话 git apply 会什么都不改也报成功
  [ ! -f "$p/change.patch" ] || (cd "$src" && GIT_CEILING_DIRECTORIES="$(dirname "$src")" git apply "$p/change.patch") || { echo "没打上：$name" >&2; exit 1; }
  [ ! -f "$p/edit.sh" ] || (cd "$src" && bash "$p/edit.sh") || { echo "没打上：$name" >&2; exit 1; }
  echo "已打上：$name"
done
