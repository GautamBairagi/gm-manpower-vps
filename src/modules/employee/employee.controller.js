import path from 'node:path';
import fs from 'node:fs';
import { prisma } from '../../config/prisma.js';
import { env } from '../../config/env.js';
import { asyncHandler, created, fail, ok } from '../../utils/apiResponse.js';
import { evaluateGeofence } from '../../utils/geofence.js';
import { resolveImageAsset } from '../../utils/saveBase64Image.js';
import { deleteStoredAsset, uploadFileToCloud, uploadImageFileToCloud } from '../../utils/cloudStorage.js';
import { resolveSafeLocalPath } from '../../utils/localStorage.js';
import { serializeAttendance, serializeUser } from '../../utils/serializers.js';

export const getDashboard = asyncHandler(async (req, res) => {
  const now = new Date();
  const todayStr = formatLocalDate(now);

  // Compute Monday..Friday date strings for the current week
  const dayOfWeek = now.getDay(); // 0=Sun..6=Sat
  const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = new Date(now);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(now.getDate() + diffToMon);
  const weekDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((label, idx) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + idx);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return { label, dateStr: `${yyyy}-${mm}-${dd}` };
  });

  const [todayAttendance, weekLogs, tasks, goals, leaves, approvedLeaves, announcements] = await Promise.all([
    prisma.attendanceLog.findFirst({
      where: {
        userId: req.user.id,
        OR: [{ clockOut: null }, { date: todayStr }],
      },
      orderBy: { clockIn: 'desc' },
    }),
    prisma.attendanceLog.findMany({
      where: { userId: req.user.id, date: { in: weekDays.map((w) => w.dateStr) } },
    }),
    prisma.task.findMany({
      where: { assigneeId: req.user.employeeProfile?.id || '' },
      orderBy: { createdAt: 'desc' },
      take: 10,
    }),
    prisma.performanceGoal.findMany({
      where: { userId: req.user.id },
      orderBy: { createdAt: 'desc' },
      take: 10,
    }),
    prisma.leaveRequest.findMany({
      where: { userId: req.user.id },
      orderBy: { createdAt: 'desc' },
      take: 5,
    }),
    prisma.leaveRequest.findMany({
      where: { userId: req.user.id, status: 'APPROVED' },
    }),
    prisma.announcement.findMany({
      where: { organizationId: req.user.organizationId || '' },
      orderBy: { createdAt: 'desc' },
      take: 5,
    }),
  ]);

  const used = (type) =>
    approvedLeaves
      .filter((l) => String(l.leaveType).toLowerCase().includes(type))
      .reduce((sum, l) => sum + (Number(l.totalDays) || 0), 0);

  const emp = req.user.employeeProfile;
  const employeeSummary = {
    id: emp?.id || req.user.id,
    name: emp?.fullName || req.user.name,
    avatar: req.user.avatar || null,
    designation: emp?.designation || req.user.role || 'Team Member',
    department: emp?.department?.name || 'Unassigned',
    departmentDetails: emp?.department || null,
    location: emp?.location?.name || req.user.location?.name || '',
    locationDetails: emp?.location || req.user.location || null,
    employeeCode: emp?.employeeId || '—',
    shift: emp?.shift ? `${emp.shift.name} (${emp.shift.startTime} - ${emp.shift.endTime})` : 'No Shift Assigned',
    shiftDetails: emp?.shift || null,
  };

  const weeklyHours = weekDays.map(({ label, dateStr }) => {
    const dayLogs = weekLogs.filter((l) => l.date === dateStr);
    const totalMs = dayLogs.reduce((sum, l) => {
      if (!l.clockIn) return sum;
      const start = new Date(l.clockIn).getTime();
      const end = l.clockOut
        ? new Date(l.clockOut).getTime()
        : (dateStr === todayStr ? now.getTime() : start);
      return sum + Math.max(0, end - start);
    }, 0);
    const hours = Number((totalMs / 3600000).toFixed(1));
    return { day: label, hours, logged: dayLogs.length > 0 };
  });

  return ok(res, {
    serverTime: now.toISOString(),
    employee: employeeSummary,
    locationDetails: req.user.location,
    attendance: {
      isClockedIn: Boolean(todayAttendance && !todayAttendance.clockOut),
      clockInTime: todayAttendance?.clockIn || null,
      mode: todayAttendance?.mode || 'App Geo Check-in',
      weeklyHours,
    },
    leaveBalance: {
      sick: Math.max(0, 6 - used('sick')),
      annual: Math.max(0, 12 - used('annual')),
      casual: Math.max(0, 5 - used('casual')),
      unpaid: used('unpaid'),
    },
    tasks,
    goals,
    leaves,
    announcements,
  });
});

export const getProfile = asyncHandler(async (req, res) => {
  return ok(res, serializeUser(req.user));
});

export const updateProfile = asyncHandler(async (req, res) => {
  const nextName = req.body.name || req.body.fullName;
  const nextEmail = req.body.email !== undefined ? String(req.body.email).trim().toLowerCase() : undefined;
  const nextPhone = req.body.phone;
  const nextAvatar = req.body.avatar !== undefined ? req.body.avatar : req.body.avatarUrl;
  const nextAvatarPublicId = req.body.avatarPublicId !== undefined ? req.body.avatarPublicId : req.body.publicId;

  if (nextEmail !== undefined) {
    if (!nextEmail) {
      return fail(res, 'Email cannot be empty', 400);
    }
    if (nextEmail !== String(req.user.email || '').toLowerCase()) {
      const existingEmail = await prisma.user.findUnique({ where: { email: nextEmail } });
      if (existingEmail && existingEmail.id !== req.user.id) {
        return fail(res, 'This email is already in use by another account.', 400);
      }
    }
  }

  const existingCustomFields =
    req.user.customFields && typeof req.user.customFields === 'object' && !Array.isArray(req.user.customFields)
      ? req.user.customFields
      : {};

  const customFieldKeys = [
    'phone',
    'dob',
    'gender',
    'bloodGroup',
    'address',
    'city',
    'country',
    'emergencyName',
    'emergencyPhone',
    'emergencyRelation',
    'bio',
    'language',
    'timezone',
    'dateFormat',
    'emailNotif',
    'pushNotif',
    'weeklySummary',
    'department',
    'reportingTo',
    'joiningDate',
    'location',
    'employmentType',
  ];

  const nextCustomFields = { ...existingCustomFields };
  let hasCustomFieldUpdates = false;
  for (const key of customFieldKeys) {
    if (req.body[key] !== undefined) {
      nextCustomFields[key] = req.body[key];
      hasCustomFieldUpdates = true;
    }
  }

  let avatarUpdateData = {};
  if (nextAvatar !== undefined) {
    const isUnchangedExisting =
      nextAvatar === req.user.avatar && nextAvatarPublicId === undefined && !String(nextAvatar || '').startsWith('data:');
    if (!isUnchangedExisting) {
      const resolvedAvatar = await resolveImageAsset(
        nextAvatar,
        'avatars',
        `avatar_${req.user.id.slice(0, 8)}`,
        nextAvatarPublicId
      );
      avatarUpdateData = {
        avatar: resolvedAvatar.url,
        avatarPublicId: resolvedAvatar.publicId,
      };
    }
  } else if (nextAvatarPublicId !== undefined) {
    if (nextAvatarPublicId === null || nextAvatarPublicId === '') {
      if (req.user.avatar) {
        return fail(res, 'avatarPublicId cannot be cleared while an avatar URL is still set.', 400);
      }
      avatarUpdateData = { avatarPublicId: null };
    } else {
      const resolvedAvatar = await resolveImageAsset(
        req.user.avatar || '',
        'avatars',
        `avatar_${req.user.id.slice(0, 8)}`,
        nextAvatarPublicId
      );
      avatarUpdateData = {
        avatar: resolvedAvatar.url,
        avatarPublicId: resolvedAvatar.publicId,
      };
    }
  }

  const updated = await prisma.user.update({
    where: { id: req.user.id },
    data: {
      ...(nextName ? { name: String(nextName).trim() } : {}),
      ...(nextEmail !== undefined ? { email: nextEmail } : {}),
      ...avatarUpdateData,
      ...(hasCustomFieldUpdates ? { customFields: nextCustomFields } : {}),
      ...(req.user.employeeProfile && (nextName || nextPhone !== undefined)
        ? {
          employeeProfile: {
            update: {
              ...(nextName ? { fullName: String(nextName).trim() } : {}),
              ...(nextPhone !== undefined ? { phone: nextPhone } : {}),
            },
          },
        }
        : {}),
    },
    include: { employeeProfile: true, location: true },
  });
  if (avatarUpdateData.avatar !== undefined && req.user.avatar && req.user.avatar !== avatarUpdateData.avatar) {
    await deleteStoredAsset(req.user.avatar);
  }
  return ok(res, serializeUser(updated));
});

// Geo-Tagged Attendance (Server Time in Asia/Manila GMT+8)
const MANILA_TIMEZONE = 'Asia/Manila';

const formatLocalDate = (d = new Date()) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: MANILA_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);

const getManilaMinutesOfDay = (d = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: MANILA_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return hh * 60 + mm;
};

export const clockIn = asyncHandler(async (req, res) => {
  const existingOpen = await prisma.attendanceLog.findFirst({
    where: { userId: req.user.id, clockOut: null },
    orderBy: { clockIn: 'desc' },
  });
  if (existingOpen) {
    return fail(res, 'You are already clocked in. Please clock out first.', 400);
  }

  const { locationId, latitude, longitude, gpsAccuracy, mode, photoProof, photoPublicId, notes } = req.body;
  const latNum = latitude !== null && latitude !== undefined && latitude !== '' ? Number(latitude) : NaN;
  const lngNum = longitude !== null && longitude !== undefined && longitude !== '' ? Number(longitude) : NaN;
  if (
    !Number.isFinite(latNum) ||
    !Number.isFinite(lngNum) ||
    latNum < -90 ||
    latNum > 90 ||
    lngNum < -180 ||
    lngNum > 180 ||
    (latNum === 0 && lngNum === 0)
  ) {
    return fail(res, 'Valid live GPS coordinates are required before clocking in.', 400);
  }
  if (gpsAccuracy !== null && gpsAccuracy !== undefined && gpsAccuracy !== '') {
    const accNum = Number(gpsAccuracy);
    if (!Number.isFinite(accNum) || accNum < 0 || accNum > 5000) {
      return fail(res, 'GPS accuracy is too low or invalid. Please enable high-accuracy live GPS.', 400);
    }
  }

  const targetLocationId = locationId || req.user.locationId;
  const location = targetLocationId
    ? await prisma.location.findUnique({ where: { id: targetLocationId } })
    : null;

  const { geofenceStatus, geofenceDistanceMeters } = evaluateGeofence(latitude, longitude, location);
  if (location && location.latitude != null && location.longitude != null) {
    if (geofenceStatus === 'Outside Geofence') {
      return fail(
        res,
        `Outside geofence (${geofenceDistanceMeters}m away; allowed radius ${location.geofenceRadiusMeters || 250}m). Clock-in is not allowed.`,
        403
      );
    }
    if (geofenceStatus === 'Unverified') {
      return fail(res, 'Live GPS location is required to verify geofence before clocking in.', 400);
    }
  }
  const now = new Date();
  const dateStr = formatLocalDate(now);

  const assignedShift = req.user.employeeProfile?.shift
    || (req.user.organizationId
      ? await prisma.shift.findFirst({ where: { organizationId: req.user.organizationId, isDefault: true } })
      : null);

  let computedStatus = 'Present';
  const nowMin = getManilaMinutesOfDay(now);
  if (assignedShift?.startTime) {
    const [sh, sm] = String(assignedShift.startTime).split(':').map(Number);
    if (!Number.isNaN(sh) && !Number.isNaN(sm)) {
      const shiftStartMin = sh * 60 + sm;
      const graceInMin = Number(assignedShift.graceInMin ?? 15);
      if (nowMin > shiftStartMin + graceInMin) {
        computedStatus = 'Late';
      }
    }
  } else {
    if (nowMin > 9 * 60 + 15) {
      computedStatus = 'Late';
    }
  }

  const photoAsset = req.file
    ? await uploadImageFileToCloud(req.file, `attendance/${dateStr.slice(0, 7)}`)
    : await resolveImageAsset(
        photoProof ?? null,
        `attendance/${dateStr.slice(0, 7)}`,
        `att_${req.user.id.slice(0, 8)}`,
        photoPublicId
      );

  const log = await prisma.attendanceLog.create({
    data: {
      userId: req.user.id,
      locationId: location?.id || null,
      date: dateStr,
      clockIn: now,
      status: computedStatus,
      mode: mode || 'App Geo Check-in',
      latitude: latitude != null ? Number(latitude) : null,
      longitude: longitude != null ? Number(longitude) : null,
      geofenceStatus,
      geofenceDistanceMeters,
      photoProof: photoAsset?.url ?? null,
      photoPublicId: photoAsset?.publicId ?? null,
      notes: notes || null,
    },
    include: { location: true },
  });

  return created(res, log);
});

export const clockOut = asyncHandler(async (req, res) => {
  const active = await prisma.attendanceLog.findFirst({
    where: { userId: req.user.id, clockOut: null },
    orderBy: { clockIn: 'desc' },
  });

  if (!active) {
    return ok(res, { isClockedIn: false, status: 'Not Clocked In', alreadyClockedOut: true }, 'No active clock-in session found');
  }

  const now = new Date();
  await prisma.attendanceLog.updateMany({
    where: { userId: req.user.id, clockOut: null },
    data: { clockOut: now },
  });

  return ok(res, { ...active, clockOut: now, isClockedIn: false });
});

export const getAttendanceHistory = asyncHandler(async (req, res) => {
  const [logs, defaultShift, defaultOt] = await Promise.all([
    prisma.attendanceLog.findMany({
      where: { userId: req.user.id },
      include: { location: true },
      orderBy: { clockIn: 'desc' },
    }),
    req.user.organizationId
      ? prisma.shift.findFirst({ where: { organizationId: req.user.organizationId, isDefault: true } })
      : Promise.resolve(null),
    req.user.organizationId
      ? prisma.overtimePolicy.findFirst({ where: { organizationId: req.user.organizationId, isDefault: true } })
      : Promise.resolve(null),
  ]);

  const activeShift = req.user.employeeProfile?.shift || defaultShift;
  const activeOt = req.user.employeeProfile?.overtimePolicy || defaultOt;
  const shiftWorkingMin = Number(activeShift?.workingHoursMin || 480);
  const minOtMin = Number(activeOt?.minOvertimeMin || 30);

  let totalWorkedMinutes = 0;
  let overtimeLogsCount = 0;
  const presentDates = new Set();
  const lateDates = new Set();

  const enriched = logs.map((log) => {
    const base = serializeAttendance(log);
    const workedMin = log.clockIn && log.clockOut
      ? Math.max(0, Math.round((new Date(log.clockOut).getTime() - new Date(log.clockIn).getTime()) / 60000))
      : 0;
    const totalHours = Number((workedMin / 60).toFixed(2));
    const overtimeMinutes = workedMin >= shiftWorkingMin + minOtMin ? workedMin - shiftWorkingMin : 0;

    totalWorkedMinutes += workedMin;
    if (overtimeMinutes > 0) overtimeLogsCount += 1;
    const dateKey = log.date || (log.clockIn ? formatLocalDate(new Date(log.clockIn)) : log.id);
    if (log.status === 'Present' || log.status === 'Late') presentDates.add(dateKey);
    if (log.status === 'Late') lateDates.add(dateKey);

    return {
      ...base,
      totalWorkedMin: workedMin,
      totalHours,
      overtimeMinutes,
    };
  });

  return res.json({
    success: true,
    serverTime: new Date().toISOString(),
    data: enriched,
    summary: {
      presentDays: presentDates.size,
      lateDays: lateDates.size,
      totalWorkedHours: Number((totalWorkedMinutes / 60).toFixed(1)),
      overtimeLogs: overtimeLogsCount,
    },
  });
});

// Leaves
export const getLeaves = asyncHandler(async (req, res) => {
  const leaves = await prisma.leaveRequest.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, leaves);
});

export const requestLeave = asyncHandler(async (req, res) => {
  const rawAttachment = req.body.attachment;
  const attachmentUrl = typeof rawAttachment === 'string'
    ? rawAttachment.trim()
    : (rawAttachment && typeof rawAttachment === 'object' ? String(rawAttachment.url || '').trim() : '');
  if (attachmentUrl.startsWith('data:')) {
    return fail(res, 'Base64 leave attachments cannot be saved directly. Please upload the file first.', 400);
  }
  const leave = await prisma.leaveRequest.create({
    data: {
      userId: req.user.id,
      leaveType: req.body.leaveType,
      startDate: new Date(req.body.startDate),
      endDate: new Date(req.body.endDate),
      totalDays: Number(req.body.totalDays) || 1,
      reason: req.body.reason,
      attachment: attachmentUrl || null,
      status: 'PENDING',
    },
  });
  return created(res, leave);
});

export const cancelLeave = asyncHandler(async (req, res) => {
  const existing = await prisma.leaveRequest.findFirst({
    where: { id: req.params.id, userId: req.user.id },
  });
  if (!existing) {
    return ok(res, { cancelled: true });
  }
  if (existing.status === 'PENDING') {
    await prisma.leaveRequest.delete({ where: { id: existing.id } });
  } else if (existing.status === 'APPROVED' || existing.status === 'MANAGER_APPROVED') {
    await prisma.leaveRequest.update({
      where: { id: existing.id },
      data: { status: 'CANCELLED' },
    });
  }
  return ok(res, { cancelled: true });
});

// Documents
export const getDocuments = asyncHandler(async (req, res) => {
  const docs = await prisma.employeeDocument.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, docs);
});

export const uploadDocument = asyncHandler(async (req, res) => {
  const candidateUrl = req.file
    ? await uploadFileToCloud(req.file, 'documents')
    : (req.body.fileUrl || req.body.url || req.body.content || req.body.fileBase64 || '');
  if (!candidateUrl) {
    return fail(res, 'Document file or uploaded URL is required', 400);
  }
  if (String(candidateUrl).trim().startsWith('data:')) {
    return fail(res, 'Base64 documents cannot be saved directly. Please upload the file.', 400);
  }
  const doc = await prisma.employeeDocument.create({
    data: {
      userId: req.user.id,
      name: req.body.name || req.file?.originalname || 'Document',
      category: req.body.category || 'Other',
      size: req.body.size || (req.file ? `${Math.round(req.file.size / 1024)} KB` : null),
      fileUrl: String(candidateUrl).trim(),
      uploadedBy: req.user.name,
    },
  });
  return created(res, doc);
});

export const deleteDocument = asyncHandler(async (req, res) => {
  const doc = await prisma.employeeDocument.findFirst({
    where: { id: req.params.id, userId: req.user.id },
    select: { id: true, fileUrl: true },
  });
  if (!doc) return ok(res, { deleted: true });
  await prisma.employeeDocument.delete({ where: { id: doc.id } });
  if (doc.fileUrl) {
    const remainingRefs = await prisma.employeeDocument.count({ where: { fileUrl: doc.fileUrl } });
    if (remainingRefs === 0) {
      await deleteStoredAsset(doc.fileUrl);
    }
  }
  return ok(res, { deleted: true });
});

// Performance Goals & Skills
const isElevatedRole = (role) => ['ADMIN', 'HR', 'MANAGER', 'SUPER_ADMIN'].includes(String(role || '').toUpperCase());

export const getPerformance = asyncHandler(async (req, res) => {
  const managerView = isElevatedRole(req.user.role) && req.user.organizationId;
  const goalWhere = managerView
    ? { user: { organizationId: req.user.organizationId } }
    : { userId: req.user.id };

  const [rawGoals, skills, reviews] = await Promise.all([
    prisma.performanceGoal.findMany({
      where: goalWhere,
      include: {
        user: {
          select: {
            id: true,
            name: true,
            employeeProfile: { select: { id: true, fullName: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.employeeSkill.findMany({ where: { userId: req.user.id }, orderBy: { createdAt: 'desc' } }),
    prisma.performanceReview.findMany({
      where: { employeeId: req.user.employeeProfile?.id || '' },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  const goals = rawGoals.map(({ user, ...g }) => ({
    ...g,
    employeeId: user?.employeeProfile?.id || g.userId,
    assignedTo: user?.employeeProfile?.fullName || user?.name || '',
  }));

  return ok(res, { goals, skills, reviews });
});

export const createGoal = asyncHandler(async (req, res) => {
  let targetUserId = req.user.id;
  const requestedAssignee = req.body.userId || req.body.employeeId || req.body.assigneeId;

  if (isElevatedRole(req.user.role) && requestedAssignee) {
    const profile = await prisma.employeeProfile.findUnique({
      where: { id: String(requestedAssignee) },
      select: { userId: true },
    });
    targetUserId = profile?.userId || String(requestedAssignee);
  }

  const rawDue = req.body.dueDate || req.body.deadline;
  const goal = await prisma.performanceGoal.create({
    data: {
      userId: targetUserId,
      title: req.body.title,
      category: req.body.category || 'Operations',
      priority: req.body.priority || 'Medium',
      progress: Number(req.body.progress) || 0,
      status: req.body.status || 'On Track',
      dueDate: rawDue ? new Date(rawDue) : null,
    },
  });
  return created(res, goal);
});

export const updateGoal = asyncHandler(async (req, res) => {
  const { title, category, priority, progress, status, dueDate, deadline } = req.body;
  const rawDue = dueDate !== undefined ? dueDate : deadline;
  const goal = await prisma.performanceGoal.update({
    where: { id: req.params.id },
    data: {
      ...(title !== undefined ? { title } : {}),
      ...(category !== undefined ? { category } : {}),
      ...(priority !== undefined ? { priority } : {}),
      ...(progress !== undefined ? { progress: Number(progress) } : {}),
      ...(status !== undefined ? { status } : {}),
      ...(rawDue !== undefined ? { dueDate: rawDue ? new Date(rawDue) : null } : {}),
    },
  });
  return ok(res, goal);
});

export const deleteGoal = asyncHandler(async (req, res) => {
  const where = isElevatedRole(req.user.role) && req.user.organizationId
    ? { id: req.params.id, user: { organizationId: req.user.organizationId } }
    : { id: req.params.id, userId: req.user.id };
  await prisma.performanceGoal.deleteMany({ where });
  return ok(res, { deleted: true });
});

export const upsertSkill = asyncHandler(async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return fail(res, 'Skill name is required', 400);

  const level = Math.max(0, Math.min(100, Number(req.body.level ?? 50)));
  const category = req.body.category || 'General';

  const existing = await prisma.employeeSkill.findFirst({
    where: { userId: req.user.id, name },
  });

  const skill = existing
    ? await prisma.employeeSkill.update({
      where: { id: existing.id },
      data: { level, category },
    })
    : await prisma.employeeSkill.create({
      data: { userId: req.user.id, name, level, category },
    });

  return created(res, skill);
});

export const deleteSkill = asyncHandler(async (req, res) => {
  await prisma.employeeSkill.deleteMany({
    where: { id: req.params.id, userId: req.user.id },
  });
  return ok(res, { deleted: true });
});

export const requestReview = asyncHandler(async (req, res) => {
  const message = String(
    req.body?.message || 'Employee requested a 360-degree performance evaluation and feedback session.'
  ).trim();
  const orgId = req.user.organizationId;
  const managerUserId = req.user.employeeProfile?.manager?.userId || null;

  const recipients = await prisma.user.findMany({
    where: {
      organizationId: orgId,
      isActive: true,
      id: { not: req.user.id },
      OR: [
        { role: { in: ['ADMIN', 'HR'] } },
        ...(managerUserId ? [{ id: managerUserId }] : []),
      ],
    },
    select: { id: true },
  });

  if (recipients.length > 0) {
    await prisma.notification.createMany({
      data: recipients.map((r) => ({
        userId: r.id,
        title: 'Performance Review Requested',
        message: `${req.user.name} requested a performance review: ${message}`,
      })),
    });
  }

  return created(res, { requested: true, message });
});

// Helpdesk Tickets & Resignations & Reimbursements
export const getTickets = asyncHandler(async (req, res) => {
  const tickets = await prisma.helpDeskTicket.findMany({
    where: { userId: req.user.id },
    include: {
      messages: {
        include: {
          sender: { select: { id: true, name: true, email: true, role: true, avatar: true, employeeProfile: { select: { fullName: true } } } },
        },
        orderBy: { createdAt: 'asc' },
      },
    },
    orderBy: { updatedAt: 'desc' },
  });
  return ok(res, tickets);
});

export const createTicket = asyncHandler(async (req, res) => {
  let targetUserId = req.user.id;
  const senderRole = String(req.user.role || '').toUpperCase();
  const rawRecipient = req.body.to || req.body.recipientId || req.body.targetUserId || req.body.userId;

  if (['HR', 'ADMIN', 'MANAGER'].includes(senderRole) && rawRecipient) {
    const recipientStr = String(rawRecipient).trim();
    const orgFilter = req.user.organizationId ? { organizationId: req.user.organizationId } : {};
    const recipientUser = await prisma.user.findFirst({
      where: {
        ...orgFilter,
        OR: [
          { id: recipientStr },
          { employeeProfile: { is: { id: recipientStr } } },
        ],
      },
      select: { id: true },
    });
    if (recipientUser?.id) {
      targetUserId = recipientUser.id;
    }
  }

  const initialText = String(req.body.message || req.body.description || req.body.text || '').trim();
  const initialAttachment = req.body.attachmentBase64 || req.body.attachment || null;
  const senderName = req.user.employeeProfile?.fullName || req.user.name || req.user.email || 'Support';

  const ticket = await prisma.helpDeskTicket.create({
    data: {
      userId: targetUserId,
      subject: req.body.subject,
      category: req.body.category || 'General',
      priority: req.body.priority || 'Medium',
      status: 'OPEN',
      ...(initialText
        ? {
            messages: {
              create: {
                senderId: req.user.id,
                senderName,
                senderRole: req.user.role,
                text: initialText,
                attachment: initialAttachment,
              },
            },
          }
        : {}),
    },
    include: { messages: { orderBy: { createdAt: 'asc' } } },
  });

  if (targetUserId !== req.user.id) {
    await prisma.notification.create({
      data: {
        userId: targetUserId,
        title: 'New Message from HR',
        message: `${senderName} sent you a message: "${ticket.subject}".`,
      },
    }).catch(() => {});
  }

  return created(res, ticket);
});

export const replyTicket = asyncHandler(async (req, res) => {
  const senderName = req.user.employeeProfile?.fullName || req.user.name || req.user.email || 'Employee';
  const uploadedAttachment = req.file ? await uploadFileToCloud(req.file, 'tickets') : null;
  const msg = await prisma.ticketMessage.create({
    data: {
      ticketId: req.params.id,
      senderId: req.user.id,
      senderName,
      senderRole: req.user.role,
      text: req.body?.text || (uploadedAttachment ? 'Sent an attachment' : ''),
      attachment: uploadedAttachment || req.body?.attachment || req.body?.attachmentUrl || null,
    },
  });
  await prisma.helpDeskTicket.update({
    where: { id: req.params.id },
    data: { updatedAt: new Date() },
  }).catch(() => {});
  return created(res, msg);
});

export const submitResignation = asyncHandler(async (req, res) => {
  const item = await prisma.resignation.create({
    data: {
      userId: req.user.id,
      reason: req.body.reason,
      lastWorkingDate: req.body.lastWorkingDate ? new Date(req.body.lastWorkingDate) : null,
    },
  });
  return created(res, item);
});

export const getResignation = asyncHandler(async (req, res) => {
  const item = await prisma.resignation.findFirst({
    where: { userId: req.user.id },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, item);
});

export const withdrawResignation = asyncHandler(async (req, res) => {
  const result = await prisma.resignation.deleteMany({
    where: { id: req.params.id, userId: req.user.id },
  });
  if (result.count === 0) return fail(res, 'Resignation not found', 404);
  return ok(res, { deleted: true });
});

export const getReimbursements = asyncHandler(async (_req, res) => ok(res, []));

export const createReimbursement = asyncHandler(async (_req, res) => {
  return fail(res, 'Reimbursements module is disabled', 410);
});

export const getLeaveBalance = asyncHandler(async (req, res) => {
  const approvedLeaves = await prisma.leaveRequest.findMany({
    where: { userId: req.user.id, status: 'APPROVED' },
  });
  const used = (type) =>
    approvedLeaves
      .filter((l) => String(l.leaveType).toLowerCase().includes(type))
      .reduce((sum, l) => sum + (Number(l.totalDays) || 0), 0);

  return ok(res, {
    sick: Math.max(0, 6 - used('sick')),
    annual: Math.max(0, 12 - used('annual')),
    casual: Math.max(0, 5 - used('casual')),
    unpaid: used('unpaid'),
  });
});

export const acknowledgePolicy = asyncHandler(async (req, res) => {
  const ack = await prisma.policyAcknowledgement.upsert({
    where: {
      policyId_userId: { policyId: req.params.id, userId: req.user.id },
    },
    update: { acknowledgedAt: new Date() },
    create: { policyId: req.params.id, userId: req.user.id },
  });
  return ok(res, ack);
});

export const getEmployeeBenefits = asyncHandler(async (_req, res) => {
  return ok(res, { availablePlans: [], enrolledPlans: [], claims: [] });
});

export const enrollBenefit = asyncHandler(async (_req, res) => {
  return fail(res, 'Benefits module is disabled', 410);
});

export const getEmployeeTasks = asyncHandler(async (req, res) => {
  const tasks = await prisma.task.findMany({
    where: { assigneeId: req.user.employeeProfile?.id || '' },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, tasks);
});

export const updateEmployeeTaskStatus = asyncHandler(async (req, res) => {
  const profileId = req.user.employeeProfile?.id;
  if (!profileId) return fail(res, 'Employee profile not found', 404);
  const existing = await prisma.task.findFirst({
    where: { id: req.params.id, assigneeId: profileId },
  });
  if (!existing) return fail(res, 'Task not found', 404);
  const task = await prisma.task.update({
    where: { id: existing.id },
    data: { status: req.body.status || existing.status },
  });
  return ok(res, task);
});

export const getDocumentsDashboard = asyncHandler(async (req, res) => {
  const docs = await prisma.employeeDocument.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: 'desc' },
  });
  const categoriesCount = new Set(docs.map((d) => d.category)).size || 4;
  return ok(res, {
    totalDocuments: docs.length,
    categoriesCount,
    recentUploads: docs.slice(0, 5),
  });
});

export const getDocumentCategories = asyncHandler(async (_req, res) => {
  return ok(res, ['Identification', 'Contract', 'Certification', 'Education', 'Other']);
});

export const downloadDocument = asyncHandler(async (req, res) => {
  const doc = await prisma.employeeDocument.findUnique({
    where: { id: req.params.id },
    include: { user: { select: { organizationId: true } } },
  });
  if (!doc) return fail(res, 'Document not found', 404);

  const isOwner = doc.userId === req.user.id;
  const isSameOrgAdminOrHr =
    ['ADMIN', 'HR'].includes(String(req.user.role).toUpperCase()) &&
    doc.user?.organizationId === req.user.organizationId;

  if (!isOwner && !isSameOrgAdminOrHr) {
    return fail(res, 'You do not have permission to download this document', 403);
  }

  if (doc.fileUrl && (doc.fileUrl.startsWith('http://') || doc.fileUrl.startsWith('https://'))) {
    return res.redirect(doc.fileUrl);
  }
  if (doc.fileUrl && doc.fileUrl.startsWith('/uploads/')) {
    const resolved = resolveSafeLocalPath(doc.fileUrl);
    if (resolved && fs.existsSync(resolved.filePath)) {
      return res.download(resolved.filePath, doc.name);
    }
  }
  return ok(res, doc);
});

export const requestIncrement = asyncHandler(async (req, res) => {
  const requestedAmount = Number(req.body.requestedAmount ?? req.body.amount ?? 0);
  if (!requestedAmount || requestedAmount <= 0) {
    return fail(res, 'Valid requested amount is required', 400);
  }
  const currentSalary = req.body.currentSalary !== undefined
    ? Number(req.body.currentSalary)
    : Number(req.user.employeeProfile?.baseSalary ?? 0);
  const item = await prisma.incrementRequest.create({
    data: {
      userId: req.user.id,
      currentSalary,
      requestedAmount,
      reason: req.body.reason || null,
      status: 'Pending',
    },
  });
  return created(res, item);
});

export const deleteTicketMessage = asyncHandler(async (req, res) => {
  const { id: ticketId, msgId } = req.params;
  const msg = await prisma.ticketMessage.findUnique({ where: { id: msgId } });
  if (!msg || msg.ticketId !== ticketId) {
    return fail(res, 'Message not found', 404);
  }
  if (msg.senderId && msg.senderId !== req.user.id) {
    return fail(res, 'You can only delete your own messages', 403);
  }
  await prisma.ticketMessage.delete({ where: { id: msgId } });
  return ok(res, { deleted: true });
});

export const aiCopilotChat = asyncHandler(async (req, res) => {
  const message = String(req.body.message || '').trim();
  const q = message.toLowerCase();
  const orgId = req.user.organizationId;
  const role = String(req.user.role || 'EMPLOYEE').toUpperCase();
  const isElevated = ['ADMIN', 'HR', 'MANAGER', 'SUPER_ADMIN'].includes(role);
  const todayStr = formatLocalDate(new Date());

  if (!message) {
    return ok(res, { reply: 'Please enter a question to query your workspace data.' });
  }

  // 1. Location & Department headcount
  if (q.includes('location') || q.includes('department') || q.includes('headcount') || q.includes('staff') || q.includes('employee')) {
    const [locations, departments, users] = await Promise.all([
      prisma.location.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, radiusMeters: true } }),
      prisma.department.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } }),
      prisma.user.findMany({
        where: { organizationId: orgId, isActive: true },
        select: {
          id: true,
          name: true,
          role: true,
          location: { select: { name: true } },
          employeeProfile: { select: { department: { select: { name: true } }, location: { select: { name: true } } } },
        },
      }),
    ]);

    const locCounts = new Map();
    const deptCounts = new Map();
    for (const u of users) {
      const locName = u.employeeProfile?.location?.name || u.location?.name || 'Unassigned';
      const deptName = u.employeeProfile?.department?.name || 'Unassigned';
      locCounts.set(locName, (locCounts.get(locName) || 0) + 1);
      deptCounts.set(deptName, (deptCounts.get(deptName) || 0) + 1);
    }

    const locLines = Array.from(locCounts.entries()).map(([k, v]) => `• ${k}: ${v}`).join('\n');
    const deptLines = Array.from(deptCounts.entries()).map(([k, v]) => `• ${k}: ${v}`).join('\n');

    return ok(res, {
      reply: `Active Users: ${users.length} | Locations: ${locations.length} | Departments: ${departments.length}\n\nBy Location:\n${locLines || '• No records'}\n\nBy Department:\n${deptLines || '• No records'}`,
    });
  }

  // 2. Attendance / Late / Clock-in
  if (q.includes('attendance') || q.includes('late') || q.includes('clock') || q.includes('punch') || q.includes('present')) {
    const where = isElevated ? { user: { organizationId: orgId }, date: todayStr } : { userId: req.user.id };
    const logs = await prisma.attendanceLog.findMany({
      where,
      include: { user: { select: { name: true } }, location: { select: { name: true } } },
      orderBy: { clockIn: 'desc' },
      take: 10,
    });
    const lateList = logs.filter((l) => String(l.status).toLowerCase() === 'late');
    const activeList = logs.filter((l) => !l.clockOut);
    if (isElevated) {
      const names = logs.map((l) => `• ${l.user?.name || 'User'} — ${l.status} (${l.location?.name || 'No Site'})`).join('\n');
      return ok(res, {
        reply: `Today (${todayStr}): ${logs.length} check-ins, ${lateList.length} late, ${activeList.length} currently active.\n\n${names || 'No attendance logs recorded today.'}`,
      });
    }
    const recent = logs.slice(0, 5).map((l) => `• ${l.date}: ${l.status} (${l.geofenceStatus || l.mode})`).join('\n');
    return ok(res, {
      reply: `Your recent attendance (${logs.length} logs):\n${recent || 'No attendance logs found.'}`,
    });
  }

  // 3. Leave / Balance
  if (q.includes('leave') || q.includes('balance')) {
    if (isElevated && q.includes('pending')) {
      const pending = await prisma.leaveRequest.findMany({
        where: { user: { organizationId: orgId }, status: 'PENDING' },
        include: { user: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
      });
      const lines = pending.map((l) => `• ${l.user?.name || 'Employee'}: ${l.leaveType} (${l.totalDays}d)`).join('\n');
      return ok(res, {
        reply: `Pending Leave Requests (${pending.length}):\n${lines || 'No pending leave requests.'}`,
      });
    }
    const leaves = await prisma.leaveRequest.findMany({ where: { userId: req.user.id }, orderBy: { createdAt: 'desc' } });
    const approved = leaves.filter((l) => l.status === 'APPROVED');
    const used = (t) => approved.filter((l) => String(l.leaveType).toLowerCase().includes(t)).reduce((s, l) => s + (Number(l.totalDays) || 0), 0);
    return ok(res, {
      reply: `Your Leave Balance — Annual: ${Math.max(0, 12 - used('annual'))}d, Sick: ${Math.max(0, 6 - used('sick'))}d, Casual: ${Math.max(0, 5 - used('casual'))}d. Total requests: ${leaves.length}.`,
    });
  }

  // 4. Tasks / Goals / Policies
  if (q.includes('task') || q.includes('goal') || q.includes('kpi')) {
    const [tasks, goals] = await Promise.all([
      prisma.task.findMany({ where: isElevated ? { assignee: { user: { organizationId: orgId } } } : { assigneeId: req.user.employeeProfile?.id || '' }, take: 5, orderBy: { createdAt: 'desc' } }),
      prisma.performanceGoal.findMany({ where: isElevated ? { user: { organizationId: orgId } } : { userId: req.user.id }, take: 5, orderBy: { createdAt: 'desc' } }),
    ]);
    return ok(res, {
      reply: `Open Snapshot — Tasks: ${tasks.length}, Goals: ${goals.length}.\n${tasks.map((t) => `• Task: ${t.title} (${t.status})`).join('\n')}${goals.length ? '\n' + goals.map((g) => `• Goal: ${g.title} (${g.progress}%)`).join('\n') : ''}`,
    });
  }

  // 5. General live org summary fallback
  const [userCount, locCount, deptCount, attToday, pendingLeaves] = await Promise.all([
    prisma.user.count({ where: { organizationId: orgId, isActive: true } }),
    prisma.location.count({ where: { organizationId: orgId } }),
    prisma.department.count({ where: { organizationId: orgId } }),
    prisma.attendanceLog.count({ where: { user: { organizationId: orgId }, date: todayStr } }),
    prisma.leaveRequest.count({ where: { user: { organizationId: orgId }, status: 'PENDING' } }),
  ]);
  return ok(res, {
    reply: `Live Workspace Summary (${todayStr}):\n• Active Users: ${userCount}\n• Locations: ${locCount}\n• Departments: ${deptCount}\n• Today's Check-ins: ${attToday}\n• Pending Leaves: ${pendingLeaves}\n\nAsk about locations, departments, attendance, leaves, or tasks/goals for details.`,
  });
});

function detectDocumentCategory(text) {
  const s = String(text || '').toLowerCase();
  if (/(passport|aadhaar|aadhar|pan\b|national.?id|driver|license|identity|voter|ssn)/.test(s)) {
    return 'Identity Documents';
  }
  if (/(tax|form.?16|itr|w-?2|1099|bir|tin\b|tds|gst)/.test(s)) {
    return 'Tax Documents';
  }
  if (/(contract|agreement|nda|memorandum|mou|terms)/.test(s)) {
    return 'Contracts';
  }
  if (/(certificate|certification|diploma|award|completion)/.test(s)) {
    return 'Certificates';
  }
  if (/(degree|university|college|school|transcript|marksheet|education|bachelor|master)/.test(s)) {
    return 'Education';
  }
  if (/(offer|appointment|relieving|experience|payslip|salary|employment|joining)/.test(s)) {
    return 'Employment';
  }
  return 'Other';
}

export const analyzeDocument = asyncHandler(async (req, res) => {
  if (!req.file) {
    return fail(res, 'Please select a document file to analyze.', 400);
  }

  const filePath = req.file.path;
  try {
    const originalName = req.file.originalname || 'document';
    const ext = path.extname(originalName).toLowerCase();
    const sizeKb = req.file.size / 1024;
    const fileSize = sizeKb >= 1024 ? `${(sizeKb / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(sizeKb))} KB`;

    let textSample = '';
    const extraFields = {};

    if (ext === '.txt' || req.file.mimetype?.startsWith('text/')) {
      const raw = await fs.promises.readFile(filePath, 'utf8');
      textSample = raw.slice(0, 8000);
      const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
      const words = raw.trim() ? raw.trim().split(/\s+/).length : 0;
      extraFields.line_count = lines.length;
      extraFields.word_count = words;
      const emailMatch = textSample.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
      if (emailMatch) extraFields.detected_email = emailMatch[0];
      const dateMatch = textSample.match(/\b(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b/);
      if (dateMatch) extraFields.detected_date = dateMatch[0];
    } else if (ext === '.pdf') {
      const buf = await fs.promises.readFile(filePath);
      const rawLatin = buf.toString('latin1', 0, Math.min(buf.length, 200000));
      const pageMatches = rawLatin.match(/\/Type\s*\/Page[^s]/g);
      if (pageMatches?.length) extraFields.estimated_pages = pageMatches.length;
      textSample = rawLatin.replace(/[^\x20-\x7E\n]/g, ' ').replace(/\s+/g, ' ').slice(0, 4000);
    }

    const documentType = detectDocumentCategory(`${originalName} ${textSample}`);
    const extractedData = {
      file_name: originalName,
      file_format: ext.replace('.', '').toUpperCase() || 'FILE',
      file_size: fileSize,
      mime_type: req.file.mimetype || 'application/octet-stream',
      ...extraFields,
    };

    const summary = textSample && ext === '.txt'
      ? `Analyzed "${originalName}" (${fileSize}, ${extraFields.word_count || 0} words). Classified under "${documentType}".`
      : `Analyzed "${originalName}" (${extractedData.file_format}, ${fileSize}). Classified under "${documentType}" and ready to save to your vault.`;

    return ok(res, {
      document: {
        documentType,
        language: 'English',
      },
      extractedData,
      summary,
    });
  } finally {
    if (filePath) {
      await fs.promises.unlink(filePath).catch(() => {});
    }
  }
});
