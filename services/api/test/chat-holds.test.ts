import { expect, test } from "vitest";
import { ORIGIN, VirtualAuthenticator, signIn, startHarness } from "./harness.js";

// Only the hold and refusal half of the matrix. A future Code importer needs separate tests.
for (const guidedPreparation of [false, true]) {
  for (const preparedRelease of [false, true]) {
    test(`holding stays private with preparation=${guidedPreparation}, release=${preparedRelease}`, async () => {
      const h = await startHarness({
        guidedPreparation,
        preparedRelease,
        chat: {
          model: "fixture",
          provider: async function* () {
            yield "Inspect both logs.";
          },
        },
      });
      try {
        const key = new VirtualAuthenticator();
        const cookie = await signIn(h.app, key);
        const post = (url: string, payload: object = {}) =>
          h.app.inject({ method: "POST", url, payload, headers: { cookie, origin: ORIGIN } });
        const counts = async () =>
          (
            await h.db.query(
              "select (select count(*) from captures) c,(select count(*) from runs) r,(select count(*) from packages) p",
            )
          ).rows;
        for (const preset of ["light", "balanced", "everything"]) {
          const path = "/admin/commands/settings.default-signing-policy";
          const payload = { preset };
          const options = await post(path + "/options", { payload });
          expect(options.statusCode, options.body).toBe(200);
          const policy = await post(path, { payload, assertion: key.assert(options.json().options) });
          expect(policy.statusCode, policy.body).toBe(200);
          const before = await counts();
          const { id } = (await post("/chat/threads")).json();
          const { turnId } = (
            await post("/chat/threads/" + id + "/turns", { question: "Release evidence?", requestKey: "hold" })
          ).json();
          const result = await h.app.inject({ url: "/chat/turns/" + turnId + "/events", headers: { cookie } });
          expect(result.body).toContain("completed");
          const hold = () =>
            post("/chat/briefs/" + id + "/proposals", { turnId, title: "Release", body: "Inspect both logs." });
          const [a, b] = await Promise.all([hold(), hold()]);
          expect(a.json().state).toBe("held");
          expect(b.json()).toEqual(a.json());
          expect((await post("/chat/proposals/" + a.json().id + "/import")).statusCode).toBe(404);
          expect((await post("/chat/proposals/" + a.json().id + "/withdraw")).json().state).toBe("withdrawn");
          expect((await hold()).json().state).toBe("withdrawn");
          expect(await counts()).toEqual(before);
        }
      } finally {
        await h.stop();
      }
    }, 120000);
  }
}
