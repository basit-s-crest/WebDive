// Receives the live checkpoints a page sends with data-log, and saves them one per line.
import { appendFileSync, mkdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";

export const COLLECTOR_PORT = 4199;

export async function startCollector(folder: string, port = COLLECTOR_PORT, onEntry: (entry: Record<string, any>) => void = () => {}): Promise<Server> {
  mkdirSync(folder, { recursive: true });
  const server = createServer(async (req, res) => {
    const site = /^\/([a-z0-9-]+)$/.exec(req.url ?? "")?.[1];
    // Only pages on this computer may write here.
    const local = /^http:\/\/localhost(:\d+)?$/.test(req.headers.origin ?? "");
    let body = "";
    for await (const chunk of req) if ((body += chunk).length > 100_000) break;
    try {
      if (req.method !== "POST" || !site || !local) throw new Error("not a checkpoint");
      const entry = JSON.parse(body);
      appendFileSync(join(folder, `${site}.jsonl`), JSON.stringify(entry) + "\n");
      onEntry(entry);
      res.writeHead(204).end();
    } catch {
      res.writeHead(400).end();
    }
  });
  await new Promise<void>((done, fail) => server.once("error", fail).listen(port, "localhost", done));
  return server;
}
