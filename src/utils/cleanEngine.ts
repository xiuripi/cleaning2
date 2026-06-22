/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AISPoint, VoyageSegment } from '../types';
import { toMercator } from '../dataGenerator';

// Replicates calculate_projection_distances in the Python code
export function calculateProjectionDistances(
  points: AISPoint[]
): { projections: number[]; lineLength: number } {
  if (points.length < 2) {
    return { projections: points.map(() => 0), lineLength: 0 };
  }

  // Get start and end points in Mercator coordinates
  const startPt = points[0];
  const endPt = points[points.length - 1];

  const sx = startPt.x_mercator || 0;
  const sy = startPt.y_mercator || 0;
  const ex = endPt.x_mercator || 0;
  const ey = endPt.y_mercator || 0;

  // Line vector from start to end
  const lvx = ex - sx;
  const lvy = ey - sy;
  const lineLength = Math.sqrt(lvx * lvx + lvy * lvy);

  const projections: number[] = new Array(points.length).fill(0);

  if (lineLength < 1e-10) {
    return { projections, lineLength: 0 };
  }

  // Unit vector
  const ux = lvx / lineLength;
  const uy = lvy / lineLength;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const px = (p.x_mercator || 0) - sx;
    const py = (p.y_mercator || 0) - sy;

    // Dot product projection
    const projDist = px * ux + py * uy;
    projections[i] = projDist;
  }

  return { projections, lineLength };
}

export interface CleaningParameters {
  minWanderingDurationMinutes: number; // default: 30
  minWanderingPoints: number; // default: 3
  backtrackRatio: number; // default: 0.98
  sogThresholdKnots: number; // default: 1.0
  sogRatioThreshold: number; // default: 0.5
}

export interface MergedSegment {
  startIndex: number;
  endIndex: number;
  startTime: Date;
  endTime: Date;
  durationSeconds: number;
  pointCount: number;
}

// Replicates detect_wandering_by_backtracking and remove_wandering_periods_and_shift_time
export function cleanAISRoute(
  points: AISPoint[],
  params: CleaningParameters
): {
  originalWithWanderingMarked: AISPoint[];
  cleanedPoints: AISPoint[];
  removedPeriods: MergedSegment[];
} {
  // 1. Ensure sorted by postime
  const sortedPoints = [...points].sort(
    (a, b) => a.postime.getTime() - b.postime.getTime()
  ).map((p, idx) => {
    const merc = toMercator(p.lon, p.lat);
    return {
      ...p,
      x_mercator: merc.x,
      y_mercator: merc.y,
      originalIndex: idx,
      isWandering: false // reset
    };
  });

  if (sortedPoints.length < params.minWanderingPoints) {
    return {
      originalWithWanderingMarked: sortedPoints,
      cleanedPoints: sortedPoints,
      removedPeriods: []
    };
  }

  // 2. Calculate projection distances
  const { projections } = calculateProjectionDistances(sortedPoints);

  // 3. Keep running max of projections
  const maxProjections = new Array(projections.length).fill(0);
  maxProjections[0] = projections[0];
  for (let i = 1; i < projections.length; i++) {
    maxProjections[i] = Math.max(maxProjections[i - 1], projections[i]);
  }

  // 4. Highlight backtracking and low-speed points
  const isBacktrack = sortedPoints.map((p, i) => {
    return projections[i] < maxProjections[i] * params.backtrackRatio;
  });

  const isLowSpeed = sortedPoints.map(p => p.sog < params.sogThresholdKnots);

  const isWandering = sortedPoints.map((_, i) => isBacktrack[i] && isLowSpeed[i]);

  // 5. Gather wandering segments
  let segments: MergedSegment[] = [];
  let inWandering = false;
  let startIdx = 0;

  const validateAndAddSegment = (s: number, e: number) => {
    const pointCount = e - s + 1;
    const startTime = sortedPoints[s].postime;
    const endTime = sortedPoints[e].postime;
    const durationSeconds = (endTime.getTime() - startTime.getTime()) / 1000;
    const durationMinutes = durationSeconds / 60;

    // Check low-speed ratio inside segment
    let lowSpeedPoints = 0;
    for (let j = s; j <= e; j++) {
      if (sortedPoints[j].sog <= params.sogThresholdKnots) {
        lowSpeedPoints++;
      }
    }
    const lowSpeedRatio = lowSpeedPoints / pointCount;

    if (
      durationMinutes >= params.minWanderingDurationMinutes &&
      pointCount >= params.minWanderingPoints &&
      lowSpeedRatio >= params.sogRatioThreshold
    ) {
      segments.push({
        startIndex: s,
        endIndex: e,
        startTime,
        endTime,
        durationSeconds,
        pointCount
      });
    }
  };

  for (let i = 0; i < sortedPoints.length; i++) {
    if (isWandering[i] && !inWandering) {
      startIdx = i;
      inWandering = true;
    } else if (!isWandering[i] && inWandering) {
      validateAndAddSegment(startIdx, i - 1);
      inWandering = false;
    }
  }

  if (inWandering) {
    validateAndAddSegment(startIdx, sortedPoints.length - 1);
  }

  // 6. Merge adjacent wandering sections if gap is smaller than or equal to 4 points
  if (segments.length > 1) {
    const merged: MergedSegment[] = [];
    let current = segments[0];

    for (let i = 1; i < segments.length; i++) {
      const next = segments[i];
      const gapPoints = next.startIndex - current.endIndex - 1;

      if (gapPoints <= 4) {
        // Merge them
        current.endIndex = next.endIndex;
        current.endTime = next.endTime;
        current.durationSeconds = (next.endTime.getTime() - current.startTime.getTime()) / 1000;
        current.pointCount = current.endIndex - current.startIndex + 1;
      } else {
        merged.push(current);
        current = next;
      }
    }
    merged.push(current);
    segments = merged;
  }

  // 7. Mark original points as wandering
  const originalWithWanderingMarked = sortedPoints.map((p, i) => {
    const isIndeedWandering = segments.some(
      seg => i >= seg.startIndex && i <= seg.endIndex
    );
    return {
      ...p,
      isWandering: isIndeedWandering
    };
  });

  // 8. Reconstruct cleaned list and shift time forwards
  const cleanedPoints: AISPoint[] = [];
  const keepMask = new Array(sortedPoints.length).fill(true);

  segments.forEach(seg => {
    for (let i = seg.startIndex; i <= seg.endIndex; i++) {
      keepMask[i] = false;
    }
  });

  for (let i = 0; i < sortedPoints.length; i++) {
    if (keepMask[i]) {
      // Calculate accumulated temporal shift from all segments fully preceding this index
      let shiftMs = 0;
      segments.forEach(seg => {
        if (seg.endIndex < i) {
          shiftMs += seg.durationSeconds * 1000;
        }
      });

      const originalPt = sortedPoints[i];
      const shiftedTime = new Date(originalPt.postime.getTime() - shiftMs);

      cleanedPoints.push({
        ...originalPt,
        postime: shiftedTime,
        isWandering: false,
        originalIndex: i
      });
    }
  }

  return {
    originalWithWanderingMarked,
    cleanedPoints,
    removedPeriods: segments
  };
}

export interface ProjectionDetail {
  index: number;
  postime: Date;
  lon: number;
  lat: number;
  sog: number;
  x_mercator: number;
  y_mercator: number;
  projection: number;
  maxProjection: number;
  isBacktrack: boolean;
  isLowSpeed: boolean;
  isWandering: boolean;
}

export interface ProjectionAnalysisResult {
  points: ProjectionDetail[];
  startPoint: { x: number; y: number; lon: number; lat: number };
  endPoint: { x: number; y: number; lon: number; lat: number };
  lineLength: number;
  wanderingSegments: MergedSegment[];
}

export function getProjectionDetails(
  points: AISPoint[],
  params: CleaningParameters
): ProjectionAnalysisResult | null {
  if (points.length === 0) return null;

  const sortedPoints = [...points].sort(
    (a, b) => a.postime.getTime() - b.postime.getTime()
  ).map((p) => {
    const merc = toMercator(p.lon, p.lat);
    return {
      ...p,
      x_mercator: merc.x,
      y_mercator: merc.y
    };
  });

  const { projections, lineLength } = calculateProjectionDistances(sortedPoints);

  const maxProjections = new Array(projections.length).fill(0);
  if (projections.length > 0) {
    maxProjections[0] = projections[0];
    for (let i = 1; i < projections.length; i++) {
      maxProjections[i] = Math.max(maxProjections[i - 1], projections[i]);
    }
  }

  const isBacktrack = sortedPoints.map((p, i) => {
    return projections[i] < maxProjections[i] * params.backtrackRatio;
  });

  const isLowSpeed = sortedPoints.map(p => p.sog < params.sogThresholdKnots);

  const cleanResult = cleanAISRoute(sortedPoints, params);
  const finalWanderingSegments = cleanResult.removedPeriods;

  const resultPoints: ProjectionDetail[] = sortedPoints.map((p, i) => {
    const isIndeedWandering = finalWanderingSegments.some(
      seg => i >= seg.startIndex && i <= seg.endIndex
    );

    return {
      index: i,
      postime: p.postime,
      lon: p.lon,
      lat: p.lat,
      sog: p.sog,
      x_mercator: p.x_mercator || 0,
      y_mercator: p.y_mercator || 0,
      projection: projections[i],
      maxProjection: maxProjections[i],
      isBacktrack: isBacktrack[i],
      isLowSpeed: isLowSpeed[i],
      isWandering: isIndeedWandering
    };
  });

  const startPt = sortedPoints[0];
  const endPt = sortedPoints[sortedPoints.length - 1];

  return {
    points: resultPoints,
    startPoint: { x: startPt.x_mercator || 0, y: startPt.y_mercator || 0, lon: startPt.lon, lat: startPt.lat },
    endPoint: { x: endPt.x_mercator || 0, y: endPt.y_mercator || 0, lon: endPt.lon, lat: endPt.lat },
    lineLength,
    wanderingSegments: finalWanderingSegments
  };
}

