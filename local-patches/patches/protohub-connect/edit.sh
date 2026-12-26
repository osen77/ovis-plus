#!/bin/bash
# The desktop app's first start signs in to the ProtoHub the build names (OVIS_PROTOHUB_URL) and sets OMP up; a build that names none is unchanged.
set -euo pipefail
/usr/bin/python3 -I - <<'PY'
from pathlib import Path

def edit(path, *changes):
    p = Path(path); s = p.read_text()
    for old, new, count in changes:
        if s.count(old) != count:
            raise SystemExit(f"protohub-connect: {path}: expected {count} of {old[:70]!r}, found {s.count(old)}")
        s = s.replace(old, new)
    p.write_text(s)

edit("apps/desktop/src/accountSignIn.ts",
    ("export async function startLoopbackSignIn(timeoutMs = SIGN_IN_MS): Promise<LoopbackSignIn> {", "export async function startLoopbackSignIn(timeoutMs = SIGN_IN_MS, closedPage = CLOSED_PAGE): Promise<LoopbackSignIn> {", 1),
    (".end(CLOSED_PAGE);", ".end(closedPage);", 1))

edit("apps/desktop/src/preload.ts",
    ('const isConnectionScreen = location.protocol === "file:";\nif (isConnectionScreen) {\n',
     'const isConnectionScreen = location.protocol === "file:";\nif (isConnectionScreen && location.pathname.endsWith("/setup.html")) {\n'
     '  // [local patch: protohub-connect] the first start\'s own screen (protohub.ts)\n'
     '  contextBridge.exposeInMainWorld("ovisSetup", {\n'
     '    state: () => ipcRenderer.invoke("ovis:setup"),\n'
     '    onState: (listener: (state: unknown) => void) => { ipcRenderer.on("ovis:setup", (_event, state: unknown) => listener(state)); },\n'
     '    start: () => ipcRenderer.send("ovis:setup-start"),\n'
     '    skip: () => ipcRenderer.send("ovis:setup-skip"),\n'
     '  });\n'
     '} else if (isConnectionScreen) {\n', 1),
    ('  const links = linkHold();\n',
     '  contextBridge.exposeInMainWorld("ovisSetUpAgent", (): Promise<unknown> => ipcRenderer.invoke("ovis:setup-agent"));\n  const links = linkHold();\n', 1))

edit("apps/desktop/src/main.ts",
    ('import { homedir, userInfo } from "node:os";\n',
     'import { homedir, userInfo } from "node:os";\n'
     'import { authorizeUrl, buildEnv, builtFor, entrances, fetchSetup, findOmp, marketEnv, pkce, reaches, readChoice, readUpdateToken, redeem, runSetup, START, syncOmp, UPDATES_PATH, wantsPhCli, writeChoice, writeUpdateToken, type Choice as SetupChoice, type Grant, type SetupHost, type SetupState } from "./protohub.ts";\n', 1),
    ('const connectPageUrl = pathToFileURL(connectPage).href;\n',
     'const connectPageUrl = pathToFileURL(connectPage).href;\n'
     '// [local patch: protohub-connect] the first start signs in to the ProtoHub this build names and sets OMP up (protohub.ts)\n'
     'const setupPage = join(app.getAppPath(), "renderer", "setup.html");\n'
     'const setupPageUrl = pathToFileURL(setupPage).href;\n'
     'const built = builtFor(resources, process.env);\n'
     'const protohub = built.url;\n'
     '// read by the server (apps/host/relay/service.ts) and by relayPages.ts, which lets the window reach that relay\n'
     'Object.assign(process.env, buildEnv(built, process.env));\n'
     'const setupChoicePath = join(app.getPath("userData"), "protohub-setup.json");\n'
     'const updateTokenPath = join(app.getPath("userData"), "protohub-update-token");\n'
     'Object.assign(process.env, marketEnv(built, updateTokenPath));\n'
     'const appliedPath = join(app.getPath("userData"), "protohub-applied.json");\n'
     'let setupOpen = protohub !== null && readChoice(setupChoicePath) === null;\n'
     'let setupState: SetupState = START;\n'
     'let setupGrant: Grant | null = null;\n'
     'let setupRun = 0;\n'
     'let updatesOn = false;\n', 1),
    # the window's page is the setup screen until it is finished or skipped
    ('  if (window && !window.webContents.getURL().startsWith("file:")) void window.loadFile(connectPage);\n',
     '  if (setupOpen) return;\n'
     '  if (window && window.webContents.getURL() !== connectPageUrl) void window.loadFile(connectPage);\n', 1),
    ('  if (server) await window?.loadURL(server.url).catch(', '  if (server && !setupOpen) await window?.loadURL(server.url).catch(', 1),
    ('  if (server) void window.loadURL(server.url).catch(', '  if (setupOpen) void window.loadFile(setupPage);\n  else if (server) void window.loadURL(server.url).catch(', 1),
    ('function showWindow(): void {\n',
     '''function setSetup(next: SetupState): void {
  setupState = next;
  window?.webContents.send("ovis:setup", setupState);
}

function openSetup(): void {
  setupOpen = true;
  setupGrant = null;
  setupState = START;
  showWindow();
  if (window?.webContents.getURL() !== setupPageUrl) void window?.loadFile(setupPage);
  else setSetup(START);
}

function closeSetup(choice: SetupChoice): void {
  setupRun += 1;
  setupOpen = false;
  setupGrant = null;
  // skipping a later sign-in leaves the first one's answer
  if (choice === "connected" || readChoice(setupChoicePath) === null) writeChoice(setupChoicePath, choice);
  // the first session opens in it (apps/web/src/lib/openSetUpAgent.ts)
  if (choice === "connected") try { mkdirSync(join(homedir(), "Ovis"), { recursive: true }); } catch (error) { console.error(`Making ~/Ovis failed: ${message(error)}`); }
  if (server) void window?.loadURL(server.url).catch((error: unknown) => console.error(`Opening ${server?.url} failed: ${message(error)}`));
  else void window?.loadFile(connectPage);
}

async function protohubSignIn(bases: [string, ...string[]]): Promise<Grant> {
  const page = '<!doctype html><meta charset="utf-8"><title>Ovis</title><p style="font:16px system-ui;margin:3em;text-align:center">已登录，回到 Ovis 继续。</p>';
  const waiting = await startLoopbackSignIn(undefined, page);
  const secrets = pkce();
  waiting.expect(secrets.state);
  openOutside(authorizeUrl(bases[0], waiting.redirectUri, secrets));
  const code = new URLSearchParams(await waiting.returned).get("code");
  if (code === null) throw new Error("没有授权。");
  showWindow();
  return redeem(bases, code, waiting.redirectUri, secrets.verifier, await wantsPhCli(setupHost, protohub!, built.fallback));
}

const setupHost: SetupHost = {
  platform: process.platform,
  home: homedir(),
  shell: process.env["SHELL"] || "/bin/zsh",
  terminalPath: async () => await terminalPath() ?? process.env["PATH"] ?? null,
  isFile,
  installers: join(resources, "omp"),
  localAppData: process.env["LOCALAPPDATA"] ?? null,
  reaches,
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  run: (program, args, timeoutMs, input) => new Promise((resolve) => {
    const child = execFile(program, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 32 * 1024 * 1024, cwd: homedir() }, (error, stdout, stderr) => {
      resolve({ code: error === null ? 0 : typeof error.code === "number" ? error.code : null, out: `${stdout}${stderr}` });
    });
    // one that ends without reading it says so by its exit code
    child.stdin?.on("error", () => {});
    child.stdin?.end(input ?? "");
  }),
};

/** the person's models and their limits, kept as the ProtoHub has them now; hourly, and silent (protohub.ts syncOmp) */
async function syncModels(): Promise<void> {
  const token = readUpdateToken(updateTokenPath);
  if (protohub === null || token === null || setupOpen || quitting || readChoice(setupChoicePath) !== "connected") return;
  try {
    const setup = await fetchSetup(await entrances(protohub, built.fallback, reaches), token);
    const omp = await findOmp(setupHost);
    // a sign-in begun meanwhile writes its own
    if (omp === null || setupOpen || quitting) return;
    if (await syncOmp(setupHost, omp, setup, appliedPath)) updateLog("The models and settings from ProtoHub changed: OMP has them now.");
  } catch (error) { updateLog(`Reading the models from ProtoHub failed: ${message(error)}`); }
}

function startSetup(): void {
  const base = protohub;
  if (base === null || !setupOpen) return;
  // only a wait for the browser may be started over
  if (setupState.step !== null && setupState.error === null && setupState.step !== "signIn") return;
  const run = ++setupRun;
  const mine = () => run === setupRun;
  void runSetup({
    host: setupHost,
    base,
    fallback: built.fallback,
    applied: appliedPath,
    signIn: protohubSignIn,
    grant: setupGrant,
    onGrant: (grant) => {
      if (!mine()) return;
      setupGrant = grant;
      if (grant.updateToken === null) return;
      try { writeUpdateToken(updateTokenPath, grant.updateToken); } catch (error) { updateLog(`Saving the update sign-in failed: ${message(error)}`); return; }
      // updates wait for the first sign-in; once they run, they read the new one at their next check
      if (!updatesOn) void startUpdates();
    },
    onState: (state) => { if (mine()) setSetup(state); },
  }).then((finished) => {
    if (finished && mine()) setTimeout(() => { if (mine()) closeSetup("connected"); }, 900);
  });
}

function showWindow(): void {
''', 1),
    ('  const openInBrowser: MenuItemConstructorOptions = { label: text("Open in Browser"), click: () => server && openOutside(server.url) };\n',
     '  const openInBrowser: MenuItemConstructorOptions = { label: text("Open in Browser"), click: () => server && openOutside(server.url) };\n'
     '  const connect: MenuItemConstructorOptions[] = protohub === null ? [] : [{ label: "登录 ProtoHub…", click: openSetup }];\n', 1),
    ('submenu: [openInBrowser, { type: "separator" }', 'submenu: [openInBrowser, ...connect, { type: "separator" }', 2),
    ('    if (ours(url) || url === connectPageUrl) return;', '    if (ours(url) || url === connectPageUrl || url === setupPageUrl) return;', 1),
    ('  ipcMain.handle("ovis:status", () => status);\n',
     '  ipcMain.handle("ovis:status", () => status);\n'
     '  ipcMain.handle("ovis:setup", (event) => event.senderFrame?.url === setupPageUrl ? setupState : null);\n'
     '  ipcMain.handle("ovis:setup-agent", (event) => serverPage(event.senderFrame) && readChoice(setupChoicePath) === "connected" ? "omp" : null);\n'
     '  ipcMain.on("ovis:setup-start", (event) => { if (event.senderFrame?.url === setupPageUrl) startSetup(); });\n'
     '  ipcMain.on("ovis:setup-skip", (event) => { if (event.senderFrame?.url === setupPageUrl) closeSetup("skipped"); });\n', 1),
    ('    void start().then(startUpdates);\n', '    void start().then(startUpdates);\n    void syncModels();\n    setInterval(() => void syncModels(), UPDATE_CHECK_INTERVAL_MS);\n', 1),
    # a build for a ProtoHub updates from there alone, as the person who signed in
    ('channel: staging ? "stable" : updateChannel(process.env, stateDir, app.getVersion()) });\n',
     'channel: staging || protohub !== null ? "stable" : updateChannel(process.env, stateDir, app.getVersion()) });\n', 1),
    ('    updateLog(`Updates are off: ${plan.reason}.`);\n    return;\n  }\n',
     '    updateLog(`Updates are off: ${plan.reason}.`);\n    return;\n  }\n'
     '  // [local patch: protohub-connect] OVIS_UPDATE_URL names another feed, which is not shown the sign-in\n'
     '  const fromProtohub = protohub !== null && plan.feed === null;\n'
     '  if (fromProtohub && readUpdateToken(updateTokenPath) === null) {\n'
     '    updateLog("Updates are off until the first sign-in to ProtoHub.");\n'
     '    return;\n'
     '  }\n'
     '  if (updatesOn) return;\n'
     '  updatesOn = true;\n', 1),
    ('      setAppCheck({ is: "checking" });\n',
     '      if (fromProtohub) autoUpdater.requestHeaders = { authorization: `Bearer ${readUpdateToken(updateTokenPath) ?? ""}` };\n'
     '      setAppCheck({ is: "checking" });\n'
     "      // asked through the updater's own network, which keeps its own addresses\n"
     '      const hubs = fromProtohub ? await entrances(protohub, built.fallback, (base) => reaches(base, (url, init) => net.fetch(url, init))) : [];\n'
     '      if (hubs.length > 0 && hubs[0] !== protohub) updateLog(`${protohub} does not answer: this check goes through ${hubs[0]}.`);\n', 1),
    ('nativeImage, nativeTheme, ', 'nativeImage, nativeTheme, net, ', 1),
    ('      const sources = feeds;\n', '      const sources = fromProtohub ? hubs.map((base) => ({ ...feeds[0]!, feed: base + UPDATES_PATH })) : feeds;\n', 1),
    ('        if (sources.length > 1) readFrom(source);\n', '        if (fromProtohub || sources.length > 1) readFrom(source);\n', 1),
    ('        if (outcome.is !== "latest") break;\n',
     "        // the ProtoHub's second address has the same files: only for a check or a download that failed at the first\n"
     '        if (outcome.is !== (fromProtohub ? "failed" : "latest") || quitting) break;\n', 1))

# the setup guide starts on the agent that was just set up, not on another one found here
edit("apps/web/src/components/SetupGuide.tsx",
    ('  const chosen = installed.find((agent) => agent.id === picked) ?? preferredAgent(',
     '  // [local patch: protohub-connect] the desktop app names the agent it just set up; a pick made meanwhile stays\n'
     '  useEffect(() => {\n'
     '    const setUp = (window as { ovisSetUpAgent?: () => Promise<string | null> }).ovisSetUpAgent;\n'
     '    void setUp?.().then((agent) => { if (agent !== null) setPicked((now) => now ?? agent); });\n'
     '  }, []);\n'
     '  const chosen = installed.find((agent) => agent.id === picked) ?? preferredAgent(', 1))

# signed in, a session of OMP opens in place of the guide, which is left for a start that fails; the sidebar's Setup row stays
edit("apps/web/src/lib/useSetupGuide.ts",
    ("  watching: boolean;\n}\n", "  watching: boolean;\n  /** [local patch: protohub-connect] opens what the desktop app just set up; false leaves it to the guide */\n  openSetUp?: (() => Promise<boolean>) | undefined;\n}\n", 1),
    ("watching, showUsage = false }: SetupGuideFacts", "watching, showUsage = false, openSetUp }: SetupGuideFacts", 1),
    ("    setSettled(true);\n    if (autoOpen({ workspaces, savedSettings, sharedRevision, pairingGate, watching })) { openedHere.current = true; setGuide(FIRST_RUN); }\n",
     "    if (!autoOpen({ workspaces, savedSettings, sharedRevision, pairingGate, watching })) { setSettled(true); return; }\n"
     "    const show = (): void => { setSettled(true); openedHere.current = true; setGuide(FIRST_RUN); };\n"
     "    if (openSetUp === undefined) { show(); return; }\n"
     "    void openSetUp().then((opened) => {\n"
     "      if (!opened) { show(); return; }\n"
     "      const store = storage();\n"
     "      if (store !== null) { saveGuide(store, null); setupRowOn(store); }\n"
     "      setSettled(true);\n"
     "    });\n", 1))
edit("apps/web/src/App.tsx",
    ('import { useOtherDevice, useSetupGuide } from "./lib/useSetupGuide.ts";\n', 'import { useOtherDevice, useSetupGuide } from "./lib/useSetupGuide.ts";\nimport { openSetUpAgent } from "./lib/openSetUpAgent.ts";\n', 1),
    ("    showUsage: settings.showUsage,\n  });\n",
     "    showUsage: settings.showUsage,\n"
     "    openSetUp: () => {\n"
     "      const at = picks.current;\n"
     "      // someone new gets the chat, not the terminal; Settings → Chat changes it back\n"
     '      if (settings.defaultView === "auto") updateSettings({ defaultView: "chat" });\n'
     "      return openSetUpAgent(settings, (paneId, agentStarted) => {\n"
     '        if (agentStarted) { actions.agentStarted("local", paneId); try { armHints(window.localStorage); } catch { /* no hints */ } }\n'
     '        // by name: the pane is first seen without its agent, and would stay a terminal\n'
     '        if (agentStarted) pickView("local", paneId, "chat", null);\n'
     '        if (picks.current === at) selectTarget("local", paneId);\n'
     "        void load();\n"
     "      });\n"
     "    },\n  });\n", 1))

# a build for a ProtoHub counts nothing for Ovis's makers until it is turned on in Settings. An off leaves its mark for good
# and an on is only possible after one, so no mark means nobody chose: applied once, also to an install from before this
edit("apps/host/services/telemetry.ts",
    ("    this.starting = false;\n  }\n",
     '    this.starting = false;\n'
     '    // [local patch: protohub-connect] off is this build\'s default (apps/desktop/src/protohub.ts buildEnv)\n'
     '    if (options.env["OVIS_TELEMETRY_DEFAULT"] === "0" && offMark(this.offFile) === null) {\n'
     '      try { this.change({ enabled: false }); } catch (error) {\n'
     '        this.writable = false;\n'
     '        console.error(`telemetry: the default off could not be written, so nothing will be sent (${message(error)})`);\n'
     '      }\n'
     '    }\n  }\n', 1))

# omp and ph-cli go on the PATH the way the `ovis` command does
edit("apps/desktop/src/terminalCommand.ts",
    ("\nfunction addToProfile(", "\nexport function addToProfile(", 1))
edit("apps/desktop/scripts/build.ts",
    ('  writeFileSync(join(stage, "versions.json"), JSON.stringify({ hc: HC_VERSION }));\n',
     '  writeFileSync(join(stage, "versions.json"), JSON.stringify({ hc: HC_VERSION }));\n'
     '  // [local patch: protohub-connect] what the first start signs in to and phones come in through: named by the build, never by the source\n'
     '  const named = { url: checkedUrl(process.env["OVIS_PROTOHUB_URL"]?.trim() ?? ""), fallback: checkedUrl(process.env["OVIS_PROTOHUB_FALLBACK_URL"]?.trim() ?? ""), relay: originOf(process.env["OVIS_BUILD_RELAY_URL"]?.trim(), "wss:"), relayApp: originOf(process.env["OVIS_BUILD_RELAY_APP_URL"]?.trim(), "https:") };\n'
     '  for (const [name, value] of [["OVIS_PROTOHUB_URL", named.url], ["OVIS_PROTOHUB_FALLBACK_URL", named.fallback], ["OVIS_BUILD_RELAY_URL", named.relay], ["OVIS_BUILD_RELAY_APP_URL", named.relayApp]] as const) if (process.env[name]?.trim() && value === null) throw new Error(`${name} is not an address this build can use`);\n'
     '  if (named.url !== null || named.relay !== null) {\n'
     '    writeFileSync(join(stage, PROTOHUB_FILE), JSON.stringify(named));\n'
     '    cpSync(join(here, "omp"), join(stage, "omp"), { recursive: true });\n    const ccs = join(repo, "scripts", "install-ccs.sh");\n    if (existsSync(ccs)) cpSync(ccs, join(stage, "omp", "install-ccs.sh"));\n'
     '  }\n', 1),
    ('  const staging = platform === "mac" && process.env["OVIS_BUILD_STAGING"] === "1";\n',
     '  // [local patch: protohub-connect] with no Developer ID named, no certificate at all: electron-builder would take an\n'
     '  // Apple Development one from the keychain, whose name is its owner\'s e-mail. An ad-hoc seal is whole, so macOS offers\n'
     '  // Open Anyway; the hardened runtime would refuse Electron\'s own framework under it, there being no team to match\n'
     '  if (platform === "mac" && !process.env["CSC_LINK"] && !process.env["CSC_NAME"]) args.push("-c.mac.identity=-", "-c.mac.hardenedRuntime=false");\n'
     '  const staging = platform === "mac" && process.env["OVIS_BUILD_STAGING"] === "1";\n', 1),
    # its updates come from there too, unless the build names a feed
    ('  const feed = updateFeed(process.env, staging);\n',
     '  const hub = checkedUrl(process.env["OVIS_PROTOHUB_URL"]?.trim() ?? "");\n'
     '  const feed = updateFeed(process.env, staging) ?? (hub?.startsWith("https:") ? hub + UPDATES_PATH : null);\n', 1),
    # the updater compares numbers, and a change to the patches alone leaves package.json's as it is
    ('  const args = [join(repo, "node_modules", ".bin", `electron-builder',
     '  const release = process.env["OVIS_BUILD_VERSION"]?.trim() || version;\n'
     '  if (!/^\\d+\\.\\d+\\.\\d+$/.test(release)) throw new Error(`OVIS_BUILD_VERSION must be numbers as in 0.5.19001, not ${release}`);\n'
     '  const args = [join(repo, "node_modules", ".bin", `electron-builder', 1),
    ('`-c.extraMetadata.version=${version}`, `-c.${platform}.artifactName=Ovis-${platform}',
     '`-c.extraMetadata.version=${release}`, `-c.${platform}.artifactName=Ovis-${release === version ? "" : `${release}-`}${platform}', 1),
    ('const target = hostTarget();\n',
     '// [local patch: protohub-connect] an Apple silicon Mac builds for Intel too: OVIS_BUILD_ARCH=x64 (Rosetta runs the staged helper for its check)\n'
     'const target = hostTarget(process.platform, process.env["OVIS_BUILD_ARCH"]?.trim() || process.arch);\n', 1),
    ('import { updateFeed, writeStagingMarker } from "../src/stagingProfile.ts";\n',
     'import { updateFeed, writeStagingMarker } from "../src/stagingProfile.ts";\nimport { checkedUrl, originOf, PROTOHUB_FILE, UPDATES_PATH } from "../src/protohub.ts";\n', 1))
PY
