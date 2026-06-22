/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface AISPoint {
  mmsi: string | number;
  postime: Date;
  lon: number;
  lat: number;
  sog: number; // Speed Over Ground in knots
  cog?: number; // Course Over Ground
  heading?: number;
  x_mercator?: number;
  y_mercator?: number;
  originalIndex?: number;
  // Metadata assigned during processing/comparison
  isWandering?: boolean;
}

export interface VoyageSegment {
  voyage_id: string; // leg_uuid
  mmsi: string | number;
  start_time: Date;
  end_time: Date;
}

export interface TrajectoryAnnotation {
  id: string;
  mmsi: string | number;
  voyage_idToLink: string;
  lat: number;
  lon: number;
  comment: string;
  category: 'sensor_error' | 'valid_anchorage' | 'turning_point' | 'custom';
  createdAt: Date;
}

export interface CleaningMetrics {
  mmsi: string | number;
  voyageId: string;
  originalPointsCount: number;
  cleanedPointsCount: number;
  deletedPointsCount: number;
  originalDurationSeconds: number;
  cleanedDurationSeconds: number;
  durationReductionPercent: number; // Proportion of duration reduced
  originalAvgSpeedKnots: number;
  cleanedAvgSpeedKnots: number;
  speedIncreasePercent: number;
  maxTurningAngleDeg?: number;
  turningPointIndex?: number;
  wanderingStartTime?: Date;
  wanderingEndTime?: Date;
}
