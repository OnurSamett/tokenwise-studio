import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assertNotRealHomeInTests } from "./projectpath.js";

const PROVIDERS = Object.freeze({
  kimi: { name: "Kimi", base: "https://api.moonshot.ai/v1" },
  deepseek: { name: "DeepSeek", base: "https://api.deepseek.com" },
  custom: { name: "Custom" },
});
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const ROLES = new Set(["system", "user", "assistant"]);
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

function error(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function cleanField(value, maxLength) {
  if (typeof value !== "string" || /[\x00-\x1f\x7f]/.test(value)) return "";
  const text = value.trim();
  return text.length <= maxLength ? text : "";
}

function normalizeBase(base) {
  if (typeof base !== "string" || base.length > 2048 || /[\s\\?#]/.test(base) || !/^https?:\/\//i.test(base)) {
    throw error("Enter an HTTPS API base URL or a local loopback URL without a query or fragment.");
  }
  let url;
  try { url = new URL(base); }
  catch { throw error("Enter a valid provider API base URL."); }
  if (url.username || url.password || base.split("/")[2].includes("@") ||
      (url.protocol === "http:" && !LOOPBACK.has(url.hostname))) {
    throw error("Enter an HTTPS API base URL or a local loopback URL without credentials.");
  }
  return url.href.replace(/\/+$/, "");
}

function validate(input, previous) {
  const provider = input.provider ?? previous?.provider;
  if (typeof provider !== "string" || !Object.hasOwn(PROVIDERS, provider)) throw error("Choose Kimi, DeepSeek, or a custom provider.");
  const preset = PROVIDERS[provider];
  const sameProvider = previous?.provider === provider;
  const name = cleanField(input.name ?? (sameProvider ? previous.name : preset.name), 100) || preset.name;
  const base = normalizeBase(input.base || (sameProvider ? previous.base : preset.base));
  const model = cleanField(input.model ?? previous?.model, 256);
  if (!model || /\s/.test(model)) throw error("Enter the provider's model ID.");
  const reuseKey = input.key === undefined || input.key === "";
  if (reuseKey && (!sameProvider || base !== previous.base)) {
    throw error("Enter an API key for this provider endpoint.");
  }
  const key = reuseKey ? previous.key : input.key;
  if (typeof key !== "string" || !/^[\x21-\x7e]{1,4096}$/.test(key)) {
    throw error("Enter an API key without spaces or control characters.");
  }
  return { provider, name, base, model, key };
}

function directory(create = false) {
  assertNotRealHomeInTests();
  const appDir = path.join(os.homedir(), ".tokenwise-studio");
  const vault = path.join(appDir, "provider-credentials");
  if (create) {
    fs.mkdirSync(appDir, { mode: 0o700, recursive: true });
  }
  const appStat = fs.lstatSync(appDir);
  if (!appStat.isDirectory() || !ownerAccess(appStat, 0o022)) throw new Error("Unsafe provider storage directory.");
  if (create) {
    try { fs.mkdirSync(vault, { mode: 0o700 }); }
    catch (err) { if (err.code !== "EEXIST") throw err; }
  }
  const vaultStat = fs.lstatSync(vault);
  if (!vaultStat.isDirectory() || !ownerAccess(vaultStat, 0o077)) throw new Error("Unsafe provider storage directory.");
  return vault;
}

function ownerAccess(stat, deniedPermissions) {
  return process.platform === "win32" || (stat.uid === process.getuid() && (stat.mode & deniedPermissions) === 0);
}

function readEntry(vault, id) {
  const file = path.join(vault, `${id}.key`);
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
  const fd = fs.openSync(file, flags);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || !ownerAccess(stat, 0o077) || stat.nlink !== 1 || stat.size > 16 * 1024) {
      throw new Error("Unsafe provider credentials file.");
    }
    return { id, ...validate(JSON.parse(fs.readFileSync(fd, "utf8"))) };
  } finally {
    fs.closeSync(fd);
  }
}

function writeEntry(vault, entry) {
  const target = path.join(vault, `${entry.id}.key`);
  const temporary = path.join(vault, `.${randomUUID()}.tmp.key`);
  const fd = fs.openSync(temporary, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(fd, `${JSON.stringify(entry)}\n`);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temporary, target);
  } catch (err) {
    fs.rmSync(temporary, { force: true });
    throw err;
  }
}

function publicEntry({ id, provider, name, base, model }) {
  return { id, provider, name, base, model };
}

function checkId(id) {
  if (typeof id !== "string" || !ID.test(id)) throw error("Invalid provider connection ID.");
}

function loadConnection(id) {
  checkId(id);
  try {
    return readEntry(directory(), id);
  } catch (err) {
    if (err.code === "ENOENT") throw error("Provider connection not found.", 404);
    throw error("Could not read the provider connection.", 500);
  }
}

export async function listConnections() {
  try {
    const vault = directory();
    const entries = fs.readdirSync(vault).filter((name) => name.endsWith(".key") && ID.test(name.slice(0, -4)));
    const connections = [];
    for (const name of entries) {
      // One unreadable, unsafe or invalid file must not take the whole list down: skip it.
      try { connections.push(publicEntry(readEntry(vault, name.slice(0, -4)))); }
      catch { /* skipped */ }
    }
    return connections.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw error("Could not list provider connections.", 500);
  }
}

export async function saveConnection(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw error("Enter provider connection details.");
  const previous = input.id ? loadConnection(input.id) : null;
  const entry = { id: previous?.id || randomUUID(), ...validate(input, previous) };
  try { writeEntry(directory(true), entry); }
  catch { throw error("Could not save the provider connection.", 500); }
  return publicEntry(entry);
}

export async function deleteConnection(id) {
  checkId(id);
  try {
    fs.unlinkSync(path.join(directory(), `${id}.key`));
    return true;
  } catch (err) {
    if (err.code === "ENOENT") return false;
    throw error("Could not delete the provider connection.", 500);
  }
}

async function parseResponse(response) {
  if (!response.body) throw error("The provider returned an empty response.", 502);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let json = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw error("The provider response exceeds the size limit.", 502);
      }
      json += decoder.decode(value, { stream: true });
    }
    return JSON.parse(json + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}

async function request(connection, resource, { body, signal, timeout }) {
  const deadline = AbortSignal.timeout(timeout);
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  deadline.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  try {
    const headers = { Authorization: `Bearer ${connection.key}`, Accept: "application/json" };
    if (body) headers["Content-Type"] = "application/json";
    const response = await fetch(`${connection.base}/${resource}`, {
      method: body ? "POST" : "GET",
      headers,
      body,
      redirect: "manual",
      signal: controller.signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status >= 300 && response.status < 400) throw error("The provider endpoint redirects. Enter its final API base URL.", 502);
      if (response.status === 401 || response.status === 403) throw error("The provider rejected the API key or denied access.", response.status);
      if (response.status === 429) throw error("The provider rate limit or quota was reached.", 429);
      throw error(`The provider request failed (HTTP ${response.status}).`, 502);
    }
    return await parseResponse(response);
  } catch (err) {
    if (signal?.aborted) throw Object.assign(error("The provider request was cancelled.", 499), { name: "AbortError" });
    if (deadline.aborted) throw error("The provider request timed out.", 504);
    if (err.status) throw err;
    throw error("The provider could not be reached or returned invalid JSON.", 502);
  } finally {
    signal?.removeEventListener("abort", abort);
    deadline.removeEventListener("abort", abort);
  }
}

export async function testConnection(id) {
  const connection = loadConnection(id);
  const body = await request(connection, "models", { timeout: 10_000 });
  if (!Array.isArray(body?.data)) throw error("The provider returned an invalid model list.", 502);
  if (!body.data.some((item) => item?.id === connection.model)) {
    throw error("The configured model was not found in the provider's model list.", 422);
  }
  return { ok: true };
}

export async function runConnectedChat(id, { messages, signal } = {}) {
  const connection = loadConnection(id);
  if (!Array.isArray(messages) || !messages.every((item) => ROLES.has(item?.role) && typeof item.content === "string") ||
      !messages.some((item) => item.role === "user" && item.content.trim())) {
    throw error("Enter a message for this provider.");
  }
  const body = JSON.stringify({
    model: connection.model,
    messages: messages.map(({ role, content }) => ({ role, content })),
    stream: false,
  });
  const reply = await request(connection, "chat/completions", { body, signal, timeout: 180_000 });
  const content = reply?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) throw error("The provider returned no text.", 502);
  return content.replaceAll(connection.key, "[redacted]");
}
