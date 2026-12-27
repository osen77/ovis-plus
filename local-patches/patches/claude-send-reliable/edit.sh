#!/bin/bash
# change.patch：上游 #7425、#7400、#7479、#7655 搬到 0.5.19，外加 legacy/socket.ts 核对期间每 2 秒换一条新连接（上游没有）。
# 上游新版自带前四个后 change.patch 会打不上：届时删掉它，只留 socket.ts 的改动。
set -e
grep -q 'IDLE_DIAL_MS' apps/host/herdr/legacy/socket.ts
grep -q 'PASTE_DRAW_MS' apps/host/core/claude-redraw.ts
grep -q 'redraw.pasted()' apps/host/core/composer.ts
