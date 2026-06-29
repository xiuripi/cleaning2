/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import L, {
  LatLngBoundsExpression,
  LatLngExpression,
  Map as LeafletMap,
  PointExpression,
} from 'leaflet';
import {
  CircleMarker,
  MapContainer,
  Pane,
  Polyline,
  ScaleControl,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import { AISPoint } from '../types';
import { Compass, Layers, Maximize2, ZoomIn, ZoomOut, Edit3 } from 'lucide-react';
import { ProjectionAnalysisResult } from '../utils/cleanEngine';

interface TrajectoryMapProps {
  originalPoints: AISPoint[];
  cleanedPoints: AISPoint[];
  viewMode: 'side-by-side' | 'overlay';
  selectedPointsIdxs: number[];
  onPointHover: (point: AISPoint | null) => void;
  onPointClick: (lat: number, lon: number) => void;
  highlightedIndices?: number[];
  turningPointIndex?: number;
  projectionAnalysisActive?: boolean;
  projectionAnalysisData?: ProjectionAnalysisResult | null;
}

type SharedViewState = {
  center: [number, number];
  zoom: number;
};

type MapPanelType = 'original' | 'cleaned' | 'overlay';

type HoverDescriptor = {
  point: AISPoint;
  type: 'original' | 'cleaned' | 'removed';
  x: number;
  y: number;
} | null;

const PORT_FOCUS_BOUNDS: LatLngBoundsExpression = [
  [23.5, 117.0],
  [33.8, 124.8],
];

const DEFAULT_CENTER: [number, number] = [29.8, 121.9];
const DEFAULT_ZOOM = 7;
const MIN_ZOOM = 5;
const MAX_MAGNIFICATION_PERCENT = 20000;
const MAX_ZOOM = DEFAULT_ZOOM + Math.log2(MAX_MAGNIFICATION_PERCENT / 100);
const MAX_RENDER_PATH_POINTS = 4500;
const MAX_HOVER_POINTS = 1200;
const MAX_WANDERING_MARKERS = 450;
const MAX_VIEW_LAT_SPAN = 6.5;
const MAX_VIEW_LON_SPAN = 5.8;
const TILE_URL = 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION = '&copy; OpenStreetMap contributors &copy; CARTO';

function samplePoints(points: AISPoint[], maxPoints: number) {
  if (points.length <= maxPoints) {
    return points;
  }

  const sampled: AISPoint[] = [];
  const lastIndex = points.length - 1;
  const step = lastIndex / (maxPoints - 1);

  for (let i = 0; i < maxPoints; i++) {
    const index = Math.min(lastIndex, Math.round(i * step));
    sampled.push(points[index]);
  }

  return sampled;
}

function toLatLngPairs(points: AISPoint[], maxPoints = MAX_RENDER_PATH_POINTS): [number, number][] {
  return samplePoints(points, maxPoints).map((point) => [point.lat, point.lon]);
}

function buildBounds(points: AISPoint[], projectionAnalysisData?: ProjectionAnalysisResult | null) {
  const bounds = L.latLngBounds([]);

  points.forEach((point) => {
    bounds.extend([point.lat, point.lon]);
  });

  projectionAnalysisData?.points.forEach((point) => {
    bounds.extend([point.lat, point.lon]);
  });

  if (!bounds.isValid()) {
    return PORT_FOCUS_BOUNDS;
  }

  const paddedBounds = bounds.pad(0.16);
  const latSpan = paddedBounds.getNorth() - paddedBounds.getSouth();
  const lonSpan = paddedBounds.getEast() - paddedBounds.getWest();

  if (latSpan <= MAX_VIEW_LAT_SPAN && lonSpan <= MAX_VIEW_LON_SPAN) {
    return paddedBounds;
  }

  const focusBounds = L.latLngBounds(PORT_FOCUS_BOUNDS);
  const center = paddedBounds.getCenter();
  const halfLatSpan = MAX_VIEW_LAT_SPAN / 2;
  const halfLonSpan = MAX_VIEW_LON_SPAN / 2;
  const clampedLat = Math.min(
    Math.max(center.lat, focusBounds.getSouth() + halfLatSpan),
    focusBounds.getNorth() - halfLatSpan,
  );
  const clampedLon = Math.min(
    Math.max(center.lng, focusBounds.getWest() + halfLonSpan),
    focusBounds.getEast() - halfLonSpan,
  );

  return L.latLngBounds(
    [clampedLat - halfLatSpan, clampedLon - halfLonSpan],
    [clampedLat + halfLatSpan, clampedLon + halfLonSpan],
  ).pad(0.08);
}

function getProjectionSegmentLatLngs(
  projectionAnalysisData: ProjectionAnalysisResult | null | undefined,
  startIndex: number,
  endIndex: number,
) {
  if (!projectionAnalysisData) {
    return [];
  }

  const latLngs: [number, number][] = [];
  for (let i = startIndex; i <= endIndex; i++) {
    const point = projectionAnalysisData.points[i];
    if (point) {
      latLngs.push([point.lat, point.lon]);
    }
  }
  return latLngs;
}

function findNearestPoint(
  map: LeafletMap,
  containerPoint: L.Point,
  points: AISPoint[],
) {
  const hoverCandidates = samplePoints(points, MAX_HOVER_POINTS);
  let nearestPoint: AISPoint | null = null;
  let nearestDistancePx = 14;

  for (const point of hoverCandidates) {
    const pointPx = map.latLngToContainerPoint([point.lat, point.lon]);
    const distancePx = containerPoint.distanceTo(pointPx);

    if (distancePx < nearestDistancePx) {
      nearestDistancePx = distancePx;
      nearestPoint = point;
    }
  }

  return nearestPoint;
}

function SyncController({
  fitNonce,
  fitBounds,
  sharedView,
  onViewChange,
  hoverPoints,
  hoverType,
  onPointHover,
  onTooltipChange,
  onPointClick,
}: {
  fitNonce: number;
  fitBounds: LatLngBoundsExpression;
  sharedView: SharedViewState;
  onViewChange: (view: SharedViewState) => void;
  hoverPoints: AISPoint[];
  hoverType: 'original' | 'cleaned' | 'removed';
  onPointHover: (point: AISPoint | null) => void;
  onTooltipChange: (tooltip: HoverDescriptor) => void;
  onPointClick: (lat: number, lon: number) => void;
}) {
  const map = useMap();
  const lastFitNonceRef = useRef(-1);

  useEffect(() => {
    if (fitNonce !== lastFitNonceRef.current) {
      map.fitBounds(fitBounds, {
        padding: [32, 32] as PointExpression,
        maxZoom: MAX_ZOOM,
      });
      lastFitNonceRef.current = fitNonce;
      const center = map.getCenter();
      onViewChange({
        center: [center.lat, center.lng],
        zoom: map.getZoom(),
      });
    }
  }, [fitBounds, fitNonce, map, onViewChange]);

  useEffect(() => {
    const center = map.getCenter();
    const zoom = map.getZoom();
    const needsSync =
      Math.abs(center.lat - sharedView.center[0]) > 1e-6 ||
      Math.abs(center.lng - sharedView.center[1]) > 1e-6 ||
      zoom !== sharedView.zoom;

    if (needsSync) {
      map.setView(sharedView.center, sharedView.zoom, { animate: false });
    }
  }, [map, sharedView]);

  useMapEvents({
    moveend() {
      const center = map.getCenter();
      onViewChange({
        center: [center.lat, center.lng],
        zoom: map.getZoom(),
      });
    },
    mousemove(event) {
      const nearestPoint = findNearestPoint(map, event.containerPoint, hoverPoints);
      onPointHover(nearestPoint);

      if (!nearestPoint) {
        onTooltipChange(null);
        return;
      }

      const tooltipPoint = map.latLngToContainerPoint([nearestPoint.lat, nearestPoint.lon]);
      onTooltipChange({
        point: nearestPoint,
        type: nearestPoint.isWandering ? 'removed' : hoverType,
        x: tooltipPoint.x,
        y: tooltipPoint.y,
      });
    },
    mouseout() {
      onPointHover(null);
      onTooltipChange(null);
    },
    click(event) {
      onPointClick(event.latlng.lat, event.latlng.lng);
    },
  });

  return null;
}

function MapTitleCard({
  title,
  subtitle,
  colorClass,
}: {
  title: string;
  subtitle: string;
  colorClass: string;
}) {
  return (
    <div className="absolute top-3 left-3 z-[500] flex flex-col gap-1">
      <div className="px-3 py-1.5 bg-white/95 border border-slate-200 rounded text-[10px] font-bold font-mono text-slate-800 flex items-center gap-1.5 shadow-sm backdrop-blur-md uppercase tracking-wider">
        <span className={`w-2 h-2 rounded-full ${colorClass}`}></span>
        {title}
      </div>
      <div className="px-2.5 py-1 bg-white/90 border border-slate-200 rounded text-[9px] font-mono text-slate-500 shadow-sm backdrop-blur-md uppercase tracking-wide">
        {subtitle}
      </div>
    </div>
  );
}

function InteractiveLeafletMap({
  panelType,
  title,
  subtitle,
  bounds,
  sharedView,
  fitNonce,
  onViewChange,
  onPointHover,
  onTooltipChange,
  onPointClick,
  originalPoints,
  cleanedPoints,
  turningPointIndex,
  projectionAnalysisActive,
  projectionAnalysisData,
}: {
  panelType: MapPanelType;
  title: string;
  subtitle: string;
  bounds: LatLngBoundsExpression;
  sharedView: SharedViewState;
  fitNonce: number;
  onViewChange: (view: SharedViewState) => void;
  onPointHover: (point: AISPoint | null) => void;
  onTooltipChange: (tooltip: HoverDescriptor) => void;
  onPointClick: (lat: number, lon: number) => void;
  originalPoints: AISPoint[];
  cleanedPoints: AISPoint[];
  turningPointIndex?: number;
  projectionAnalysisActive?: boolean;
  projectionAnalysisData?: ProjectionAnalysisResult | null;
}) {
  const pathRenderer = useMemo(() => L.canvas({ padding: 0.5 }), []);
  const rawLatLngs = useMemo(() => toLatLngPairs(originalPoints), [originalPoints]);
  const cleanedLatLngs = useMemo(() => toLatLngPairs(cleanedPoints), [cleanedPoints]);
  const wanderingPoints = useMemo(
    () => originalPoints.filter((point) => point.isWandering),
    [originalPoints],
  );
  const visibleWanderingPoints = useMemo(
    () => samplePoints(wanderingPoints, MAX_WANDERING_MARKERS),
    [wanderingPoints],
  );

  const hoverPoints = useMemo(() => {
    if (panelType === 'original') {
      return samplePoints(originalPoints, MAX_HOVER_POINTS);
    }
    if (panelType === 'cleaned') {
      return samplePoints(cleanedPoints, MAX_HOVER_POINTS);
    }
    return samplePoints([...cleanedPoints, ...wanderingPoints], MAX_HOVER_POINTS);
  }, [cleanedPoints, originalPoints, panelType, wanderingPoints]);

  const hoverType = panelType === 'original' ? 'original' : 'cleaned';
  const turningPoint = useMemo(() => {
    if (turningPointIndex === undefined || turningPointIndex < 0 || turningPointIndex >= cleanedPoints.length) {
      return null;
    }
    return cleanedPoints[turningPointIndex];
  }, [cleanedPoints, turningPointIndex]);

  const projectionBaseLine = useMemo(() => {
    if (!projectionAnalysisData) {
      return [];
    }

    return [
      [projectionAnalysisData.startPoint.lat, projectionAnalysisData.startPoint.lon],
      [projectionAnalysisData.endPoint.lat, projectionAnalysisData.endPoint.lon],
    ] as [number, number][];
  }, [projectionAnalysisData]);

  return (
    <div className="relative h-full min-h-[520px] overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
      <MapTitleCard
        title={title}
        subtitle={subtitle}
        colorClass={panelType === 'original' ? 'bg-blue-500' : panelType === 'cleaned' ? 'bg-sky-500' : 'bg-emerald-500'}
      />

      <MapContainer
        center={sharedView.center as LatLngExpression}
        zoom={sharedView.zoom}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        zoomSnap={0.05}
        zoomDelta={0.5}
        zoomControl={false}
        scrollWheelZoom
        doubleClickZoom={false}
        preferCanvas
        maxBounds={PORT_FOCUS_BOUNDS}
        maxBoundsViscosity={0.85}
        className="h-full w-full"
      >
        <SyncController
          fitNonce={fitNonce}
          fitBounds={bounds}
          sharedView={sharedView}
          onViewChange={onViewChange}
          hoverPoints={hoverPoints}
          hoverType={hoverType}
          onPointHover={onPointHover}
          onTooltipChange={onTooltipChange}
          onPointClick={onPointClick}
        />

        <TileLayer
          attribution={TILE_ATTRIBUTION}
          url={TILE_URL}
          subdomains="abcd"
          detectRetina
        />
        <ScaleControl position="bottomleft" imperial={false} />

        <Pane name="rawPane" style={{ zIndex: 430 }}>
          {(panelType === 'original' || panelType === 'overlay') && rawLatLngs.length > 1 && (
            <Polyline
              positions={rawLatLngs}
              pathOptions={{
                color: panelType === 'overlay' ? 'rgba(71, 85, 105, 0.7)' : '#1d4ed8',
                weight: panelType === 'overlay' ? 2.2 : 3,
                dashArray: panelType === 'overlay' ? '7 7' : undefined,
                lineCap: 'round',
                lineJoin: 'round',
              }}
              renderer={pathRenderer}
            />
          )}
        </Pane>

        <Pane name="cleanedPane" style={{ zIndex: 450 }}>
          {(panelType === 'cleaned' || panelType === 'overlay') && cleanedLatLngs.length > 1 && (
            <Polyline
              positions={cleanedLatLngs}
              pathOptions={{
                color: '#0ea5e9',
                weight: 3.5,
                lineCap: 'round',
                lineJoin: 'round',
              }}
              renderer={pathRenderer}
            />
          )}
        </Pane>

        <Pane name="exceptionPane" style={{ zIndex: 500 }}>
          {(panelType === 'original' || panelType === 'overlay') &&
            visibleWanderingPoints.map((point) => (
              <CircleMarker
                key={`wandering-${point.originalIndex}-${point.postime.getTime()}`}
                center={[point.lat, point.lon]}
                radius={5}
                pathOptions={{
                  color: '#ef4444',
                  weight: 2,
                  fillColor: '#f87171',
                  fillOpacity: 0.5,
                }}
                renderer={pathRenderer}
              />
            ))}

          {turningPoint && (
            <CircleMarker
              center={[turningPoint.lat, turningPoint.lon]}
              radius={9}
              pathOptions={{
                color: '#d97706',
                weight: 3,
                fillColor: '#fff7ed',
                fillOpacity: 1,
              }}
              renderer={pathRenderer}
            >
              <Tooltip direction="top" offset={[0, -6]} opacity={0.95}>
                Critical Turn
              </Tooltip>
            </CircleMarker>
          )}
        </Pane>

        <Pane name="terminalPane" style={{ zIndex: 520 }}>
          {cleanedPoints.length > 0 && (
            <>
              <CircleMarker
                center={[cleanedPoints[0].lat, cleanedPoints[0].lon]}
                radius={8}
                pathOptions={{
                  color: '#059669',
                  weight: 3,
                  fillColor: '#ecfdf5',
                  fillOpacity: 1,
                }}
                renderer={pathRenderer}
              >
                <Tooltip direction="top" offset={[0, -6]} opacity={0.95}>
                  Start Node
                </Tooltip>
              </CircleMarker>
              <CircleMarker
                center={[cleanedPoints[cleanedPoints.length - 1].lat, cleanedPoints[cleanedPoints.length - 1].lon]}
                radius={8}
                pathOptions={{
                  color: '#dc2626',
                  weight: 3,
                  fillColor: '#fef2f2',
                  fillOpacity: 1,
                }}
                renderer={pathRenderer}
              >
                <Tooltip direction="top" offset={[0, -6]} opacity={0.95}>
                  End Node
                </Tooltip>
              </CircleMarker>
            </>
          )}
        </Pane>

        {projectionAnalysisActive && projectionAnalysisData && projectionBaseLine.length === 2 && (
          <Pane name="analysisPane" style={{ zIndex: 470 }}>
            <Polyline
              positions={projectionBaseLine}
              pathOptions={{
                color: '#d97706',
                weight: 2.5,
                dashArray: '6 5',
              }}
              renderer={pathRenderer}
            />
            {projectionAnalysisData.wanderingSegments.map((segment) => {
              const segmentLatLngs = getProjectionSegmentLatLngs(
                projectionAnalysisData,
                segment.startIndex,
                segment.endIndex,
              );
              if (segmentLatLngs.length < 2) {
                return null;
              }
              return (
                <Polyline
                  key={`projection-segment-${segment.startIndex}-${segment.endIndex}`}
                  positions={segmentLatLngs}
                  pathOptions={{
                    color: '#ef4444',
                    weight: 4.2,
                  }}
                  renderer={pathRenderer}
                />
              );
            })}
          </Pane>
        )}
      </MapContainer>
    </div>
  );
}

export default function TrajectoryMap({
  originalPoints,
  cleanedPoints,
  viewMode,
  selectedPointsIdxs: _selectedPointsIdxs,
  onPointHover,
  onPointClick,
  highlightedIndices: _highlightedIndices = [],
  turningPointIndex,
  projectionAnalysisActive = false,
  projectionAnalysisData = null,
}: TrajectoryMapProps) {
  const [sharedView, setSharedView] = useState<SharedViewState>({
    center: DEFAULT_CENTER,
    zoom: DEFAULT_ZOOM,
  });
  const [fitNonce, setFitNonce] = useState(0);
  const [tooltip, setTooltip] = useState<HoverDescriptor>(null);

  const relevantPoints = useMemo(() => {
    if (viewMode === 'overlay') {
      return [...originalPoints, ...cleanedPoints];
    }
    return originalPoints.length > 0 ? originalPoints : cleanedPoints;
  }, [cleanedPoints, originalPoints, viewMode]);

  const mapBounds = useMemo(
    () => buildBounds(relevantPoints, projectionAnalysisData),
    [projectionAnalysisData, relevantPoints],
  );

  useEffect(() => {
    setFitNonce((prev) => prev + 1);
    setTooltip(null);
  }, [mapBounds, viewMode]);

  const zoomMagnificationPercent = Math.min(
    MAX_MAGNIFICATION_PERCENT,
    Math.round((2 ** (sharedView.zoom - DEFAULT_ZOOM)) * 100),
  );
  const zoomLabel = `${zoomMagnificationPercent}%`;

  return (
    <div className="relative border border-slate-200 bg-white/95 shadow-md rounded-xl overflow-hidden flex flex-col h-[520px]">
      <div className="flex select-none items-center justify-between px-4 py-2.5 bg-slate-50/90 border-b border-slate-200 backdrop-blur-md">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="flex items-center gap-2">
            <Compass className="w-5 h-5 text-sky-600" />
            <span className="text-sm font-semibold text-slate-800">CARTO Voyager Basemap / East China Coast</span>
          </div>
          <span className="px-2 py-0.5 text-[10px] font-mono bg-slate-100 text-slate-600 border border-slate-200 rounded w-fit sm:ml-2">
            WEB MERCATOR / EAST CHINA PORT LOCK
          </span>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 bg-slate-100 border border-slate-200 rounded p-0.5 shadow-xs">
            <button
              onClick={() => setSharedView((prev) => ({ ...prev, zoom: Math.min(MAX_ZOOM, prev.zoom + 0.5) }))}
              className="p-1 text-slate-500 hover:text-sky-600 hover:bg-sky-50 rounded cursor-pointer transition"
              title="Zoom In (up to 20000%)"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <span className="text-xs font-mono px-1 font-semibold text-sky-600 min-w-[78px] text-center select-none">
              {zoomLabel}
            </span>
            <button
              onClick={() => setSharedView((prev) => ({ ...prev, zoom: Math.max(MIN_ZOOM, prev.zoom - 0.5) }))}
              className="p-1 text-slate-500 hover:text-sky-600 hover:bg-sky-50 rounded cursor-pointer transition"
              title="Zoom Out"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <div className="w-[1px] h-4 bg-slate-200 mx-1"></div>
            <button
              onClick={() => setFitNonce((prev) => prev + 1)}
              className="p-1 text-slate-500 hover:text-sky-600 hover:bg-sky-50 rounded flex items-center gap-1 cursor-pointer transition"
              title="Fit to Current Voyage"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="text-[10px] font-mono">FIT_PORT_VIEW</span>
            </button>
          </div>

          <div className="hidden md:flex items-center gap-1 bg-slate-50 border border-slate-200 text-slate-500 rounded p-1 text-xs font-mono uppercase tracking-wide">
            <span className="px-1.5 py-0.5 rounded text-[10px] bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">START</span>
            <span className="px-1.5 py-0.5 rounded text-[10px] bg-rose-50 text-rose-700 font-bold border border-rose-200">END</span>
            <span className="px-1.5 py-0.5 rounded text-[10px] bg-sky-50 text-sky-700 font-bold border border-sky-200">VOYAGER TILE</span>
          </div>
        </div>
      </div>

      <div className="flex-1 relative bg-slate-100">
        {viewMode === 'side-by-side' ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2 h-full p-2">
            <InteractiveLeafletMap
              panelType="original"
              title="ORIGINAL AIS / 原始航迹"
              subtitle="Standard basemap + raw track + wandering flags"
              bounds={mapBounds}
              sharedView={sharedView}
              fitNonce={fitNonce}
              onViewChange={setSharedView}
              onPointHover={onPointHover}
              onTooltipChange={setTooltip}
              onPointClick={onPointClick}
              originalPoints={originalPoints}
              cleanedPoints={cleanedPoints}
              turningPointIndex={turningPointIndex}
              projectionAnalysisActive={projectionAnalysisActive}
              projectionAnalysisData={projectionAnalysisData}
            />
            <InteractiveLeafletMap
              panelType="cleaned"
              title="CLEANED TRAJECTORY / 清洗后航迹"
              subtitle="Standard basemap + cleaned route + critical turn"
              bounds={mapBounds}
              sharedView={sharedView}
              fitNonce={fitNonce}
              onViewChange={setSharedView}
              onPointHover={onPointHover}
              onTooltipChange={setTooltip}
              onPointClick={onPointClick}
              originalPoints={originalPoints}
              cleanedPoints={cleanedPoints}
              turningPointIndex={turningPointIndex}
              projectionAnalysisActive={projectionAnalysisActive}
              projectionAnalysisData={projectionAnalysisData}
            />
          </div>
        ) : (
          <div className="h-full p-2">
            <InteractiveLeafletMap
              panelType="overlay"
              title="OVERLAY MODE / 双轨叠加"
              subtitle="Dashed raw path + cleaned route on a standard China-region basemap"
              bounds={mapBounds}
              sharedView={sharedView}
              fitNonce={fitNonce}
              onViewChange={setSharedView}
              onPointHover={onPointHover}
              onTooltipChange={setTooltip}
              onPointClick={onPointClick}
              originalPoints={originalPoints}
              cleanedPoints={cleanedPoints}
              turningPointIndex={turningPointIndex}
              projectionAnalysisActive={projectionAnalysisActive}
              projectionAnalysisData={projectionAnalysisData}
            />
          </div>
        )}

        <div className="absolute bottom-4 right-4 z-[600] px-2.5 py-1.5 bg-white/90 border border-slate-200 backdrop-blur-md text-slate-700 text-[10px] rounded select-none pointer-events-none flex items-center gap-1.5 uppercase font-mono tracking-wider shadow-sm">
          <Edit3 className="w-3.5 h-3.5 text-sky-500" />
          <span>Drag to Pan · Scroll to Zoom · Click Map to Annotate</span>
        </div>

        <div className="absolute bottom-4 left-4 z-[600] px-2.5 py-1 bg-white/90 border border-slate-200 rounded text-[9px] font-mono text-slate-500 shadow-sm backdrop-blur-md">
          Base Tiles: CARTO Voyager / East China Coast
        </div>
      </div>

      {tooltip && (
        <div
          className="pointer-events-none absolute z-[700] p-3 bg-white text-slate-700 text-xs font-mono rounded border border-slate-200 shadow-xl backdrop-blur-md max-w-64"
          style={{
            left: `${tooltip.x}px`,
            top: `${tooltip.y}px`,
            transform: 'translate(-50%, -115%)',
          }}
        >
          <div className="flex items-center justify-between border-b border-slate-150 pb-1.5 mb-2 gap-4">
            <span className="font-bold">
              {tooltip.type === 'removed'
                ? <span className="text-rose-600">REMOVED / 徘徊点</span>
                : tooltip.type === 'cleaned'
                  ? <span className="text-sky-600">CLEANED / 保留点</span>
                  : <span className="text-blue-700">RAW / 原始点</span>}
            </span>
            <span className="text-[10px] text-slate-400">IDX #{tooltip.point.originalIndex}</span>
          </div>

          <div className="space-y-1 text-[11px]">
            <p className="flex justify-between gap-4"><span className="text-slate-400">TIME:</span> <span className="text-slate-600">{new Date(tooltip.point.postime).toISOString().replace('T', ' ').substring(0, 19)}</span></p>
            <p className="flex justify-between"><span className="text-slate-400">LON:</span> <span className="text-sky-600 font-bold">{tooltip.point.lon.toFixed(5)}°E</span></p>
            <p className="flex justify-between"><span className="text-slate-400">LAT:</span> <span className="text-sky-600 font-bold">{tooltip.point.lat.toFixed(5)}°N</span></p>
            <p className="flex justify-between"><span className="text-slate-400">SOG:</span> <span className={`${tooltip.point.sog < 1.0 ? 'text-rose-500' : 'text-emerald-600'} font-bold`}>{tooltip.point.sog.toFixed(1)} kn</span></p>
            {tooltip.point.cog !== undefined && (
              <p className="flex justify-between"><span className="text-slate-400">COG:</span> <span className="text-slate-600">{tooltip.point.cog}°</span></p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
