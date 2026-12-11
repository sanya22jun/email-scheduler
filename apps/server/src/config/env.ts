import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EnvValidationError, parseEnv, type Env } from './schema.js';

// apps/server/.env — same relative location from src/config and dist/config.
const envFile = fileURLToPath(new URL('../../.env', import.meta.url));

function loadEnv(): Readonly<Env> {
  // Variables already set in the real environment win over the file.
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  try {
    return parseEnv(process.env);
  } catch (err) {
    if (err instanceof EnvValidationError) {
      // Logger depends on env, so report with plain stderr and stop the process.
      console.error(`\n${err.message}\n\nFix apps/server/.env (see apps/server/.env.example).\n`);
      process.exit(1);
    }
    throw err;
  }
}

export const env: Readonly<Env> = loadEnv();
