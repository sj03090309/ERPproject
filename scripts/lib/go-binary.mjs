import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export async function resolveGoBinary() {
  if (process.env.GO_BINARY) return process.env.GO_BINARY;

  const candidates = [
    '/usr/local/go/bin/go',
    '/opt/homebrew/bin/go',
    join(homedir(), '.local/share/go1.27.1/bin/go'),
  ];
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Try the next explicit location before falling back to PATH.
    }
  }
  return 'go';
}
