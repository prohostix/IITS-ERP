/**
 * One place that loads the user list.
 *
 * Why this exists: every screen used to call GET /users with no parameters,
 * which returns the first page only (50 rows, newest first). Every list, search
 * box and picker built on that call could only ever see those 50 people, so
 * older staff were invisible and looked like they did not exist.
 *
 * This module asks for the server's maximum page size and keeps asking until it
 * has everyone. If an organisation ever grows past the safety limit it says so
 * in `truncated` instead of quietly returning a partial list.
 */
import api from '@/lib/api';
import { useEffect, useState } from 'react';

/** The server's maximum page size (see parsePagination: maxLimit = 200). */
export const USER_PAGE_LIMIT = 200;

/** Safety stop: 25 pages x 200 = 5,000 users. */
const MAX_PAGES = 25;

export interface UserDirectory {
  users: any[];
  total: number;
  /** true only when the safety stop was hit and the list really is partial */
  truncated: boolean;
}

export interface UserQuery {
  search?: string;
  role?: string;
  departmentId?: string;
  status?: string;
}

/**
 * Load every user the server will give us, following pagination to the end.
 * `params` are passed straight through, so ?search= / ?role= still work.
 */
export async function fetchAllUsers(params: UserQuery = {}): Promise<UserDirectory> {
  const users: any[] = [];
  let total = 0;
  let page = 1;

  for (;;) {
    const res = await api.get('/users', {
      params: { ...params, limit: USER_PAGE_LIMIT, page },
    });
    const batch: any[] = res.data?.data || [];
    total = typeof res.data?.total === 'number' ? res.data.total : batch.length;
    users.push(...batch);

    if (batch.length < USER_PAGE_LIMIT) break;
    if (page >= MAX_PAGES) break;
    page += 1;
  }

  return { users, total, truncated: users.length < total };
}

/**
 * One page of server-side search results. The tabs keep the full list in memory
 * and filter it as you type; this is the fallback that still finds someone if
 * the organisation is larger than what we loaded.
 */
export async function searchUsers(query: string, params: UserQuery = {}): Promise<any[]> {
  const res = await api.get('/users', {
    params: { ...params, search: query, limit: USER_PAGE_LIMIT },
  });
  return res.data?.data || [];
}

/** Value that only changes once the user stops typing for `delay` ms. */
export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState<T>(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
