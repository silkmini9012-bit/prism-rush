// Tiny key-value abstraction so auth/cloud adapters are testable in Node (MemoryKV) and never
// crash in private mode (localStorage throws → memory fallback).
export interface KV {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export class MemoryKV implements KV {
  private m = new Map<string, string>();
  get(k: string): string | null { return this.m.get(k) ?? null; }
  set(k: string, v: string): void { this.m.set(k, v); }
  remove(k: string): void { this.m.delete(k); }
}

export class BrowserKV implements KV {
  private mem = new MemoryKV();
  get(k: string): string | null {
    try { return localStorage.getItem(k) ?? this.mem.get(k); } catch { return this.mem.get(k); }
  }
  set(k: string, v: string): void {
    try { localStorage.setItem(k, v); } catch { this.mem.set(k, v); }
  }
  remove(k: string): void {
    try { localStorage.removeItem(k); } catch { /* ignore */ }
    this.mem.remove(k);
  }
}

export function readJSON<T>(kv: KV, key: string, fallback: T): T {
  try {
    const raw = kv.get(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeJSON(kv: KV, key: string, value: unknown): void {
  kv.set(key, JSON.stringify(value));
}
