const EARTH_RADIUS_METERS = 6371000;

const toRadians = (deg) => (deg * Math.PI) / 180;

/**
 * Calculates Haversine distance in meters between two GPS coordinates.
 */
export const calculateDistanceMeters = (lat1, lon1, lat2, lon2) => {
  if ([lat1, lon1, lat2, lon2].some((v) => typeof v !== 'number' || Number.isNaN(v))) {
    return null;
  }

  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2;

  return Math.round(EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
};

export const evaluateGeofence = (userLat, userLon, location) => {
  if (
    userLat == null ||
    userLon == null ||
    userLat === '' ||
    userLon === '' ||
    !location ||
    location.latitude == null ||
    location.longitude == null
  ) {
    return { geofenceStatus: 'Unverified', geofenceDistanceMeters: null };
  }

  const distance = calculateDistanceMeters(
    Number(userLat),
    Number(userLon),
    Number(location.latitude),
    Number(location.longitude)
  );

  if (distance === null) {
    return { geofenceStatus: 'Unverified', geofenceDistanceMeters: null };
  }

  const radius = location.geofenceRadiusMeters || 250;
  return {
    geofenceStatus: distance <= radius ? 'Inside Geofence' : 'Outside Geofence',
    geofenceDistanceMeters: distance,
  };
};
