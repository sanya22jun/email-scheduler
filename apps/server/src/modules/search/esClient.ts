import { Client, errors } from '@elastic/elasticsearch';
import type { Logger } from 'pino';
import { INDEX_MAPPINGS, INDEX_SETTINGS } from './mapping.js';

export function createEsClient(node: string, requestTimeoutMs = 5000): Client {
  return new Client({ node, maxRetries: 2, requestTimeout: requestTimeoutMs });
}

/**
 * ES_INDEX is an ALIAS over a versioned index (`<alias>-000001`, then `<alias>-<timestamp>`
 * after each `pnpm reindex`). Readers and writers only ever use the alias, so a rebuild can
 * swap it atomically with no search downtime.
 */
export const firstIndexName = (alias: string) => `${alias}-000001`;
export const versionedIndexName = (alias: string, now = Date.now()) => `${alias}-${now}`;

export async function createIndex(es: Client, index: string, alias?: string): Promise<void> {
  await es.indices.create({
    index,
    settings: INDEX_SETTINGS,
    mappings: INDEX_MAPPINGS,
    ...(alias ? { aliases: { [alias]: {} } } : {}),
  });
}

/**
 * Creates the first versioned index + alias when neither exists (worker boot, plan §8).
 * Safe to race: the first index has a fixed name, so a second creator just sees it exist.
 */
export async function ensureIndex(es: Client, alias: string, logger: Logger): Promise<void> {
  if (await es.indices.existsAlias({ name: alias })) {
    // Fields added to INDEX_MAPPINGS after the index was created. Adding a field is always
    // allowed; changing one isn't, and needs `pnpm reindex`.
    try {
      await es.indices.putMapping({ index: alias, properties: INDEX_MAPPINGS.properties });
    } catch (err) {
      logger.warn({ err, alias }, 'search mapping is out of date; run `pnpm reindex`');
    }
    return;
  }
  if (await es.indices.exists({ index: alias })) {
    // A plain index with the alias's name (e.g. created by hand). It still works for reads
    // and writes; `pnpm reindex` replaces it with a versioned index behind the alias.
    logger.warn({ index: alias }, 'search index is not an alias; run `pnpm reindex` to migrate');
    return;
  }
  try {
    await createIndex(es, firstIndexName(alias), alias);
    logger.info({ alias, index: firstIndexName(alias) }, 'created search index');
  } catch (err) {
    if (isAlreadyExists(err)) return;
    throw err;
  }
}

/** Concrete indices the alias points at now (empty if the alias does not exist). */
export async function indicesForAlias(es: Client, alias: string): Promise<string[]> {
  if (!(await es.indices.existsAlias({ name: alias }))) return [];
  return Object.keys(await es.indices.getAlias({ name: alias }));
}

/**
 * Points the alias at `index` only, in one atomic call. A plain index that squats on the
 * alias's name is removed in the same call.
 */
export async function swapAlias(es: Client, alias: string, index: string): Promise<string[]> {
  const previous = await indicesForAlias(es, alias);
  const squatter = previous.length === 0 && (await es.indices.exists({ index: alias }));
  await es.indices.updateAliases({
    actions: [
      ...(squatter ? [{ remove_index: { index: alias } }] : []),
      ...previous.map((old) => ({ remove: { index: old, alias } })),
      { add: { index, alias, is_write_index: true } },
    ],
  });
  return previous.filter((old) => old !== index);
}

const isAlreadyExists = (err: unknown) =>
  err instanceof errors.ResponseError &&
  JSON.stringify(err.body ?? '').includes('resource_already_exists_exception');

/** ES unreachable / overloaded / index missing: callers turn this into 503 SEARCH_UNAVAILABLE. */
export function isSearchUnavailable(err: unknown): boolean {
  if (
    err instanceof errors.ConnectionError ||
    err instanceof errors.TimeoutError ||
    err instanceof errors.NoLivingConnectionsError
  ) {
    return true;
  }
  if (err instanceof errors.ResponseError) {
    const status = err.statusCode ?? 0;
    return (
      status >= 500 || status === 429 || JSON.stringify(err.body ?? '').includes('index_not_found')
    );
  }
  return false;
}
