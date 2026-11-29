import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNewsApp } from "./backend/news.ts";

const app = createNewsApp();
const port = Number(process.env.PORT || 3000);
async function start() {
  if (process.argv.includes("--production") || process.env.NODE_ENV === "production") {
    const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "dist");
    app.use(express.static(dist));
    app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
  } else {
    const { createServer } = await import("vite");
    const vite = await createServer({server: {middlewareMode: true}, appType: "spa"});
    app.use(vite.middlewares);
  }
  app.listen(port, "0.0.0.0", () => console.log(`Praise FM News: http://localhost:${port}`));
}
start().catch(error => { console.error(error); process.exitCode = 1; });
