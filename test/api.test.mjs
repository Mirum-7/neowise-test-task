import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { createTriageServer } from "../server.mjs";

let server;
let baseUrl;

before(async () => {
  server = createTriageServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

async function post(body) {
  const response = await fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  return { status: response.status, body: await response.json() };
}

test("rejects invalid input through HTTP", async () => {
  const invalidBodies = [
    "{\"text\":\"\"}",
    "{\"text\":\"   \"}",
    "{}",
    "{\"text\":42}",
    "{\"text\":null}",
    "{bad json",
  ];

  for (const body of invalidBodies) {
    const reply = await post(body);
    assert.equal(reply.status, 400, body);
    assert.deepEqual(reply.body, { status: "invalid_input" }, body);
  }
});

test("returns ready for every supported topic", async () => {
  const cases = [
    ["Вопрос о доставке", "delivery"],
    ["Какая стоимость?", "pricing"],
    ["Другой вопрос", "other"],
  ];

  for (const [text, topic] of cases) {
    const reply = await post(JSON.stringify({ text }));
    assert.equal(reply.status, 200, text);
    assert.deepEqual(reply.body, {
      status: "ready",
      topic,
      draft: "Спасибо за обращение. Уточним детали заявки.",
    }, text);
  }
});

test("returns manual_review for model failures and invalid outputs", async () => {
  for (const marker of ["[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
    const reply = await post(JSON.stringify({ text: marker }));
    assert.equal(reply.status, 200, marker);
    assert.deepEqual(reply.body, {
      status: "manual_review",
      topic: null,
      draft: null,
    }, marker);
  }
});

test("aborts the model after 300 ms and returns manual_review", async () => {
  const startedAt = performance.now();
  const reply = await post(JSON.stringify({ text: "[timeout]" }));
  const elapsed = performance.now() - startedAt;

  assert.equal(reply.status, 200);
  assert.deepEqual(reply.body, {
    status: "manual_review",
    topic: null,
    draft: null,
  });
  assert.ok(elapsed < 1000, `timeout took ${elapsed} ms`);
});
