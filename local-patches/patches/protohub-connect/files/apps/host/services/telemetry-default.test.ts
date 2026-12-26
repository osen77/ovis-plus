import { afterEach, expect, test } from "bun:test";
import { tempFolders } from "../../../packages/protocol/fs-test-helpers.ts";
import { NOTICE_VERSION } from "../../../packages/protocol/telemetry-notice.ts";
import { Telemetry } from "./telemetry.ts";

const newDir = tempFolders("telemetry-default-");
afterEach(newDir.removeAll);
const start = (stateDir: string, off = true) => new Telemetry({
  stateDir, version: "0.5.19", env: off ? { OVIS_TELEMETRY_DEFAULT: "0" } : {},
  fetch: (async () => { throw new Error("nothing may be sent"); }) as unknown as typeof fetch,
  previousVersion: () => null, setTimer: () => ({ clear: () => {} }),
}).status();

test("starts off, and the switch still turns it on for good", () => {
  const dir = newDir();
  expect(start(dir)).toMatchObject({ enabled: false, blocked_by_env: false });
  const again = new Telemetry({ stateDir: dir, version: "0.5.19", env: { OVIS_TELEMETRY_DEFAULT: "0" }, fetch, previousVersion: () => null, setTimer: () => ({ clear: () => {} }) });
  expect(again.change({ enabled: true }).enabled).toBe(true);
  expect(start(dir).enabled).toBe(true);
});

test("turns off an install from before it that nobody chose for", () => {
  const dir = newDir();
  expect(start(dir, false).enabled).toBe(true);
  new Telemetry({ stateDir: dir, version: "0.5.19", env: {}, fetch, previousVersion: () => null, setTimer: () => ({ clear: () => {} }) }).change({ notice_seen: true, notice_version: NOTICE_VERSION });
  expect(start(dir).enabled).toBe(false);
});
