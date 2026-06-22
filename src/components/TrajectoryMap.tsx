/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useEffect, useState, useMemo } from 'react';
import { AISPoint } from '../types';
import { Anchor, Compass, ZoomIn, ZoomOut, Maximize2, Layers, AlertCircle, Edit3 } from 'lucide-react';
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

export default function TrajectoryMap({
  originalPoints,
  cleanedPoints,
  viewMode,
  selectedPointsIdxs,
  onPointHover,
  onPointClick,
  highlightedIndices = [],
  turningPointIndex,
  projectionAnalysisActive = false,
  projectionAnalysisData = null
}: TrajectoryMapProps) {
  // Map Canvas viewport states (shared across side-by-side or singular viewports)
  const [zoom, setZoom] = useState<number>(1);
  const [offsetX, setOffsetX] = useState<number>(0);
  const [offsetY, setOffsetY] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Tooltip & interactive states
  const [tooltip, setTooltip] = useState<{
    show: boolean;
    x: number;
    y: number;
    point: AISPoint;
    type: 'original' | 'cleaned' | 'removed';
  } | null>(null);

  const canvasRefLeft = useRef<HTMLCanvasElement | null>(null);
  const canvasRefRight = useRef<HTMLCanvasElement | null>(null);
  const canvasRefSingle = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [dimensions, setDimensions] = useState({ width: 800, height: 450 });

  // Dynamically observe container resizing to set high-performance canvas pixel resolution
  useEffect(() => {
    if (!containerRef.current) return;
    const observer = new ResizeObserver((entries) => {
      for (let entry of entries) {
        const { width, height } = entry.contentRect;
        setDimensions({
          width: width || 800,
          height: height || 450
        });
      }
    });
    observer.observe(containerRef.current);
    return () => {
      observer.disconnect();
    };
  }, []);

  // Compute bounding box for projection fitting
  const bounds = useMemo(() => {
    const pts = originalPoints.length > 0 ? originalPoints : cleanedPoints;
    if (pts.length === 0) {
      return { minLon: 120, maxLon: 122, minLat: 30, maxLat: 32 };
    }

    let minLon = Infinity;
    let maxLon = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;

    pts.forEach(p => {
      if (p.lon < minLon) minLon = p.lon;
      if (p.lon > maxLon) maxLon = p.lon;
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
    });

    // Add padding (approx 10%)
    const padLon = (maxLon - minLon) * 0.1 || 0.1;
    const padLat = (maxLat - minLat) * 0.1 || 0.1;

    return {
      minLon: minLon - padLon,
      maxLon: maxLon + padLon,
      minLat: minLat - padLat,
      maxLat: maxLat + padLat
    };
  }, [originalPoints, cleanedPoints]);

  // Reset viewport zoom to fit all trajectory coordinates on the map
  const fitToView = () => {
    setZoom(1);
    setOffsetX(0);
    setOffsetY(0);
  };

  // Convert Lon/Lat coordinates directly to view coordinates based on fit bounds
  const getCanvasCoords = (
    lon: number,
    lat: number,
    width: number,
    height: number,
    currentZoom: number,
    currentOffX: number,
    currentOffY: number
  ) => {
    // Project and scale
    const scaleX = width / (bounds.maxLon - bounds.minLon);
    const scaleY = height / (bounds.maxLat - bounds.minLat);
    const scale = Math.min(scaleX, scaleY);

    const centerX = (bounds.maxLon + bounds.minLon) / 2;
    const centerY = (bounds.maxLat + bounds.minLat) / 2;

    // Viewport transforms (Y-axis is flipped in screen space)
    const px = (lon - centerX) * scale * currentZoom + width / 2 + currentOffX;
    const py = height / 2 - (lat - centerY) * scale * currentZoom + currentOffY;

    return { x: px, y: py };
  };

  // Inverse transform to map screen pixels back into Lon/Lat coordinates (for annotations)
  const getGeoFromCanvasCoords = (
    clientX: number,
    clientY: number,
    rect: DOMRect,
    width: number,
    height: number
  ) => {
    const px = clientX - rect.left;
    const py = clientY - rect.top;

    const scaleX = width / (bounds.maxLon - bounds.minLon);
    const scaleY = height / (bounds.maxLat - bounds.minLat);
    const scale = Math.min(scaleX, scaleY);

    const centerX = (bounds.maxLon + bounds.minLon) / 2;
    const centerY = (bounds.maxLat + bounds.minLat) / 2;

    // Solve for lon and lat
    const lon = (px - width / 2 - offsetX) / (scale * zoom) + centerX;
    const lat = centerY - (py - height / 2 - offsetY) / (scale * zoom);

    return { lon, lat };
  };

  // Draw logic
  const drawMap = (
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    pointsToDraw: AISPoint[],
    isCleanedOnly: boolean,
    isOverlay: boolean
  ) => {
    // Clear and draw grid
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#f1f5f9"; // Beautiful light-slate oceanic/coastal body of water
    ctx.fillRect(0, 0, width, height);

    // Beautiful coastal land polygons in coordinate space (WGS-84 / GRS-80) representing Yangtze Estuary, Hangzhou Bay, and Zhoushan
    const landPolygons = [
      // Chongming Island & Yangtze River Mouth
      [
        { lon: 121.15, lat: 31.85 },
        { lon: 121.40, lat: 31.75 },
        { lon: 121.75, lat: 31.62 },
        { lon: 121.92, lat: 31.42 },
        { lon: 121.96, lat: 31.46 },
        { lon: 121.78, lat: 31.67 },
        { lon: 121.50, lat: 31.82 },
        { lon: 121.22, lat: 31.90 }
      ],
      // Changxing & Hengsha Islands
      [
        { lon: 121.65, lat: 31.45 },
        { lon: 121.78, lat: 31.38 },
        { lon: 121.82, lat: 31.42 },
        { lon: 121.68, lat: 31.48 }
      ],
      // Shanghai Pudong, Fengxian & Zhejiang Mainland Coastline
      [
        { lon: 120.90, lat: 31.95 },
        { lon: 121.25, lat: 31.65 },
        { lon: 121.45, lat: 31.40 },
        { lon: 121.82, lat: 31.12 },
        { lon: 121.96, lat: 30.88 },
        { lon: 121.90, lat: 30.82 },
        { lon: 121.60, lat: 30.84 },
        { lon: 121.32, lat: 30.85 },
        { lon: 121.05, lat: 30.86 },
        { lon: 120.90, lat: 30.82 },
        { lon: 120.90, lat: 31.95 }
      ],
      // Southern Shore of Hangzhou Bay (Ningbo & Shaoxing shore)
      [
        { lon: 120.90, lat: 30.22 },
        { lon: 121.15, lat: 30.18 },
        { lon: 121.42, lat: 30.15 },
        { lon: 121.65, lat: 30.05 },
        { lon: 121.88, lat: 29.85 },
        { lon: 122.12, lat: 29.74 },
        { lon: 122.25, lat: 29.62 },
        { lon: 120.90, lat: 29.62 }
      ],
      // Zhoushan main archipelago island
      [
        { lon: 122.02, lat: 30.08 },
        { lon: 122.20, lat: 30.16 },
        { lon: 122.38, lat: 30.12 },
        { lon: 122.42, lat: 29.92 },
        { lon: 122.25, lat: 29.85 },
        { lon: 122.04, lat: 29.90 },
        { lon: 121.94, lat: 29.98 }
      ],
      // Daishan island
      [
        { lon: 122.10, lat: 30.28 },
        { lon: 122.25, lat: 30.34 },
        { lon: 122.32, lat: 30.28 },
        { lon: 122.18, lat: 30.20 }
      ],
      // Shengsi Islands cluster approximation (small circles or polygons)
      [
        { lon: 122.42, lat: 30.71 },
        { lon: 122.48, lat: 30.73 },
        { lon: 122.52, lat: 30.70 },
        { lon: 122.45, lat: 30.68 }
      ],
      // Greater Yangshan & Lesser Yangshan islands
      [
        { lon: 122.04, lat: 30.64 },
        { lon: 122.12, lat: 30.63 },
        { lon: 122.08, lat: 30.58 }
      ]
    ];

    // Render geographic landmass vector layers
    ctx.fillStyle = "#ffffff"; // Elegant white pristine landmass
    ctx.strokeStyle = "#cbd5e1"; // Subtle Slate Gray coast lines
    ctx.lineWidth = 1.5;
    landPolygons.forEach(polygon => {
      ctx.beginPath();
      polygon.forEach((pt, idx) => {
        const coords = getCanvasCoords(pt.lon, pt.lat, width, height, zoom, offsetX, offsetY);
        if (idx === 0) ctx.moveTo(coords.x, coords.y);
        else ctx.lineTo(coords.x, coords.y);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    });

    // Draw coordinate grids
    ctx.strokeStyle = "rgba(100, 116, 139, 0.12)"; // Soft slate mesh lines
    ctx.lineWidth = 0.5;
    const step = 0.2; // roughly 0.2 degrees (latitude/longitude)
    const latStart = Math.floor(bounds.minLat / step) * step;
    const latEnd = Math.ceil(bounds.maxLat / step) * step;
    const lonStart = Math.floor(bounds.minLon / step) * step;
    const lonEnd = Math.ceil(bounds.maxLon / step) * step;

    ctx.font = "10px JetBrains Mono, monospace";
    ctx.fillStyle = "#64748b"; // neat slate grid coordinate label

    // Draw latitude lines
    for (let lat = latStart; lat <= latEnd; lat += step) {
      const p1 = getCanvasCoords(bounds.minLon, lat, width, height, zoom, offsetX, offsetY);
      const p2 = getCanvasCoords(bounds.maxLon, lat, width, height, zoom, offsetX, offsetY);
      ctx.beginPath();
      ctx.moveTo(0, p1.y);
      ctx.lineTo(width, p1.y);
      ctx.stroke();
      ctx.fillText(`${lat.toFixed(2)}°N`, 10, p1.y - 4);
    }

    // Draw longitude lines
    for (let lon = lonStart; lon <= lonEnd; lon += step) {
      const p1 = getCanvasCoords(lon, bounds.minLat, width, height, zoom, offsetX, offsetY);
      const p2 = getCanvasCoords(lon, bounds.maxLat, width, height, zoom, offsetX, offsetY);
      ctx.beginPath();
      ctx.moveTo(p1.x, 0);
      ctx.lineTo(p1.x, height);
      ctx.stroke();
      ctx.fillText(`${lon.toFixed(2)}°E`, p1.x + 4, height - 10);
    }

    // Draw secondary background ports for realism
    const ports = [
      { name: "上海洋山港", lat: 30.60, lon: 122.05 },
      { name: "宁波舟山港", lat: 29.93, lon: 121.75 },
      { name: "上海吴淞口", lat: 31.39, lon: 121.50 }
    ];
    ports.forEach(p => {
      const pos = getCanvasCoords(p.lon, p.lat, width, height, zoom, offsetX, offsetY);
      if (pos.x >= 0 && pos.x <= width && pos.y >= 0 && pos.y <= height) {
        ctx.fillStyle = "rgba(14, 165, 233, 0.08)";
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 16, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "rgba(14, 165, 233, 0.4)";
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 4, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#334155";
        ctx.font = "11px Inter, sans-serif";
        ctx.fillText(p.name, pos.x + 8, pos.y + 4);
      }
    });

    // 1. Draw raw original background path in grey/red dashed line if overlaid
    if (isOverlay) {
      // Original path
      ctx.beginPath();
      ctx.strokeStyle = "rgba(100, 116, 139, 0.45)"; // readable slate-medium dashed line
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 4]);

      originalPoints.forEach((p, idx) => {
        const coords = getCanvasCoords(p.lon, p.lat, width, height, zoom, offsetX, offsetY);
        if (idx === 0) ctx.moveTo(coords.x, coords.y);
        else ctx.lineTo(coords.x, coords.y);
      });
      ctx.stroke();
      ctx.setLineDash([]); // Reset
    }

    // 2. Draw actual path
    if (pointsToDraw.length > 0) {
      ctx.beginPath();
      ctx.strokeStyle = isCleanedOnly ? "#0ea5e9" : "#1e40af"; // Premium Sky Blue for clean, Deep Indigo Blue for raw path
      ctx.lineWidth = 3.2;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";

      // Add a clean shadow glow effect
      if (isCleanedOnly) {
        ctx.shadowColor = "#38bdf8";
        ctx.shadowBlur = 6;
      }

      pointsToDraw.forEach((p, idx) => {
        const coords = getCanvasCoords(p.lon, p.lat, width, height, zoom, offsetX, offsetY);
        if (idx === 0) ctx.moveTo(coords.x, coords.y);
        else ctx.lineTo(coords.x, coords.y);
      });
      ctx.stroke();

      // Reset shadow blur so points don't look fuzzy
      ctx.shadowBlur = 0;

      // Draw direction arrows along the path
      ctx.fillStyle = isCleanedOnly ? "#0284c7" : "#1e40af";
      const stepInterval = Math.max(5, Math.floor(pointsToDraw.length / 10));
      for (let i = 0; i < pointsToDraw.length - 1; i += stepInterval) {
        const pCurrent = pointsToDraw[i];
        const pNext = pointsToDraw[i + 1];
        const currentCoord = getCanvasCoords(pCurrent.lon, pCurrent.lat, width, height, zoom, offsetX, offsetY);
        const nextCoord = getCanvasCoords(pNext.lon, pNext.lat, width, height, zoom, offsetX, offsetY);

        // Vector direction
        const dx = nextCoord.x - currentCoord.x;
        const dy = nextCoord.y - currentCoord.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > 15) {
          const angle = Math.atan2(dy, dx);
          ctx.save();
          ctx.translate(currentCoord.x, currentCoord.y);
          ctx.rotate(angle);
          ctx.beginPath();
          ctx.moveTo(-5, -4);
          ctx.lineTo(5, 0);
          ctx.lineTo(-5, 4);
          ctx.fill();
          ctx.restore();
        }
      }
    }

    // 3. Mark wandering points (or deleted ones)
    if (!isCleanedOnly || isOverlay) {
      // Find points in original that are wandering
      originalPoints.forEach((p) => {
        if (p.isWandering) {
          const coords = getCanvasCoords(p.lon, p.lat, width, height, zoom, offsetX, offsetY);
          ctx.fillStyle = "rgba(239, 68, 68, 0.22)"; // soft subtle red glow background
          ctx.beginPath();
          ctx.arc(coords.x, coords.y, 3.5, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = "#ef4444"; // intense but tiny red core target
          ctx.beginPath();
          ctx.arc(coords.x, coords.y, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      });
    }

    // 4. Highlight the maximum turning point if exists
    if (turningPointIndex !== undefined && turningPointIndex >= 0 && turningPointIndex < cleanedPoints.length) {
      const turnPt = cleanedPoints[turningPointIndex];
      const coords = getCanvasCoords(turnPt.lon, turnPt.lat, width, height, zoom, offsetX, offsetY);
      ctx.strokeStyle = "#d97706"; // amber-600 turning point accent
      ctx.lineWidth = 2.5;
      ctx.fillStyle = "#ffffff";

      ctx.beginPath();
      ctx.arc(coords.x, coords.y, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Star shape or center dot
      ctx.fillStyle = "#d97706";
      ctx.beginPath();
      ctx.arc(coords.x, coords.y, 4, 0, Math.PI * 2);
      ctx.fill();

      // Text label for turning
      ctx.fillStyle = "#b45309";
      ctx.font = "bold 9px JetBrains Mono, monospace";
      ctx.fillText("CRITICAL_TURN", coords.x + 14, coords.y + 4);
    }

    // 5. Draw start/end terminal badges
    if (pointsToDraw.length > 1) {
      const startNode = pointsToDraw[0];
      const endNode = pointsToDraw[pointsToDraw.length - 1];

      const startCoord = getCanvasCoords(startNode.lon, startNode.lat, width, height, zoom, offsetX, offsetY);
      const endCoord = getCanvasCoords(endNode.lon, endNode.lat, width, height, zoom, offsetX, offsetY);

      // Start: Green circle
      ctx.strokeStyle = "#059669";
      ctx.lineWidth = 3;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(startCoord.x, startCoord.y, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#059669";
      ctx.beginPath();
      ctx.arc(startCoord.x, startCoord.y, 3, 0, Math.PI * 2);
      ctx.fill();

      // End: Red flag or double circle
      ctx.strokeStyle = "#dc2626";
      ctx.lineWidth = 3;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(endCoord.x, endCoord.y, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#dc2626";
      ctx.beginPath();
      ctx.arc(endCoord.x, endCoord.y, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // 6. Draw custom projection analysis baseline & dots if active
    if (projectionAnalysisActive && projectionAnalysisData && projectionAnalysisData.points.length > 0) {
      const data = projectionAnalysisData;
      const ptsVal = data.points;

      // Draw the projection baseline leg (Straight line from Start to End)
      const cStart = getCanvasCoords(data.startPoint.lon, data.startPoint.lat, width, height, zoom, offsetX, offsetY);
      const cEnd = getCanvasCoords(data.endPoint.lon, data.endPoint.lat, width, height, zoom, offsetX, offsetY);

      ctx.save();
      ctx.beginPath();
      ctx.strokeStyle = "rgba(217, 119, 6, 0.75)"; // amber-600
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.moveTo(cStart.x, cStart.y);
      ctx.lineTo(cEnd.x, cEnd.y);
      ctx.stroke();
      ctx.restore();

      // Vector details for screen-space orthogonal projection indicators
      const dx_b = cEnd.x - cStart.x;
      const dy_b = cEnd.y - cStart.y;
      const len_b = Math.sqrt(dx_b * dx_b + dy_b * dy_b);
      const ux = len_b > 1e-6 ? dx_b / len_b : 0;
      const uy = len_b > 1e-6 ? dy_b / len_b : 0;

      // Draw perpendicular guidelines from each point to baseline
      ptsVal.forEach((pt) => {
        const coords = getCanvasCoords(pt.lon, pt.lat, width, height, zoom, offsetX, offsetY);
        
        // Compute screen project point
        if (len_b > 1e-6) {
          const lvx = coords.x - cStart.x;
          const lvy = coords.y - cStart.y;
          const proj_dist = lvx * ux + lvy * uy;
          const projX = cStart.x + proj_dist * ux;
          const projY = cStart.y + proj_dist * uy;

          ctx.save();
          ctx.beginPath();
          ctx.strokeStyle = pt.isWandering ? "rgba(239, 68, 68, 0.7)" : "rgba(71, 85, 105, 0.25)";
          ctx.lineWidth = pt.isWandering ? 1.5 : 0.8;
          ctx.setLineDash([2, 3]);
          ctx.moveTo(coords.x, coords.y);
          ctx.lineTo(projX, projY);
          ctx.stroke();
          ctx.restore();
        }
      });

      // Draw red lines for wandering segments
      data.wanderingSegments.forEach((seg) => {
        ctx.save();
        ctx.beginPath();
        ctx.strokeStyle = "#ef4444"; // red-500
        ctx.lineWidth = 4.5;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        let first = true;
        for (let j = seg.startIndex; j <= seg.endIndex; j++) {
          if (j < ptsVal.length) {
            const pt = ptsVal[j];
            const coords = getCanvasCoords(pt.lon, pt.lat, width, height, zoom, offsetX, offsetY);
            if (first) {
              ctx.moveTo(coords.x, coords.y);
              first = false;
            } else {
              ctx.lineTo(coords.x, coords.y);
            }
          }
        }
        ctx.stroke();
        ctx.restore();
      });

      // Highlight wandering dots
      ptsVal.forEach((pt) => {
        if (pt.isWandering) {
          const coords = getCanvasCoords(pt.lon, pt.lat, width, height, zoom, offsetX, offsetY);
          
          ctx.fillStyle = "rgba(239, 68, 68, 0.4)";
          ctx.beginPath();
          ctx.arc(coords.x, coords.y, 8, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = "#ef4444";
          ctx.beginPath();
          ctx.arc(coords.x, coords.y, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
      });

      // Label Start/End of projection axis
      ctx.fillStyle = "#d97706";
      ctx.font = "bold 9px JetBrains Mono, monospace";
      ctx.fillText("PROJ_START_NODE", cStart.x + 10, cStart.y - 12);
      ctx.fillText("PROJ_END_NODE", cEnd.x + 10, cEnd.y + 16);
    }
  };

  // Re-render when triggers change
  useEffect(() => {
    if (viewMode === 'side-by-side') {
      if (canvasRefLeft.current && canvasRefRight.current) {
        const w = Math.floor(dimensions.width / 2);
        const h = Math.floor(dimensions.height);
        
        canvasRefLeft.current.width = w;
        canvasRefLeft.current.height = h;
        canvasRefRight.current.width = w;
        canvasRefRight.current.height = h;

        const leftCtx = canvasRefLeft.current.getContext('2d');
        const rightCtx = canvasRefRight.current.getContext('2d');
        if (leftCtx) {
          drawMap(
            leftCtx,
            w,
            h,
            originalPoints,
            false,
            false
          );
        }
        if (rightCtx) {
          drawMap(
            rightCtx,
            w,
            h,
            cleanedPoints,
            true,
            false
          );
        }
      }
    } else {
      if (canvasRefSingle.current) {
        const w = Math.floor(dimensions.width);
        const h = Math.floor(dimensions.height);
        
        canvasRefSingle.current.width = w;
        canvasRefSingle.current.height = h;

        const singleCtx = canvasRefSingle.current.getContext('2d');
        if (singleCtx) {
          drawMap(
            singleCtx,
            w,
            h,
            cleanedPoints,
            true,
            true
          );
        }
      }
    }
  }, [originalPoints, cleanedPoints, viewMode, zoom, offsetX, offsetY, turningPointIndex, dimensions, projectionAnalysisActive, projectionAnalysisData]);

  // Event handlers for dragging/zooming
  const handleMouseDown = (e: React.MouseEvent) => {
    setIsDragging(true);
    setDragStart({ x: e.clientX, y: e.clientY });
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();

    if (isDragging) {
      const dx = e.clientX - dragStart.x;
      const dy = e.clientY - dragStart.y;
      setOffsetX(prev => prev + dx);
      setOffsetY(prev => prev + dy);
      setDragStart({ x: e.clientX, y: e.clientY });
      setTooltip(null);
    } else {
      // Coordinate collision detection for tooltip
      const width = canvas.width;
      const height = canvas.height;
      const { lon: hoverLon, lat: hoverLat } = getGeoFromCanvasCoords(e.clientX, e.clientY, rect, width, height);

      // Check proximity. We check originalPoints or cleanedPoints depending on the canvas type
      const isCleanedCanvas = canvas.id === 'canvas-right';
      const searchPoints = isCleanedCanvas ? cleanedPoints : originalPoints;

      let closest: AISPoint | null = null;
      let minDist = 0.05; // degree threshold (~5 miles)

      searchPoints.forEach(p => {
        const d = Math.sqrt(Math.pow(p.lon - hoverLon, 2) + Math.pow(p.lat - hoverLat, 2));
        if (d < minDist) {
          minDist = d;
          closest = p;
        }
      });

      // Also check removed wandering points if in single overlay overlay mode
      if (!isCleanedCanvas && viewMode === 'overlay' && !closest) {
        originalPoints.find(p => {
          if (p.isWandering) {
            const d = Math.sqrt(Math.pow(p.lon - hoverLon, 2) + Math.pow(p.lat - hoverLat, 2));
            if (d < 0.04) {
              closest = p;
              return true;
            }
          }
          return false;
        });
      }

      if (closest) {
        const cPoint = closest as AISPoint;
        const coords = getCanvasCoords(cPoint.lon, cPoint.lat, width, height, zoom, offsetX, offsetY);
        onPointHover(cPoint);
        setTooltip({
          show: true,
          x: coords.x + rect.left - window.scrollX,
          y: coords.y + rect.top - window.scrollY - 100,
          point: cPoint,
          type: cPoint.isWandering ? 'removed' : (isCleanedCanvas ? 'cleaned' : 'original')
        });
      } else {
        onPointHover(null);
        setTooltip(null);
      }
    }
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.85;
    setZoom(prev => Math.min(60, Math.max(0.5, prev * factor)));
    setTooltip(null);
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (isDragging) return;
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const width = canvas.width;
    const height = canvas.height;
    const { lon, lat } = getGeoFromCanvasCoords(e.clientX, e.clientY, rect, width, height);

    // Prompt parent to open annotation form on this coordinate
    onPointClick(lat, lon);
  };

  return (
    <div className="relative border border-slate-200 bg-white/95 shadow-md rounded-xl overflow-hidden flex flex-col h-[520px]">
      {/* Visual Canvas Toolbar Header */}
      <div className="flex select-none items-center justify-between px-4 py-2.5 bg-slate-50/90 border-b border-slate-200 backdrop-blur-md">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="flex items-center gap-2">
            <Compass className="w-5 h-5 text-sky-600 animate-spin-slow" />
            <span className="text-sm font-semibold text-slate-800">GIS 航线多源核对可视化分析终端</span>
          </div>
          <span className="px-2 py-0.5 text-[10px] font-mono bg-slate-100 text-slate-600 border border-slate-200 rounded w-fit sm:ml-2">
            COORD SYSTEM: GRS-80 / Mercator
          </span>
        </div>

        <div className="flex items-center gap-3">
          {/* Zoom Actions */}
          <div className="flex items-center gap-1 bg-slate-100 border border-slate-200 rounded p-0.5 shadow-xs">
            <button
              onClick={() => setZoom(prev => Math.min(60, prev * 1.2))}
              className="p-1 text-slate-500 hover:text-sky-600 hover:bg-sky-50 rounded cursor-pointer transition"
              title="放大 (滚动鼠标同效)"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <span className="text-xs font-mono px-1 font-semibold text-sky-600 w-12 text-center select-none">
              {(zoom * 100).toFixed(0)}%
            </span>
            <button
              onClick={() => setZoom(prev => Math.max(0.5, prev * 0.8))}
              className="p-1 text-slate-500 hover:text-sky-600 hover:bg-sky-50 rounded cursor-pointer transition"
              title="缩小"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <div className="w-[1px] h-4 bg-slate-200 mx-1"></div>
            <button
              onClick={fitToView}
              className="p-1 text-slate-500 hover:text-sky-600 hover:bg-sky-50 rounded flex items-center gap-1 cursor-pointer transition"
              title="重置居中"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="text-[10px] font-mono">FIT_VIEW</span>
            </button>
          </div>

          <div className="hidden md:flex items-center gap-1 bg-slate-50 border border-slate-200 text-slate-500 rounded p-1 text-xs font-mono uppercase tracking-wide">
            <span className="px-1.5 py-0.5 rounded text-[10px] bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">● START</span>
            <span className="px-1.5 py-0.5 rounded text-[10px] bg-rose-50 text-rose-700 font-bold border border-rose-200">● ARRIVE</span>
          </div>
        </div>
      </div>

      {/* Main Canvas Area */}
      <div ref={containerRef} className="flex-1 flex overflow-hidden relative touch-none bg-slate-50">
        {viewMode === 'side-by-side' ? (
          <div className="grid grid-cols-2 gap-1 w-full h-full">
            {/* Left Canvas: Before processing */}
            <div className="relative border-r border-slate-200 h-full flex flex-col bg-slate-50">
              <div className="absolute top-3 left-3 z-10 px-2.5 py-1 bg-white/95 border border-slate-200 rounded text-[10px] font-bold font-mono text-slate-700 flex items-center gap-1.5 shadow-sm backdrop-blur-md uppercase tracking-wider">
                <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse"></span>
                ORIGINAL AIS POINT TRAJECTORY / 清洗前原始航线
              </div>
              <canvas
                id="canvas-left"
                ref={canvasRefLeft}
                width={500}
                height={450}
                className="w-full h-full cursor-grab active:cursor-grabbing"
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
                onWheel={handleWheel}
                onClick={handleCanvasClick}
              />
              <div className="absolute bottom-2 left-2 z-10 text-[9px] font-mono text-slate-400 bg-white/95 border border-slate-200 px-2 py-0.5 rounded">
                CONTAIN_ALL_MUTUAL_BERTHS_WANDERING_POINTS
              </div>
            </div>

            {/* Right Canvas: Cleaned after processing */}
            <div className="relative h-full flex flex-col bg-slate-50">
              <div className="absolute top-3 left-3 z-10 px-2.5 py-1 bg-white/95 border border-slate-200 rounded text-[10px] font-bold font-mono text-slate-800 flex items-center gap-1.5 shadow-sm backdrop-blur-md uppercase tracking-wider">
                <span className="w-2 h-2 rounded-full bg-sky-500 animate-pulse"></span>
                OPTIMIZED CLEANED TRAJECTORY / 降噪平滑后航线
              </div>
              <canvas
                id="canvas-right"
                ref={canvasRefRight}
                width={500}
                height={450}
                className="w-full h-full cursor-grab active:cursor-grabbing"
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
                onWheel={handleWheel}
                onClick={handleCanvasClick}
              />
              <div className="absolute bottom-2 left-2 z-10 text-[9px] font-mono text-slate-400 bg-white/95 border border-slate-200 px-2 py-0.5 rounded">
                WANDERING_REMOVED_TIMESTAMPS_FORWARDED
              </div>
            </div>
          </div>
        ) : (
          /* Overlay Single Map View */
          <div className="relative w-full h-full bg-slate-50">
            <div className="absolute top-3 left-3 z-10 flex flex-col gap-2">
              <div className="px-2.5 py-1 bg-white/95 border border-slate-200 rounded text-[10px] font-bold font-mono text-slate-800 flex items-center gap-1.5 shadow-sm backdrop-blur-md uppercase tracking-wider w-fit">
                <span className="w-2 h-2 rounded-full bg-sky-500 animate-pulse"></span>
                MAP_OVERLAY_COMPARATIVE_MODE / 轨迹并合叠加对比
              </div>
              <div className="flex flex-wrap gap-2.5 text-[9px] font-mono bg-white/95 border border-slate-200 px-3 py-1.5 rounded shadow-sm backdrop-blur-md">
                <span className="text-sky-600 font-bold">● CLEANED LINE</span>
                <span className="text-slate-500 font-bold">- - RAW BOUND</span>
                <span className="text-red-500 font-bold">● REMOVED EXCEPTION_POINT</span>
              </div>
            </div>

            <canvas
              id="canvas-single"
              ref={canvasRefSingle}
              width={1000}
              height={450}
              className="w-full h-full cursor-grab active:cursor-grabbing"
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseUp}
              onWheel={handleWheel}
              onClick={handleCanvasClick}
            />
          </div>
        )}

        {/* Hover interaction quick tip overlay */}
        <div className="absolute bottom-3 right-3 z-10 px-2.5 py-1.5 bg-white/90 border border-slate-200 backdrop-blur-md text-slate-700 text-[10px] rounded select-none pointer-events-none flex items-center gap-1.5 uppercase font-mono tracking-wider shadow-sm">
          <Edit3 className="w-3.5 h-3.5 text-sky-500 animate-pulse" />
          <span className="text-slate-500">Drag to Pan &bull; Scroll to Zoom &bull; Click point to annotate</span>
        </div>
      </div>

      {/* Floating Canvas Tooltip Component */}
      {tooltip && tooltip.show && (
        <div
          className="absolute z-50 p-3 bg-white text-slate-700 text-xs font-mono rounded border border-slate-200 shadow-xl backdrop-blur-md max-w-64"
          style={{
            left: `${tooltip.x}px`,
            top: `${tooltip.y}px`,
            transform: 'translate(-50%, -100%)',
          }}
        >
          <div className="flex items-center justify-between border-b border-slate-150 pb-1.5 mb-2 gap-4">
            <span className="font-bold">
              {tooltip.type === 'removed' ? (
                <span className="text-rose-600 flex items-center gap-1">
                  <AlertCircle className="w-3 h-3 animate-pulse" /> TARGET_REMOVED (徘徊)
                </span>
              ) : tooltip.type === 'cleaned' ? (
                <span className="text-sky-600 flex items-center gap-1">
                  🟢 TARGET_CLEANED (已保留)
                </span>
              ) : (
                <span className="text-blue-700">🟢 TARGET_RAW</span>
              )}
            </span>
            <span className="text-[10px] text-slate-400">
              #IDX_{tooltip.point.originalIndex}
            </span>
          </div>

          <div className="space-y-1 text-[11px]">
            <p className="flex justify-between gap-4"><span className="text-slate-400">TIMESTAMP:</span> <span className="text-slate-600">{new Date(tooltip.point.postime).toISOString().replace('T', ' ').substring(0, 19)}</span></p>
            <p className="flex justify-between"><span className="text-slate-400">LNG (经度):</span> <span className="text-sky-600 font-bold">{tooltip.point.lon.toFixed(5)}°E</span></p>
            <p className="flex justify-between"><span className="text-slate-400">LAT (纬度):</span> <span className="text-sky-600 font-bold">{tooltip.point.lat.toFixed(5)}°N</span></p>
            <p className="flex justify-between"><span className="text-slate-400">SOG (航速):</span> <span className={`${tooltip.point.sog < 1.0 ? 'text-rose-500' : 'text-emerald-600'} font-bold`}>{tooltip.point.sog.toFixed(1)} kn</span></p>
            {tooltip.point.cog !== undefined && (
              <p className="flex justify-between"><span className="text-slate-400">航向 (COG):</span> <span className="text-slate-600">{tooltip.point.cog}°</span></p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
