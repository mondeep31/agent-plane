import type { Method, RpcMethods, ServerMsg } from '@agent-plane/shared';

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };
export type ConnState = 'connecting' | 'open' | 'closed' | 'unauthorized';

/** One reconnecting WebSocket. Requests made while offline wait for the next open. */
class Client {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private queue: string[] = [];
  private backoff = 500;
  state: ConnState = 'connecting';
  onPush: (m: Exclude<ServerMsg, { id: number }>) => void = () => {};
  onState: (s: ConnState) => void = () => {};
  onOpen: () => void = () => {};

  connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = ws;
    this.setState('connecting');
    ws.onopen = () => {
      this.backoff = 500;
      this.setState('open');
      for (const m of this.queue.splice(0)) ws.send(m);
      this.onOpen();
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data) as ServerMsg;
      if ('id' in msg) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        msg.error ? p.reject(new Error(msg.error)) : p.resolve(msg.result);
      } else this.onPush(msg);
    };
    ws.onclose = async () => {
      this.ws = null;
      for (const p of this.pending.values()) p.reject(new Error('Connection lost'));
      this.pending.clear();
      const me = await fetch('/api/me').then((r) => r.json()).catch(() => null);
      if (me && !me.authed) return this.setState('unauthorized');
      this.setState('closed');
      setTimeout(() => this.connect(), this.backoff + Math.random() * 300);
      this.backoff = Math.min(this.backoff * 2, 8000);
    };
  }

  /** Reconnect immediately (e.g. when the phone app returns to the foreground). */
  poke() {
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED) { this.backoff = 500; this.connect(); }
  }

  private setState(s: ConnState) { this.state = s; this.onState(s); }

  call<M extends Method>(method: M, params: RpcMethods[M]['params']): Promise<RpcMethods[M]['result']> {
    const id = this.nextId++;
    const msg = JSON.stringify({ id, method, params });
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(msg);
      else this.queue.push(msg);
    });
  }
}

export const client = new Client();
export const rpc = client.call.bind(client);
