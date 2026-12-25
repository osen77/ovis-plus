import { describe, expect, test } from "bun:test";
import type { HerdrPane } from "../../../../packages/protocol/protocol.ts";
import { fromHit, marked, nearHit, openPane, plain, rankedProjects, resumeAgent, searchGroups, shownSessions, wholeTerms, when, type FoundSession, type Resumed } from "./sessionSearch.ts";

const now = new Date(2026, 11, 25, 12).getTime();
const session = (id: string, title: string, extra: Partial<FoundSession> = {}): FoundSession => ({ id, agent: "claude", title, project: "甲", at: now - 1000, text: "", ...extra });
const pane = (pane_id: string, id: string | null, label = ""): HerdrPane => ({ pane_id, workspace_id: "w", label, agent_session: id === null ? null : { agent: "claude", kind: "id", value: id } }) as unknown as HerdrPane;
const none = new Map<string, Resumed>();

describe("session search", () => {
  test("asks the PC through the app's own channel: a plain fetch from a phone tells the page's server what is searched", async () => {
    expect(await Bun.file(new URL("./sessionSearch.ts", import.meta.url)).text()).not.toMatch(/[^.\w]fetch\(/);
  });
  test("with no words: closed sessions only, scheduled ones counted apart", () => {
    const list = [session("open", "开着"), session("a", "关了"), ...["1", "2", "3"].map((id) => session(id, `盘前纪要每日自动生成的定时任务 ${id}`))];
    const shown = shownSessions(list, [pane("p", "open")], none, now);
    const ask = { sessions: shown, found: null, words: [], project: null };
    expect(searchGroups({ ...ask, scheduled: false })).toMatchObject({ hidden: 3, groups: [{ key: "closed", rows: [{ id: "a" }] }] });
    expect(searchGroups({ ...ask, scheduled: true }).groups[0]!.rows).toHaveLength(4);
    expect(searchGroups({ ...ask, scheduled: false, project: "乙" }).groups).toEqual([]);
  });
  test("the name given in Ovis is shown, and the stored one still finds it", () => {
    const shown = shownSessions([session("open", "原标题")], [pane("p", "open", "我的名字")], none, now);
    expect(shown[0]).toMatchObject({ title: "我的名字", pane: "p" });
    for (const term of ["原标题", "我的名字"]) expect(searchGroups({ sessions: shown, found: null, words: [term], project: null, scheduled: false }).groups[0]?.key).toBe("title");
  });
  test("text hits follow the titles, none twice", () => {
    const shown = shownSessions([session("a", "搜索 设计"), session("b", "别的")], [], none, now);
    const { groups } = searchGroups({ sessions: shown, found: shown, words: ["搜索"], project: null, scheduled: false });
    expect(groups.map((group) => [group.key, group.rows.map((row) => row.id)])).toEqual([["title", ["a"]], ["text", ["b"]]]);
  });
  test("a word before the same letters inside another, scheduled jobs last", () => {
    const found = [session("p", "甲", { text: "provisioned" }), session("w", "乙", { text: "装 ovis 补丁" }), session("t", "Ovis 安装")].map((row) => ({ ...shownSessions([row], [], none, now)[0]!, scheduled: false }));
    const job = { ...found[1]!, id: "job", scheduled: true };
    expect(searchGroups({ sessions: [], found: [job, ...found], words: ["ovis"], project: null, scheduled: false }).groups.flatMap((group) => group.rows.map((row) => row.id))).toEqual(["t", "w", "p", "job"]);
  });
  test("a session just resumed is open until its pane says otherwise", () => {
    const resumed = new Map([["a", { pane: "p", at: now }]]), a = session("a", "x");
    expect(openPane(a, [], resumed, now + 1000)).toBe("p");
    expect(openPane(a, [pane("p", null)], resumed, now + 1e7)).toBe("p");
    expect(openPane(a, [pane("p", "other")], resumed, now)).toBeNull();
    expect(openPane(a, [], resumed, now + 60_000)).toBeNull();
  });
  test("projects by recent use", () => {
    const shown = shownSessions([session("a", "一", { project: "旧", at: now - 20 * 864e5 }), session("b", "二", { project: "旧", at: now - 21 * 864e5 }), session("c", "三", { project: "新" })], [], none, now);
    expect(rankedProjects(shown, now)).toEqual(["新", "旧"]);
  });
  test("each agent resumes in its own words", () => {
    expect((["claude", "codex", "agy", "omp"] as const).map((agent) => resumeAgent({ id: "x", agent }).args[0])).toEqual(["--resume", "resume", "--conversation", "--resume"]);
  });
  test("markdown signs are left out, words are not", () => {
    expect(plain("## 标题\n**粗** `码` [名字](https://a.b/c_(d)) snake__case\n| 甲 | 乙 |\n|---|---|\n| 1 | 2 |\n```ts\nlet a\n```")).toBe("标题\n粗 码 名字 snake__case\n甲 · 乙\n1 · 2\nlet a");
  });
  test("marks and cuts", () => {
    expect(marked("a.B aXb", ["a.b"])).toEqual([{ text: "a.B", hit: true }, { text: " aXb", hit: false }]);
    expect(fromHit(`${"长".repeat(50)}命中`, ["命中"], 3)).toBe("…长长长命中");
    expect(nearHit("前文 命中 后文", ["命中"])).toBe("前文 命中 后文");
    expect([when(now - 5000, now), when(now - 3 * 36e5, now), when(now - 864e5, now), when(new Date(2025, 0, 2).getTime(), now)]).toEqual(["刚刚", "3 小时前", "昨天", "2025年1月2日"]);
  });
  test("a word is found whatever its spaces, its hyphens, or the order of its parts", () => {
    const titles = ["ph-cli 集成 Figma 导出功能", "herdr-web-ui 升级", "重命名标签同步到会话", "只说切换模型", "别的事"];
    const shown = shownSessions(titles.map((title, at) => session(String(at), title)), [], none, now);
    const found = (query: string) => searchGroups({ sessions: shown, found: null, words: wholeTerms(query), project: null, scheduled: false }).groups.flatMap((group) => group.rows.map((row) => row.id));
    expect(found("Figma导出")).toEqual(["0"]);
    expect(found("导出figma")).toEqual(["0"]);
    expect(found("herdr web ui")).toEqual(["1"]);
    expect(found("herdrwebui")).toEqual(["1"]);
    expect(found("会话重命名")).toEqual(["2"]);
    expect(found("聊天栏切换模型")).toEqual(["3"]);
    expect(found("figma搜索")).toEqual([]);
  });
  test("an old session found by its title stands among the titles", () => {
    const old = shownSessions([session("old", "很久以前的 Figma 导出")], [], none, now);
    expect(searchGroups({ sessions: [], found: old, words: ["figma导出"], project: null, scheduled: false }).groups.map((group) => [group.key, group.rows.length])).toEqual([["title", 1]]);
  });
});
