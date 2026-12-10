const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");
const ABOUT_DIR = path.join(__dirname, "about");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp"
};

function serveFile(res, filePath) {
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(err.code === "ENOENT" ? 404 : 500, {
        "Content-Type": "text/plain; charset=utf-8"
      });
      res.end(err.code === "ENOENT" ? "Not Found" : "Internal Server Error");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-store"
    });
    res.end(content);
  });
}

function resolveSafePath(baseDir, urlPath) {
  const cleanPath = decodeURIComponent(urlPath.split("?")[0]);
  const resolved = path.resolve(baseDir, "." + cleanPath);
  const rootWithSep = baseDir.endsWith(path.sep) ? baseDir : baseDir + path.sep;
  if (resolved !== baseDir && !resolved.startsWith(rootWithSep)) {
    return null;
  }
  return resolved;
}

const server = http.createServer((req, res) => {
  const rawUrl = req.url || "/";
  const cleanPath = decodeURIComponent(rawUrl.split("?")[0]);

  if (cleanPath === "/favicon.ico") {
    const icoPath = path.join(PUBLIC_DIR, "favicon.ico");
    if (fs.existsSync(icoPath)) {
      return serveFile(res, icoPath);
    }
    res.writeHead(204);
    return res.end();
  }

  if (cleanPath === "/about" || cleanPath === "/about/") {
    return serveFile(res, path.join(ABOUT_DIR, "about.html"));
  }

  if (cleanPath.startsWith("/about/")) {
    const subPath = cleanPath.slice("/about".length) || "/about.html";
    const filePath = resolveSafePath(ABOUT_DIR, subPath);
    if (!filePath) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Forbidden");
    }
    return serveFile(res, filePath);
  }

  const publicTarget = cleanPath === "/" ? "/index.html" : cleanPath;
  const filePath = resolveSafePath(PUBLIC_DIR, publicTarget);
  if (!filePath) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Forbidden");
  }

  return serveFile(res, filePath);
});

const wss = new WebSocketServer({ server });

function broadcastPlayerCount() {
  const msg = JSON.stringify({
    type: "player_count",
    count: wss.clients.size
  });

  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) {
      client.send(msg);
    }
  }
}

wss.on("connection", (ws) => {
  broadcastPlayerCount();

  ws.on("message", (rawData) => {
    let parsed = null;
    try {
      parsed = JSON.parse(rawData.toString());
    } catch (_err) {
      return;
    }

    if (!parsed || typeof parsed.type !== "string") return;

    if (parsed.type === "player_guess" || parsed.type === "state_sync") {
      const forwardMsg = JSON.stringify(parsed);
      for (const client of wss.clients) {
        if (client !== ws && client.readyState === client.OPEN) {
          client.send(forwardMsg);
        }
      }
    }
  });

  ws.on("close", () => {
    broadcastPlayerCount();
  });
});

server.listen(PORT, () => {
  console.log(`Server and WebSocket relay running on http://localhost:${PORT}`);
});