import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { authorizeRoles } from '../../middlewares/role.middleware.js';
import { upload } from '../../middlewares/upload.middleware.js';
import { prisma } from '../../config/prisma.js';
import { asyncHandler, fail, ok } from '../../utils/apiResponse.js';

const router = Router();
router.use(authenticate, authorizeRoles('ADMIN', 'HR'));

const parseCsvLine = (line) => {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
};

const parseCsvText = (rawText) => {
  const clean = String(rawText || '').replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };
  const headers = parseCsvLine(lines[0]);
  const rows = lines.slice(1).map((line) => {
    const values = parseCsvLine(line);
    const obj = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = values[idx] ?? '';
    });
    return obj;
  });
  return { headers, rows };
};

const normalizeHeaderKey = (key) => String(key || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const pickField = (row, aliases) => {
  for (const key of Object.keys(row || {})) {
    if (aliases.includes(normalizeHeaderKey(key))) {
      const val = String(row[key] ?? '').trim();
      if (val) return val;
    }
  }
  return '';
};

const normalizeRole = (rawRole) => {
  const r = String(rawRole || '').trim().toUpperCase();
  if (r === 'ADMIN' || r === 'ADMINISTRATOR') return 'ADMIN';
  if (r === 'HR' || r === 'HR MANAGER' || r === 'HUMAN RESOURCES') return 'HR';
  if (r === 'MANAGER' || r === 'TEAM LEAD') return 'MANAGER';
  return 'EMPLOYEE';
};

const cellToString = (val) => {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return val.toISOString().split('T')[0];
  if (typeof val === 'object') {
    if (Array.isArray(val.richText)) return val.richText.map((r) => r.text || '').join('').trim();
    if (val.text !== undefined) return String(val.text).trim();
    if (val.result !== undefined) return String(val.result).trim();
  }
  return String(val).trim();
};

const parseXlsxFile = async (filePath) => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const sheet = workbook.worksheets[0];
  if (!sheet) return { headers: [], rows: [] };
  const headers = [];
  const rows = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const values = [];
    for (let c = 1; c <= row.cellCount; c++) {
      values.push(cellToString(row.getCell(c).value));
    }
    if (rowNumber === 1) {
      values.forEach((h) => headers.push(h));
    } else if (values.some((v) => v !== '')) {
      const obj = {};
      headers.forEach((h, idx) => {
        if (h) obj[h] = values[idx] ?? '';
      });
      rows.push(obj);
    }
  });
  return { headers, rows };
};

const extractImportRows = async (req) => {
  if (req.file) {
    const ext = path.extname(req.file.originalname || '').toLowerCase();
    if (ext === '.xlsx') {
      return parseXlsxFile(req.file.path);
    }
    if (ext === '.csv') {
      const content = await fs.promises.readFile(req.file.path, 'utf8');
      return parseCsvText(content);
    }
    const err = new Error('Unsupported Excel format. Please upload a .xlsx or .csv file.');
    err.statusCode = 400;
    throw err;
  }
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
  return { headers, rows };
};

const KNOWN_EMP_ALIASES = new Set([
  'fullname', 'name', 'employeename', 'email', 'emailaddress', 'role', 'designation',
  'department', 'dept', 'location', 'basesalary', 'salary', 'phone', 'password', 'employeeid', 'empid',
]);

router.get('/template/:entity', (req, res) => {
  const entity = req.params.entity || 'employees';
  const csv =
    entity === 'employees'
      ? 'Full Name,Email,Role,Department,Location,Phone,Base Salary\nJohn Wick,john.wick@hcm.ai,Manager,Management,,+639171234567,65000\nSarah Connor,sarah.connor@hcm.ai,Employee,Human Resources,,+639179876543,55000'
      : 'Employee ID,Record Type,Amount,Effective Date\nEMP-001,Regular,50000,2026-10-01';

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${entity}_template.csv"`);
  res.send(csv);
});

router.post('/preview/:entity', upload.single('file'), asyncHandler(async (req, res) => {
  try {
    const { headers, rows } = await extractImportRows(req);
    const importedColumns = headers.filter((h) => KNOWN_EMP_ALIASES.has(normalizeHeaderKey(h)));
    const ignoredColumns = headers.filter((h) => !KNOWN_EMP_ALIASES.has(normalizeHeaderKey(h)));

    const emailsInFile = rows.map((r) => pickField(r, ['email', 'emailaddress']).toLowerCase()).filter(Boolean);
    const existingUsers = emailsInFile.length > 0
      ? await prisma.user.findMany({ where: { email: { in: emailsInFile } }, select: { email: true } })
      : [];
    const existingEmailSet = new Set(existingUsers.map((u) => u.email.toLowerCase()));
    const seenEmails = new Set();

    const errors = [];
    let validRows = 0;

    rows.forEach((row, idx) => {
      const rowNum = idx + 2;
      const name = pickField(row, ['fullname', 'name', 'employeename']);
      const email = pickField(row, ['email', 'emailaddress']).toLowerCase();
      let rowValid = true;

      if (!name) {
        errors.push({ row: rowNum, column: 'Full Name', error: 'Full Name is required' });
        rowValid = false;
      }
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        errors.push({ row: rowNum, column: 'Email', error: 'Valid Email is required' });
        rowValid = false;
      } else if (existingEmailSet.has(email)) {
        errors.push({ row: rowNum, column: 'Email', error: `Email "${email}" already exists in system` });
        rowValid = false;
      } else if (seenEmails.has(email)) {
        errors.push({ row: rowNum, column: 'Email', error: `Duplicate email "${email}" in file` });
        rowValid = false;
      }
      if (email) seenEmails.add(email);
      if (rowValid) validRows++;
    });

    return ok(res, {
      totalRows: rows.length,
      validRows,
      invalidRows: rows.length - validRows,
      importedColumns,
      ignoredColumns,
      errors,
      previewData: rows.slice(0, 20),
    });
  } catch (err) {
    if (err.statusCode === 400) return fail(res, err.message, 400);
    throw err;
  } finally {
    if (req.file?.path) {
      await fs.promises.unlink(req.file.path).catch(() => {});
    }
  }
}));

router.post('/execute/:entity', upload.single('file'), asyncHandler(async (req, res) => {
  try {
    const organizationId = req.user.organizationId;
    const entity = String(req.params.entity || 'employees').toLowerCase();
    if (entity !== 'employees') {
      return fail(res, `Bulk import for "${entity}" is not supported.`, 400);
    }

    const { rows } = await extractImportRows(req);
    if (rows.length === 0) {
      return fail(res, 'No data rows found in uploaded file.', 400);
    }

    const [departments, locations, existingUsers] = await Promise.all([
      prisma.department.findMany({ where: { organizationId }, select: { id: true, name: true } }),
      prisma.location.findMany({ where: { organizationId }, select: { id: true, name: true } }),
      prisma.user.findMany({ select: { email: true } }),
    ]);

    const deptByName = new Map(departments.map((d) => [d.name.trim().toLowerCase(), d.id]));
    const locByName = new Map(locations.map((l) => [l.name.trim().toLowerCase(), l.id]));
    const existingEmails = new Set(existingUsers.map((u) => u.email.toLowerCase()));

    let createdCount = 0;
    let skippedCount = 0;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const name = pickField(row, ['fullname', 'name', 'employeename']);
      const email = pickField(row, ['email', 'emailaddress']).toLowerCase();
      if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || existingEmails.has(email)) {
        skippedCount++;
        continue;
      }

      const rawRole = pickField(row, ['role']);
      const designation = pickField(row, ['designation']) || rawRole || 'Team Member';
      const deptName = pickField(row, ['department', 'dept']).toLowerCase();
      const locName = pickField(row, ['location']).toLowerCase();
      const phone = pickField(row, ['phone']) || null;
      const salaryRaw = pickField(row, ['basesalary', 'salary']).replace(/[^0-9.]/g, '');
      const baseSalary = Number(salaryRaw) || 0;
      const empId = pickField(row, ['employeeid', 'empid']) || `EMP-${Date.now().toString().slice(-4)}${String(i + 1).padStart(2, '0')}`;
      const plainPassword = pickField(row, ['password']) || 'Welcome@123';
      const passwordHash = await bcrypt.hash(plainPassword, 10);

      const departmentId = deptName ? (deptByName.get(deptName) || null) : null;
      const locationId = locName ? (locByName.get(locName) || null) : null;

      await prisma.user.create({
        data: {
          email,
          passwordHash,
          name,
          role: normalizeRole(rawRole),
          status: 'Active',
          organizationId,
          locationId,
          customFields: { visiblePassword: plainPassword },
          employeeProfile: {
            create: {
              employeeId: empId,
              fullName: name,
              phone,
              designation,
              employmentType: 'Full-time',
              baseSalary,
              departmentId,
              locationId,
            },
          },
        },
      });

      existingEmails.add(email);
      createdCount++;
    }

    return ok(res, {
      count: createdCount,
      skipped: skippedCount,
      message: `${createdCount} employee record(s) imported successfully${skippedCount > 0 ? ` (${skippedCount} skipped)` : ''}.`,
    });
  } catch (err) {
    if (err.statusCode === 400) return fail(res, err.message, 400);
    throw err;
  } finally {
    if (req.file?.path) {
      await fs.promises.unlink(req.file.path).catch(() => {});
    }
  }
}));

export default router;
