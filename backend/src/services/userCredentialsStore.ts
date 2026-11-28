import fs from 'fs';
import path from 'path';
import { UserRole } from './emailRoleStore';
import { isValidPasswordHash, verifyPassword } from './passwordHash';

export interface StoredUserRecord {
  username: string;
  passwordHash: string;
  role: UserRole;
}

/**
 * Stores the username → { passwordHash, role } CSV allowlist in memory.
 * - Reloads automatically via fs.watch (immediate) + 10-second poll fallback,
 *   and re-checks file mtime on credential verification.
 * - Usernames are normalised (trim + toLowerCase). Roles default to 'user'.
 * - Only rows with a valid `scrypt$...` password hash are considered active.
 */
export class UserCredentialsStore {
  private readonly filePath: string;
  private usersMap: Map<string, StoredUserRecord> = new Map();
  private lastMtimeMs: number = 0;
  private watcher: fs.FSWatcher | null = null;
  private pollInterval: ReturnType<typeof setInterval> | null = null;

  constructor(filePath?: string) {
    this.filePath =
      filePath ||
      process.env.ALLOWED_USERS_PATH ||
      path.join(__dirname, '..', '..', 'data', 'allowed_users.csv');

    this.ensureDir();
    this.reload();
    this.startWatcher();
  }

  private ensureDir(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    if (!fs.existsSync(this.filePath)) {
      fs.writeFileSync(this.filePath, 'user,pass,role\n', 'utf-8');
      console.log(`[UserCredentialsStore] Created empty allowlist at ${this.filePath}`);
    }
  }

  public reload(): void {
    try {
      if (!fs.existsSync(this.filePath)) {
        this.usersMap.clear();
        this.lastMtimeMs = 0;
        return;
      }

      const stats = fs.statSync(this.filePath);
      if (stats.mtimeMs === this.lastMtimeMs) return;

      const content = fs.readFileSync(this.filePath, 'utf-8');
      const lines = content.split(/\r?\n/);
      const newMap = new Map<string, StoredUserRecord>();

      let headerFound = false;
      let userIdx = 0;
      let passIdx = 1;
      let roleIdx = 2;

      for (const rawLine of lines) {
        const trimmed = rawLine.trim();
        if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) continue;

        const cols = trimmed.split(',').map((c) => c.trim().replace(/^["']|["']$/g, ''));

        if (
          !headerFound &&
          cols.some((c) => {
            const lower = c.toLowerCase();
            return lower === 'user' || lower === 'username';
          })
        ) {
          headerFound = true;
          const ui = cols.findIndex((c) => {
            const lower = c.toLowerCase();
            return lower === 'user' || lower === 'username';
          });
          const pi = cols.findIndex((c) => {
            const lower = c.toLowerCase();
            return lower === 'pass' || lower === 'password';
          });
          const ri = cols.findIndex((c) => c.toLowerCase() === 'role');
          if (ui >= 0) userIdx = ui;
          if (pi >= 0) passIdx = pi;
          if (ri >= 0) roleIdx = ri;
          continue;
        }

        const rawUser = cols[userIdx];
        if (!rawUser) continue;

        const username = rawUser.trim().toLowerCase();
        const passwordHash = (cols[passIdx] || '').trim();
        const rawRole = (cols[roleIdx] || '').trim().toLowerCase();
        const role: UserRole = rawRole === 'admin' ? 'admin' : 'user';

        newMap.set(username, { username, passwordHash, role });
      }

      this.usersMap = newMap;
      this.lastMtimeMs = stats.mtimeMs;
      console.log(`[UserCredentialsStore] Loaded ${this.usersMap.size} user(s) from ${this.filePath}`);
    } catch (err) {
      console.error('[UserCredentialsStore] Failed to reload CSV:', err);
    }
  }

  private startWatcher(): void {
    try {
      this.watcher = fs.watch(path.dirname(this.filePath), (_event, filename) => {
        if (!filename || filename === path.basename(this.filePath)) {
          this.reload();
        }
      });
      if (this.watcher && typeof (this.watcher as any).unref === 'function') {
        (this.watcher as any).unref();
      }
    } catch {
      console.warn('[UserCredentialsStore] fs.watch unavailable – relying on poll.');
    }

    this.pollInterval = setInterval(() => this.reload(), 10_000);
    this.pollInterval.unref();
  }

  public getRole(username: string): UserRole | null {
    const entry = this.usersMap.get(username.trim().toLowerCase());
    if (!entry || !isValidPasswordHash(entry.passwordHash)) return null;
    return entry.role;
  }

  public verifyCredentials(
    username: string,
    password: string
  ): { username: string; role: UserRole } | null {
    this.reload();
    const normalized = username.trim().toLowerCase();
    if (!normalized || !password) return null;

    const entry = this.usersMap.get(normalized);
    if (!entry) return null;

    if (!verifyPassword(password, entry.passwordHash)) {
      return null;
    }

    return { username: normalized, role: entry.role };
  }

  public destroy(): void {
    this.watcher?.close();
    if (this.pollInterval) clearInterval(this.pollInterval);
  }
}

/** Singleton used throughout the backend. */
export const userCredentialsStore = new UserCredentialsStore();
