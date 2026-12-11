/**
 * Supabase/PostgREST applies a server-side row cap (`max_rows`, 1000 in supabase/config.toml).
 * A `select()` without `.range()` is silently truncated at that cap — no error, no signal.
 * Any figure shown to an operator that is computed by reducing over fetched rows must therefore
 * page explicitly, or it will be quietly wrong once the table outgrows the cap.
 *
 * `build()` must return a FRESH query builder on every call (builders are single-use) and should
 * include a deterministic `.order(...)`, otherwise paging can repeat or skip rows.
 */
const PAGE_SIZE = 1000;
const HARD_STOP = 200_000;

export async function fetchAllRows<T = any>(
  build: () => any,
  pageSize: number = PAGE_SIZE,
): Promise<{ data: T[]; error: any }> {
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await build().range(from, from + pageSize - 1);
    if (error) return { data: rows, error };
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < pageSize) break;
    if (rows.length >= HARD_STOP) return {data:rows,error:new Error('Complete result exceeds safe paging limit')};
  }
  return { data: rows, error: null };
}

/**
 * `.in('col', ids)` with a large id list builds a very long request URL and can 414 before it
 * ever truncates. Chunk the ids, and page within each chunk.
 */
export async function fetchAllByIds<T = any>(
  build: (ids: string[]) => any,
  ids: string[],
  chunkSize = 200,
): Promise<{ data: T[]; error: any }> {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += chunkSize) {
    const { data, error } = await fetchAllRows<T>(() => build(ids.slice(i, i + chunkSize)));
    rows.push(...data);
    if (error) return { data: rows, error };
  }
  return { data: rows, error: null };
}
