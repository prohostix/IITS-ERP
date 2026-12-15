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
