/** [local patch: home-screen-pairing] The route and the PAIR of a Home Screen icon's ticket, through real protected channels. */
import { afterEach, expect, it } from "bun:test";
import { bounded, relayConnection, relayDevice, relayFixture } from "./test-helpers.ts";

const fixtures: ReturnType<typeof relayFixture>[] = [];
afterEach(async () => { for (const item of fixtures.splice(0)) await item.close(); });
const guard: [string, string][] = [["content-type", "application/json"], ["x-herdr-update", "1"]];

async function setUp(role: "drive" | "watch" = "drive") {
  const f = relayFixture(false, { accountOpensAll: true });
  fixtures.push(f);
  const phone = await relayDevice(f, role), link = await relayConnection(f);
  await link.auth(phone);
  const ask = async (body: unknown, headers = guard): Promise<Response> => {
    const { stream, response } = link.open("/api/relay/home", { method: "POST", headers, body: "stream" });
    // a refusal may stop the upload before it is read
    void stream.sendBody(new Response(JSON.stringify(body)).body ?? new ReadableStream()).catch(() => {});
    return await response;
  };
  return { f, phone, ask };
}

it("gives a paired phone a ticket that lets its icon in, once, with a key of its own", async () => {
  const { f, phone, ask } = await setUp();
  const answer = await ask({});
  expect(answer.status).toBe(200);
  const { ticket } = await answer.json() as { ticket: string };
  expect((await (await ask({ renew: ticket })).json() as { ticket: string }).ticket).toBe(ticket);

  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const publicKey = Buffer.from(await crypto.subtle.exportKey("spki", keys.publicKey)).toString("base64url");
  const icon = await relayConnection(f);
  const paired = await icon.pair(ticket, publicKey);
  expect(paired).toMatchObject({ role: "drive" });
  expect(paired.device_id).not.toBe(phone.id);
  // its later opens sign in with the key it paired
  const again = await relayConnection(f);
  expect((await again.auth({ keys, publicKey, id: paired.device_id })).device_id).toBe(paired.device_id);

  const second = await relayConnection(f);
  void second.pair(ticket, (await relayDevice(relayFixtureFor())).publicKey).catch(() => {});
  expect(await bounded(second.serverError)).toBe("auth_failed");
  expect(f.app.context.services.devices.list(null)).toHaveLength(2);
});

/** another PC, for a key this one never saw */
function relayFixtureFor() { const f = relayFixture(); fixtures.push(f); return f; }

it("refuses a phone that only watches, a request that is not the app's, and one from this PC itself", async () => {
  const watch = await setUp("watch");
  expect((await watch.ask({})).status).toBe(403);
  const drive = await setUp();
  expect((await drive.ask({}, [["content-type", "application/json"]])).status).toBe(403);
  expect((await drive.ask({ renew: 1 })).status).toBe(400);
  const local = await fetch(`http://127.0.0.1:${drive.f.app.port}/api/relay/home`, { method: "POST", headers: guard, body: "{}" });
  expect(local.status).toBe(403);
  expect(await local.json()).toMatchObject({ error: { code: "relay_only" } });
});
