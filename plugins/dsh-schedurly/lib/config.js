import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const DEFAULT_BASE_URL = 'https://api.schedurly.com/v1'
export const ENV_KEY = 'SCHEDURLY_API_KEY'

/** Directory DSH uses for machine-local files. */
export function dshHome(env = process.env) {
  return env.DSH_HOME || join(homedir(), '.dsh')
}

/** Default location of the key file when neither config nor env supplies a key. */
export function defaultKeyFile(env = process.env) {
  return join(dshHome(env), 'schedurly-api-key')
}

/**
 * Normalize plugin config from the profile's cordis.patch.yml row.
 * Unknown keys are ignored so a stale row never stops the plugin from loading.
 */
export function normalizeConfig(raw) {
  const cfg = raw && typeof raw === 'object' ? raw : {}
  const baseUrl = typeof cfg.baseUrl === 'string' && cfg.baseUrl.trim()
    ? cfg.baseUrl.trim().replace(/\/+$/, '')
    : DEFAULT_BASE_URL
  const timeoutMs = Number.isFinite(cfg.timeoutMs) && cfg.timeoutMs > 0 ? cfg.timeoutMs : 30000
  const maxRetryWaitSeconds = Number.isFinite(cfg.maxRetryWaitSeconds) && cfg.maxRetryWaitSeconds >= 0
    ? cfg.maxRetryWaitSeconds
    : 10
  return {
    baseUrl,
    timeoutMs,
    maxRetryWaitSeconds,
    apiKey: typeof cfg.apiKey === 'string' ? cfg.apiKey : undefined,
    apiKeyFile: typeof cfg.apiKeyFile === 'string' && cfg.apiKeyFile.trim() ? cfg.apiKeyFile.trim() : undefined,
    requireApproval: cfg.requireApproval !== false,
  }
}

/** Strip a pasted "Bearer " prefix, quotes, or a whole `SCHEDURLY_API_KEY=...` line. */
export function cleanKey(value) {
  let key = String(value ?? '').trim()
  const assignment = /^(?:export\s+)?SCHEDURLY_API_KEY\s*=\s*(.*)$/.exec(key)
  if (assignment) key = assignment[1].trim()
  key = key.replace(/^["']|["']$/g, '').trim()
  key = key.replace(/^bearer\s+/i, '').trim()
  if (!key || /[\s\u0000-\u001f\u007f]/.test(key)) return ''
  return key
}

/**
 * Resolve the API key at call time, so adding a key never needs a restart.
 * Order: `apiKey` in config, then the SCHEDURLY_API_KEY environment variable,
 * then the key file (`apiKeyFile`, default `$DSH_HOME/schedurly-api-key`).
 * @returns {{ key: string, source: 'config' | 'env' | 'file' } | { key: '', source: 'none', keyFile: string }}
 */
export function resolveApiKey(config, { env = process.env, readFile = readFileSync } = {}) {
  const fromConfig = cleanKey(config.apiKey)
  if (fromConfig) return { key: fromConfig, source: 'config' }
  const fromEnv = cleanKey(env[ENV_KEY])
  if (fromEnv) return { key: fromEnv, source: 'env' }
  const keyFile = config.apiKeyFile || defaultKeyFile(env)
  try {
    const fromFile = cleanKey(readFile(keyFile, 'utf8'))
    if (fromFile) return { key: fromFile, source: 'file' }
  } catch {
    // Missing or unreadable file: fall through to "not configured".
  }
  return { key: '', source: 'none', keyFile }
}
