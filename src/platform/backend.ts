// Picks the backend at boot. No env → LocalAuth/LocalCloud (device accounts). Both env vars set →
// the Supabase SDK is dynamically imported; if that fails (offline first boot, bad config) we fall
// back to local so the game always works.
import { AuthProvider, LocalAuth } from './auth';
import { CloudProvider, LocalCloud, QueuedCloud } from './cloud';
import { BrowserKV, KV } from './kv';

export interface Backend {
  auth: AuthProvider;
  cloud: QueuedCloud;
  mode: 'local' | 'supabase';
  kv: KV;
}

export interface BackendEnv {
  url?: string;
  anonKey?: string;
}

export function readEnv(): BackendEnv {
  const e = import.meta.env as Record<string, string | undefined>;
  return { url: e.VITE_SUPABASE_URL?.trim() || undefined, anonKey: e.VITE_SUPABASE_ANON_KEY?.trim() || undefined };
}

export function localBackend(kv: KV = new BrowserKV()): Backend {
  const auth = new LocalAuth(kv);
  const cloud: CloudProvider = new LocalCloud(kv, (id) => auth.nicknameOf(id));
  return { auth, cloud: new QueuedCloud(cloud, kv), mode: 'local', kv };
}

export async function createBackend(env: BackendEnv = readEnv()): Promise<Backend> {
  const kv = new BrowserKV();
  if (!env.url || !env.anonKey) return localBackend(kv);
  try {
    const [{ createClient }, sbm] = await Promise.all([import('@supabase/supabase-js'), import('./supabase')]);
    const sb = createClient(env.url, env.anonKey, { auth: { persistSession: true, autoRefreshToken: true } });
    return { auth: new sbm.SupabaseAuth(sb), cloud: new QueuedCloud(new sbm.SupabaseCloud(sb), kv), mode: 'supabase', kv };
  } catch (e) {
    console.warn('[prism] Supabase unavailable, using device accounts', e);
    return localBackend(kv);
  }
}
