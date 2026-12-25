#!/bin/bash
# 维护者用：把上游的一个版本拿来，打上全部补丁，检查通过后提交并打标签。
#   local-patches/release.sh v0.5.20
#   git push origin main && git push -f origin v0.5.20      # 推上去之后，装过的人就能在 Ovis 里看到更新
# 只改了补丁、上游没有新版本时，用同一个版本号再跑一次，标签会移到新提交。
# 不要把上游自己的 v* 标签推到这个仓库：Ovis 会把它们当成更新，装上就没有补丁了。
set -euo pipefail
tag=${1:?用法：release.sh <上游版本标签，如 v0.5.20>}
[[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "版本标签要写成 v0.5.20 这样" >&2; exit 1; }
root=$(cd "$(dirname "$0")/.." && pwd); cd "$root"
[ "$(git branch --show-current)" = main ] || { echo "请在 main 分支上运行" >&2; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "还有没提交的改动" >&2; exit 1; }
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
git fetch -q --no-tags --depth 1 https://github.com/ovis-sh/ovis.git "refs/tags/$tag"
rev=$(git rev-parse 'FETCH_HEAD^{commit}')
# 先在临时目录里打补丁并检查，全过了才动仓库
mkdir "$tmp/src"; git archive "$rev" | tar x -C "$tmp/src"
"$root/local-patches/apply.sh" "$tmp/src"
(cd "$tmp/src" && bun install --frozen-lockfile && bun run typecheck && bun run build)
# 跑补丁自带的测试，以及 change.patch 改到的测试（*.contract.test.ts 会碰真实的 herdr，不在这里跑）
{ find "$root/local-patches/patches" -name '*.test.ts*' | sed 's|.*/files/|./|'
  find "$root/local-patches/patches" -name change.patch -exec sed -n 's|^+++ b/\(.*\.test\.tsx\{0,1\}\)$|./\1|p' {} + | grep -v '\.contract\.test\.' || true
} | sort -u > "$tmp/tests"
(cd "$tmp/src" && OVIS_STATE_DIR="$tmp/state" xargs bun test < "$tmp/tests")
rm -rf "$tmp/src/node_modules" "$tmp/src/dist" "$tmp/src/.tsbuild"
mkdir -p "$tmp/keep/docs"; cp -R README.md local-patches "$tmp/keep/"; cp -R docs/plus "$tmp/keep/docs/"
git rm -rqf . ; cp -R "$tmp/src/." .
mv README.md README.upstream.md; rm -rf .github      # 上游的自动任务不在这里跑
cp -R "$tmp/keep/." .
git add -A
git diff --cached --quiet || git commit -qm "Ovis ${tag}（上游 ${rev:0:12}）+ 本地补丁"
git tag -f "$tag"
echo "好了：${tag}。检查没问题后推送：git push origin main && git push -f origin $tag"
