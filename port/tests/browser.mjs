// Drives a page of dist/ in the installed Edge or Chrome without a window, through the DevTools protocol.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { serve } from "../tools/serve.mjs";

const PLACES = [process.env.BROWSER_PATH, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium", "/usr/bin/google-chrome"];

export async function until(what, check, seconds = 20) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(30)) { const v = await check(); if (v) return v; }
  throw new Error(`waited ${seconds} s for: ${what}`);
}

/** One page; `replace` changes answers of the server and may be edited between openings. */
export async function openBrowser({ width = 1200, height = 800 } = {}) {
  const program = PLACES.find((p) => p && existsSync(p));
  if (!program) throw new Error("no Edge or Chrome found: set BROWSER_PATH");
  const replace = {}, server = await serve(0, replace), base = `http://127.0.0.1:${server.address().port}`, profile = mkdtempSync(join(tmpdir(), "oe-port-"));
  const child = spawn(program, ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=0", `--user-data-dir=${profile}`, `--window-size=${width},${height}`, "about:blank"], { stdio: "ignore" });
  const waiting = new Map(), errors = [];
  let socket, id = 0;
  const send = (method, params = {}) => new Promise((done, fail) => { waiting.set(++id, { done, fail }); socket.send(JSON.stringify({ id, method, params })); });
  const close = async () => {
    try { await Promise.race([send("Browser.close"), sleep(2000)]); } catch { /* it never started */ }
    if (child.exitCode === null) await Promise.race([new Promise((r) => child.once("exit", r)), sleep(3000)]);
    if (child.exitCode === null) child.kill();
    server.closeAllConnections(); server.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  };
  try {
    const file = join(profile, "DevToolsActivePort");
    const port = await until("the browser", () => existsSync(file) && readFileSync(file, "utf8").split("\n")[0]);
    const target = await until("a page", async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"));
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((done, fail) => { socket.onopen = done; socket.onerror = fail; });
    socket.onmessage = ({ data }) => {
      const m = JSON.parse(data), w = waiting.get(m.id);
      if (w) { waiting.delete(m.id); m.error ? w.fail(new Error(m.error.message)) : w.done(m.result); }
      if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    };
    await send("Runtime.enable"); await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  } catch (error) { await close(); throw error; }
  const run = async (code) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression: code, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const mouse = (type, x, y, more = {}) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseWheel" ? "none" : "left", buttons: type === "mouseMoved" ? 1 : 0, clickCount: 1, ...more });
  return {
    replace, errors, run, close, mouse,
    /** Loads the page afresh and waits until it shows a menu, a campaign or a failure. */
    async open(hash = "") {
      await send("Page.navigate", { url: "about:blank" });
      await send("Page.navigate", { url: `${base}/${hash}` });
      const state = await until("the page", () => run(`document.readyState === "complete" && document.body.dataset.state !== "loading" && document.body.dataset.state`));
      if (state === "campaign") await until("the map", () => run(`document.querySelector("#map").dataset.view`));
      return state;
    },
    async click(x, y) { await mouse("mousePressed", x, y); await mouse("mouseReleased", x, y); },
    async key(key) { await send("Input.dispatchKeyEvent", { type: "keyDown", key }); await send("Input.dispatchKeyEvent", { type: "keyUp", key }); },
    screenshot: async () => Buffer.from((await send("Page.captureScreenshot")).data, "base64"),
    resize: (w, h) => send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false }),
  };
}
