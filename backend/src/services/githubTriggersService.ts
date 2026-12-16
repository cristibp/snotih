import fs from 'fs';
import path from 'path';
import { Octokit } from '@octokit/rest';
import { triggersConfig } from '../config/triggersConfig';
import {
  TriggerCondition,
  TriggerMetric,
  TriggerRule,
  TriggersFile,
  TriggerValueMode,
} from '../types';
import { getRsiSymbolsConfig } from './rsiStore';

// ─── Configuration ───

const OWNER = process.env.GITHUB_TRIGGERS_OWNER || 'cristibp';
const REPO = process.env.GITHUB_TRIGGERS_REPO || 'favorites';
const FILE_PATH = process.env.GITHUB_TRIGGERS_PATH || 'triggers.json';
const BRANCH = process.env.GITHUB_TRIGGERS_BRANCH || 'main';

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
let localFilePath = path.join(DATA_DIR, 'triggers.json');

function getGitHubToken(): string | undefined {
  return process.env.GITHUB_TRIGGERS_TOKEN || process.env.GITHUB_FAVORITES_TOKEN;
}

function getOctokit(): Octokit | null {
  const token = getGitHubToken();
  if (!token) return null;
  return new Octokit({ auth: token });
}

// ─── In-memory cache ───

interface CacheEntry {
  data: TriggersFile;
  sha: string;
  fetchedAt: number;
}

let cache: CacheEntry | null = null;
const CACHE_TTL_MS = 60_000;

function isCacheValid(): boolean {
  return cache !== null && Date.now() - cache.fetchedAt < CACHE_TTL_MS;
}

export function invalidateTriggersCache(): void {
  cache = null;
}

export function setLocalTriggersFileForTests(filePath: string): void {
  localFilePath = filePath;
  cache = null;
}

// ─── Helpers ───

export function computeEffectiveTarget(
  valueMode: TriggerValueMode,
  condition: TriggerCondition,
  targetValue: number,
  referenceValue?: number | null
): number | null {
  if (!Number.isFinite(targetValue)) return null;
  if (valueMode === 'absolute') {
    return Number(targetValue.toFixed(4));
  }
  if (typeof referenceValue !== 'number' || !Number.isFinite(referenceValue) || referenceValue <= 0) {
    return null;
  }
  const factor = condition === 'above' ? 1 + targetValue / 100 : 1 - targetValue / 100;
  return Number((referenceValue * factor).toFixed(4));
}

export function normalizeRearmIntervalSeconds(
  value: unknown,
  fallback: number = triggersConfig.defaultRearmIntervalSeconds
): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  return fallback;
}

export function resolveDefaultRearmIntervalSeconds(fileData?: TriggersFile | null): number {
  return normalizeRearmIntervalSeconds(
    fileData?.defaultRearmIntervalSeconds,
    triggersConfig.defaultRearmIntervalSeconds
  );
}

function generateTriggerId(symbol: string): string {
  const clean = symbol.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20);
  return `trg-${clean || 'sym'}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function buildSeededDefaultTriggers(): TriggersFile {
  const now = new Date().toISOString();
  const rsiConfig = getRsiSymbolsConfig();
  const defaultRearmSeconds = triggersConfig.defaultRearmIntervalSeconds;
  const triggers: TriggerRule[] = rsiConfig.symbols.map((sym, idx) => ({
    id: `trg-seed-rsi-${sym.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${idx}`,
    symbol: sym.toUpperCase(),
    metric: 'rsi',
    valueMode: 'absolute',
    condition: 'below',
    targetValue: 40,
    referenceValue: null,
    effectiveTarget: 40,
    sendToDiscord: true,
    enabled: true,
    autoRearm: false,
    rearmIntervalSeconds: defaultRearmSeconds,
    rearmAt: null,
    note: 'RSI <= 40 (implicit)',
    createdAt: now,
    updatedAt: now,
    lastCheckedAt: null,
    lastValue: null,
    triggeredAt: null,
    lastTriggeredValue: null,
  }));

  return {
    version: 1,
    defaultRearmIntervalSeconds: defaultRearmSeconds,
    triggers,
  };
}

function readLocalFile(): TriggersFile | null {
  try {
    if (!fs.existsSync(localFilePath)) return null;
    const raw = fs.readFileSync(localFilePath, 'utf-8');
    const parsed = JSON.parse(raw) as TriggersFile;
    if (!parsed || !Array.isArray(parsed.triggers)) return null;
    return parsed;
  } catch (err) {
    console.warn('[TriggersStore] Nu s-a putut citi fisierul local triggers.json:', err);
    return null;
  }
}

function writeLocalFile(data: TriggersFile): void {
  try {
    const dir = path.dirname(localFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(localFilePath, JSON.stringify(data, null, 2) + '\n', 'utf-8');
  } catch (err) {
    console.warn('[TriggersStore] Nu s-a putut scrie fisierul local triggers.json:', err);
  }
}

// ─── Core: Read / Write ───

async function readTriggersFile(forceRefresh = false): Promise<{ data: TriggersFile; sha: string }> {
  if (!forceRefresh && isCacheValid()) {
    return { data: cache!.data, sha: cache!.sha };
  }

  const octokit = getOctokit();
  if (!octokit) {
    const local = readLocalFile();
    if (local) {
      cache = { data: local, sha: '', fetchedAt: Date.now() };
      return { data: local, sha: '' };
    }
    const seeded = buildSeededDefaultTriggers();
    writeLocalFile(seeded);
    cache = { data: seeded, sha: '', fetchedAt: Date.now() };
    return { data: seeded, sha: '' };
  }

  try {
    const response = await octokit.repos.getContent({
      owner: OWNER,
      repo: REPO,
      path: FILE_PATH,
      ref: BRANCH,
    });

    const file = response.data as { content: string; sha: string; encoding: string };
    const content = Buffer.from(file.content, 'base64').toString('utf-8');
    const data = JSON.parse(content) as TriggersFile;
    if (!Array.isArray(data.triggers)) {
      data.triggers = [];
    }

    cache = { data, sha: file.sha, fetchedAt: Date.now() };
    writeLocalFile(data);
    return { data, sha: file.sha };
  } catch (err: any) {
    if (err.status === 404) {
      const seeded = buildSeededDefaultTriggers();
      const sha = await writeTriggersFile(seeded, '', 'Initialize triggers.json');
      return { data: seeded, sha };
    }
    // Fallback to local file if GitHub is temporarily unreachable
    const local = readLocalFile();
    if (local) {
      console.warn('[TriggersStore] GitHub read failed, using local fallback:', err?.message || err);
      return { data: local, sha: cache?.sha || '' };
    }
    throw err;
  }
}

async function writeTriggersFile(
  data: TriggersFile,
  currentSha: string,
  commitMessage: string
): Promise<string> {
  writeLocalFile(data);
  const octokit = getOctokit();
  if (!octokit) {
    cache = { data, sha: '', fetchedAt: Date.now() };
    return '';
  }

  const content = Buffer.from(JSON.stringify(data, null, 2) + '\n').toString('base64');
  const params: any = {
    owner: OWNER,
    repo: REPO,
    path: FILE_PATH,
    message: commitMessage,
    content,
    branch: BRANCH,
  };
  if (currentSha) {
    params.sha = currentSha;
  }

  try {
    const response = await octokit.repos.createOrUpdateFileContents(params);
    const newSha = (response.data.content as any)?.sha || '';
    cache = { data, sha: newSha, fetchedAt: Date.now() };
    return newSha;
  } catch (err: any) {
    if (err.status === 409) {
      console.warn('[TriggersStore] 409 Conflict — retrying with fresh sha...');
      invalidateTriggersCache();
      const fresh = await readTriggersFile(true);
      if (fresh.sha) {
        params.sha = fresh.sha;
      } else {
        delete params.sha;
      }
      const retryResponse = await octokit.repos.createOrUpdateFileContents(params);
      const retrySha = (retryResponse.data.content as any)?.sha || '';
      cache = { data, sha: retrySha, fetchedAt: Date.now() };
      return retrySha;
    }
    throw err;
  }
}

// ─── Public API ───

export async function getAllTriggers(forceRefresh = false): Promise<TriggerRule[]> {
  const { data } = await readTriggersFile(forceRefresh);
  return data.triggers;
}

export async function getTriggersConfigInfo(forceRefresh = false): Promise<{
  defaultRearmIntervalSeconds: number;
  rearmIntervalPresetsSeconds: readonly number[];
}> {
  const { data } = await readTriggersFile(forceRefresh);
  return {
    defaultRearmIntervalSeconds: resolveDefaultRearmIntervalSeconds(data),
    rearmIntervalPresetsSeconds: triggersConfig.rearmIntervalPresetsSeconds,
  };
}

export async function updateTriggersDefaultRearmInterval(defaultRearmIntervalSeconds: number): Promise<{
  defaultRearmIntervalSeconds: number;
  rearmIntervalPresetsSeconds: readonly number[];
}> {
  const { data, sha } = await readTriggersFile(true);
  const normalized = normalizeRearmIntervalSeconds(
    defaultRearmIntervalSeconds,
    triggersConfig.defaultRearmIntervalSeconds
  );
  const updatedFile: TriggersFile = {
    ...data,
    version: data.version || 1,
    defaultRearmIntervalSeconds: normalized,
  };
  await writeTriggersFile(updatedFile, sha, `Update default rearm interval to ${normalized}s`);
  return {
    defaultRearmIntervalSeconds: normalized,
    rearmIntervalPresetsSeconds: triggersConfig.rearmIntervalPresetsSeconds,
  };
}

export interface CreateTriggerInput {
  symbol: string;
  name?: string;
  currency?: string;
  exchange?: string;
  metric: TriggerMetric;
  valueMode: TriggerValueMode;
  condition: TriggerCondition;
  targetValue: number;
  referenceValue?: number | null;
  sendToDiscord?: boolean;
  enabled?: boolean;
  autoRearm?: boolean;
  rearmIntervalSeconds?: number;
  note?: string;
}

export async function createTrigger(input: CreateTriggerInput): Promise<TriggerRule> {
  const { data, sha } = await readTriggersFile(true);
  const now = new Date().toISOString();
  const symbol = input.symbol.trim().toUpperCase();
  const effectiveTarget = computeEffectiveTarget(
    input.valueMode,
    input.condition,
    input.targetValue,
    input.referenceValue
  );
  const defaultRearmSeconds = resolveDefaultRearmIntervalSeconds(data);

  const newTrigger: TriggerRule = {
    id: generateTriggerId(symbol),
    symbol,
    name: input.name?.trim() || undefined,
    currency: input.currency?.trim() || undefined,
    exchange: input.exchange?.trim() || undefined,
    metric: input.metric,
    valueMode: input.valueMode,
    condition: input.condition,
    targetValue: input.targetValue,
    referenceValue: input.valueMode === 'percentage' ? (input.referenceValue ?? null) : null,
    effectiveTarget,
    sendToDiscord: input.sendToDiscord !== undefined ? Boolean(input.sendToDiscord) : true,
    enabled: input.enabled !== undefined ? Boolean(input.enabled) : true,
    autoRearm: Boolean(input.autoRearm),
    rearmIntervalSeconds: normalizeRearmIntervalSeconds(input.rearmIntervalSeconds, defaultRearmSeconds),
    rearmAt: null,
    note: input.note?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
    lastCheckedAt: null,
    lastValue: null,
    triggeredAt: null,
    lastTriggeredValue: null,
  };

  data.triggers.unshift(newTrigger);
  await writeTriggersFile(data, sha, `Add ${newTrigger.metric.toUpperCase()} trigger for ${symbol}`);
  return newTrigger;
}

export interface UpdateTriggerInput {
  metric?: TriggerMetric;
  valueMode?: TriggerValueMode;
  condition?: TriggerCondition;
  targetValue?: number;
  referenceValue?: number | null;
  sendToDiscord?: boolean;
  enabled?: boolean;
  autoRearm?: boolean;
  rearmIntervalSeconds?: number;
  note?: string;
  resetTriggered?: boolean;
}

export async function updateTrigger(id: string, patch: UpdateTriggerInput): Promise<TriggerRule> {
  const { data, sha } = await readTriggersFile(true);
  const idx = data.triggers.findIndex((t) => t.id === id);
  if (idx === -1) {
    throw new Error(`Trigger "${id}" not found.`);
  }

  const existing = data.triggers[idx];
  const defaultRearmSeconds = resolveDefaultRearmIntervalSeconds(data);
  const metric = patch.metric ?? existing.metric;
  const valueMode = patch.valueMode ?? existing.valueMode;
  const condition = patch.condition ?? existing.condition;
  const targetValue = patch.targetValue ?? existing.targetValue;
  const referenceValue =
    valueMode === 'percentage'
      ? (patch.referenceValue !== undefined ? patch.referenceValue : existing.referenceValue)
      : null;

  const nextEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : existing.enabled;
  const nextAutoRearm =
    patch.autoRearm !== undefined ? Boolean(patch.autoRearm) : Boolean(existing.autoRearm);
  const nextRearmIntervalSeconds =
    patch.rearmIntervalSeconds !== undefined
      ? normalizeRearmIntervalSeconds(patch.rearmIntervalSeconds, defaultRearmSeconds)
      : normalizeRearmIntervalSeconds(existing.rearmIntervalSeconds, defaultRearmSeconds);
  const nextTriggeredAt = patch.resetTriggered ? null : existing.triggeredAt;

  let nextRearmAt: string | null = existing.rearmAt ?? null;
  if (patch.resetTriggered || nextEnabled || !nextAutoRearm || !nextTriggeredAt) {
    nextRearmAt = null;
  } else if (
    patch.autoRearm !== undefined ||
    patch.rearmIntervalSeconds !== undefined ||
    !existing.rearmAt
  ) {
    const triggeredMs = Date.parse(nextTriggeredAt);
    nextRearmAt = Number.isFinite(triggeredMs)
      ? new Date(triggeredMs + nextRearmIntervalSeconds * 1000).toISOString()
      : null;
  }

  const updated: TriggerRule = {
    ...existing,
    metric,
    valueMode,
    condition,
    targetValue,
    referenceValue,
    effectiveTarget: computeEffectiveTarget(valueMode, condition, targetValue, referenceValue),
    sendToDiscord: patch.sendToDiscord !== undefined ? Boolean(patch.sendToDiscord) : existing.sendToDiscord,
    enabled: nextEnabled,
    autoRearm: nextAutoRearm,
    rearmIntervalSeconds: nextRearmIntervalSeconds,
    rearmAt: nextRearmAt,
    note: patch.note !== undefined ? patch.note.trim() || undefined : existing.note,
    triggeredAt: nextTriggeredAt,
    lastTriggeredValue: patch.resetTriggered ? null : existing.lastTriggeredValue,
    updatedAt: new Date().toISOString(),
  };

  data.triggers[idx] = updated;
  await writeTriggersFile(data, sha, `Update trigger ${updated.symbol} (${updated.id})`);
  return updated;
}

export async function deleteTrigger(id: string): Promise<void> {
  const { data, sha } = await readTriggersFile(true);
  const idx = data.triggers.findIndex((t) => t.id === id);
  if (idx === -1) {
    throw new Error(`Trigger "${id}" not found.`);
  }
  const removed = data.triggers[idx];
  data.triggers.splice(idx, 1);
  await writeTriggersFile(data, sha, `Delete trigger ${removed.symbol} (${removed.id})`);
}

export async function saveAllTriggers(
  triggers: TriggerRule[],
  commitMessage = 'Update trigger check states'
): Promise<TriggerRule[]> {
  const { data, sha } = await readTriggersFile(false);
  const sanitizedTriggers: TriggerRule[] = triggers.map((t) => {
    if (!t.marketStatus) return t;
    const { marketStatus: _omit, ...rest } = t;
    return rest;
  });
  const updatedFile: TriggersFile = {
    version: data.version || 1,
    defaultRearmIntervalSeconds: resolveDefaultRearmIntervalSeconds(data),
    triggers: sanitizedTriggers,
  };
  await writeTriggersFile(updatedFile, sha, commitMessage);
  return sanitizedTriggers;
}
