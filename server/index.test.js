"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const { test } = require("node:test");
const { createApp, getConfig } = require("./index");

const username = "presenter";
const password = "a-random-test-password-123456";

async function setup(t) {
  const config = getConfig({ PRESENTER_USERNAME: username, PRESENTER_PASSWORD: password });
  const server = http.createServer(createApp(config));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  config.origin = origin;
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  return {
    origin,
    request: (pathname, options = {}) => fetch(`${origin}${pathname}`, { redirect: "manual", ...options }),
    login: (values = { username, password }, requestOrigin = origin) => fetch(`${origin}/presenter/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: requestOrigin },
      body: JSON.stringify(values)
    })
  };
}

test("configuration requires strong credentials and HTTPS in production", () => {
  assert.throws(() => getConfig({}), /PRESENTER_USERNAME/);
  assert.throws(() => getConfig({ PRESENTER_USERNAME: username, PRESENTER_PASSWORD: "short" }), /PRESENTER_PASSWORD/);
  assert.throws(() => getConfig({ PRESENTER_USERNAME: username, PRESENTER_PASSWORD: password, NODE_ENV: "production" }), /HTTPS/);
  const config = getConfig({ PRESENTER_USERNAME: username, PRESENTER_PASSWORD: password, NODE_ENV: "production", APP_ORIGIN: "https://demo.example" });
  assert.equal(config.secure, true);
});

test("presenter authentication protects files and supports sign-out", async t => {
  const app = await setup(t);
  const blocked = await app.request("/vitals.html");
  assert.equal(blocked.status, 302);
  assert.equal(blocked.headers.get("location"), "/presenter");
  assert.equal((await app.request("/presenter")).status, 200);
  assert.equal((await app.request("/presenter.css")).status, 200);
  assert.equal((await app.request("/presenter.js")).status, 200);
  assert.equal((await app.login({ username, password: "wrong" })).status, 401);
  assert.equal((await app.login({ username, password }, "https://other.example")).status, 403);
  const loggedIn = await app.login();
  assert.equal(loggedIn.status, 200);
  const cookie = loggedIn.headers.get("set-cookie").split(";")[0];
  assert.match(loggedIn.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
  const headers = { cookie };
  assert.equal((await app.request("/vitals.html", { headers })).status, 200);
  assert.equal((await app.request("/vitals-export.html", { headers })).status, 200);
  assert.equal((await app.request("/js/vitals-export.js", { headers })).status, 200);
  assert.equal((await app.request("/master-export.html", { headers })).status, 200);
  assert.equal((await app.request("/js/master-export.js", { headers })).status, 200);
  assert.equal((await app.request("/data/daily_vitals_reference_limits.csv", { headers })).status, 200);
  assert.equal((await app.request("/database/README.md", { headers })).status, 404);
  assert.equal((await app.request("/server/index.js", { headers })).status, 404);
  assert.equal((await app.request("/.env", { headers })).status, 404);
  assert.equal((await app.request("/presenter/logout", { method: "POST", headers: { ...headers, origin: "https://other.example" } })).status, 403);
  assert.equal((await app.request("/vitals.html", { headers })).status, 200);
  assert.equal((await app.request("/presenter/logout", { method: "POST", headers: { ...headers, origin: app.origin } })).status, 200);
  assert.equal((await app.request("/vitals.html", { headers })).status, 302);
});

test("failed attempts are rate limited", async t => {
  const app = await setup(t);
  for (let i = 0; i < 10; i++) {
    assert.equal((await app.login({ username, password: "wrong" })).status, 401);
  }
  const response = await app.login();
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "60");
});

test("production sessions use secure host-only cookies", async t => {
  const config = getConfig({
    PRESENTER_USERNAME: username,
    PRESENTER_PASSWORD: password,
    NODE_ENV: "production",
    APP_ORIGIN: "https://demo.example"
  });
  const server = http.createServer(createApp(config));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/presenter/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: config.origin },
    body: JSON.stringify({ username, password })
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie"), /^__Host-medipulse-presenter=.*; Path=\/; HttpOnly; SameSite=Strict; Max-Age=28800; Secure$/);
});
