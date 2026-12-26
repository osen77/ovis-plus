#!/bin/bash
# iPhone 上把配对好的页面加到主屏幕，打开图标直接连上，不用再扫码。
# iOS 给图标的存储和 Safari 分开，配对带不过去。做法：配对后的 Safari 页面向电脑要一张一次性凭证（1 小时有效，页面开着就续期），
# 写进网页清单 start_url 的 # 后面；图标第一次打开时用它给自己配一把新钥匙。凭证不经过任何服务器，也不碰屏幕上的六位码。
set -euo pipefail
/usr/bin/python3 -I - <<'PY'
from pathlib import Path

def edit(path, *changes):
    p = Path(path); s = p.read_text()
    for old, new in changes:
        if s.count(old) != 1:
            raise SystemExit(f"home-screen-pairing: {path}: expected 1 of {old[:70]!r}, found {s.count(old)}")
        s = s.replace(old, new)
    p.write_text(s)

TAG = "// [local patch: home-screen-pairing] "

# 电脑端：发凭证、用凭证配对
edit("packages/mux/relay-mux.ts",
    ('      const code = text(v.code, 6);\n      requireProtocol(/^[0-9]{6}$/.test(code), "Invalid pairing code");\n',
     '      ' + TAG + "six digits, or a Home Screen icon's ticket\n"
     '      const code = text(v.code, 43);\n      requireProtocol(/^(?:[0-9]{6}|[A-Za-z0-9_-]{43})$/.test(code), "Invalid pairing code");\n'))
edit("apps/host/services/access/device-store-core.ts",
    ('import { DeviceEnrollment } from "./device-enrollment.ts";\n', 'import { DeviceEnrollment } from "./device-enrollment.ts";\nimport { DeviceHome } from "./device-home.ts";\n'),
    ('  readonly enrollment: DeviceEnrollment;\n', '  readonly enrollment: DeviceEnrollment;\n  readonly home: DeviceHome;\n'),
    ('    this.enrollment = new DeviceEnrollment(state, this);\n', '    this.enrollment = new DeviceEnrollment(state, this);\n    this.home = new DeviceHome(state, this);\n'))
edit("apps/host/services/access/devices.ts",
    ('import type { DeviceAccountAdds } from "./device-account-adds.ts";\n', 'import type { DeviceAccountAdds } from "./device-account-adds.ts";\nimport { HOME_TICKET } from "./device-home.ts";\n'),
    ('  pairRelay(code: string, label: string, publicKey: string, now = Date.now(), admit?: () => boolean, kind?: DeviceKind): { device: DeviceMatch } | null {\n',
     '  ' + TAG + "a ticket for the Home Screen icon of the paired device `by` (device-home.ts)\n"
     '  homeTicket(by: string, renew: string | null = null, now = Date.now()): { ticket: string; expires_at: string } { return this.core.home.issue(by, renew, now); }\n\n'
     '  pairRelay(code: string, label: string, publicKey: string, now = Date.now(), admit?: () => boolean, kind?: DeviceKind): { device: DeviceMatch } | null {\n'
     '    if (HOME_TICKET.test(code)) return this.acceptsRelayKey(publicKey) ? this.core.home.pair(code, label, publicKey, now, admit, kind) : null;\n'))
edit("apps/host/services/access/device-enrollment.ts",
    ('  /** An `add` that verified: a new member row,',
     '  /** [local patch: home-screen-pairing] A device a paired one let in with a ticket: that one\'s addition, and no code is spent (device-home.ts). */\n'
     '  pairAdded(label: string, publicKey: string, now: number, addedBy: string, kind?: DeviceKind): { device: DeviceMatch } | null {\n'
     '    return this.enrollRelay(label, publicKey, now, false, { addedBy, pairingHere: false, kind });\n'
     '  }\n\n'
     '  /** An `add` that verified: a new member row,'))
edit("apps/host/routes/dispatch-routes.ts",
    ('  direct: "/api/relay/direct",\n', '  direct: "/api/relay/direct",\n  home: "/api/relay/home",\n'))
edit("apps/host/relay/routes.ts",
    ('  // A relayed session would hold the relay it runs on; Portal visitors are refused in dispatch.ts (owner_only).\n',
     '  ' + TAG + "a paired device's page, through the relay, asks for its own icon's ticket\n"
     '  if (pathname === RELAY_CONTROLS.home) {\n'
     '    setRequestRoute(pathname);\n'
     '    if (context.peer.kind !== "relay" || caller === null) return fail("relay_only", "Only a device paired through the relay adds its Home Screen icon.", 403);\n'
     '    const body = await readJsonObject(request);\n'
     '    if (body instanceof Response) return body;\n'
     '    const renew = body["renew"];\n'
     '    if (renew !== undefined && typeof renew !== "string") return fail("invalid_body", "Send the ticket to renew, or none.", 400);\n'
     '    try { return reply(context.services.devices.homeTicket(caller, renew ?? null)); }\n'
     '    catch (error) {\n'
     '      if (error instanceof DeviceGoneError) return fail(error.code, error.message, 401);\n'
     '      if (error instanceof DeviceReadOnlyError) return fail(error.code, error.message, 403);\n'
     '      if (error instanceof PcInAccountError) return fail(error.code, error.message, 409);\n'
     '      return errorResponse(error);\n'
     '    }\n'
     '  }\n'
     '  // A relayed session would hold the relay it runs on; Portal visitors are refused in dispatch.ts (owner_only).\n'))

# 手机页面：清单晚一步再挂，图标带着凭证启动
edit("packages/protocol/web-policy.ts",
    ('  "frame-src \'self\'",\n', '  "frame-src \'self\'",\n  "manifest-src \'self\'",\n'),
    ('  "frame-src": "\'self\' blob:",\n};',
     '  "frame-src": "\'self\' blob:",\n  ' + TAG + 'the manifest an icon\'s ticket rides in (homeScreen.ts)\n  "manifest-src": "\'self\' data:",\n};'))
edit("scripts/shell-build.ts",
    ('=> `<link rel="manifest" href="manifest.webmanifest${query ?? ""}"`);\n',
     '=> `<link rel="ovis-manifest" href="manifest.webmanifest${query ?? ""}"`); ' + TAG + 'linked by apps/web/src/lib/relay/manifestLink.ts\n'))
edit("scripts/shell-build.test.ts",
    ('toMatch(/<link rel="manifest" href="manifest', 'toMatch(/<link rel="ovis-manifest" href="manifest'),
    ('.replace(\'href="manifest.webmanifest\', \'href="/manifest.webmanifest\')', '.replace(\'rel="ovis-manifest" href="manifest.webmanifest\', \'rel="manifest" href="/manifest.webmanifest\')'))
edit("apps/host/routes/static.test.ts",
    ("differs from the app's only in connect-src, media-src and frame-src", "differs from the app's only in connect-src, media-src, frame-src and manifest-src"),
    ('toEqual(["connect-src", "media-src", "frame-src"])', 'toEqual(["connect-src", "media-src", "frame-src", "manifest-src"])'),
    ('    expect(hosted.get("frame-src")).toBe("frame-src \'self\' blob:");\n', '    expect(hosted.get("frame-src")).toBe("frame-src \'self\' blob:");\n    expect(hosted.get("manifest-src")).toBe("manifest-src \'self\' data:");\n'))
edit("apps/web/src/lib/relay/boot.ts",
    ('import { SHEEP_FOR } from "./sheepBadges.ts";\n',
     'import { SHEEP_FOR } from "./sheepBadges.ts";\nimport { linkManifest, manifestWaits } from "./manifestLink.ts";\n'),
    ('  return hash.startsWith("#offer=") || ', '  return hash.startsWith("#offer=") || hash.startsWith("#home=") || '),
    ('  const navigatedSinceEntry = watchNavigation(window);\n',
     '  const navigatedSinceEntry = watchNavigation(window);\n'
     '  ' + TAG + 'a PC\'s page in an iOS tab links its manifest once its icon has a ticket (homeScreen.ts)\n'
     '  if (!manifestWaits(window.location.pathname, { userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints ?? 0, standalone: "standalone" in navigator && navigator.standalone === true })) linkManifest();\n'))
edit("apps/web/src/lib/relay/shellState.ts",
    ('  return bytesToHex(sha256(utf8ToBytes(encodeOffer(offer, "https://ovis.invalid"))));\n',
     '  ' + TAG + 'an icon\'s ticket is no link\'s code (homeScreen.ts)\n'
     '  const { code, ...pc } = offer;\n'
     '  if (code !== undefined && code.length > 6) return bytesToHex(sha256(utf8ToBytes(`${code}:${encodeOffer(pc, "https://ovis.invalid")}`)));\n'
     '  return bytesToHex(sha256(utf8ToBytes(encodeOffer(offer, "https://ovis.invalid"))));\n'),
    ('  code: boolean;\n  paired: boolean;\n  /** this attempt paired just now: the PC has not',
     '  code: boolean;\n  paired: boolean;\n  /** [local patch: home-screen-pairing] a Home Screen icon\'s first open, by its ticket: one the PC turns down leaves the page asking for a scan */\n  icon?: true;\n  /** this attempt paired just now: the PC has not'))
edit("apps/web/src/lib/relay/shellFailure.ts",
    ('    const finalFailure = (refused === undefined ? null : refusalOf(refused)) ?? failure;\n',
     '    const finalFailure = (refused === undefined ? null : refusalOf(refused)) ?? failure;\n'
     '    if (attempt.icon && finalFailure === "code-expired") { p.last = null; p.show({ kind: "empty" }); return; }\n'))
edit("apps/web/src/lib/relay/shell.tsx",
    ('import { nativeDirectSocket, nativeDirectTailnet } from "./directSocket.ts";\n', 'import { nativeDirectSocket, nativeDirectTailnet } from "./directSocket.ts";\nimport { homeOffer, readyHomeIcon } from "./homeScreen.ts";\n'),
    ('  let shell: Root | null = null, app: Root | null = null, transport: RelayTransport | null = null;\n',
     '  ' + TAG + 'an icon opened for the first time pairs by the ticket it was added with\n'
     '  const iconOffer = scoped && "standalone" in navigator && navigator.standalone === true ? homeOffer(mount.entryUrl) : null;\n'
     '  const readyIcon = iosTab && scoped ? (opened: RelayTransport, offer: RelayOffer): void => { void readyHomeIcon(opened, offer); } : null;\n'
     '  let shell: Root | null = null, app: Root | null = null, transport: RelayTransport | null = null;\n'),
    ('    enrolling, frontUp, keepSaved,', '    enrolling, frontUp, readyIcon, keepSaved,'),
    ('    if (saved === undefined) await openUnpaired(loaded);\n',
     '    if (saved === undefined && iconOffer !== null) await connect({ offer: iconOffer, code: true, paired: false, accountless: true, icon: true });\n'
     '    else if (saved === undefined) await openUnpaired(loaded);\n'))
edit("apps/web/src/lib/relay/shellPorts.ts",
    ('  readonly keepSaved: () => void;\n', '  readonly keepSaved: () => void;\n  /** [local patch: home-screen-pairing] on a PC\'s page in an iOS tab: gets its icon a ticket (homeScreen.ts) */\n  readonly readyIcon: ((opened: RelayTransport, offer: RelayOffer) => void) | null;\n'))
edit("apps/web/src/lib/relay/shellConnect.ts",
    ('    p.registerPending(attempt.offer.server_id);\n', '    p.registerPending(attempt.offer.server_id);\n    p.readyIcon?.(opened, attempt.offer);\n'))
# 图标在电脑的设备列表里叫 Ovis 应用，和同一台手机的 Safari 分得开
edit("apps/web/src/lib/phone.ts",
    ('  return deviceLabel(navigator.userAgent, navigator.maxTouchPoints ?? 0, inNativeApp());\n',
     '  ' + TAG + 'a Home Screen icon is named as the app, apart from the same phone\'s Safari\n'
     '  return deviceLabel(navigator.userAgent, navigator.maxTouchPoints ?? 0, inNativeApp() || ("standalone" in navigator && navigator.standalone === true));\n'))
PY
