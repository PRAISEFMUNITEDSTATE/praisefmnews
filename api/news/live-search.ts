import type { IncomingMessage, ServerResponse } from "node:http";
import { createNewsApp } from "../../backend/news.ts";
const app = createNewsApp();
export default function handler(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url || "/", "http://localhost");
  req.url = "/api/news/live-search" + url.search;
  return app(req, res);
}
