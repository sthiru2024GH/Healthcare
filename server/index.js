"use strict";

const http = require("node:http");
const { createHash, randomBytes, timingSafeEqual } = require("node:crypto");
const { readFile } = require("node:fs/promises");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const sessionLifetime = 8 * 60 * 60 * 1000;
const attemptWindow = 60 * 1000;
const maxAttempts = 10;

function hash(value) {
  return createHash("sha256").update(value, "utf8").digest();
}

function getConfig(env) {
  const username = env.PRESENTER_USERNAME;
  const password = env.PRESENTER_PASSWORD;
  if (!username || username.trim() !== username || username.length > 128) {
    throw new Error("PRESENTER_USERNAME must be set, without surrounding whitespace.");
  }
  if (!password || password.length < 24 || password.length > 256) {
    throw new Error("PRESENTER_PASSWORD must contain 24 to 256 characters; use a randomly generated secret.");
  }
  const originValue = env.APP_ORIGIN || env.RENDER_EXTERNAL_URL || "http://localhost:3000";
  const origin = new URL(originValue);
  if (!["http:", "https:"].includes(origin.protocol) || origin.origin !== originValue) {
    throw new Error("APP_ORIGIN must be an origin such as https://example.onrender.com, without a trailing slash.");
  }
  const production = env.NODE_ENV === "production";
  if (production && origin.protocol !== "https:") {
    throw new Error("Production requires an HTTPS APP_ORIGIN.");
  }
  return { usernameHash: hash(username), passwordHash: hash(password), origin: origin.origin, secure: production };
}

function createApp(config) {
  const sessions = new Map();
  let attempts = [];
  const cookieName = config.secure ? "__Host-medipulse-presenter" : "medipulse-presenter";

  function send(res, status, body, type = "text/plain; charset=utf-8", headers = {}) {
    res.writeHead(status, {
      "Content-Type": type,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      ...headers
    });
    res.end(body);
  }

  function tokenFrom(req) {
    const cookie = (req.headers.cookie || "").split(";").map(part => part.trim())
      .find(part => part.startsWith(`${cookieName}=`));
    return cookie ? cookie.slice(cookieName.length + 1) : "";
  }

  function isAuthenticated(req) {
    const token = tokenFrom(req);
    const expires = sessions.get(token);
    if (!expires) return false;
    if (expires <= Date.now()) {
      sessions.delete(token);
      return false;
    }
    return true;
  }

  function cookie(value, age) {
    return `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${config.secure ? "; Secure" : ""}`;
  }

  async function staticFile(res, file, contentType) {
    try {
      const body = await readFile(file);
      send(res, 200, body, contentType);
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "EISDIR") {
        send(res, 404, "Not found");
      } else {
        console.error("Unable to read a static file:", error);
        send(res, 500, "Unable to load the page.");
      }
    }
  }

  async function login(req, res) {
    if (req.headers.origin !== config.origin) {
      send(res, 403, "Invalid origin.");
      return;
    }
    const now = Date.now();
    attempts = attempts.filter(time => time > now - attemptWindow);
    if (attempts.length >= maxAttempts) {
      send(res, 429, "Too many sign-in attempts. Try again in a minute.", undefined, { "Retry-After": "60" });
      return;
    }
    attempts.push(now);
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] || "")) {
      send(res, 415, "Expected JSON.");
      return;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 4096) {
        send(res, 413, "Request too large.");
        return;
      }
      chunks.push(chunk);
    }
    let input;
    try {
      input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      send(res, 400, "Invalid request.");
      return;
    }
    if (!input || typeof input.username !== "string" || typeof input.password !== "string" ||
        input.username.length > 128 || input.password.length > 256) {
      send(res, 400, "Invalid request.");
      return;
    }
    const validUser = timingSafeEqual(hash(input.username), config.usernameHash);
    const validPassword = timingSafeEqual(hash(input.password), config.passwordHash);
    if (!validUser || !validPassword) {
      send(res, 401, "Incorrect username or password.");
      return;
    }
    attempts = [];
    for (const [token, expires] of sessions) {
      if (expires <= now) sessions.delete(token);
    }
    sessions.delete(tokenFrom(req));
    if (sessions.size >= 10) {
      send(res, 503, "Too many active presenter sessions. Sign out of another session or wait for it to expire.");
      return;
    }
    const token = randomBytes(32).toString("base64url");
    sessions.set(token, now + sessionLifetime);
    send(res, 200, "Signed in.", undefined, { "Set-Cookie": cookie(token, sessionLifetime / 1000) });
  }

  return async function handler(req, res) {
    try {
      const url = new URL(req.url, config.origin);
      if (url.pathname === "/presenter" && req.method === "GET") {
        await staticFile(res, path.join(__dirname, "presenter.html"), "text/html; charset=utf-8");
        return;
      }
      if (url.pathname === "/presenter.js" && req.method === "GET") {
        await staticFile(res, path.join(__dirname, "presenter.js"), "text/javascript; charset=utf-8");
        return;
      }
      if (url.pathname === "/presenter.css" && req.method === "GET") {
        await staticFile(res, path.join(__dirname, "presenter.css"), "text/css; charset=utf-8");
        return;
      }
      if (url.pathname === "/presenter/login" && req.method === "POST") {
        await login(req, res);
        return;
      }
      if (url.pathname === "/presenter/logout" && req.method === "POST") {
        if (req.headers.origin !== config.origin) {
          send(res, 403, "Invalid origin.");
          return;
        }
        sessions.delete(tokenFrom(req));
        send(res, 200, "Signed out.", undefined, { "Set-Cookie": cookie("", 0) });
        return;
      }
      if (!isAuthenticated(req)) {
        if (req.method === "GET" || req.method === "HEAD") {
          send(res, 302, "", undefined, { Location: "/presenter" });
        } else {
          send(res, 401, "Presenter sign-in required.");
        }
        return;
      }
      if (req.method !== "GET" && req.method !== "HEAD") {
        send(res, 405, "Method not allowed.", undefined, { Allow: "GET, HEAD" });
        return;
      }
      const requested = url.pathname === "/" ? "/index.html" : url.pathname;
      let file;
      let type;
      if (/^\/[a-z][a-z0-9-]*\.html$/.test(requested)) {
        file = path.join(root, requested.slice(1));
        type = "text/html; charset=utf-8";
      } else if (["/js/app.js", "/js/vitals-export.js", "/js/master-export.js"].includes(requested)) {
        file = path.join(root, "js", path.basename(requested));
        type = "text/javascript; charset=utf-8";
      } else if (requested === "/css/styles.css") {
        file = path.join(root, "css", "styles.css");
        type = "text/css; charset=utf-8";
      } else if (/^\/data\/[a-z0-9_]+\.csv$/.test(requested)) {
        file = path.join(root, "data", requested.slice("/data/".length));
        type = "text/csv; charset=utf-8";
      } else {
        send(res, 404, "Not found");
        return;
      }
      await staticFile(res, file, type);
    } catch (error) {
      console.error("Presenter server request failed:", error);
      if (!res.headersSent) send(res, 500, "Internal server error.");
      else res.destroy();
    }
  };
}

if (require.main === module) {
  try {
    const config = getConfig(process.env);
    const port = Number(process.env.PORT || 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be between 1 and 65535.");
    http.createServer(createApp(config)).listen(port, "0.0.0.0", () => {
      console.log(`MediPulse presenter server listening on port ${port}.`);
    });
  } catch (error) {
    console.error("Unable to start presenter server:", error.message);
    process.exitCode = 1;
  }
}

module.exports = { createApp, getConfig };
