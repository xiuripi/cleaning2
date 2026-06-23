/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect } from 'react';
import { AISPoint, VoyageAnalysisResult, VoyageSegment, TrajectoryAnnotation, CleaningMetrics } from './types';
import { generateVesselMockData, calculateMetrics } from './dataGenerator';
import { cleanAISRoute, CleaningParameters, getProjectionDetails, MergedSegment, ProjectionAnalysisResult } from './utils/cleanEngine';
import { loadVoyagePointsFromCsv } from './utils/csvVoyageLoader';
import TrajectoryMap from './components/TrajectoryMap';
import MetricsDashboard from './components/MetricsDashboard';
import ReportTemplate from './components/ReportTemplate';
import FileImporter from './components/FileImporter';
import {
  Ship,
  Compass,
  Filter,
  Trash2,
  Calendar,
  Layers,
  Settings,
  Bookmark,
  Share2,
  Download,
  BookOpen,
  ClipboardList,
  MapPin,
  Check,
  AlertTriangle,
  History,
  Info,
  ChevronDown,
  ChevronUp,
  Eye,
  Activity,
  TrendingDown,
  Search
} from 'lucide-react';

function sortPointsByTime(points: AISPoint[]) {
  return [...points].sort((a, b) => a.postime.getTime() - b.postime.getTime());
}

function lowerBoundByTime(points: AISPoint[], targetMs: number) {
  let left = 0;
  let right = points.length;

  while (left < right) {
    const mid = left + Math.floor((right - left) / 2);
    if (points[mid].postime.getTime() < targetMs) {
      left = mid + 1;
    } else {
      right = mid;
    }
  }

  return left;
}

function upperBoundByTime(points: AISPoint[], targetMs: number) {
  let left = 0;
  let right = points.length;

  while (left < right) {
    const mid = left + Math.floor((right - left) / 2);
    if (points[mid].postime.getTime() <= targetMs) {
      left = mid + 1;
    } else {
      right = mid;
    }
  }

  return left;
}

function groupPointsByMmsi(points: AISPoint[]) {
  const grouped = new Map<string, AISPoint[]>();

  points.forEach((point) => {
    const key = String(point.mmsi);
    const bucket = grouped.get(key);
    if (bucket) {
      bucket.push(point);
    } else {
      grouped.set(key, [point]);
    }
  });

  grouped.forEach((bucket, key) => {
    grouped.set(key, sortPointsByTime(bucket));
  });

  return grouped;
}

function slicePointsByVoyageWindow(points: AISPoint[], voyage: VoyageSegment | null) {
  if (!voyage || voyage.voyage_id === 'default_slice_all') {
    return points;
  }

  const startIndex = lowerBoundByTime(points, voyage.start_time.getTime());
  const endIndex = upperBoundByTime(points, voyage.end_time.getTime());
  return points.slice(startIndex, endIndex);
}

const RID_ALIGNMENT_MIN_COVERAGE = 0.9;

export default function App() {
  const buildUploadedSegmentsFromAnalysis = (
    points: AISPoint[],
    analysis: VoyageAnalysisResult | null,
  ): MergedSegment[] => {
    if (!analysis || points.length === 0) return [];

    const sortedPoints = [...points].sort((a, b) => a.postime.getTime() - b.postime.getTime());
    const segments: MergedSegment[] = [];

    analysis.wanderingSegments.forEach((segment) => {
      if (!segment.wanderingStart || !segment.wanderingEnd) return;

      const startIndex = sortedPoints.findIndex(
        (point) => point.postime.getTime() >= segment.wanderingStart!.getTime(),
      );
      let endIndex = -1;
      for (let i = sortedPoints.length - 1; i >= 0; i--) {
        if (sortedPoints[i].postime.getTime() <= segment.wanderingEnd.getTime()) {
          endIndex = i;
          break;
        }
      }

      if (startIndex === -1 || endIndex === -1 || endIndex < startIndex) {
        return;
      }

      segments.push({
        startIndex,
        endIndex,
        startTime: sortedPoints[startIndex].postime,
        endTime: sortedPoints[endIndex].postime,
        durationSeconds: Math.max(
          segment.durationSeconds,
          (sortedPoints[endIndex].postime.getTime() - sortedPoints[startIndex].postime.getTime()) / 1000,
        ),
        pointCount: Math.max(segment.pointCount, endIndex - startIndex + 1),
      });
    });

    return segments;
  };

  const selectImportedCleanedVoyagePoints = (
    points: AISPoint[] | undefined,
    mmsi: string | number,
    voyage: VoyageSegment | null,
    originalVoyagePoints: AISPoint[] = [],
  ) => {
    if (!points || points.length === 0) return [];

    const byMmsi = sortPointsByTime(
      points.filter((point) => String(point.mmsi) === String(mmsi)),
    );

    const timeWindowPoints = slicePointsByVoyageWindow(byMmsi, voyage);

    const originalRidSet = new Set(
      originalVoyagePoints
        .map((point) => point.rid)
        .filter((rid): rid is string => typeof rid === 'string' && rid.length > 0),
    );

    if (originalRidSet.size > 0) {
      const ridMatched = timeWindowPoints.filter(
        (point) => point.rid !== undefined && originalRidSet.has(point.rid),
      );

      const ridCoverageBase = timeWindowPoints.length;
      const ridCoverage = ridCoverageBase > 0 ? ridMatched.length / ridCoverageBase : 0;

      if (ridMatched.length > 0 && (ridCoverageBase === 0 || ridCoverage >= RID_ALIGNMENT_MIN_COVERAGE)) {
        return ridMatched;
      }
    }

    return timeWindowPoints;
  };

  // 1. Core Data State (loaded with demo data by default)
  const defaultData = useMemo(() => generateVesselMockData(), []);
  const [berthCalls, setBerthCalls] = useState<VoyageSegment[]>(defaultData.berthCalls);
  const [originalPoints, setOriginalPoints] = useState<AISPoint[]>(defaultData.originalPoints);
  
  // Custom uploaded state or override state
  const [isUsingDemoData, setIsUsingDemoData] = useState<boolean>(true);
  const [importedCleanedPoints, setImportedCleanedPoints] = useState<AISPoint[] | undefined>(undefined);
  const [uploadedVoyageAnalyses, setUploadedVoyageAnalyses] = useState<VoyageAnalysisResult[] | undefined>(undefined);
  const [originalCsvFile, setOriginalCsvFile] = useState<File | undefined>(undefined);
  const [cleanedCsvFile, setCleanedCsvFile] = useState<File | undefined>(undefined);

  // 2. Interactive Selection State
  const [selectedMmsi, setSelectedMmsi] = useState<string | number>(413241000);
  const [selectedVoyageId, setSelectedVoyageId] = useState<string>("LEG-COSCO-202601");
  const [mmsiSearchInput, setMmsiSearchInput] = useState<string>("");
  const [selectedVoyageNameInput, setSelectedVoyageNameInput] = useState<string>("Shanghai-Ningbo Anchorage Case");
  
  // Filtering scope (points of selected voyage mmsi)
  const [timeMinSlider, setTimeMinSlider] = useState<number>(0);
  const [timeMaxSlider, setTimeMaxSlider] = useState<number>(100); // represents percentage of voyage points

  // Tabs navigation
  const [activeTab, setActiveTab] = useState<'map' | 'table' | 'report'>('map');
  const [mapMode, setMapMode] = useState<'side-by-side' | 'overlay'>('side-by-side');
  const [showProjectionAnalysis, setShowProjectionAnalysis] = useState<boolean>(false);
  const [hoveredChartPointIndex, setHoveredChartPointIndex] = useState<number | null>(null);
  const [annotationGroupFilter, setAnnotationGroupFilter] = useState<'all' | 'sensor_error' | 'valid_anchorage' | 'turning_point' | 'custom'>('all');

  // Layout foldability states
  const [isFileImporterCollapsed, setIsFileImporterCollapsed] = useState<boolean>(true);
  const [isAnnotationCollapsed, setIsAnnotationCollapsed] = useState<boolean>(false);

  // 3. Backtracking Cleaning Parameters (sliders fine-tuning)
  const [cleanParams, setCleanParams] = useState<CleaningParameters>({
    minWanderingDurationMinutes: 30,
    minWanderingPoints: 3,
    backtrackRatio: 0.98,
    sogThresholdKnots: 1.0,
    sogRatioThreshold: 0.5
  });

  // 4. Annotations and Bookmarks State (persisted via localStorage)
  const [annotations, setAnnotations] = useState<TrajectoryAnnotation[]>(() => {
    const saved = localStorage.getItem('ais_trajectory_annotations');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        return parsed.map((a: any) => ({ ...a, createdAt: new Date(a.createdAt) }));
      } catch (e) {
        console.error(e);
      }
    }
    return [
      {
        id: 'ann-1',
        mmsi: 413241000,
        voyage_idToLink: 'LEG-COSCO-202601',
        lat: 30.505,
        lon: 121.512,
        comment: '洋山港候潮停滞点，属于正常的排队等候，已被反向推算剔除。',
        category: 'valid_anchorage',
        createdAt: new Date('2026-06-12T10:00:00Z')
      }
    ];
  });

  // State to support adding a new annotation on clicked map coordinate
  const [newAnnotationForm, setNewAnnotationForm] = useState<{
    lat: number;
    lon: number;
    comment: string;
    category: 'sensor_error' | 'valid_anchorage' | 'turning_point' | 'custom';
  } | null>(null);

  const [mmsiSuggestions, setMmsiSuggestions] = useState<string[]>([]);
  const [hoveredPointInfo, setHoveredPointInfo] = useState<AISPoint | null>(null);

  const selectVoyageSegment = (voyage: VoyageSegment) => {
    setSelectedMmsi(voyage.mmsi);
    setMmsiSearchInput(String(voyage.mmsi));
    setSelectedVoyageId(voyage.voyage_id);
    setSelectedVoyageNameInput(voyage.voyage_name || voyage.voyage_id);
    setMmsiSuggestions([]);
  };

  // Save annotations to localStorage
  useEffect(() => {
    localStorage.setItem('ais_trajectory_annotations', JSON.stringify(annotations));
  }, [annotations]);

  // Handle new uploaded dataset
  const handleDataImported = (data: {
    originalPoints: AISPoint[];
    berthCalls: VoyageSegment[];
    importedCleanedPoints?: AISPoint[];
    uploadedVoyageAnalyses?: VoyageAnalysisResult[];
    originalCsvFile?: File;
    cleanedCsvFile?: File;
  }) => {
    setIsUsingDemoData(false);
    if (!data.originalCsvFile) {
      setOriginalPoints(data.originalPoints);
    } else {
      setOriginalPoints([]);
    }
    setBerthCalls(data.berthCalls);
    if (!data.cleanedCsvFile) {
      setImportedCleanedPoints(data.importedCleanedPoints);
    } else {
      setImportedCleanedPoints(undefined);
    }
    setUploadedVoyageAnalyses(data.uploadedVoyageAnalyses);
    setOriginalCsvFile(data.originalCsvFile);
    setCleanedCsvFile(data.cleanedCsvFile);

    // Auto-select first found vessel
    if (data.berthCalls.length > 0) {
      selectVoyageSegment(data.berthCalls[0]);
    } else if (data.originalPoints.length > 0) {
      const firstMmsi = data.originalPoints[0].mmsi;
      setSelectedMmsi(firstMmsi);
      setMmsiSearchInput(String(firstMmsi));
      setSelectedVoyageId('imported_all');
      setSelectedVoyageNameInput('All Imported Points');
    }
    setErrorAlert(null);
  };

  const [errorAlert, setErrorAlert] = useState<string | null>(null);

  const authoritativeVoyages = useMemo<VoyageSegment[]>(() => {
    if (berthCalls.length > 0) {
      return berthCalls;
    }

    if (uploadedVoyageAnalyses && uploadedVoyageAnalyses.length > 0) {
      return uploadedVoyageAnalyses.map((analysis) => ({
        voyage_id: analysis.voyage_id,
        voyage_name: analysis.voyage_name,
        mmsi: analysis.mmsi,
        start_time: analysis.start_time,
        end_time: analysis.end_time,
      }));
    }

    return [];
  }, [berthCalls, uploadedVoyageAnalyses]);

  // 5. Gather MMSI list based on active database
  const mmsiList = useMemo(() => {
    const list = new Set<(string | number)>();
    authoritativeVoyages.forEach(b => list.add(b.mmsi));
    originalPoints.forEach(p => list.add(p.mmsi));
    importedCleanedPoints?.forEach(p => list.add(p.mmsi));
    return Array.from(list);
  }, [authoritativeVoyages, importedCleanedPoints, originalPoints]);

  // Autocomplete suggestions
  useEffect(() => {
    if (mmsiSearchInput.trim() === "") {
      setMmsiSuggestions([]);
    } else {
      const filtered = mmsiList
        .map(String)
        .filter(id => id.includes(mmsiSearchInput));
      setMmsiSuggestions(filtered);
    }
  }, [mmsiSearchInput, mmsiList]);

  const voyageNameSuggestions = useMemo(() => {
    const query = selectedVoyageNameInput.trim().toLowerCase();
    if (!query || authoritativeVoyages.length === 0) {
      return [];
    }

    return authoritativeVoyages
      .filter(v => {
        const voyageName = v.voyage_name?.toLowerCase() || '';
        const voyageId = v.voyage_id.toLowerCase();
        return voyageName.includes(query) || voyageId.includes(query);
      })
      .slice(0, 8);
  }, [authoritativeVoyages, selectedVoyageNameInput]);

  // 6. Get Voyages belonging to the selected MMSI
  const voyagesForSelectedMmsi = useMemo(() => {
    const subset = authoritativeVoyages.filter(b => String(b.mmsi) === String(selectedMmsi));
    // If no explicit berth slice is imported, we treat entire ship history as a fallback "single voyage"
    if (subset.length === 0) {
      return [{
        voyage_id: 'default_slice_all',
        voyage_name: 'All Imported Points',
        mmsi: selectedMmsi,
        start_time: new Date('2020-01-01T00:00:00Z'),
        end_time: new Date('2030-01-01T00:00:00Z')
      }];
    }
    return subset;
  }, [authoritativeVoyages, selectedMmsi]);

  // Keep selectedVoyageId in sync when MMSI changes
  useEffect(() => {
    if (voyagesForSelectedMmsi.length > 0) {
      const found = voyagesForSelectedMmsi.some(v => v.voyage_id === selectedVoyageId);
      if (!found) {
        setSelectedVoyageId(voyagesForSelectedMmsi[0].voyage_id);
      }
    }
  }, [selectedMmsi, voyagesForSelectedMmsi]);

  const activeVoyageReference = useMemo(
    () => voyagesForSelectedMmsi.find(v => v.voyage_id === selectedVoyageId) || null,
    [selectedVoyageId, voyagesForSelectedMmsi],
  );

  const selectedUploadedAnalysis = useMemo(() => {
    if (!uploadedVoyageAnalyses || uploadedVoyageAnalyses.length === 0) return null;
    if (!activeVoyageReference) return null;

    return uploadedVoyageAnalyses.find(analysis => {
      const sameMmsi = String(analysis.mmsi) === String(selectedMmsi);
      const sameVoyageId = analysis.voyage_id === activeVoyageReference.voyage_id;
      const sameTimeRange =
        analysis.start_time.getTime() === activeVoyageReference.start_time.getTime()
        && analysis.end_time.getTime() === activeVoyageReference.end_time.getTime();

      return sameMmsi && (sameVoyageId || sameTimeRange);
    }) || null;
  }, [activeVoyageReference, selectedMmsi, uploadedVoyageAnalyses]);

  const originalPointsByMmsi = useMemo(
    () => groupPointsByMmsi(originalPoints),
    [originalPoints],
  );

  const cleanedPointsByMmsi = useMemo(
    () => groupPointsByMmsi(importedCleanedPoints ?? []),
    [importedCleanedPoints],
  );

  useEffect(() => {
    const selectedVoyage = voyagesForSelectedMmsi.find(v => v.voyage_id === selectedVoyageId);
    if (selectedVoyage) {
      setSelectedVoyageNameInput(selectedVoyage.voyage_name || selectedVoyage.voyage_id);
    }
  }, [selectedVoyageId, voyagesForSelectedMmsi]);

  useEffect(() => {
    let cancelled = false;

    const loadVoyageData = async () => {
      if (!activeVoyageReference) {
        return;
      }

      const voyageWindow = activeVoyageReference.voyage_id === 'default_slice_all'
        ? {}
        : {
            startTime: activeVoyageReference.start_time,
            endTime: activeVoyageReference.end_time,
          };

      if (originalCsvFile) {
        const points = await loadVoyagePointsFromCsv(originalCsvFile, {
          mmsi: selectedMmsi,
          ...voyageWindow,
        });

        if (!cancelled) {
          setOriginalPoints(points);
        }
      }

      if (cleanedCsvFile) {
        const points = await loadVoyagePointsFromCsv(cleanedCsvFile, {
          mmsi: selectedMmsi,
          ...voyageWindow,
        });

        if (!cancelled) {
          setImportedCleanedPoints(points);
        }
      }
    };

    void loadVoyageData();

    return () => {
      cancelled = true;
    };
  }, [activeVoyageReference, cleanedCsvFile, originalCsvFile, selectedMmsi]);

  // 7. Extract the exact segment for comparative modeling
  const activeVoyagePoints = useMemo(() => {
    const byMmsi = originalPointsByMmsi.get(String(selectedMmsi)) ?? [];
    return slicePointsByVoyageWindow(byMmsi, activeVoyageReference);
  }, [activeVoyageReference, originalPointsByMmsi, selectedMmsi]);

  // Reset or constrain time slider ranges when active segment changes
  useEffect(() => {
    setTimeMinSlider(0);
    setTimeMaxSlider(100);
  }, [selectedVoyageId, selectedMmsi]);

  // Slider constrained indices
  const originalPointsSubset = useMemo(() => {
    if (activeVoyagePoints.length === 0) return [];
    const minIdx = Math.floor((timeMinSlider / 100) * (activeVoyagePoints.length - 1));
    const maxIdx = Math.ceil((timeMaxSlider / 100) * (activeVoyagePoints.length - 1));
    return activeVoyagePoints.slice(minIdx, Math.max(minIdx + 1, maxIdx + 1));
  }, [activeVoyagePoints, timeMinSlider, timeMaxSlider]);

  const cleanedRidReferencePoints = useMemo(
    () => (timeMinSlider === 0 && timeMaxSlider === 100 ? activeVoyagePoints : originalPointsSubset),
    [activeVoyagePoints, originalPointsSubset, timeMinSlider, timeMaxSlider],
  );

  const cleanedVoyagePoints = useMemo(() => {
    const byMmsi = cleanedPointsByMmsi.get(String(selectedMmsi)) ?? [];
    if (!activeVoyageReference || activeVoyageReference.voyage_id === 'default_slice_all') {
      return byMmsi;
    }

    return selectImportedCleanedVoyagePoints(
      byMmsi,
      selectedMmsi,
      activeVoyageReference,
      cleanedRidReferencePoints,
    );
  }, [activeVoyageReference, cleanedPointsByMmsi, cleanedRidReferencePoints, selectedMmsi]);

  const sliceStartPoint = useMemo(() => {
    if (activeVoyagePoints.length === 0) return null;
    const minIdx = Math.floor((timeMinSlider / 100) * (activeVoyagePoints.length - 1));
    return activeVoyagePoints[minIdx] || null;
  }, [activeVoyagePoints, timeMinSlider]);

  const sliceEndPoint = useMemo(() => {
    if (activeVoyagePoints.length === 0) return null;
    const maxIdx = Math.ceil((timeMaxSlider / 100) * (activeVoyagePoints.length - 1));
    return activeVoyagePoints[maxIdx] || null;
  }, [activeVoyagePoints, timeMaxSlider]);

  const isFullVoyageSlice = timeMinSlider === 0 && timeMaxSlider === 100;

  // 8. Cleaning Pipeline execution
  const { originalWithWanderingMarked, cleanedPoints, removedPeriods } = useMemo(() => {
    if (originalPointsSubset.length === 0) {
      return { originalWithWanderingMarked: [], cleanedPoints: [], removedPeriods: [] };
    }

    const uploadedRemovedPeriods = isFullVoyageSlice
      ? buildUploadedSegmentsFromAnalysis(originalPointsSubset, selectedUploadedAnalysis)
      : [];

    const analysisDrivenMask = new Array(originalPointsSubset.length).fill(false);
    uploadedRemovedPeriods.forEach((segment) => {
      for (let i = segment.startIndex; i <= segment.endIndex; i++) {
        analysisDrivenMask[i] = true;
      }
    });

    // Mode A: uploaded voyage analysis becomes the authoritative wandering overlay.
    if (selectedUploadedAnalysis && isFullVoyageSlice) {
      const rawWithWandering = originalPointsSubset.map((point, index) => ({
        ...point,
        isWandering: analysisDrivenMask[index],
      }));

      if (importedCleanedPoints) {
        return {
          originalWithWanderingMarked: rawWithWandering,
          cleanedPoints: cleanedVoyagePoints,
          removedPeriods: uploadedRemovedPeriods,
        };
      }

      const computedFromOriginal = cleanAISRoute(originalPointsSubset, cleanParams);
      return {
        originalWithWanderingMarked: rawWithWandering,
        cleanedPoints: cleanedVoyagePoints.length > 0 ? cleanedVoyagePoints : computedFromOriginal.cleanedPoints,
        removedPeriods: uploadedRemovedPeriods,
      };
    }

    // Mode B: Already cleaned data imported from external sources
    if (importedCleanedPoints) {
      const matchPts = cleanedVoyagePoints;

      // Compare originalPointsSubset to matchPts to flag which original points were dropped
      const cleanedTimes = new Set(matchPts.map(p => p.postime.getTime()));
      const cleanedRids = new Set(
        matchPts
          .map((point) => point.rid)
          .filter((rid): rid is string => typeof rid === 'string' && rid.length > 0),
      );
      const useRidAlignment = cleanedRids.size > 0 && originalPointsSubset.some((point) => !!point.rid);
      const rawWithWandering = originalPointsSubset.map(pt => ({
        ...pt,
        isWandering: useRidAlignment
          ? !(pt.rid !== undefined && cleanedRids.has(pt.rid))
          : !cleanedTimes.has(pt.postime.getTime()) && pt.sog < paramsToMatchSpeedLimit()
      }));

      return {
        originalWithWanderingMarked: rawWithWandering,
        cleanedPoints: matchPts,
        removedPeriods: [] // empty as it is imported pre-cleaned
      };
    }

    // Mode C: Local Dynamic Backtracking Engine runs instantly in browser!
    function paramsToMatchSpeedLimit() {
      return cleanParams.sogThresholdKnots;
    }

    return cleanAISRoute(originalPointsSubset, cleanParams);
  }, [
    originalPointsSubset,
    cleanParams,
    importedCleanedPoints,
    isFullVoyageSlice,
    activeVoyageReference,
    selectedMmsi,
    selectedUploadedAnalysis,
    cleanedVoyagePoints,
  ]);

  // 9. Quantitative performance indices
  const metrics: CleaningMetrics | null = useMemo(() => {
    if (originalWithWanderingMarked.length === 0 || cleanedPoints.length === 0) return null;

    const computedMetrics = calculateMetrics(originalWithWanderingMarked, cleanedPoints);
    computedMetrics.voyageId = selectedVoyageId;
    computedMetrics.voyageName = voyagesForSelectedMmsi.find(v => v.voyage_id === selectedVoyageId)?.voyage_name;
    computedMetrics.metricsSource = 'computed';

    if (!selectedUploadedAnalysis || !isFullVoyageSlice) {
      return computedMetrics;
    }

    const wanderingStarts = selectedUploadedAnalysis.wanderingSegments
      .map(segment => segment.wanderingStart)
      .filter((value): value is Date => value instanceof Date);
    const wanderingEnds = selectedUploadedAnalysis.wanderingSegments
      .map(segment => segment.wanderingEnd)
      .filter((value): value is Date => value instanceof Date);

    const originalDurationSeconds = Math.max(
      0,
      (selectedUploadedAnalysis.end_time.getTime() - selectedUploadedAnalysis.start_time.getTime()) / 1000,
    );
    const cleanedDurationSeconds = Math.max(
      0,
      originalDurationSeconds - selectedUploadedAnalysis.totalWanderingDurationSeconds,
    );
    const durationReductionPercent = originalDurationSeconds > 0
      ? (selectedUploadedAnalysis.totalWanderingDurationSeconds / originalDurationSeconds) * 100
      : 0;
    const deletedPointsCount = selectedUploadedAnalysis.totalWanderingPointCount;
    const cleanedPointsCount = Math.max(
      0,
      computedMetrics.originalPointsCount - deletedPointsCount,
    );

    return {
      ...computedMetrics,
      voyageId: selectedUploadedAnalysis.voyage_id,
      voyageName: selectedUploadedAnalysis.voyage_name,
      deletedPointsCount,
      cleanedPointsCount,
      originalDurationSeconds,
      cleanedDurationSeconds,
      durationReductionPercent,
      maxTurningAngleDeg: selectedUploadedAnalysis.maxTurningAngleDeg ?? computedMetrics.maxTurningAngleDeg,
      turningPointIndex: selectedUploadedAnalysis.turningPointIndex ?? computedMetrics.turningPointIndex,
      turningPointTime: selectedUploadedAnalysis.turningPointTime ?? computedMetrics.turningPointTime,
      wanderingStartTime: wanderingStarts.length > 0 ? new Date(Math.min(...wanderingStarts.map(date => date.getTime()))) : undefined,
      wanderingEndTime: wanderingEnds.length > 0 ? new Date(Math.max(...wanderingEnds.map(date => date.getTime()))) : undefined,
      metricsSource: 'hybrid',
    };
  }, [
    cleanedPoints,
    isFullVoyageSlice,
    originalWithWanderingMarked,
    selectedUploadedAnalysis,
    selectedVoyageId,
    voyagesForSelectedMmsi,
  ]);

  // 9b. Dynamic calculation of deep projection diagnostic variables (Active ondemand)
  const projectionAnalysisResult = useMemo(() => {
    if (!showProjectionAnalysis || originalPointsSubset.length === 0) return null;
    const baseResult = getProjectionDetails(originalPointsSubset, cleanParams);
    if (!baseResult) return null;

    if (!selectedUploadedAnalysis || !isFullVoyageSlice || removedPeriods.length === 0) {
      return baseResult;
    }

    return {
      ...baseResult,
      points: baseResult.points.map((point, index) => ({
        ...point,
        isWandering: removedPeriods.some(
          segment => index >= segment.startIndex && index <= segment.endIndex,
        ),
      })),
      wanderingSegments: removedPeriods,
    };
  }, [
    cleanParams,
    isFullVoyageSlice,
    originalPointsSubset,
    removedPeriods,
    selectedUploadedAnalysis,
    showProjectionAnalysis,
  ]);

  // Filter annotations based on chosen group/category
  const filteredAnnotations = useMemo(() => {
    return annotations.filter(ann => {
      if (annotationGroupFilter === 'all') return true;
      return ann.category === annotationGroupFilter;
    });
  }, [annotations, annotationGroupFilter]);

  // Handle map click coordinate annotations
  const handleMapPointClick = (lat: number, lon: number) => {
    setNewAnnotationForm({
      lat,
      lon,
      comment: '',
      category: 'sensor_error'
    });
  };

  const handleSaveAnnotation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAnnotationForm || !newAnnotationForm.comment.trim()) return;

    const newAnn: TrajectoryAnnotation = {
      id: 'ann-' + Date.now(),
      mmsi: selectedMmsi,
      voyage_idToLink: selectedVoyageId,
      lat: newAnnotationForm.lat,
      lon: newAnnotationForm.lon,
      comment: newAnnotationForm.comment,
      category: newAnnotationForm.category,
      createdAt: new Date()
    };

    setAnnotations(prev => [newAnn, ...prev]);
    setNewAnnotationForm(null);
  };

  const deleteAnnotation = (id: string) => {
    setAnnotations(prev => prev.filter(a => a.id !== id));
  };

  // Convert current bookmarks/annotations into JSON/CSV content downloads
  const exportAnnotations = (format: 'json' | 'csv') => {
    if (annotations.length === 0) return;
    let content = '';
    let mimeType = '';
    let filename = '';

    if (format === 'json') {
      content = JSON.stringify(annotations, null, 2);
      mimeType = 'application/json';
      filename = `AIS_Annotations_Export_${selectedMmsi}.json`;
    } else {
      // CSV
      const headers = 'id,mmsi,voyage_id,lat,lon,comment,category,createdAt\n';
      const rows = annotations.map(a => {
        return `"${a.id}","${a.mmsi}","${a.voyage_idToLink}",${a.lat},${a.lon},"${a.comment.replace(/"/g, '""')}","${a.category}","${a.createdAt.toISOString()}"`;
      }).join('\n');
      content = headers + rows;
      mimeType = 'text/csv;charset=utf-8;';
      filename = `AIS_Annotations_Export_${selectedMmsi}.csv`;
    }

    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // --- SVG PROJECTION DIAGNOSTIC HELPERS ---
  const chartPoints = useMemo(() => projectionAnalysisResult?.points || [], [projectionAnalysisResult]);
  const startPtNode = useMemo(() => projectionAnalysisResult?.startPoint || null, [projectionAnalysisResult]);
  const endPtNode = useMemo(() => projectionAnalysisResult?.endPoint || null, [projectionAnalysisResult]);
  const lineLengthMeters = useMemo(() => projectionAnalysisResult?.lineLength || 0, [projectionAnalysisResult]);

  const svgWidth = 840;
  const svgHeight = 220;
  const chartMargin = { top: 20, right: 30, bottom: 40, left: 75 };
  const innerWidth = svgWidth - chartMargin.left - chartMargin.right;
  const innerHeight = svgHeight - chartMargin.top - chartMargin.bottom;

  const yBounds = useMemo(() => {
    if (chartPoints.length === 0) return { min: 0, max: 100 };
    const yValues = chartPoints.map(p => p.projection);
    const maxYValues = chartPoints.map(p => p.maxProjection);
    const combinedMin = Math.min(...yValues);
    const combinedMax = Math.max(...maxYValues);
    const range = combinedMax - combinedMin || 100;
    return {
      min: Math.min(0, combinedMin - range * 0.05),
      max: combinedMax + range * 0.05
    };
  }, [chartPoints]);

  const getSvgX = (idx: number) => {
    if (chartPoints.length < 2) return chartMargin.left;
    return chartMargin.left + (idx / (chartPoints.length - 1)) * innerWidth;
  };

  const getSvgY = (val: number) => {
    const scale = innerHeight / (yBounds.max - yBounds.min || 1);
    return chartMargin.top + innerHeight - (val - yBounds.min) * scale;
  };

  const projPath = useMemo(() => {
    if (chartPoints.length === 0) return "";
    let path = "";
    chartPoints.forEach((p, i) => {
      const x = getSvgX(i);
      const yProj = getSvgY(p.projection);
      if (i === 0) {
        path = `M ${x} ${yProj}`;
      } else {
        path += ` L ${x} ${yProj}`;
      }
    });
    return path;
  }, [chartPoints, yBounds]);

  const maxProjPath = useMemo(() => {
    if (chartPoints.length === 0) return "";
    let path = "";
    chartPoints.forEach((p, i) => {
      const x = getSvgX(i);
      const yMax = getSvgY(p.maxProjection);
      if (i === 0) {
        path = `M ${x} ${yMax}`;
      } else {
        const prevX = getSvgX(i - 1);
        const prevYMax = getSvgY(chartPoints[i - 1].maxProjection);
        path += ` L ${prevX} ${prevYMax} L ${x} ${prevYMax} L ${x} ${yMax}`;
      }
    });
    return path;
  }, [chartPoints, yBounds]);

  const gridTicks = useMemo(() => {
    const ticks: number[] = [];
    const stepVal = (yBounds.max - yBounds.min) / 3;
    for (let j = 0; j <= 3; j++) {
      ticks.push(yBounds.min + j * stepVal);
    }
    return ticks;
  }, [yBounds]);

  const xTicks = useMemo(() => {
    const ticks: number[] = [];
    if (chartPoints.length > 1) {
      const xStep = Math.floor((chartPoints.length - 1) / 4);
      for (let k = 0; k <= 4; k++) {
        ticks.push(Math.min(chartPoints.length - 1, k * xStep));
      }
    }
    return ticks;
  }, [chartPoints]);

  const handleSvgMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (chartPoints.length === 0) return;
    const svgRect = e.currentTarget.getBoundingClientRect();
    const clientX = e.clientX - svgRect.left;
    const chartX = clientX - chartMargin.left;
    
    if (chartX >= 0 && chartX <= innerWidth) {
      const percent = chartX / innerWidth;
      const idx = Math.round(percent * (chartPoints.length - 1));
      if (idx >= 0 && idx < chartPoints.length) {
        setHoveredChartPointIndex(idx);
      }
    }
  };

  const handleSvgMouseLeave = () => {
    setHoveredChartPointIndex(null);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-700 flex flex-col font-sans select-none antialiased radar-mesh">
      {/* 1. Header Area with dynamic load options */}
      <header className="bg-white border-b border-slate-200 px-6 py-4 text-slate-850 relative shadow-sm backdrop-blur-sm">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-sky-50 rounded border border-sky-200 flex items-center justify-center shadow-xs">
              <Ship className="w-5 h-5 text-sky-600 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm md:text-base font-bold tracking-wider text-slate-900 uppercase font-sans">
                  AIS TRAJECTORY PROCESSOR v2.4 / 航向多源核对平台
                </h1>
                {isUsingDemoData && (
                  <span className="px-2 py-0.5 text-[9px] font-bold bg-sky-50 text-sky-700 border border-sky-200 rounded-md uppercase tracking-wider">
                    DEMO ACTIVE
                  </span>
                )}
              </div>
              <p className="text-[10px] text-slate-500 font-mono uppercase tracking-widest mt-0.5">
                Marine Traffic Analytics & Anomaly Detection • 船舶轨迹清洗与可视化分析
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 self-stretch md:self-auto">
            {/* Quick reset to Demo Data */}
            {!isUsingDemoData && (
              <button
                onClick={() => {
                  setBerthCalls(defaultData.berthCalls);
                  setOriginalPoints(defaultData.originalPoints);
                  setImportedCleanedPoints(undefined);
                  setUploadedVoyageAnalyses(undefined);
                  setOriginalCsvFile(undefined);
                  setCleanedCsvFile(undefined);
                  setIsUsingDemoData(true);
                  selectVoyageSegment(defaultData.berthCalls[0]);
                }}
                className="px-3.5 py-1.5 bg-white hover:bg-slate-50 text-sky-600 hover:text-sky-700 rounded border border-slate-300 text-[11px] font-bold tracking-wider uppercase cursor-pointer transition flex items-center gap-1.5 shadow-xs"
                title="加载系统预设的典型船舶航路数据"
              >
                <History className="w-3.5 h-3.5" />
                RELOAD PRESET
              </button>
            )}

            <div className="text-right text-[10px] text-slate-450 font-mono hidden md:block uppercase tracking-wider">
              <p>STATUS: <span className="text-sky-600 font-bold">● ONLINE SANDBOX</span></p>
              <p>ENGINE: Wasm Vector-Trajectory v2.4</p>
            </div>
          </div>
        </div>
      </header>

      {/* Main Panel Content Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 md:p-6 flex flex-col gap-6">
        
        {/* 2. Upload Area for external excel documents & Parameter Settings with Collapse mechanism */}
        <section className="relative">
          {isFileImporterCollapsed ? (
            <div 
              onClick={() => setIsFileImporterCollapsed(false)}
              className="bg-white border border-slate-200 hover:border-slate-300 rounded-xl px-5 py-3 shadow-xs cursor-pointer select-none flex items-center justify-between transition"
            >
              <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                <ChevronDown className="w-4 h-4 text-sky-600" />
                <span className="text-xs font-bold text-slate-800 font-mono uppercase tracking-wider">
                  AIS STREAM LOADER & PARAMETERS / 自助数据导入与算法参数调优 (已选择折叠)
                </span>
                {isUsingDemoData ? (
                  <span className="px-1.5 py-0.5 text-[9px] bg-sky-50 text-sky-700 border border-sky-100 rounded font-mono">
                    DEMO PRESET ACTIVE / 演练测试数据中
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 text-[9px] bg-emerald-50 text-emerald-700 border border-emerald-100 rounded font-mono">
                    USER STREAM ACTIVE / 自定义多源流装载
                  </span>
                )}
                {!importedCleanedPoints ? (
                  <span className="px-1.5 py-0.5 text-[9px] bg-amber-50 text-amber-700 border border-amber-100 rounded font-mono">
                    ALGORITHM ACTIVE / 动态调优已就绪
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 text-[9px] bg-indigo-50 text-indigo-700 border border-indigo-100 rounded font-mono">
                    GROUND TRUTH ACTIVE / 第三方对准开
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 text-xs text-sky-600 font-bold hover:text-sky-700">
                <span>展开数据上传与算法参数设置</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {/* Header inside open state */}
              <div className="flex items-center justify-between px-1">
                <div className="flex items-center gap-2">
                  <ChevronUp className="w-4 h-4 text-sky-600 animate-bounce" />
                  <span className="text-xs font-bold text-slate-800 font-mono uppercase tracking-wider">
                    AIS DATA STREAM LOADER & PARAMETERS / 自助数据导入与算法参数调优工作面板
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsFileImporterCollapsed(true)}
                  className="px-3 py-1.5 text-[10px] font-bold text-slate-500 hover:text-slate-800 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg shadow-2xs cursor-pointer transition flex items-center gap-1"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>收起并保存视图</span>
                </button>
              </div>

              {/* Layout Content Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
                {/* 3 cols for File Stream Upload */}
                <div className="lg:col-span-3 min-w-0">
                  <FileImporter onDataImported={handleDataImported} />
                </div>
                
                {/* 1 col for Parameter Tuning */}
                <div className="lg:col-span-1 bg-white border border-slate-200 rounded-xl p-5 shadow-xs flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                        <Settings className="w-4 h-4 text-amber-600 animate-spin-slow" />
                        ENGINE ALGORITHM / 参数调优
                      </h3>
                      <span className="p-0.5 px-1.5 text-[9px] bg-amber-50 text-amber-700 font-mono font-bold border border-amber-200 rounded">
                        REALTIME
                      </span>
                    </div>

                    {!importedCleanedPoints ? (
                      <div className="space-y-4 text-xs">
                        <div>
                          <div className="flex justify-between font-mono text-[10px] text-slate-500 mb-1">
                            <span className="font-semibold">1. 回溯比率 (Ratio):</span>
                            <span className="font-bold text-amber-700 bg-amber-50 px-1 rounded">{cleanParams.backtrackRatio}</span>
                          </div>
                          <input
                            type="range"
                            min="0.90"
                            max="1.0"
                            step="0.01"
                            value={cleanParams.backtrackRatio}
                            onChange={(e) => setCleanParams(prev => ({ ...prev, backtrackRatio: parseFloat(e.target.value) }))}
                            className="w-full h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-sky-600"
                          />
                        </div>

                        <div>
                          <div className="flex justify-between font-mono text-[10px] text-slate-500 mb-1">
                            <span className="font-semibold">2. 徘徊航速 (Knots):</span>
                            <span className="font-bold text-amber-700 bg-amber-50 px-1 rounded">{cleanParams.sogThresholdKnots} kn</span>
                          </div>
                          <input
                            type="range"
                            min="0.5"
                            max="3.0"
                            step="0.1"
                            value={cleanParams.sogThresholdKnots}
                            onChange={(e) => setCleanParams(prev => ({ ...prev, sogThresholdKnots: parseFloat(e.target.value) }))}
                            className="w-full h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-sky-600"
                          />
                        </div>

                        <div>
                          <div className="flex justify-between font-mono text-[10px] text-slate-500 mb-1">
                            <span className="font-semibold">3. 判定时限制:</span>
                            <span className="font-bold text-amber-700 bg-amber-50 px-1 rounded">{cleanParams.minWanderingDurationMinutes} m</span>
                          </div>
                          <input
                            type="range"
                            min="10"
                            max="120"
                            step="5"
                            value={cleanParams.minWanderingDurationMinutes}
                            onChange={(e) => setCleanParams(prev => ({ ...prev, minWanderingDurationMinutes: parseInt(e.target.value) }))}
                            className="w-full h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-sky-600"
                          />
                        </div>
                        
                        <p className="text-[10px] text-slate-400 font-serif leading-relaxed mt-1">
                          调整以上阈值可即时对船舶漂移、高频传感器噪噪或停泊徘徊段完成重算。
                        </p>
                      </div>
                    ) : (
                      <div className="bg-emerald-50 border border-emerald-250 rounded-lg p-3 text-xs">
                        <p className="font-bold text-emerald-800 flex items-center gap-1">
                          <Check className="w-4 h-4" /> GROUND TRUTH
                        </p>
                        <p className="text-[10px] text-slate-500 leading-normal mt-1">
                          已装载外部真值序列。默认算法设置悬空挂起以确保渲染精度一致。
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* 3. Core Workspace Slicing Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 items-start">
          
          {/* Controls Sidebar (Left 1 Col) */}
          <section className="lg:col-span-1 bg-white border border-slate-200 rounded-xl p-5 shadow-xs flex flex-col gap-6 self-start min-h-[500px]">
            {/* Filter Group: MMSI Auto-complete Search */}
            <div>
              <h3 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
                <Filter className="w-4 h-4 text-sky-600" />
                Step 1: SELECT ID / 检索船只 (MMSI)
              </h3>
              <div className="relative">
                <input
                  type="text"
                  placeholder="检索船只 MMSI..."
                  value={mmsiSearchInput}
                  onChange={(e) => {
                    setMmsiSearchInput(e.target.value);
                    // If perfect match typing
                    if (mmsiList.map(String).includes(e.target.value)) {
                      setSelectedMmsi(e.target.value);
                    }
                  }}
                  className="w-full text-xs text-slate-800 placeholder:text-slate-450 bg-slate-50 border border-slate-300 rounded px-3.5 py-2.5 font-mono focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500/20"
                />
                
                {/* Autocomplete list */}
                {mmsiSuggestions.length > 0 && (
                  <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-slate-200 rounded shadow-lg max-h-36 overflow-y-auto">
                    {mmsiSuggestions.map(id => (
                      <button
                        key={id}
                        onClick={() => {
                          setSelectedMmsi(id);
                          setMmsiSearchInput(id);
                          setMmsiSuggestions([]);
                        }}
                        className="w-full text-left font-mono px-3 py-2 text-xs hover:bg-slate-50 text-slate-600 hover:text-slate-900 border-b border-slate-100 last:border-0 cursor-pointer"
                      >
                        🚢 {id} {id === '413241000' ? '(COSCO)' : id === '413999123' ? '(MAERSK)' : ''}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Instant Select Toggle Carousel */}
              <div className="mt-3 flex flex-wrap gap-1.5">
                {mmsiList.slice(0, 4).map(id => (
                  <button
                    key={id}
                    onClick={() => {
                      setSelectedMmsi(id);
                      setMmsiSearchInput(String(id));
                    }}
                    className={`px-2.5 py-1 text-[10px] font-mono font-medium rounded border cursor-pointer transition ${
                      String(selectedMmsi) === String(id)
                        ? 'bg-sky-50 text-sky-700 border-sky-300 shadow-xs'
                        : 'bg-slate-50 text-slate-650 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    MMSI: {id}
                  </button>
                ))}
              </div>
            </div>

            {/* Filter Group: Voyage Sector Picker mapping berth periods */}
            <div>
              <h3 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-sky-600" />
                Step 2: SELECT VOYAGE / 划分航次
              </h3>
              <p className="text-[10px] text-slate-400 mb-2 font-mono uppercase">Lock segment by voyage_name or voyage_id:</p>

              <div className="relative mb-3">
                <div className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
                  <Search className="w-3.5 h-3.5" />
                </div>
                <input
                  type="text"
                  placeholder="Search voyage_name..."
                  value={selectedVoyageNameInput}
                  onChange={(e) => {
                    const nextValue = e.target.value;
                    setSelectedVoyageNameInput(nextValue);

                    const normalized = nextValue.trim().toLowerCase();
                    if (!normalized) return;

                    const exactMatch = authoritativeVoyages.find(v => {
                      const voyageName = v.voyage_name?.toLowerCase() || '';
                      return voyageName === normalized || v.voyage_id.toLowerCase() === normalized;
                    });

                    if (exactMatch) {
                      selectVoyageSegment(exactMatch);
                    }
                  }}
                  className="w-full text-xs text-slate-800 placeholder:text-slate-450 bg-slate-50 border border-slate-300 rounded pl-9 pr-3.5 py-2.5 font-mono focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500/20"
                />

                {voyageNameSuggestions.length > 0 && (
                  <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-slate-200 rounded shadow-lg max-h-44 overflow-y-auto">
                    {voyageNameSuggestions.map((voyage) => (
                      <button
                        key={`${voyage.mmsi}-${voyage.voyage_id}`}
                        onClick={() => selectVoyageSegment(voyage)}
                        className="w-full text-left px-3 py-2 text-xs hover:bg-slate-50 text-slate-600 hover:text-slate-900 border-b border-slate-100 last:border-0 cursor-pointer flex flex-col gap-0.5"
                      >
                        <span className="font-semibold text-slate-800">{voyage.voyage_name || voyage.voyage_id}</span>
                        <span className="font-mono text-[10px] text-slate-400">MMSI {voyage.mmsi} / {voyage.voyage_id}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <p className="text-[10px] text-slate-400 mb-2 font-mono uppercase">Reference Berth Calls for Current MMSI:</p>
              
              <div className="flex flex-col gap-2">
                {voyagesForSelectedMmsi.map((v) => (
                  <button
                    key={v.voyage_id}
                    onClick={() => selectVoyageSegment(v)}
                    className={`w-full text-left p-3 rounded border text-xs cursor-pointer transition flex flex-col gap-1 ${
                      selectedVoyageId === v.voyage_id
                        ? 'bg-sky-50/70 border-sky-300 shadow-xs text-sky-800'
                        : 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-600'
                    }`}
                  >
                    <div className="flex justify-between items-center w-full">
                      <span className="font-bold truncate">{v.voyage_name || v.voyage_id}</span>
                      {selectedVoyageId === v.voyage_id && (
                        <span className="text-[9px] font-bold tracking-widest text-[#ffffff] bg-sky-600 px-1.5 py-0.2 rounded uppercase">ACTIVE</span>
                      )}
                    </div>
                    <span className="text-[10px] text-slate-500 font-mono truncate">VOYAGE ID: {v.voyage_id}</span>
                    {v.voyage_id !== 'default_slice_all' ? (
                      <>
                        <span className="text-[10px] text-slate-400 font-mono">MMSI: {v.mmsi}</span>
                        <span className="text-[10px] text-slate-400 font-mono">
                          START: {new Date(v.start_time).toLocaleDateString()} {new Date(v.start_time).toTimeString().substring(0,5)}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono">
                          ARRIV: {new Date(v.end_time).toLocaleDateString()} {new Date(v.end_time).toTimeString().substring(0,5)}
                        </span>
                      </>
                    ) : (
                      <span className="text-[10px] text-amber-600 font-mono uppercase tracking-wider">AGGREGATED COORD BLOCKS</span>
                    )}
                  </button>
                ))}
              </div>
            </div>

            {/* Dynamic Slider Constraints */}
            <div>
              <h3 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <History className="w-4 h-4 text-sky-600" />
                  Step 3: TIME SLICE / 范围精选
                </span>
                <span className="text-[10px] bg-slate-100 border border-slate-250 px-2 py-0.5 rounded text-slate-700 font-mono">
                  {activeVoyagePoints.length} PTS
                </span>
              </h3>
              
              <div className="space-y-4 pt-2">
                <div>
                  <div className="flex justify-between text-[10px] text-slate-450 font-mono mb-1 uppercase">
                    <span>Slice Start (%):</span>
                    <span className="font-bold text-sky-600">{timeMinSlider}%</span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="90"
                    value={timeMinSlider}
                    onChange={(e) => {
                      const val = parseInt(e.target.value);
                      if (val < timeMaxSlider) {
                        setTimeMinSlider(val);
                      }
                    }}
                    className="w-full h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-sky-600"
                  />
                  {sliceStartPoint && (
                    <div className="text-[9px] text-slate-500 font-mono leading-none mt-1.5 bg-slate-50 px-1.5 py-1 rounded border border-slate-150 flex justify-between">
                      <span className="text-slate-400">起点时刻:</span>
                      <span className="font-semibold">{new Date(sliceStartPoint.postime).toLocaleString('zh-CN')}</span>
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex justify-between text-[10px] text-slate-450 font-mono mb-1 uppercase">
                    <span>Slice End (%):</span>
                    <span className="font-bold text-sky-600">{timeMaxSlider}%</span>
                  </div>
                  <input
                    type="range"
                    min="10"
                    max="100"
                    value={timeMaxSlider}
                    onChange={(e) => {
                      const val = parseInt(e.target.value);
                      if (val > timeMinSlider) {
                        setTimeMaxSlider(val);
                      }
                    }}
                    className="w-full h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-sky-600"
                  />
                  {sliceEndPoint && (
                    <div className="text-[9px] text-slate-500 font-mono leading-none mt-1.5 bg-slate-50 px-1.5 py-1 rounded border border-slate-150 flex justify-between">
                      <span className="text-slate-400">终点时刻:</span>
                      <span className="font-semibold">{new Date(sliceEndPoint.postime).toLocaleString('zh-CN')}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* Interactive Workboard (Right 3 Cols) */}
          <section className="lg:col-span-3 flex flex-col gap-6">
            
            {/* 3a. Cumulative Quantified Indicators dashboard */}
            <MetricsDashboard metrics={metrics} />

            {/* Navigation Tabs Bar */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between border border-slate-200 bg-white p-1 rounded-xl shadow-xs">
              <div className="flex flex-wrap gap-1.5 p-1">
                <button
                  onClick={() => setActiveTab('map')}
                  className={`px-4 py-2 font-semibold text-xs rounded-lg flex items-center gap-2 cursor-pointer transition ${
                    activeTab === 'map'
                      ? 'bg-sky-50 text-sky-700 border border-sky-200 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <Compass className="w-4 h-4" />
                  GIS 轨迹交互对比图层
                </button>
                <button
                  onClick={() => setActiveTab('table')}
                  className={`px-4 py-2 font-semibold text-xs rounded-lg flex items-center gap-2 cursor-pointer transition ${
                    activeTab === 'table'
                      ? 'bg-sky-50 text-sky-700 border border-sky-200 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <ClipboardList className="w-4 h-4" />
                  精细化数据流对照表
                </button>
                <button
                  onClick={() => setActiveTab('report')}
                  className={`px-4 py-2 font-semibold text-xs rounded-lg flex items-center gap-2 cursor-pointer transition ${
                    activeTab === 'report'
                      ? 'bg-sky-50 text-sky-700 border border-sky-200 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <BookOpen className="w-4 h-4" />
                  导出科研归档报告
                </button>
              </div>

              {/* Map Layout view toggles */}
              {activeTab === 'map' && (
                <div className="flex flex-wrap items-center gap-3 px-3 py-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] text-slate-400 uppercase font-bold font-mono tracking-wider">LAYOUT:</span>
                    <div className="bg-slate-100 p-0.5 rounded flex gap-0.5 border border-slate-200">
                      <button
                        onClick={() => setMapMode('side-by-side')}
                        className={`px-2.5 py-1 text-[10px] font-bold rounded cursor-pointer transition ${
                          mapMode === 'side-by-side'
                            ? 'bg-white text-sky-700 border border-slate-200 shadow-xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        分屏并列对比
                      </button>
                      <button
                        onClick={() => setMapMode('overlay')}
                        className={`px-2.5 py-1 text-[10px] font-bold rounded cursor-pointer transition ${
                          mapMode === 'overlay'
                            ? 'bg-white text-sky-700 border border-slate-200 shadow-xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        流线交叠
                      </button>
                    </div>
                  </div>

                  {/* Sidebar Toggle button as requested */}
                  <div className="h-4 w-[1px] bg-slate-200 hidden sm:block"></div>

                  <button
                    onClick={() => setIsAnnotationCollapsed(!isAnnotationCollapsed)}
                    className={`px-3 py-1 text-[10px] font-bold rounded border cursor-pointer transition flex items-center gap-1.5 ${
                      isAnnotationCollapsed
                        ? 'bg-sky-50 text-sky-700 border-sky-300 shadow-xs'
                        : 'bg-white/95 text-slate-600 border border-slate-305 hover:bg-slate-50'
                    }`}
                    title={isAnnotationCollapsed ? "展开右侧存档历史 📂" : "折叠右侧存档侧栏以获得最大地图交互空间 📐"}
                  >
                    <Bookmark className="w-3.5 h-3.5 text-sky-600" />
                    {isAnnotationCollapsed ? '展开批注存档 (显示侧栏)' : '最大化地图 (折叠侧栏)'}
                  </button>
                </div>
              )}
            </div>

            {/* TAB CONTAINER 1: MAP WORKSPACE */}
            {activeTab === 'map' && (
              <div className="flex flex-col gap-6">
                
                {/* Embedded dynamic form when user clicks trajectory point */}
                {newAnnotationForm && (
                  <div className="p-4 bg-amber-50 border border-amber-250 rounded-xl shadow-xs">
                    <h4 className="text-xs font-bold text-amber-850 flex items-center gap-1.5 mb-2.5 uppercase tracking-wider font-mono">
                      <MapPin className="w-4 h-4 text-amber-600 animate-bounce" />
                      对所选择坐标配置科研标绘 (Add GIS Annotation Marker)
                      <span className="font-mono text-[10px] px-2 py-0.5 bg-amber-100/80 text-amber-800 border border-amber-300/45 rounded ml-2">
                        {newAnnotationForm.lat.toFixed(5)}°N, {newAnnotationForm.lon.toFixed(5)}°E
                      </span>
                    </h4>

                    <form onSubmit={handleSaveAnnotation} className="flex flex-col md:flex-row gap-3 items-end">
                      <div className="flex-1 w-full">
                        <textarea
                          placeholder="输入航线异常成因或观测细节说明（例：避让锚泊大船游荡、传感器时间突跃偏离、气象风偏轨迹偏摆等）..."
                          value={newAnnotationForm.comment}
                          onChange={(e) => setNewAnnotationForm(prev => prev ? { ...prev, comment: e.target.value } : null)}
                          className="w-full text-xs text-slate-800 placeholder:text-slate-400 bg-white border border-slate-300 rounded p-2.5 focus:outline-none focus:border-amber-400 focus:ring-1 focus:ring-amber-500/25 font-sans"
                          rows={2}
                          required
                        />
                      </div>
                      
                      <div className="flex flex-col gap-1.5 w-full md:w-56">
                        <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest font-mono">Category / 标绘分类标识</label>
                        <select
                          value={newAnnotationForm.category}
                          onChange={(e) => setNewAnnotationForm(prev => prev ? { ...prev, category: e.target.value as any } : null)}
                          className="w-full text-xs text-slate-700 border border-slate-300 bg-white rounded p-2 focus:outline-none focus:border-amber-500 font-sans cursor-pointer"
                        >
                          <option value="sensor_error">传感器异常/跳点 (噪点噪波)</option>
                          <option value="valid_anchorage">正规锚泊摆动行为 (锚泊摆动)</option>
                          <option value="turning_point">高阶关键变向拐点 (尖峰变向)</option>
                          <option value="custom">其它自定义备注说明 (常规描述)</option>
                        </select>
                      </div>

                      <div className="flex gap-2 w-full md:w-auto">
                        <button
                          type="submit"
                          className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded shadow-xs flex items-center gap-1.5 transition whitespace-nowrap cursor-pointer active:scale-95"
                        >
                          保存标绘
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewAnnotationForm(null)}
                          className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded transition border border-slate-200 cursor-pointer"
                        >
                          取消
                        </button>
                      </div>
                    </form>
                  </div>
                )}

                <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
                  
                  {/* Left Canvas interactive area */}
                  <div className={isAnnotationCollapsed ? "xl:col-span-3 w-full animate-fade-in" : "xl:col-span-2"}>
                    <TrajectoryMap
                      originalPoints={originalPointsSubset}
                      cleanedPoints={cleanedPoints}
                      viewMode={mapMode}
                      selectedPointsIdxs={[]}
                      onPointHover={setHoveredPointInfo}
                      onPointClick={handleMapPointClick}
                      turningPointIndex={metrics?.turningPointIndex}
                      projectionAnalysisActive={showProjectionAnalysis}
                      projectionAnalysisData={projectionAnalysisResult}
                    />
                    
                    {/* Live hover tracker metadata */}
                    <div className="mt-2 bg-white border border-slate-200 rounded px-4 py-2.5 flex items-center justify-between text-xs font-mono text-slate-600 shadow-xs">
                      <div className="flex items-center gap-1.5">
                        <Info className="w-4 h-4 text-sky-500 animate-pulse" />
                        <span className="font-sans uppercase text-[10px] tracking-wider text-slate-500">REALTIME HOVER METADATA / 指向实时点元数据:</span>
                      </div>
                      {hoveredPointInfo ? (
                        <div className="flex flex-wrap gap-x-5 gap-y-1 font-mono font-semibold text-slate-800">
                          <span>TIME: <strong className="text-sky-600 font-bold">{new Date(hoveredPointInfo.postime).toISOString().replace('T', ' ').substring(0, 19)}</strong></span>
                          <span>COORD: <strong className="text-sky-600 font-bold">{hoveredPointInfo.lat.toFixed(5)}°N, {hoveredPointInfo.lon.toFixed(5)}°E</strong></span>
                          <span>SOG: <strong className={hoveredPointInfo.sog < 1.0 ? 'text-rose-500 font-bold' : 'text-emerald-600 font-bold'}>{hoveredPointInfo.sog.toFixed(1)} kn</strong></span>
                          <span>STATUS: {hoveredPointInfo.isWandering ? <strong className="text-rose-600 font-bold">● 异常剔除点</strong> : <strong className="text-emerald-700 font-bold">● 正常在航点</strong>}</span>
                        </div>
                      ) : (
                        <span className="italic text-slate-400 font-sans text-[11px]">鼠标掠过轨迹上的连续点即可自动反推瞬时航行属性</span>
                      )}
                    </div>

                    {/* Visualizer and Action Toggle block */}
                    <div className="mt-3 flex items-center justify-between">
                      <button
                        id="btn-toggle-projection"
                        onClick={() => setShowProjectionAnalysis(!showProjectionAnalysis)}
                        className={`px-4 py-2 text-xs font-bold rounded-lg transition-all duration-200 border cursor-pointer flex items-center gap-2 shadow-xs ${
                          showProjectionAnalysis
                            ? "bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100"
                            : "bg-slate-900 text-white border-slate-850 hover:bg-slate-800"
                        }`}
                      >
                        <Eye className="w-4 h-4" />
                        {showProjectionAnalysis ? "关闭投影计算可视化面板" : "可视化投影情况 (针对当前航线运行算法)"}
                      </button>
                      
                      {showProjectionAnalysis && (
                        <span className="text-[10px] font-mono font-bold text-slate-500 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded uppercase">
                          PROJECTION GRID ACTIVE / 航线轴投影诊断开启
                        </span>
                      )}
                    </div>

                    {/* Projections graph panel */}
                    {showProjectionAnalysis && (
                      <div className="mt-4 bg-slate-900 border border-slate-950 rounded-xl p-5 text-slate-200 shadow-md animate-fade-in">
                        <div className="flex flex-col md:flex-row items-start md:items-center justify-between border-b border-slate-800 pb-3 mb-4 gap-2">
                          <div>
                            <h3 className="text-xs font-bold text-white flex items-center gap-2">
                              <Activity className="w-4 h-4 text-rose-500 animate-pulse" />
                              航线分段轴线投影分析图 (MATH_PROJECTION_DIAGNOSTICS)
                            </h3>
                            <p className="text-[11px] text-slate-400 mt-1 font-sans">
                              船舶在两点极坐标连线上 $proj_i$ 的动态位移投影和最高累积投影 $max\_proj_i$ 水位落差分析
                            </p>
                          </div>
                          
                          <div className="flex items-center gap-4 text-xs font-mono">
                            <div className="flex items-center gap-1.5">
                              <span className="w-3 h-0.5 bg-sky-400 inline-block"></span>
                              <span className="text-slate-300">投影位置 $proj_i$ (m)</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="w-3 h-0.5 border-t border-dashed border-amber-500 inline-block"></span>
                              <span className="text-slate-300">最高纪录 $max\_proj$</span>
                            </div>
                          </div>
                        </div>

                        {/* Interactive SVG Chart block */}
                        {chartPoints.length > 0 ? (
                          <div className="relative overflow-x-auto">
                            <svg
                              width={svgWidth}
                              height={svgHeight}
                              className="mx-auto block select-none bg-slate-950 border border-slate-850 rounded-lg"
                              onMouseMove={handleSvgMouseMove}
                              onMouseLeave={handleSvgMouseLeave}
                            >
                              {/* Horizontal Grid lines */}
                              {gridTicks.map((tick, idx) => (
                                <g key={idx}>
                                  <line
                                    x1={chartMargin.left}
                                    y1={getSvgY(tick)}
                                    x2={svgWidth - chartMargin.right}
                                    y2={getSvgY(tick)}
                                    stroke="#1e293b"
                                    strokeWidth={tick === 0 ? 1.5 : 0.8}
                                    strokeDasharray={tick === 0 ? "" : "3,3"}
                                  />
                                  <text
                                    x={chartMargin.left - 8}
                                    y={getSvgY(tick) + 3}
                                    fill="#64748b"
                                    fontSize="8"
                                    textAnchor="end"
                                    fontFamily="JetBrains Mono, monospace"
                                  >
                                    {tick.toFixed(0)}m
                                  </text>
                                </g>
                              ))}

                              {/* Vertical Grid Ticks */}
                              {xTicks.map((ptIdx, idx) => {
                                const x = getSvgX(ptIdx);
                                return (
                                  <g key={idx}>
                                    <line
                                      x1={x}
                                      y1={chartMargin.top}
                                      x2={x}
                                      y2={chartMargin.top + innerHeight}
                                      stroke="#1e293b"
                                      strokeWidth="0.8"
                                      strokeDasharray="2,4"
                                    />
                                    <text
                                      x={x}
                                      y={chartMargin.top + innerHeight + 12}
                                      fill="#64748b"
                                      fontSize="8"
                                      textAnchor="middle"
                                      fontFamily="JetBrains Mono, monospace"
                                    >
                                      #{ptIdx}
                                    </text>
                                  </g>
                                );
                              })}

                              {/* Coloured shading for wandering periods */}
                              {projectionAnalysisResult && projectionAnalysisResult.wanderingSegments.map((seg, idx) => {
                                const startX = getSvgX(seg.startIndex);
                                const endX = getSvgX(seg.endIndex);
                                return (
                                  <g key={idx}>
                                    <rect
                                      x={startX}
                                      y={chartMargin.top}
                                      width={Math.max(2, endX - startX)}
                                      height={innerHeight}
                                      fill="rgba(239, 68, 68, 0.15)"
                                    />
                                    <line
                                      x1={startX}
                                      y1={chartMargin.top}
                                      x2={startX}
                                      y2={chartMargin.top + innerHeight}
                                      stroke="rgba(239, 68, 68, 0.35)"
                                      strokeWidth="1"
                                      strokeDasharray="2,2"
                                    />
                                    <line
                                      x1={endX}
                                      y1={chartMargin.top}
                                      x2={endX}
                                      y2={chartMargin.top + innerHeight}
                                      stroke="rgba(239, 68, 68, 0.35)"
                                      strokeWidth="1"
                                      strokeDasharray="2,2"
                                    />
                                  </g>
                                );
                              })}

                              {/* Maximum Watermark staircase projection path */}
                              <path
                                d={maxProjPath}
                                fill="none"
                                stroke="#f59e0b" // amber-500
                                strokeWidth="1.5"
                                strokeDasharray="4,2"
                              />

                              {/* Realtime dynamic projection path */}
                              <path
                                d={projPath}
                                fill="none"
                                stroke="#38bdf8" // sky-400
                                strokeWidth="2"
                              />

                              {/* Wandering points dots highlighting */}
                              {chartPoints.map((pt, i) => {
                                if (pt.isWandering) {
                                  return (
                                    <circle
                                      key={i}
                                      cx={getSvgX(i)}
                                      cy={getSvgY(pt.projection)}
                                      r="3"
                                      fill="#ef4444"
                                    />
                                  );
                                }
                                return null;
                              })}

                              {/* Hover index vertical tracking bar */}
                              {hoveredChartPointIndex !== null && hoveredChartPointIndex < chartPoints.length && (
                                <line
                                  x1={getSvgX(hoveredChartPointIndex)}
                                  y1={chartMargin.top}
                                  x2={getSvgX(hoveredChartPointIndex)}
                                  y2={chartMargin.top + innerHeight}
                                  stroke="#f43f5e" // rose-500
                                  strokeOpacity="0.8"
                                  strokeWidth="1.5"
                                  strokeDasharray="2,2"
                                />
                              )}
                            </svg>

                            {/* Floating tracker overlay */}
                            {hoveredChartPointIndex !== null && hoveredChartPointIndex < chartPoints.length && (
                              <div className="absolute top-1 right-2 bg-slate-950/90 border border-slate-800 text-slate-100 rounded-lg p-3 text-[11px] font-mono w-72 shadow-lg backdrop-blur-xs">
                                <div className="border-b border-slate-850 pb-1.5 mb-1.5 flex justify-between items-center">
                                  <span className="font-bold text-rose-400">POINT RECORD #{hoveredChartPointIndex}</span>
                                  <span className={chartPoints[hoveredChartPointIndex].isWandering ? "px-1.5 py-0.5 text-[8px] bg-rose-950 font-bold text-rose-300 rounded" : "px-1.5 py-0.5 text-[8px] bg-sky-950 font-bold text-sky-300 rounded"}>
                                    {chartPoints[hoveredChartPointIndex].isWandering ? "LOITER / 徘徊线" : "ENROUTE / 在游"}
                                  </span>
                                </div>
                                <div className="space-y-1">
                                  <div>TIME: <span className="text-white float-right">{new Date(chartPoints[hoveredChartPointIndex].postime).toISOString().replace('T', ' ').substring(0, 19)}</span></div>
                                  <div>COORD: <span className="text-white float-right">{chartPoints[hoveredChartPointIndex].lat.toFixed(5)}°N, {chartPoints[hoveredChartPointIndex].lon.toFixed(5)}°E</span></div>
                                  <div>SPEED: <span className="text-white float-right font-bold">{chartPoints[hoveredChartPointIndex].sog.toFixed(1)} knots</span></div>
                                  <div>PROJECTION: <span className="text-sky-400 float-right font-bold">{chartPoints[hoveredChartPointIndex].projection.toFixed(1)} meters</span></div>
                                  <div>PEAK PROJ: <span className="text-amber-400 float-right font-bold">{chartPoints[hoveredChartPointIndex].maxProjection.toFixed(1)} meters</span></div>
                                  {chartPoints[hoveredChartPointIndex].maxProjection > chartPoints[hoveredChartPointIndex].projection && (
                                    <div className="text-amber-500">
                                      BACKTRACK: <span className="float-right font-bold">-{(chartPoints[hoveredChartPointIndex].maxProjection - chartPoints[hoveredChartPointIndex].projection).toFixed(1)} m</span>
                                    </div>
                                  )}
                                  <div className="border-t border-slate-900 pt-1.5 mt-1.5 space-y-0.5">
                                    <div className="flex justify-between">
                                      <span>回退判定 (<span className="text-slate-500">&lt;{(cleanParams.backtrackRatio * 100).toFixed(0)}%</span>):</span>
                                      <span>{chartPoints[hoveredChartPointIndex].isBacktrack ? <strong className="text-rose-400">满足</strong> : <strong className="text-emerald-500">正常</strong>}</span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span>低速判定 (<span className="text-slate-500">&lt;{cleanParams.sogThresholdKnots}kn</span>):</span>
                                      <span>{chartPoints[hoveredChartPointIndex].isLowSpeed ? <strong className="text-rose-400">满足</strong> : <strong className="text-emerald-500">正常</strong>}</span>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="py-12 text-center text-slate-500 text-xs italic">
                            暂无法产生投影点图表，请核对是否正确载入航线
                          </div>
                        )}

                        <div className="mt-4 bg-slate-950 rounded-lg p-3 text-[11px] text-slate-400 font-sans border border-slate-900 space-y-1">
                          <strong className="text-amber-400 flex items-center gap-1 font-sans text-xs">
                            <Info className="w-3.5 h-3.5 text-amber-500" />
                            船舶行为特征识别计算逻辑简介:
                          </strong>
                          <p className="leading-relaxed">
                            当本段航迹存在徘徊低速退回行为时，船舶在直线航道轴线方向上的瞬时距离投影（蓝色实线）会落在其先前累计游经的最高里程轨迹（橙色虚线）之下。
                            如果该<strong>距离落差比率 </strong>（即 proj_i &lt; max_proj &times; backtrack_ratio）
                            且船舶<strong>瞬时航速 sog_i &lt; {cleanParams.sogThresholdKnots} 节</strong>，
                            则其在数学投影面被分类为徘徊候选点。在通过合并算子和时段融并规则后，连续候选点便被归集归并为真正的徘徊异常消除段（在图中着重以红色阴影带和地图上红色粗线条标识）。
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Right Annotation list widget (1 Col) */}
                  {!isAnnotationCollapsed && (
                    <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs flex flex-col gap-4 self-stretch lg:h-[520px] overflow-y-auto">
                      <div className="flex items-center justify-between pb-3 border-b border-slate-150">
                        <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                          <Bookmark className="w-4 h-4 text-sky-600" />
                          航迹批注存档库 ({annotations.length})
                        </h4>
                        
                        {/* Export annotation buttons */}
                        {annotations.length > 0 && (
                          <div className="flex gap-1.5">
                            <button
                              onClick={() => exportAnnotations('json')}
                              className="px-2 py-1 bg-sky-50 hover:bg-sky-100 border border-sky-150 rounded text-[9px] text-sky-700 font-bold font-mono transition flex items-center gap-1 cursor-pointer"
                              title="下载为 JSON 研究存档"
                            >
                              <Download className="w-2.5 h-2.5" />
                              JSON
                            </button>
                            <button
                              onClick={() => exportAnnotations('csv')}
                              className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 border border-emerald-150 rounded text-[9px] text-emerald-700 font-bold font-mono transition flex items-center gap-1 cursor-pointer"
                              title="下载为 CSV / Excel 谱图"
                            >
                              <Download className="w-2.5 h-2.5" />
                              CSV
                            </button>
                          </div>
                        )}
                      </div>

                      {annotations.length === 0 ? (
                        <div className="flex-1 flex flex-col items-center justify-center text-center p-6 text-slate-400 gap-2">
                          <MapPin className="w-8 h-8 text-sky-500/20 animate-bounce" />
                          <p className="text-xs font-semibold text-slate-500">目前暂无添加任何科研备注</p>
                          <p className="text-[10px] text-slate-400 leading-relaxed max-w-[200px] mx-auto">
                            您可以在地图的船舶航行流线上<b>鼠标双击或轻点</b>，即可随时圈定特定噪点或记录停泊锚地原由。
                          </p>
                        </div>
                      ) : (
                        <div className="flex-1 space-y-3 flex flex-col">
                          {/* Category Filter Tabs Selector */}
                          <div className="flex bg-slate-100 p-1 rounded-lg border border-slate-200 text-[10px] sm:text-xs gap-1 overflow-x-auto scrollbar-none whitespace-nowrap">
                            <button
                              id="btn-filter-all"
                              type="button"
                              onClick={() => setAnnotationGroupFilter('all')}
                              className={`px-2.5 py-1 rounded-md font-bold transition-all duration-150 cursor-pointer text-center ${
                                annotationGroupFilter === 'all'
                                  ? 'bg-slate-900 text-white shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/55'
                              }`}
                            >
                              全部 ({annotations.length})
                            </button>
                            <button
                              id="btn-filter-sensor-error"
                              type="button"
                              onClick={() => setAnnotationGroupFilter('sensor_error')}
                              className={`px-2.5 py-1 rounded-md font-bold transition-all duration-150 cursor-pointer text-center ${
                                annotationGroupFilter === 'sensor_error'
                                  ? 'bg-rose-600 text-white shadow-xs'
                                  : 'text-rose-600 hover:bg-rose-50'
                              }`}
                            >
                              噪点噪波 ({annotations.filter(a => a.category === 'sensor_error').length})
                            </button>
                            <button
                              id="btn-filter-valid-anchorage"
                              type="button"
                              onClick={() => setAnnotationGroupFilter('valid_anchorage')}
                              className={`px-2.5 py-1 rounded-md font-bold transition-all duration-150 cursor-pointer text-center ${
                                annotationGroupFilter === 'valid_anchorage'
                                  ? 'bg-emerald-600 text-white shadow-xs'
                                  : 'text-emerald-700 hover:bg-emerald-50'
                              }`}
                            >
                              锚泊摆动 ({annotations.filter(a => a.category === 'valid_anchorage').length})
                            </button>
                            <button
                              id="btn-filter-turning-point"
                              type="button"
                              onClick={() => setAnnotationGroupFilter('turning_point')}
                              className={`px-2.5 py-1 rounded-md font-bold transition-all duration-150 cursor-pointer text-center ${
                                annotationGroupFilter === 'turning_point'
                                  ? 'bg-amber-650 bg-amber-600 text-white shadow-xs'
                                  : 'text-amber-700 hover:bg-amber-50'
                              }`}
                            >
                              尖峰变向 ({annotations.filter(a => a.category === 'turning_point').length})
                            </button>
                            <button
                              id="btn-filter-custom"
                              type="button"
                              onClick={() => setAnnotationGroupFilter('custom')}
                              className={`px-2.5 py-1 rounded-md font-bold transition-all duration-150 cursor-pointer text-center ${
                                annotationGroupFilter === 'custom'
                                  ? 'bg-slate-600 text-white shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/55'
                              }`}
                            >
                              常规备注 ({annotations.filter(a => a.category === 'custom').length})
                            </button>
                          </div>

                          {/* List of custom annotations */}
                          <div className="flex-1 space-y-3 overflow-y-auto mt-2 pr-1 max-h-[385px] scrollbar-thin">
                            {filteredAnnotations.length === 0 ? (
                              <div className="py-12 text-center text-slate-400 text-xs italic flex flex-col items-center justify-center gap-2">
                                <Bookmark className="w-6 h-6 text-slate-300" />
                                <span>当前分类标识下暂未创建标绘</span>
                              </div>
                            ) : (
                              filteredAnnotations.map((ann) => (
                                <div
                                  key={ann.id}
                                  className="p-3 bg-slate-50/70 border border-slate-150 rounded relative hover:border-sky-300 hover:bg-sky-50/30 text-xs flex flex-col gap-1.5 transition-all"
                                >
                                  <button
                                    onClick={() => deleteAnnotation(ann.id)}
                                    className="absolute top-2 right-2 p-1 text-slate-400 hover:text-red-600 rounded hover:bg-slate-150/50 border-0 cursor-pointer"
                                    title="移除"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>

                                  <div className="flex items-center gap-1.5 pr-6 flex-wrap">
                                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold font-mono tracking-wider ${
                                      ann.category === 'sensor_error' ? 'bg-rose-50 text-rose-700 border border-rose-200' :
                                      ann.category === 'valid_anchorage' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' :
                                      ann.category === 'turning_point' ? 'bg-amber-50 text-amber-700 border border-amber-200' :
                                      'bg-slate-100 text-slate-600 border border-slate-200'
                                    }`}>
                                      {ann.category === 'sensor_error' ? '噪点噪波' :
                                       ann.category === 'valid_anchorage' ? '锚泊摆动' :
                                       ann.category === 'turning_point' ? '尖峰变向' : '常规描述'}
                                    </span>

                                    <span className="text-[10px] font-mono text-slate-450 ml-auto">
                                      MMSI: {ann.mmsi}
                                    </span>
                                  </div>

                                  <p className="text-slate-700 leading-relaxed font-sans break-words">{ann.comment}</p>
                                  
                                  <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono mt-1 border-t border-slate-150 pt-1.5">
                                    <span>{ann.lat.toFixed(5)}°N, {ann.lon.toFixed(5)}°E</span>
                                    <span>{ann.createdAt ? new Date(ann.createdAt).toLocaleDateString() : 'N/A'}</span>
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB CONTAINER 2: TABLE COORDINATES STREAM */}
            {activeTab === 'table' && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm flex flex-col gap-4">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between pb-3 border-b border-slate-200 gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-800">航次坐标序列精密对照清单 (Temporal Transposition Block)</h3>
                    <p className="text-xs text-slate-405 mt-0.5">展示反向切片平移算法对异常停靠及历史漂向所做的精细位移调校</p>
                  </div>

                  <span className="px-2.5 py-1 text-xs font-mono bg-sky-50 text-sky-700 rounded border border-sky-200">
                    当前切片点量: {originalPointsSubset.length} / 处理后留存: {cleanedPoints.length}
                  </span>
                </div>

                <div className="overflow-x-auto max-h-[500px]">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 bg-slate-50 text-slate-650 z-10 border-b border-slate-200 uppercase tracking-wide">
                      <tr className="font-semibold font-mono">
                        <th className="py-3 px-3">原序列 #</th>
                        <th className="py-3 px-3">原始采样时间 (UTC)</th>
                        <th className="py-3 px-3 text-sky-655 text-sky-700">平移校正后时间 (UTC)</th>
                        <th className="py-3 px-3">地理经度 (°E)</th>
                        <th className="py-3 px-3">地理纬度 (°N)</th>
                        <th className="py-3 px-3">航速 (SOG)</th>
                        <th className="py-3 px-3">航向角 (COG)</th>
                        <th className="py-3 px-3 text-center">清洗状态评估</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono text-slate-700">
                      {originalPointsSubset.slice(0, 300).map((p, idx) => {
                        // Find matching cleaned point by original index to see the temporal translated time
                        const cleanedEquiv = cleanedPoints.find(cp =>
                          (p.rid && cp.rid && cp.rid === p.rid)
                          || cp.originalIndex === p.originalIndex,
                        );
                        const isDeleted = p.isWandering;

                        return (
                          <tr
                            key={idx}
                            className={`hover:bg-slate-50 transition-colors ${
                              isDeleted ? 'bg-rose-50/40 text-rose-700/90' : ''
                            }`}
                          >
                            <td className="py-2.5 px-3 text-slate-400 font-bold">#{p.originalIndex}</td>
                            <td className={`py-2.5 px-3 ${isDeleted ? 'line-through text-slate-400' : 'text-slate-600'}`}>
                              {new Date(p.postime).toISOString().replace('T', ' ').substring(0, 19)}
                            </td>
                            <td className="py-2.5 px-3 text-sky-600 font-bold">
                              {cleanedEquiv
                                ? new Date(cleanedEquiv.postime).toISOString().replace('T', ' ').substring(0, 19)
                                : <span className="text-rose-500/70 font-semibold font-mono">-- [REMOVED]</span>
                              }
                            </td>
                            <td className="py-2.5 px-3 text-slate-600">{p.lon.toFixed(5)}</td>
                            <td className="py-2.5 px-3 text-slate-600">{p.lat.toFixed(5)}</td>
                            <td className="py-2.5 px-3 text-slate-600 font-semibold">{p.sog.toFixed(1)} kn</td>
                            <td className="py-2.5 px-3 text-slate-400">{p.cog}°</td>
                            <td className="py-2.5 px-3 text-center">
                              {isDeleted ? (
                                <span className="px-2 py-0.5 bg-rose-50 text-rose-700 text-[10px] font-bold rounded border border-rose-200">
                                  徘徊剔除
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 bg-emerald-50 text-emerald-700 text-[10px] font-bold rounded border border-emerald-250">
                                  正常留存
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {originalPointsSubset.length > 300 && (
                  <div className="p-2 border-t border-slate-150 text-center text-[10px] text-slate-550 uppercase tracking-widest font-mono">
                    LIMITED TO 300 SEQUENCED NODES IN PORTAL DOCK TABLE VIEW TO PREVENT CHROME CANVAS TIMEOUTS &bull; FULL REPORT HAS GLOBAL SET
                  </div>
                )}
              </div>
            )}

            {/* TAB CONTAINER 3: PRINTABLE ARCHIVAL REPORT */}
            {activeTab === 'report' && (
              <ReportTemplate
                currentMmsi={selectedMmsi}
                currentVoyageId={selectedVoyageId}
                metrics={metrics}
                annotations={annotations}
                originalPoints={originalPointsSubset}
                cleanedPoints={cleanedPoints}
              />
            )}

          </section>
        </div>
      </main>

      {/* Modern, Minimalistic and Academic compliance Footer */}
      <footer className="bg-white border-t border-slate-200 text-slate-500 text-xs py-7 px-6 select-none mt-12">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row justify-between items-center gap-4 text-center md:text-left font-mono">
          <div>
            <p className="font-semibold text-slate-700 text-xs">© 2026 AIS Vessel Trajectory Cleansing Analyser &amp; Visualizer Terminal</p>
            <p className="text-[10px] text-slate-400 mt-1">支持按 berth calls 航次自动割断后，多维度反向平移去燥。本算法旨在解决内河船舶到港预测（ETA）高维回归建模时的虚假靠港游宕偏摆。</p>
          </div>
          <div className="flex flex-wrap justify-center gap-4 text-slate-500 font-mono text-[10px] tracking-wider">
            <span>CORE: <b className="text-sky-600">TSX + Vite + Canvas2D</b></span>
            <span>MODEL: <b className="text-amber-700">MD5_VERIFIED</b></span>
          </div>
        </div>
      </footer>
    </div>
  );
}
