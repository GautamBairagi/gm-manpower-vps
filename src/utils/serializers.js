export const serializeUser = (u) => {
  if (!u) return u;
  const { passwordHash: _ignored, location: locObj, ...rest } = u;
  const locationName = typeof locObj === 'string' ? locObj : locObj?.name || '';
  const profile = u.employeeProfile
    ? {
        ...u.employeeProfile,
        location:
          typeof u.employeeProfile.location === 'string'
            ? u.employeeProfile.location
            : u.employeeProfile.location?.name || locationName,
        locationDetails:
          typeof u.employeeProfile.location === 'object' ? u.employeeProfile.location : locObj || null,
      }
    : u.employeeProfile;

  const savedPermissions =
    u.customFields && typeof u.customFields === 'object' && u.customFields.permissions && typeof u.customFields.permissions === 'object'
      ? u.customFields.permissions
      : undefined;

  return {
    ...rest,
    location: locationName,
    locationDetails: typeof locObj === 'object' ? locObj : null,
    ...(savedPermissions !== undefined ? { permissions: savedPermissions } : {}),
    ...(profile !== undefined ? { employeeProfile: profile } : {}),
  };
};

export const serializeAttendance = (log) => {
  if (!log) return log;
  const locObj = log.location;
  return {
    ...log,
    location: typeof locObj === 'string' ? locObj : locObj?.name || '',
    locationDetails: typeof locObj === 'object' ? locObj : null,
    user: log.user ? serializeUser(log.user) : log.user,
  };
};

export const serializeEmployeeProfile = (emp) => {
  if (!emp) return emp;
  const locObj = emp.location;
  return {
    ...emp,
    location: typeof locObj === 'string' ? locObj : locObj?.name || '',
    locationDetails: typeof locObj === 'object' ? locObj : null,
    user: emp.user ? serializeUser(emp.user) : emp.user,
  };
};
