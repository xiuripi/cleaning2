/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AISPoint, VoyageSegment, CleaningMetrics } from './types';

// Mercator projection helpers matching the Python logic
export function toMercator(lon: number, lat: number) {
  const R = 6378137;
  const x = R * (lon * Math.PI / 180);
  const latRad = lat * Math.PI / 180;
  const y = R * Math.log(Math.tan(Math.PI / 4 + latRad / 2));
  return { x, y };
}

export function generateVesselMockData() {
  const berthCalls: VoyageSegment[] = [
    {
      voyage_id: "LEG-COSCO-202601",
      voyage_name: "Shanghai-Ningbo Anchorage Case",
      mmsi: 413241000, // COSCO SHIPPING SHANGHAI
      start_time: new Date("2026-06-12T08:00:00Z"),
      end_time: new Date("2026-06-13T12:00:00Z")
    },
    {
      voyage_id: "LEG-COSCO-202602",
      voyage_name: "Ningbo-Xiamen Direct Leg",
      mmsi: 413241000,
      start_time: new Date("2026-06-14T02:00:00Z"),
      end_time: new Date("2026-06-15T18:00:00Z")
    },
    {
      voyage_id: "LEG-MAERSK-202601",
      voyage_name: "East China Sea Holding Pattern",
      mmsi: 413999123, // MAERSK PEKIND
      start_time: new Date("2026-06-13T04:00:00Z"),
      end_time: new Date("2026-06-14T10:00:00Z")
    }
  ];

  const originalPoints: AISPoint[] = [];
  const cleanedPoints: AISPoint[] = [];

  // ---------------------------------------------------------------------------
  // Build LEG-COSCO-202601: Shanghai to Ningbo with an Anchorage wandering zone
  // ---------------------------------------------------------------------------
  const leg1 = berthCalls[0];
  const startLat = 31.2304; // Shanghai Port
  const startLon = 121.4737;
  const endLat = 29.8683;   // Ningbo Port
  const endLon = 121.5440;

  // Let's generate 100 points
  const pointsCount = 120;
  const wanderingStartIdx = 35;
  const wanderingEndIdx = 65; // A 30-point wandering phase

  let accumulatedShift = 0;
  let currentTime = new Date(leg1.start_time);

  for (let i = 0; i < pointsCount; i++) {
    const t = i / (pointsCount - 1);
    let lat = startLat + t * (endLat - startLat);
    let lon = startLon + t * (endLon - startLon);
    let sog = 14.5 + Math.sin(i * 0.5) * 1.5; // Cruising speed
    let isWandering = false;

    // Introduce a sharp turn in the middle of sailing (e.g. Point 80)
    if (i >= 75 && i <= 85) {
      // Divert coordinate to simulate a bay turn around a cape
      const turnT = (i - 75) / 10;
      const deviation = Math.sin(turnT * Math.PI) * 0.15;
      lat += deviation;
      lon += deviation * 0.8;
      sog = 11.2; // Speed drop during turning
    }

    // Wandering zone (Anchor draft / wait)
    if (i >= wanderingStartIdx && i <= wanderingEndIdx) {
      isWandering = true;
      sog = 0.4 + Math.random() * 0.5; // low speed under 1.0 knots
      // Create backtracking/circular motion around the anchorage area (lat=30.4, lon=121.5)
      const centerX = startLat + 0.4 * (endLat - startLat);
      const centerY = startLon + 0.4 * (endLon - startLon);
      const angle = (i - wanderingStartIdx) * 0.6;
      lat = centerX + Math.cos(angle) * 0.025; // backtrack loop
      lon = centerY + Math.sin(angle) * 0.025;
    }

    const { x: x_mercator, y: y_mercator } = toMercator(lon, lat);

    currentTime = new Date(currentTime.getTime() + 15 * 60 * 1000); // 15-minute interval matches real AIS

    const originalPt: AISPoint = {
      mmsi: leg1.mmsi,
      postime: new Date(currentTime),
      lon,
      lat,
      sog,
      cog: Math.floor(Math.random() * 360),
      heading: Math.floor(Math.random() * 360),
      x_mercator,
      y_mercator,
      isWandering,
      originalIndex: i
    };
    originalPoints.push(originalPt);

    // Cleaned output logic:
    // If it's a wandering point, we drop it.
    // If it is post-wandering, we shift the timestamp forward by the duration of the dropped section.
    if (isWandering) {
      accumulatedShift += 15 * 60 * 1000; // Shift by 15 mins for each dropped point
    } else {
      const shiftedTime = new Date(currentTime.getTime() - accumulatedShift);
      const cleanedPt: AISPoint = {
        mmsi: leg1.mmsi,
        postime: shiftedTime,
        lon,
        lat,
        sog,
        cog: originalPt.cog,
        heading: originalPt.heading,
        x_mercator,
        y_mercator,
        isWandering: false,
        originalIndex: i
      };
      cleanedPoints.push(cleanedPt);
    }
  }


  // ---------------------------------------------------------------------------
  // Build LEG-COSCO-202602: Ningbo to Xiamen (No wandering, just normal tracks)
  // ---------------------------------------------------------------------------
  const leg2 = berthCalls[1];
  const startLat2 = 29.8683;
  const startLon2 = 121.5440;
  const endLat2 = 24.4798;
  const endLon2 = 118.0894;
  const count2 = 80;

  let current2Time = new Date(leg2.start_time);
  for (let i = 0; i < count2; i++) {
    const t = i / (count2 - 1);
    const lat = startLat2 + t * (endLat2 - startLat2);
    const lon = startLon2 + t * (endLon2 - startLon2);
    const sog = 15.2 + Math.cos(i * 0.2) * 1.0;

    const { x: x_mercator, y: y_mercator } = toMercator(lon, lat);
    current2Time = new Date(current2Time.getTime() + 20 * 60 * 1000);

    const pt: AISPoint = {
      mmsi: leg2.mmsi,
      postime: new Date(current2Time),
      lon,
      lat,
      sog,
      cog: Math.floor(Math.random() * 360),
      heading: Math.floor(Math.random() * 360),
      x_mercator,
      y_mercator,
      isWandering: false,
      originalIndex: i
    };

    originalPoints.push(pt);
    cleanedPoints.push({ ...pt });
  }


  // ---------------------------------------------------------------------------
  // Build LEG-MAERSK-202601: East Sea shipping route with an intermediate wait
  // ---------------------------------------------------------------------------
  const leg3 = berthCalls[2];
  const startLat3 = 30.6000;
  const startLon3 = 122.1000;
  const endLat3 = 31.8000;
  const endLon3 = 122.9000;
  const count3 = 90;
  const wanderingStartIdx3 = 20;
  const wanderingEndIdx3 = 50;

  let current3Time = new Date(leg3.start_time);
  let accumulatedShift3 = 0;

  for (let i = 0; i < count3; i++) {
    const t = i / (count3 - 1);
    let lat = startLat3 + t * (endLat3 - startLat3);
    let lon = startLon3 + t * (endLon3 - startLon3);
    let sog = 16.8;
    let isWandering = false;

    // Introduce sharp cape turns
    if (i >= 60 && i <= 75) {
      const turnT = (i - 60) / 15;
      const deviation = Math.sin(turnT * Math.PI) * 0.12;
      lat -= deviation;
      lon += deviation * 1.2;
    }

    if (i >= wanderingStartIdx3 && i <= wanderingEndIdx3) {
      isWandering = true;
      sog = 0.2 + Math.random() * 0.4;
      const centerX = startLat3 + 0.3 * (endLat3 - startLat3);
      const centerY = startLon3 + 0.3 * (endLon3 - startLon3);
      const angle = (i - wanderingStartIdx3) * 0.4;
      lat = centerX + Math.cos(angle) * 0.012;
      lon = centerY + Math.sin(angle) * 0.012;
    }

    const { x: x_mercator, y: y_mercator } = toMercator(lon, lat);
    current3Time = new Date(current3Time.getTime() + 15 * 60 * 1000);

    const originalPt: AISPoint = {
      mmsi: leg3.mmsi,
      postime: new Date(current3Time),
      lon,
      lat,
      sog,
      cog: Math.floor(Math.random() * 360),
      heading: Math.floor(Math.random() * 360),
      x_mercator,
      y_mercator,
      isWandering,
      originalIndex: i
    };
    originalPoints.push(originalPt);

    if (isWandering) {
      accumulatedShift3 += 15 * 60 * 1000;
    } else {
      const shiftedTime = new Date(current3Time.getTime() - accumulatedShift3);
      cleanedPoints.push({
        mmsi: leg3.mmsi,
        postime: shiftedTime,
        lon,
        lat,
        sog,
        cog: originalPt.cog,
        heading: originalPt.heading,
        x_mercator,
        y_mercator,
        isWandering: false,
        originalIndex: i
      });
    }
  }

  return {
    berthCalls,
    originalPoints,
    cleanedPoints
  };
}

// Client-side turning angle calculation (similar to refine_region in python code)
export function findMaxTurningPointClient(points: AISPoint[]): { index: number; angleChange: number } | null {
  if (points.length < 5) return null;

  let maxAngle = 0;
  let maxIdx = -1;

  for (let i = 2; i < points.length - 2; i++) {
    const prev = points[i - 2];
    const curr = points[i];
    const next = points[i + 2];

    const dx1 = curr.lon - prev.lon;
    const dy1 = curr.lat - prev.lat;
    const dx2 = next.lon - curr.lon;
    const dy2 = next.lat - curr.lat;

    const angle1 = Math.atan2(dy1, dx1);
    const angle2 = Math.atan2(dy2, dx2);

    let diff = Math.abs(angle2 - angle1) * 180 / Math.PI;
    if (diff > 180) diff = 360 - diff;

    if (diff > maxAngle) {
      maxAngle = diff;
      maxIdx = i;
    }
  }

  return maxIdx !== -1 && maxAngle > 30 ? { index: maxIdx, angleChange: maxAngle } : null;
}

// Generate summary metrics on demand for selected lists of points
export function calculateMetrics(
  original: AISPoint[],
  cleaned: AISPoint[]
): CleaningMetrics {
  const originalPointsCount = original.length;
  const cleanedPointsCount = cleaned.length;
  const deletedPointsCount = originalPointsCount - cleanedPointsCount;

  let originalDurationSeconds = 0;
  if (original.length > 1) {
    originalDurationSeconds = (original[original.length - 1].postime.getTime() - original[0].postime.getTime()) / 1000;
  }

  let cleanedDurationSeconds = 0;
  if (cleaned.length > 1) {
    cleanedDurationSeconds = (cleaned[cleaned.length - 1].postime.getTime() - cleaned[0].postime.getTime()) / 1000;
  }

  const timeSavedSeconds = Math.max(0, originalDurationSeconds - cleanedDurationSeconds);
  const durationReductionPercent = originalDurationSeconds > 0
    ? (timeSavedSeconds / originalDurationSeconds) * 100
    : 0;

  // Calculte speeds
  const originalAvgSpeedKnots = original.length > 0
    ? original.reduce((acc, p) => acc + p.sog, 0) / original.length
    : 0;

  const cleanedAvgSpeedKnots = cleaned.length > 0
    ? cleaned.reduce((acc, p) => acc + p.sog, 0) / cleaned.length
    : 0;

  const speedIncreasePercent = originalAvgSpeedKnots > 0
    ? ((cleanedAvgSpeedKnots - originalAvgSpeedKnots) / originalAvgSpeedKnots) * 100
    : 0;

  // Find turning point
  const turning = findMaxTurningPointClient(cleaned);

  // Compute start & end time of the wandering events
  const wanderingPoints = original.filter(p => p.isWandering);
  let wanderingStartTime: Date | undefined = undefined;
  let wanderingEndTime: Date | undefined = undefined;
  if (wanderingPoints.length > 0) {
    const times = wanderingPoints.map(p => p.postime.getTime());
    wanderingStartTime = new Date(Math.min(...times));
    wanderingEndTime = new Date(Math.max(...times));
  }

  return {
    mmsi: original[0]?.mmsi || 'unknown',
    voyageId: 'custom',
    originalPointsCount,
    cleanedPointsCount,
    deletedPointsCount,
    originalDurationSeconds,
    cleanedDurationSeconds,
    durationReductionPercent,
    originalAvgSpeedKnots,
    cleanedAvgSpeedKnots,
    speedIncreasePercent,
    maxTurningAngleDeg: turning ? turning.angleChange : undefined,
    turningPointIndex: turning ? turning.index : undefined,
    wanderingStartTime,
    wanderingEndTime
  };
}
