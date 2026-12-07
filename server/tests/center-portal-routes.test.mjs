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

function extractRenderedActiveTabsFromSource(src) {
  const tabs = new Set();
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
  // switch (activeTab) { case 'foo': ... } (including fall-through labels)
  for (const m of src.matchAll(/case\s+['"]([^'"]+)['"]\s*:/g)) {
    tabs.add(m[1]);
  }
  // <TabsContent value="foo">
  for (const m of src.matchAll(/<TabsContent[^>]*\bvalue=['"]([^'"]+)['"]/g)) {
    tabs.add(m[1]);
  }
  return tabs;
}

function extractRenderedActiveTabs(pagesDir) {
  const tabs = new Set();
  const files = fs.readdirSync(pagesDir).filter((f) => f.endsWith('.tsx'));
  for (const file of files) {
    const src = fs.readFileSync(path.join(pagesDir, file), 'utf8');
    for (const t of extractRenderedActiveTabsFromSource(src)) {
      tabs.add(t);
    }
  }
  return tabs;
}

function extractBraceBlockAfter(source, anchorRe) {
  const match = anchorRe.exec(source);
  assert.ok(match, `Could not find block matching ${anchorRe}`);
  const openIdx = source.indexOf('{', match.index);
  assert.ok(openIdx !== -1, `Could not find opening brace for ${anchorRe}`);
  let i = openIdx + 1;
  let depth = 1;
  while (i < source.length && depth > 0) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') depth--;
    i++;
  }
  return source.slice(openIdx, i);
}

function extractArrayAfter(source, anchorRe) {
  const match = anchorRe.exec(source);
  assert.ok(match, `Could not find array matching ${anchorRe}`);
  const openIdx = source.indexOf('[', match.index);
  assert.ok(openIdx !== -1, `Could not find opening bracket for ${anchorRe}`);
  let i = openIdx + 1;
  let depth = 1;
  while (i < source.length && depth > 0) {
    if (source[i] === '[') depth++;
    else if (source[i] === ']') depth--;
    i++;
  }
  return source.slice(openIdx, i);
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

  // Collect all sidebar nav ids from App.tsx and role dashboard files.
  // Note: ModernStudentDashboard.tsx is intentionally excluded because it self-routes
  // via /student/<tab> path segments and never goes through TABLE_TO_TAB.
  const navFiles = [
    APP_TSX,
    path.join(PAGES_DIR, 'ModernOpsDashboard.tsx'),
    path.join(PAGES_DIR, 'ModernFinanceDashboard.tsx'),
    path.join(PAGES_DIR, 'ModernSalesDashboard.tsx'),
    path.join(PAGES_DIR, 'ModernBranchManagerDashboard.tsx'),
    path.join(PAGES_DIR, 'ModernHRDashboard.tsx'),
    path.join(PAGES_DIR, 'ModernEmployeeDashboard.tsx'),
    path.join(PAGES_DIR, 'ModernFrontOfficeDashboard.tsx'),
  ];
  const allNavIds = new Set();
  for (const file of navFiles) {
    if (!fs.existsSync(file)) continue;
    for (const id of extractSidebarNavIds(fs.readFileSync(file, 'utf8'))) {
      allNavIds.add(id);
    }
  }

  assert.ok(allNavIds.size > 30, `Expected >30 sidebar nav ids, got ${allNavIds.size}`);

  // Confirm the 4 center/audit entries and 9 role-dashboard kebab entries are present in TABLE_TO_TAB
  assert.equal(tableToTab['center-commission'], 'center_commission');
  assert.equal(tableToTab['center-drafts'], 'drafts');
  assert.equal(tableToTab['center-rereg-report'], 'rereg-report');
  assert.equal(tableToTab['audit-logs'], 'overview');

  const roleDashboardEntries = {
    'my-subdept': 'my_subdept',
    'status-requests': 'status_requests',
    'broadcast-notifications': 'broadcast_notifications',
    'manager-hiring': 'manager_hiring',
    'income-expenditure': 'income_expenditure',
    'profit-loss': 'profit_loss',
    'sales-targets': 'sales_targets',
    'no-wallet-report': 'no_wallet_report',
    'my-team': 'my_team',
  };
  for (const [kebab, expectedTab] of Object.entries(roleDashboardEntries)) {
    assert.equal(tableToTab[kebab], expectedTab, `TABLE_TO_TAB['${kebab}'] must map to '${expectedTab}'`);
  }

  // With the fix, zero sidebar nav ids resolve to an unrendered tab
  const broken = findBrokenNavIds(allNavIds, legacyRedirects, tableToTab, renderedTabs);
  assert.deepEqual(
    broken,
    [],
    `Sidebar nav items resolving to unrendered activeTab: ${JSON.stringify(broken)}`
  );

  // Regression self-check 1: removing the 4 center/audit entries must flag all 4 nav ids as broken
  const withoutCenterFix = { ...tableToTab };
  delete withoutCenterFix['center-commission'];
  delete withoutCenterFix['center-drafts'];
  delete withoutCenterFix['center-rereg-report'];
  delete withoutCenterFix['audit-logs'];
  const caughtCenter = findBrokenNavIds(
    new Set(['center_commission', 'center_drafts', 'center_rereg_report', 'audit_logs']),
    legacyRedirects,
    withoutCenterFix,
    renderedTabs
  );
  assert.deepEqual(
    caughtCenter.map((c) => c.navId).sort(),
    ['audit_logs', 'center_commission', 'center_drafts', 'center_rereg_report']
  );

  // Regression self-check 2: removing the 9 role-dashboard kebab entries must flag exactly those 9 nav ids
  const withoutRoleFix = { ...tableToTab };
  for (const kebab of Object.keys(roleDashboardEntries)) {
    delete withoutRoleFix[kebab];
  }
  const caughtRole = findBrokenNavIds(
    new Set(Object.values(roleDashboardEntries)),
    legacyRedirects,
    withoutRoleFix,
    renderedTabs
  );
  assert.deepEqual(
    caughtRole.map((c) => c.navId).sort(),
    Object.values(roleDashboardEntries).sort()
  );
});

test('Per-role sidebar coverage: every role sidebar item resolves to a tab rendered by that role own dashboard', () => {
  const appSrc = fs.readFileSync(APP_TSX, 'utf8');
  const routesSrc = fs.readFileSync(ROUTES_TS, 'utf8');

  const legacyRedirects = parseStringRecord(routesSrc, 'LEGACY_SLUG_REDIRECTS');
  const tableToTab = parseStringRecord(appSrc, 'TABLE_TO_TAB');

  const toCanonical = (raw) => {
    const cleaned = (raw || '').replace(/^\/+|\/+$/g, '').trim();
    if (!cleaned) return 'dashboard';
    if (legacyRedirects[cleaned]) return legacyRedirects[cleaned];
    return cleaned.includes('_') ? cleaned.replace(/_/g, '-') : cleaned;
  };

  // Every role's sidebar source paired with that role's own dashboard component file.
  // ModernStudentDashboard.tsx is excluded because it self-routes via /student/<tab>.
  const roleSpecs = [
    {
      role: 'ops',
      navSrc: fs.readFileSync(path.join(PAGES_DIR, 'ModernOpsDashboard.tsx'), 'utf8'),
      dashboardFile: 'ModernOpsDashboard.tsx',
    },
    {
      role: 'finance',
      navSrc: fs.readFileSync(path.join(PAGES_DIR, 'ModernFinanceDashboard.tsx'), 'utf8'),
      dashboardFile: 'ModernFinanceDashboard.tsx',
    },
    {
      role: 'sales',
      navSrc: fs.readFileSync(path.join(PAGES_DIR, 'ModernSalesDashboard.tsx'), 'utf8'),
      dashboardFile: 'ModernSalesDashboard.tsx',
    },
    {
      role: 'hr',
      navSrc: fs.readFileSync(path.join(PAGES_DIR, 'ModernHRDashboard.tsx'), 'utf8'),
      dashboardFile: 'ModernHRDashboard.tsx',
    },
    {
      role: 'branch_manager',
      navSrc: fs.readFileSync(path.join(PAGES_DIR, 'ModernBranchManagerDashboard.tsx'), 'utf8'),
      dashboardFile: 'ModernBranchManagerDashboard.tsx',
    },
    {
      role: 'superadmin',
      navSrc: extractBraceBlockAfter(appSrc, /if\s*\(\s*user\.role\s*===\s*'superadmin'\s*\)/),
      dashboardFile: 'ModernSuperadminDashboard.tsx',
    },
    {
      role: 'ceo',
      navSrc: extractBraceBlockAfter(appSrc, /if\s*\(\s*user\.role\s*===\s*'ceo'\s*\)/),
      dashboardFile: 'ModernCEODashboard.tsx',
    },
    {
      role: 'org_admin',
      navSrc: extractBraceBlockAfter(appSrc, /if\s*\(\s*user\.role\s*===\s*'org_admin'\s*\)/),
      dashboardFile: 'ModernOrgAdminDashboard.tsx',
    },
    {
      role: 'front_office_admin',
      navSrc: extractBraceBlockAfter(appSrc, /if\s*\(\s*user\.role\s*===\s*'front_office_admin'\s*\)/),
      dashboardFile: 'ModernFrontOfficeDashboard.tsx',
    },
    {
      role: 'center_admin',
      navSrc: extractBraceBlockAfter(appSrc, /if\s*\(\s*user\.role\s*===\s*'center_admin'\s*\)/),
      dashboardFile: 'ModernStudyCenterDashboard.tsx',
    },
    {
      role: 'employee',
      navSrc: extractArrayAfter(appSrc, /const\s+EMPLOYEE_NAV_ITEMS\s*=/),
      dashboardFile: 'ModernEmployeeDashboard.tsx',
    },
  ];

  const allMissing = [];
  for (const spec of roleSpecs) {
    const navIds = extractSidebarNavIds(spec.navSrc);
    assert.ok(navIds.size > 0, `Expected sidebar nav items for role '${spec.role}'`);
    const dashboardSrc = fs.readFileSync(path.join(PAGES_DIR, spec.dashboardFile), 'utf8');
    const renderedTabs = extractRenderedActiveTabsFromSource(dashboardSrc);

    for (const navId of navIds) {
      const canonicalSlug = toCanonical(navId);
      const resolvedTab = tableToTab[canonicalSlug] ?? canonicalSlug;
      if (resolvedTab === 'overview') continue;
      if (!renderedTabs.has(resolvedTab)) {
        allMissing.push({
          role: spec.role,
          dashboardFile: spec.dashboardFile,
          navId,
          canonicalSlug,
          resolvedTab,
        });
      }
    }
  }

  assert.deepEqual(
    allMissing,
    [],
    `Per-role sidebar items missing a rendered panel in their own dashboard: ${JSON.stringify(allMissing, null, 2)}`
  );
});
