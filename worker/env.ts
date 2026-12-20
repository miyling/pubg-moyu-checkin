export interface WorkerEnv {
  DB: D1Database;
  ASSETS?: Fetcher;
  PUBG_API_KEY?: string;
  ADMIN_PASSWORD?: string;
  SESSION_SECRET?: string;
  DEFAULT_SHARD?: string;
}
