import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const APP_TSX = path.join(ROOT, 'client/src/App.tsx');
const ROUTES_TS = path.join(ROOT, 'client/src/lib/routes.ts');
const PAGES_DIR = path.join(ROOT, 'client/src/pages');

function parseStringRecord(source, varName) {
  const startRe = new RegExp(`const\\s+${varName}\\s*(?::[^=]+)?=\\s*\\{`);
  const match = startRe.exec(source);
  assert.ok(match, `Could not find ${varName} object`);
  let i = match.index + match[0].length;
  let depth = 1;
  while (i < source.length && depth > 0) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') depth--;
    i++;
  }
  const block = source.slice(match.index + match[0].length, i - 1);
  const record = {};
  const entryRe = /(?:['"]([^'"]+)['"]|([A-Za-z0-9_]+))\s*:\s*['"]([^'"]+)['"]/g;
  let m;
  while ((m = entryRe.exec(block)) !== null) {
    const key = m[1] ?? m[2];
    record[key] = m[3];
  }
  return record;
}

function extractSidebarNavIds(source) {
  const ids = new Set();
  // Match object literals like { id: 'center_commission', label: 'Commission' } excluding section headers
  const itemRe = /\{\s*id:\s*['"]([^'"]+)['"][^}]*\}/g;
  let m;
  while ((m = itemRe.exec(source)) !== null) {
    const snippet = m[0];
    const id = m[1];
    if (snippet.includes('isSection: true') || id.startsWith('__')) continue;
    if (!snippet.includes('label:')) continue;
    ids.add(id);
  }
  return ids;
}

function extractRenderedActiveTabs(pagesDir) {
  const tabs = new Set();
  const files = fs.readdirSync(pagesDir).filter((f) => f.endsWith('.tsx'));
  for (const file of files) {
    const src = fs.readFileSync(path.join(pagesDir, file), 'utf8');
    // activeTab === 'foo'
    for (const m of src.matchAll(/activeTab\s*===\s*['"]([^'"]+)['"]/g)) {
      tabs.add(m[1]);
    }
    // ['foo', 'bar'].includes(activeTab)
    for (const m of src.matchAll(/\[([^\]]+)\]\.includes\(\s*activeTab\s*\)/g)) {
      for (const s of m[1].matchAll(/['"]([^'"]+)['"]/g)) {
        tabs.add(s[1]);
      }
    }
    // switch (activeTab) { case 'foo': ... }
    for (const m of src.matchAll(/case\s+['"]([^'"]+)['"]\s*:/g)) {
      tabs.add(m[1]);
    }
    // <TabsContent value="foo">
    for (const m of src.matchAll(/<TabsContent[^>]*\bvalue=['"]([^'"]+)['"]/g)) {
      tabs.add(m[1]);
    }
  }
  return tabs;
}

function findBrokenNavIds(navIds, legacyRedirects, tableToTab, renderedTabs) {
  const toCanonical = (raw) => {
    const cleaned = (raw || '').replace(/^\/+|\/+$/g, '').trim();
    if (!cleaned) return 'dashboard';
    if (legacyRedirects[cleaned]) return legacyRedirects[cleaned];
    return cleaned.includes('_') ? cleaned.replace(/_/g, '-') : cleaned;
  };

  const broken = [];
  for (const navId of navIds) {
    const canonicalSlug = toCanonical(navId);
    const resolvedTab = tableToTab[canonicalSlug] ?? canonicalSlug;
    if (!renderedTabs.has(resolvedTab)) {
      broken.push({ navId, canonicalSlug, resolvedTab });
    }
  }
  return broken;
}

test('Every sidebar nav id canonicalizes and resolves via TABLE_TO_TAB to a rendered dashboard activeTab', () => {
  const appSrc = fs.readFileSync(APP_TSX, 'utf8');
  const routesSrc = fs.readFileSync(ROUTES_TS, 'utf8');

  const legacyRedirects = parseStringRecord(routesSrc, 'LEGACY_SLUG_REDIRECTS');
  const tableToTab = parseStringRecord(appSrc, 'TABLE_TO_TAB');
  const renderedTabs = extractRenderedActiveTabs(PAGES_DIR);

  // Collect all sidebar nav ids defined in App.tsx (superadmin, ceo, org_admin, front_office_admin, center_admin, employee, baseTables)
  const allNavIds = extractSidebarNavIds(appSrc);

  assert.ok(allNavIds.size > 30, `Expected >30 sidebar nav ids, got ${allNavIds.size}`);

  // Confirm the 4 fixed entries are present in TABLE_TO_TAB
  assert.equal(tableToTab['center-commission'], 'center_commission');
  assert.equal(tableToTab['center-drafts'], 'drafts');
  assert.equal(tableToTab['center-rereg-report'], 'rereg-report');
  assert.equal(tableToTab['audit-logs'], 'overview');

  // With the fix, zero sidebar nav ids resolve to an unrendered tab
  const broken = findBrokenNavIds(allNavIds, legacyRedirects, tableToTab, renderedTabs);
  assert.deepEqual(
    broken,
    [],
    `Sidebar nav items resolving to unrendered activeTab: ${JSON.stringify(broken)}`
  );

  // Regression self-check: removing the 4 entries must flag all 4 nav ids as broken
  const withoutFix = { ...tableToTab };
  delete withoutFix['center-commission'];
  delete withoutFix['center-drafts'];
  delete withoutFix['center-rereg-report'];
  delete withoutFix['audit-logs'];
  const caught = findBrokenNavIds(
    new Set(['center_commission', 'center_drafts', 'center_rereg_report', 'audit_logs']),
    legacyRedirects,
    withoutFix,
    renderedTabs
  );
  assert.deepEqual(
    caught.map((c) => c.navId).sort(),
    ['audit_logs', 'center_commission', 'center_drafts', 'center_rereg_report']
  );
});
