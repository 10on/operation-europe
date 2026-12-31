// Local server of dist/ for the page and the tests; listens on this computer only.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const dist = resolve(fileURLToPath(new URL("../dist", import.meta.url)));
const TYPES = { ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8" };

/** `replace`: path -> text to answer instead of the file, null for "not found"; for the tests. */
export function serve(port = 0, replace = {}) {
  const server = createServer(async (request, response) => {
    try {
      const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
      if (Object.hasOwn(replace, path)) { response.writeHead(replace[path] === null ? 404 : 200).end(replace[path] ?? ""); return; }
      const file = resolve(join(dist, path.endsWith("/") ? path + "index.html" : path));
      if (!file.startsWith(dist + sep)) throw new Error("outside dist");
      const body = await readFile(file);
      response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
    } catch {
      response.writeHead(404).end("not found");
    }
  });
  return new Promise((done, fail) => server.once("error", fail).listen(port, "127.0.0.1", () => done(server)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await serve(Number(process.env.PORT ?? 8120));
  console.log(`http://127.0.0.1:${server.address().port}/`);
}
