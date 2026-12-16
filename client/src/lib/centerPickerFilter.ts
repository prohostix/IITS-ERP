export interface PickerOption {
  id: string;
  name?: string | null;
  code?: string | null;
  universityId?: string | null;
}

/**
 * Filter university or program picker options by name or code while preserving
 * the original ordering. Does not mutate selected IDs.
 */
export function filterPickerOptions<T extends PickerOption>(options: T[], query: string): T[] {
  const q = (query || '').trim().toLowerCase();
  if (!q) return options;
  return options.filter((item) => {
    const name = (item.name || '').toLowerCase();
    const code = (item.code || '').toLowerCase();
    return name.includes(q) || code.includes(q);
  });
}

/**
 * Toggle a single option ID in a selection array while keeping all other
 * selected IDs intact (including any currently filtered out of view).
 */
export function togglePickerSelection(selectedIds: string[], id: string, checked: boolean): string[] {
  if (checked) {
    return selectedIds.includes(id) ? selectedIds : [...selectedIds, id];
  }
  return selectedIds.filter((existing) => existing !== id);
}

export interface BranchOption {
  id?: string;
  name: string;
}

export const EMPTY_BRANCH_VALUE = '__none__';

/**
 * Resolves the Branch dropdown state for a study center form.
 * If the stored branchName does not match any existing branch, surfaces a single
 * warning option ("<stored> (no longer exists)") so the admin can see and replace it.
 */
export function resolveBranchSelectState(
  currentBranchName: string | null | undefined,
  branches: BranchOption[]
): { value: string; hasStaleValue: boolean; staleLabel: string | null } {
  const trimmed = (currentBranchName || '').trim();
  if (!trimmed || trimmed === EMPTY_BRANCH_VALUE) {
    return { value: EMPTY_BRANCH_VALUE, hasStaleValue: false, staleLabel: null };
  }
  const exact = branches.find((b) => b.name.trim().toLowerCase() === trimmed.toLowerCase());
  if (exact) {
    return { value: exact.name, hasStaleValue: false, staleLabel: null };
  }
  return {
    value: trimmed,
    hasStaleValue: true,
    staleLabel: `${trimmed} (no longer exists)`,
  };
}

/**
 * Ensures the Add/Edit Study Center dialog only ever submits null (empty)
 * or a canonical existing Branch.name. Rejects stale/unknown freehand values.
 */
export function normalizeCenterBranchForSubmit(
  rawValue: string | null | undefined,
  branches: BranchOption[]
): { valid: boolean; branchName: string | null } {
  const trimmed = (rawValue || '').trim();
  if (!trimmed || trimmed === EMPTY_BRANCH_VALUE) {
    return { valid: true, branchName: null };
  }
  const matched = branches.find((b) => b.name.trim().toLowerCase() === trimmed.toLowerCase());
  if (!matched) {
    return { valid: false, branchName: null };
  }
  return { valid: true, branchName: matched.name };
}
