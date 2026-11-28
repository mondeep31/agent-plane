// Minimal newline-delimited JSON-RPC 2.0 peer over a child process's stdio.
// Used by both the Codex app-server and generic ACP agents.
import type { Subprocess } from 'bun';

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };
export type RequestHandler = (method: string, params: any) => Promise<any>;
export type NotifyHandler = (method: string, params: any) => void;

export class JsonRpcPeer {
  private nextId = 1;
  private pending = new Map<number | string, Pending>();
  private closed = false;
  onRequest: RequestHandler = async (m) => { throw new Error(`Unhandled request ${m}`); };
  onNotify: NotifyHandler = () => {};
  onExit: (code: number | null, stderrTail: string) => void = () => {};
  private stderrTail = '';

  constructor(readonly proc: Subprocess<'pipe', 'pipe', 'pipe'>) {
    this.readLoop();
    this.readStderr();
    proc.exited.then((code) => {
      this.closed = true;
      const err = new Error(`process exited (${code}): ${this.stderrTail.slice(-500)}`);
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
      this.onExit(code, this.stderrTail);
    });
  }

  static spawn(cmd: string[], opts: { cwd?: string; env: Record<string, string | undefined> }) {
    const proc = Bun.spawn(cmd, { cwd: opts.cwd, env: opts.env, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' });
    return new JsonRpcPeer(proc);
  }

  get alive() { return !this.closed; }

  request<T = any>(method: string, params?: any): Promise<T> {
    if (this.closed) return Promise.reject(new Error('process is not running'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params?: any) {
    if (!this.closed) this.write({ jsonrpc: '2.0', method, params });
  }

  kill() { this.proc.kill(); }

  private write(msg: unknown) {
    this.proc.stdin.write(JSON.stringify(msg) + '\n');
    this.proc.stdin.flush();
  }

  private async readLoop() {
    const decoder = new TextDecoder();
    let buf = '';
    for await (const chunk of this.proc.stdout) {
      buf += decoder.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) this.handleLine(line);
      }
    }
  }

  private async readStderr() {
    const decoder = new TextDecoder();
    for await (const chunk of this.proc.stderr) {
      this.stderrTail = (this.stderrTail + decoder.decode(chunk)).slice(-4000);
    }
  }

  private handleLine(line: string) {
    let msg: any;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.id !== undefined && msg.method === undefined) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message ?? JSON.stringify(msg.error)));
      else p.resolve(msg.result);
    } else if (msg.id !== undefined && msg.method) {
      this.onRequest(msg.method, msg.params).then(
        (result) => this.write({ jsonrpc: '2.0', id: msg.id, result: result ?? null }),
        (e: Error) => this.write({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: e.message } }),
      );
    } else if (msg.method) {
      try { this.onNotify(msg.method, msg.params); } catch (e) { console.error('notify handler', e); }
    }
  }
}
