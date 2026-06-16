import { WebSocket, WebSocketServer } from "ws";
import type { IncomingMessage, Server } from "http";

export type AgentEvent = Record<string, unknown> & { type: string };

class WsHub {
  private wss: WebSocketServer | null = null;
  private clients = new Set<WebSocket>();

  attach(server: Server): void {
    console.log(`[ws] Attaching WebSocket server`);
    this.wss = new WebSocketServer({ server });
    this.wss.on("connection", (ws: WebSocket, _req: IncomingMessage) => {
      console.log(`[ws] Client connected (total: ${this.clients.size + 1})`);
      this.clients.add(ws);
      ws.on("close", () => {
        console.log(`[ws] Client disconnected (total: ${this.clients.size - 1})`);
        this.clients.delete(ws);
      });
      ws.on("error", (err) => {
        console.error(`[ws] Client error:`, err);
        this.clients.delete(ws);
      });
    });
  }

  broadcast(event: AgentEvent): void {
    const payload = JSON.stringify(event);
    for (const client of this.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }

  closeAll(): void {
    console.log(`[ws] Closing all WebSocket connections (${this.clients.size} clients)`);
    for (const client of this.clients) {
      client.close();
    }
    this.clients.clear();
    this.wss?.close();
  }
}

export const wsHub = new WsHub();
