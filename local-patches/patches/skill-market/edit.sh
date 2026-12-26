#!/bin/bash
# 设置里多一页「技能市场」：从登录的 ProtoHub 拿目录，点一下就把技能或 MCP 装到这台电脑上。
# 没有登录地址的版本不显示这一页。地址和凭据文件由桌面版告诉服务（protohub-connect 补丁的 marketEnv）。
set -euo pipefail
/usr/bin/python3 -I - <<'PY'
from pathlib import Path

def edit(path, *changes):
    p = Path(path); s = p.read_text()
    for old, new in changes:
        if s.count(old) != 1:
            raise SystemExit(f"skill-market: {path}: expected 1 of {old[:70]!r}, found {s.count(old)}")
        s = s.replace(old, new)
    p.write_text(s)

TAG = "// [local patch: skill-market] "

edit("apps/host/services/agent-skills.ts",
    ('function roots({ home, env }: AgentSkillPlaces)', 'export function roots({ home, env }: Pick<AgentSkillPlaces, "home" | "env">)'))
edit("apps/host/routes/asked-routes.ts",
    ('import { handleAgentSkillsRequest } from "./agent-skills-routes.ts";\n',
     'import { handleAgentSkillsRequest } from "./agent-skills-routes.ts";\n'
     'import { handleMarketRequest } from "./market-routes.ts";\n'
     'import { roots as skillFolders } from "../services/agent-skills.ts";\n'
     'import { ompConfigDir } from "../agents/omp/omp.ts";\n'
     'import { captureAgentCommand } from "../panes/agent-catalog-detect.ts";\n'),
    ('  if (agentSkillsResponse) return agentSkillsResponse;\n',
     '  if (agentSkillsResponse) return agentSkillsResponse;\n\n'
     '  ' + TAG + 'Settings › Skill market\n'
     '  const marketResponse = await handleMarketRequest(request, url, () => {\n'
     '    const user = options.agentSkillsUser ?? { home: homedir(), env: process.env };\n'
     '    return {\n'
     '      ...user, skillFolders: skillFolders(user).map(({ dir }) => dir),\n'
     '      ompDir: ompConfigDir([], Object.entries(user.env).map(([name, value]) => `${name}=${value ?? ""}`), user.home),\n'
     '      find: (program) => agentDetector.executable(program, [], catalogPlatform(process.platform)),\n'
     '      version: async (program, env) => (await captureAgentCommand(program, ["--version"], { timeoutMs: 15_000, stdoutBytes: 4_096, env })).stdout,\n'
     '    };\n'
     '  }, (seconds) => ctx.timeout(request, seconds));\n'
     '  if (marketResponse) return marketResponse;\n'))

edit("apps/web/src/lib/paletteSettings.ts",
    ('"agents" | "shortcuts"', '"agents" | "market" | "shortcuts"'),
    ('    { id: "shortcuts", label: t("Shortcuts"),',
     '    { id: "market", label: t("Skill market"), aliases: "skills mcp figma market" },\n    { id: "shortcuts", label: t("Shortcuts"),'))
edit("apps/web/src/lib/settingsPages.ts",
    ('import { Bell, Bot,', 'import { Bell, Blocks, Bot,'),
    ('import { useTouchPhone } from "../components/SettingsControls.tsx";\n',
     'import { useTouchPhone } from "../components/SettingsControls.tsx";\nimport { useMarketOffered } from "./market.ts";\n'),
    ('  { id: "permissions", icon: ShieldCheck, group: "agents" },\n',
     '  { id: "market", icon: Blocks, group: "agents" },\n  { id: "permissions", icon: ShieldCheck, group: "agents" },\n'),
    ('/** The pages this device lists: no Shortcuts on a phone. */', '/** The pages this device lists: no Shortcuts on a phone, a Skill market only where there is one. */'),
    ('  return useMemo(() => SETTINGS_PAGES.filter(({ id }) => id !== "shortcuts" || !phone), [phone]);\n',
     '  const market = useMarketOffered();\n'
     '  return useMemo(() => SETTINGS_PAGES.filter(({ id }) => (id !== "shortcuts" || !phone) && (id !== "market" || market)), [phone, market]);\n'))
edit("apps/web/src/components/SettingsDialog.tsx",
    ('import { ExperimentalPage } from "./SettingsExperimentalPage.tsx";\n',
     'import { ExperimentalPage } from "./SettingsExperimentalPage.tsx";\nimport { MarketPage } from "./SettingsMarketPage.tsx";\n'),
    ('id === "agents" ? "Agents" : ', 'id === "agents" ? "Agents" : id === "market" ? "Skill market" : '),
    ('      case "shortcuts": return <ShortcutsPage />;\n',
     '      case "market": return <MarketPage watching={auth?.role === "watch"} />;\n      case "shortcuts": return <ShortcutsPage />;\n'))

KEYS = ["Skill market", "Update it", "Market skills", "Nothing here yet.", "Installed. New chats can use it.", "Connect {name}", "Get one from {name}",
        "Couldn't reach the skill market. Try again.", "Sign in to ProtoHub again to use the skill market.", "The skill market no longer has this one.",
        "The download did not pass its check, so nothing was installed.", "One with the same name is already here, so nothing was changed: {path}",
        "Install Oh My Pi first.", "OMP's MCP settings could not be read, so nothing was changed: {path}", "Check the key and paste it again.",
        "It did not start, so nothing was installed. Check the network and try again."]
WORDS = {
    "zh": ["技能市场", "更新", "技能", "这里还没有内容。", "装好了，新开的对话就能用。", "连接 {name}", "去 {name} 生成",
           "暂时连不上技能市场，请重试。", "要重新登录 ProtoHub 才能使用技能市场。", "技能市场里已经没有这一项了。",
           "下载的内容没通过检查，没有安装。", "已经有同名的了，没有动它：{path}",
           "请先安装 Oh My Pi。", "读不懂 OMP 的 MCP 配置，没有动它：{path}", "请检查后重新粘贴。",
           "没能启动，所以没有安装。请检查网络后重试。"],
    "ja": ["スキルマーケット", "更新", "スキル", "まだ何もありません。", "インストールしました。新しいチャットで使えます。", "{name} に接続", "{name} で発行",
           "スキルマーケットに接続できません。もう一度お試しください。", "スキルマーケットを使うには ProtoHub にもう一度サインインしてください。", "スキルマーケットにこの項目はもうありません。",
           "ダウンロードが検査に通らなかったため、インストールしていません。", "同じ名前のものがすでにあるため、変更していません: {path}",
           "先に Oh My Pi をインストールしてください。", "OMP の MCP 設定を読めないため、変更していません: {path}", "キーを確認して、もう一度貼り付けてください。",
           "起動しなかったため、インストールしていません。ネットワークを確認して、もう一度お試しください。"],
    "ko": ["스킬 마켓", "업데이트", "스킬", "아직 아무것도 없습니다.", "설치했습니다. 새 채팅에서 쓸 수 있습니다.", "{name} 연결", "{name}에서 발급",
           "스킬 마켓에 연결할 수 없습니다. 다시 시도하세요.", "스킬 마켓을 쓰려면 ProtoHub에 다시 로그인하세요.", "스킬 마켓에 이 항목이 더는 없습니다.",
           "다운로드가 검사를 통과하지 못해 설치하지 않았습니다.", "같은 이름이 이미 있어 바꾸지 않았습니다: {path}",
           "먼저 Oh My Pi를 설치하세요.", "OMP의 MCP 설정을 읽을 수 없어 바꾸지 않았습니다: {path}", "키를 확인하고 다시 붙여 넣으세요.",
           "시작되지 않아 설치하지 않았습니다. 네트워크를 확인하고 다시 시도하세요."],
}
for code, words in WORDS.items():
    assert len(words) == len(KEYS)
    head = "const BASE: Record<string, string> = {\n"
    lines = "".join(f'  "{key}": "{word}",\n' for key, word in zip(KEYS, words))
    edit(f"apps/web/src/lib/i18n.{code}.ts", (head, f"{head}  {TAG}components/SettingsMarketPage.tsx, lib/market.ts\n{lines}"))
PY
