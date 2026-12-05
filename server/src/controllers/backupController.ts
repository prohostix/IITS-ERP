import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import fs from 'fs';
import path from 'path';

const ORG_SCOPED_BACKUP_MODELS = [
  'user',
  'department',
  'subDepartment',
  'university',
  'program',
  'studyCenter',
  'admissionSession',
  'programFeeStructure',
  'student',
  'enrollment',
  'invoice',
  'expense',
  'target',
  'task',
  'notification',
  'auditLog',
] as const;

const ALLOWED_BACKUP_MODELS = new Set<string>([
  'organization',
  ...ORG_SCOPED_BACKUP_MODELS,
]);

// Trigger a JSON-based single-organization backup export (superadmin only)
export const exportDatabaseBackup = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (req.user?.role !== 'superadmin') {
    res.status(403).json({ success: false, message: 'Only superadmin can export database backups' });
    return;
  }

  const organizationId = String(
    req.query.organizationId || req.body?.organizationId || ''
  ).trim();

  if (!organizationId) {
    res.status(400).json({
      success: false,
      message: 'organizationId query parameter is required; exports are scoped to a single organization',
    });
    return;
  }

  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
  });
  if (!organization) {
    res.status(404).json({ success: false, message: 'Organization not found' });
    return;
  }

  try {
    const backupData: Record<string, any[]> = {
      organization: [organization],
    };

    const prismaClient = prisma as any;
    for (const model of ORG_SCOPED_BACKUP_MODELS) {
      if (prismaClient[model]) {
        backupData[model] = await prismaClient[model].findMany({
          where: { organizationId },
        });
      }
    }

    const backupDir = path.join(process.cwd(), 'backups');
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true });
    }

    const safeOrgSlug = organizationId.replace(/[^a-zA-Z0-9_-]/g, '');
    const filename = `backup-${safeOrgSlug}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    const filePath = path.join(backupDir, filename);

    fs.writeFileSync(filePath, JSON.stringify({ organizationId, data: backupData }, null, 2));

    res.json({
      success: true,
      message: 'Organization backup generated successfully',
      organizationId,
      filename,
      recordCounts: Object.fromEntries(
        Object.entries(backupData).map(([k, v]) => [k, v.length])
      ),
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: 'Failed to generate database backup',
    });
  }
});

// Import single-organization backup JSON payload (superadmin only)
export const importDatabaseBackup = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (req.user?.role !== 'superadmin') {
    res.status(403).json({ success: false, message: 'Only superadmin can import database backups' });
    return;
  }

  const { organizationId, data } = req.body || {};
  const targetOrgId = typeof organizationId === 'string' ? organizationId.trim() : '';

  if (!targetOrgId) {
    res.status(400).json({
      success: false,
      message: 'organizationId is required when importing a backup',
    });
    return;
  }

  if (!data || typeof data !== 'object') {
    res.status(400).json({ success: false, message: 'Missing backup data payload' });
    return;
  }

  try {
    const modelKeys = Object.keys(data);

    // Reject any model outside the allowlist before writing anything
    for (const model of modelKeys) {
      if (!ALLOWED_BACKUP_MODELS.has(model)) {
        res.status(400).json({
          success: false,
          message: `Disallowed model in backup payload: ${model}`,
        });
        return;
      }
      if (!Array.isArray(data[model])) {
        res.status(400).json({
          success: false,
          message: `Backup payload for model ${model} must be an array`,
        });
        return;
      }
      for (const record of data[model]) {
        if (!record || typeof record !== 'object' || !record.id) {
          res.status(400).json({
            success: false,
            message: `Invalid record in backup payload for model ${model}`,
          });
          return;
        }
        if (model === 'organization' && record.id !== targetOrgId) {
          res.status(403).json({
            success: false,
            message: 'Backup payload contains organization record belonging to another organization',
          });
          return;
        }
        if (model !== 'organization' && record.organizationId && record.organizationId !== targetOrgId) {
          res.status(403).json({
            success: false,
            message: `Backup payload contains ${model} record belonging to another organization`,
          });
          return;
        }
      }
    }

    const results: Record<string, number> = {};
    const prismaClient = prisma as any;

    for (const model of modelKeys) {
      if (!prismaClient[model]) continue;

      let successCount = 0;
      for (const record of data[model]) {
        const scopedRecord =
          model === 'organization'
            ? record
            : { ...record, organizationId: targetOrgId };

        try {
          await prismaClient[model].upsert({
            where: { id: scopedRecord.id },
            update: scopedRecord,
            create: scopedRecord,
          });
          successCount++;
        } catch {
          // Ignore single record conflicts during restore
        }
      }
      results[model] = successCount;
    }

    res.json({
      success: true,
      message: 'Organization backup restored/upserted successfully',
      organizationId: targetOrgId,
      results,
    });
  } catch {
    res.status(500).json({
      success: false,
      message: 'Failed to restore backup',
    });
  }
});
