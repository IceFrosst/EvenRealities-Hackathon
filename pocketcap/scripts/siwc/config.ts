/**
 * The ONLY persisted SIWC state: a noncredential host ID and the issued client ID.
 * ~/.config/two-cents/siwc.json, directory 0700, file 0600, written atomically.
 * Never tokens, identity, email, subject or any account profile.
 * https://developers.openai.com/siwc/token-sharing-open-source#a-client-vs-an-agent-host
 */
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { validClientId } from './boundary.ts';
import { HOST_ID } from './session.ts';

const CLIENT_ID = { test: (v: string) => validClientId(v) };
export type SiwcConfig = { hostId: string; clientId?: string };

export class ConfigStore {
  readonly file: string;
  readonly linkFile: string;
  private readonly dir: string;
  constructor(dir = process.env.TWO_CENTS_CONFIG_DIR ?? join(homedir(), '.config', 'two-cents')) {
    this.dir = dir;
    this.file = join(dir, 'siwc.json');
    this.linkFile = join(dir, 'siwc-link.txt');
  }
  /** Loads (and on first use creates) the config. Unknown or malformed fields are discarded. */
  ensure(): SiwcConfig {
    let hostId: string | undefined, clientId: string | undefined;
    if (existsSync(this.file)) {
      try {
        const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, unknown>;
        if (typeof raw.hostId === 'string' && HOST_ID.test(raw.hostId)) hostId = raw.hostId;
        if (typeof raw.clientId === 'string' && CLIENT_ID.test(raw.clientId)) clientId = raw.clientId;
        chmodSync(this.file, 0o600);
      } catch { /* unreadable: start a fresh host ID below */ }
    }
    if (!hostId) { hostId = `urn:uuid:${randomUUID()}`; clientId = undefined; }
    const config: SiwcConfig = { hostId, ...(clientId ? { clientId } : {}) };
    this.write(config);
    return config;
  }
  saveClientId(clientId: string): SiwcConfig {
    if (!CLIENT_ID.test(clientId)) throw new Error('configuration');
    const config = { ...this.ensure(), clientId };
    this.write(config);
    return config;
  }
  /** The sign-in link holds this attempt's state/nonce: it lives only in this 0600 file, never in logs. */
  writeLink(url: string): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    writeFileSync(this.linkFile, url + '\n', { mode: 0o600 });
    chmodSync(this.linkFile, 0o600);
  }
  removeLink(): void { rmSync(this.linkFile, { force: true }); }
  private write(config: SiwcConfig): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.file);
  }
}
