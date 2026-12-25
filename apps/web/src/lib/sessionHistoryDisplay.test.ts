import { describe, expect, it } from "bun:test";

import type { HerdrPane } from "../../../../packages/protocol/protocol.ts";
import { sessionRowDisplay, type SessionHistoryRowWithLast } from "./sessionHistoryDisplay.ts";

const baseRow = (overrides: Partial<SessionHistoryRowWithLast> = {}): SessionHistoryRowWithLast => ({
  id: "00000000-0000-4000-8000-000000000001",
  title: null,
  firstMessage: "first ask",
  lastMessage: "latest ask",
  startedAt: "2026-10-01T09:00:00.000Z",
  updatedAt: "2026-10-01T10:00:00.000Z",
  resume: null,
  ...overrides,
});

const basePane = (overrides: Partial<HerdrPane> = {}): HerdrPane => ({
  pane_id: "p1",
  tab_id: "t1",
  workspace_id: "w1",
  title: "✳ Claude Code",
  agent: "claude",
  agent_status: "idle",
  agent_session: { agent: "claude", kind: "id", value: "00000000-0000-4000-8000-000000000001" },
  focused: false,
  ...overrides,
} as HerdrPane);

describe("sessionRowDisplay", () => {
  it("prefers row.title and shows latest user message as detail", () => {
    const out = sessionRowDisplay({
      row: baseRow({ title: "手机通知监听", lastMessage: "看不到付款人的信息吗\n补充一行" }),
      panes: [],
      workspaceId: "w1",
      agent: "claude",
      shown: undefined,
    });
    expect(out).toEqual({
      title: "手机通知监听",
      detail: "看不到付款人的信息吗 补充一行",
      isId: false,
    });
  });

  it("prefers custom pane label from an open pane, matching Inbox", () => {
    const pane = basePane({ label: "我的自定义名称", title: "✳ Old Title" });
    const out = sessionRowDisplay({
      row: baseRow({ title: "Stored Title", lastMessage: "latest ask" }),
      panes: [pane],
      workspaceId: "w1",
      agent: "claude",
      shown: undefined,
    });
    expect(out).toEqual({
      title: "我的自定义名称",
      detail: "latest ask",
      isId: false,
    });
  });

  it("uses cleaned live pane title when stored title is absent, but ignores generic agent names", () => {
    const titledPane = basePane({ title: "✳ Live Session Topic" });
    expect(sessionRowDisplay({
      row: baseRow({ title: null, lastMessage: "recent msg" }),
      panes: [titledPane],
      workspaceId: "w1",
      agent: "claude",
      shown: titledPane,
    })).toEqual({
      title: "Live Session Topic",
      detail: "recent msg",
      isId: false,
    });

    const termTitledPane = basePane({ title: null, terminal_title_stripped: "Terminal Topic" });
    expect(sessionRowDisplay({
      row: baseRow({ title: null, lastMessage: "recent msg" }),
      panes: [termTitledPane],
      workspaceId: "w1",
      agent: "claude",
      shown: termTitledPane,
    })).toEqual({
      title: "Terminal Topic",
      detail: "recent msg",
      isId: false,
    });

    const genericPane = basePane({ title: "✳ Claude Code" });
    expect(sessionRowDisplay({
      row: baseRow({ title: null, lastMessage: "recent msg" }),
      panes: [genericPane],
      workspaceId: "w1",
      agent: "claude",
      shown: genericPane,
    })).toEqual({
      title: "recent msg",
      detail: null,
      isId: false,
    });
  });

  it("falls back to id with isId=true when no title or message exists", () => {
    expect(sessionRowDisplay({
      row: baseRow({ title: null, firstMessage: null, lastMessage: null }),
      panes: [],
      workspaceId: "w1",
      agent: "claude",
      shown: undefined,
    })).toEqual({
      title: "00000000-0000-4000-8000-000000000001",
      detail: null,
      isId: true,
    });
  });
});
