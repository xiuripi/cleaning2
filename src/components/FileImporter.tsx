/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AISPoint,
  VoyageAnalysisResult,
  VoyageSegment,
  VoyageWanderingSegment,
} from '../types';
import { parseFlexibleDate } from '../utils/dateParsing';
import { Upload, FileCode, CheckCircle, AlertTriangle, HelpCircle, Loader2 } from 'lucide-react';

interface FileImporterProps {
  onDataImported: (data: {
    originalPoints: AISPoint[];
    berthCalls: VoyageSegment[];
    importedCleanedPoints?: AISPoint[];
    uploadedVoyageAnalyses?: VoyageAnalysisResult[];
    originalCsvFile?: File;
    cleanedCsvFile?: File;
  }) => void;
}

type ImportFileType = 'original' | 'berth' | 'cleaned' | 'analysis';

type ImportedDataState = {
  berthCalls: VoyageSegment[];
  originalPoints: AISPoint[];
  cleanedPoints: AISPoint[];
  voyageAnalyses: VoyageAnalysisResult[];
  originalCsvFile?: File;
  cleanedCsvFile?: File;
};

type PointParseResult = {
  points: AISPoint[];
  importedRows: number;
  skippedRows: number;
  truncated: boolean;
};

type BerthParseResult = {
  berths: VoyageSegment[];
  importedRows: number;
  skippedRows: number;
  truncated: boolean;
};

type AnalysisParseResult = {
  analyses: VoyageAnalysisResult[];
  berthsDerived: VoyageSegment[];
  importedRows: number;
  skippedRows: number;
  truncated: boolean;
};

type ParseResult = PointParseResult | BerthParseResult | AnalysisParseResult;

const MAX_POINT_IMPORT_ROWS = 150000;
const MAX_BERTH_IMPORT_ROWS = 50000;
const MAX_ANALYSIS_IMPORT_ROWS = 250000;

export default function FileImporter({ onDataImported }: FileImporterProps) {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [berthCount, setBerthCount] = useState(0);
  const [originalCount, setOriginalCount] = useState(0);
  const [cleanedCount, setCleanedCount] = useState(0);
  const [analysisCount, setAnalysisCount] = useState(0);

  const importedDataRef = useRef<ImportedDataState>({
    berthCalls: [],
    originalPoints: [],
    cleanedPoints: [],
    voyageAnalyses: [],
    originalCsvFile: undefined,
    cleanedCsvFile: undefined,
  });

  const normalizeColumnName = (key: string) =>
    key.replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[\s-]+/g, '_');

  const normalizeKeys = (row: Record<string, unknown>) => {
    const normalized: Record<string, unknown> = {};
    for (const key in row) {
      if (Object.prototype.hasOwnProperty.call(row, key)) {
        normalized[normalizeColumnName(key)] = row[key];
      }
    }
    return normalized;
  };

  const formatCount = (value: number) => new Intl.NumberFormat('en-US').format(value);
  const formatSizeMb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);

  const splitCsvLine = (line: string) => {
    const values: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];

      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === ',' && !inQuotes) {
        values.push(current);
        current = '';
      } else {
        current += char;
      }
    }

    values.push(current);
    return values;
  };

  const buildRowObject = (headers: string[], values: string[]) => {
    const row: Record<string, string> = {};
    headers.forEach((header, index) => {
      row[header] = (values[index] ?? '').trim();
    });
    return row;
  };

  const parseNumberValue = (value: unknown, fallback = 0) => {
    if (value === undefined || value === null || String(value).trim() === '') {
      return fallback;
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  };

  const parsePointRow = (rawRow: Record<string, unknown>, rowIndex: number): AISPoint | null => {
    const row = normalizeKeys(rawRow);

    const mmsi = row.mmsi;
    const timeVal = row.postime ?? row.time ?? row.timestamp ?? row.date;
    const lonVal = row.lon ?? row.longitude ?? row.lng ?? row.x;
    const latVal = row.lat ?? row.latitude ?? row.y;
    const ridVal = row.rid ?? row.row_id ?? row.record_id ?? row.point_id ?? row.data_id ?? row.id;
    const sogVal = row.sog ?? row.speed ?? row.sog_knots ?? row.sog_kts ?? 0;
    const cogVal = row.cog ?? row.course ?? 0;
    const headingVal = row.heading ?? row.hdg ?? 0;

    if (mmsi === undefined || mmsi === null || String(mmsi).trim() === '') return null;
    if (timeVal === undefined || timeVal === null || String(timeVal).trim() === '') return null;
    if (lonVal === undefined || lonVal === null || latVal === undefined || latVal === null) return null;

    const postime = parseFlexibleDate(timeVal);
    const lon = parseNumberValue(lonVal, Number.NaN);
    const lat = parseNumberValue(latVal, Number.NaN);
    const sog = parseNumberValue(sogVal, 0);
    const cog = parseNumberValue(cogVal, 0);
    const heading = parseNumberValue(headingVal, 0);

    if (!postime || !Number.isFinite(lon) || !Number.isFinite(lat)) {
      return null;
    }

    return {
      mmsi: String(mmsi).trim(),
      postime,
      lon,
      lat,
      rid: ridVal === undefined || ridVal === null || String(ridVal).trim() === '' ? undefined : String(ridVal).trim(),
      sog,
      cog,
      heading,
      originalIndex: rowIndex,
    };
  };

  const parseBerthRow = (rawRow: Record<string, unknown>, rowIndex: number): VoyageSegment | null => {
    const row = normalizeKeys(rawRow);

    const mmsi = row.mmsi;
    const voyageId = row.leg_uuid ?? row.voyage_id ?? row.id ?? `leg_${rowIndex}`;
    const voyageName = row.voyage_name ?? row.leg_name ?? row.route_name ?? row.name ?? row.voyage;
    const startVal = row.leg_start_postime ?? row.start_time ?? row.start;
    const endVal = row.leg_end_postime ?? row.end_time ?? row.end;

    const startTime = parseFlexibleDate(startVal);
    const endTime = parseFlexibleDate(endVal);

    if (mmsi === undefined || mmsi === null || String(mmsi).trim() === '') return null;
    if (!startTime || !endTime) return null;

    return {
      mmsi: String(mmsi).trim(),
      voyage_id: String(voyageId).trim(),
      voyage_name: voyageName ? String(voyageName).trim() : undefined,
      start_time: startTime,
      end_time: endTime,
    };
  };

  const parseTurningPointInfo = (value: unknown) => {
    if (value === undefined || value === null || String(value).trim() === '') {
      return {};
    }

    const text = String(value);
    const indexMatch = text.match(/index=(\d+)/i);
    const timeMatch = text.match(/time=([^,]+)/i);
    const angleMatch = text.match(/angle_change=([0-9.]+)/i);

    return {
      turningPointIndex: indexMatch ? Number(indexMatch[1]) : undefined,
      turningPointTime: timeMatch ? parseFlexibleDate(timeMatch[1].trim()) : undefined,
      maxTurningAngleDeg: angleMatch ? Number(angleMatch[1]) : undefined,
    };
  };

  const parseAnalysisRows = (rows: Record<string, unknown>[], maxRows: number): AnalysisParseResult => {
    type MutableAggregate = {
      voyage_id: string;
      voyage_name: string;
      mmsi: string | number;
      start_time: Date;
      end_time: Date;
      wanderingSegments: VoyageWanderingSegment[];
      totalWanderingDurationMinutes: number;
      totalWanderingDurationSeconds: number;
      totalWanderingPointCount: number;
      maxRegressMeters: number;
      weightedRegressAccumulator: number;
      weightedRegressWeight: number;
      maxProjectionMeters: number;
      turningPointIndex?: number;
      turningPointTime?: Date;
      maxTurningAngleDeg?: number;
    };

    const aggregates = new Map<string, MutableAggregate>();
    let importedRows = 0;
    let skippedRows = 0;
    let truncated = false;

    for (let i = 0; i < rows.length; i++) {
      const row = normalizeKeys(rows[i]);
      const voyageIdRaw = row.voyage_id ?? row.leg_uuid ?? row.id ?? row.voyage_name;
      const voyageNameRaw = row.voyage_name ?? row.leg_name ?? row.route_name ?? row.name ?? voyageIdRaw;
      const mmsi = row.mmsi;
      const voyageStart = parseFlexibleDate(row.voyage_start ?? row.start_time ?? row.start);
      const voyageEnd = parseFlexibleDate(row.voyage_end ?? row.end_time ?? row.end);

      if (!voyageIdRaw || !voyageNameRaw || mmsi === undefined || mmsi === null || !voyageStart || !voyageEnd) {
        skippedRows++;
        continue;
      }

      const voyageId = String(voyageIdRaw).trim();
      const voyageName = String(voyageNameRaw).trim();
      const aggregateKey = `${String(mmsi).trim()}__${voyageId}__${voyageStart.toISOString()}__${voyageEnd.toISOString()}`;

      if (!aggregates.has(aggregateKey)) {
        aggregates.set(aggregateKey, {
          voyage_id: voyageId,
          voyage_name: voyageName,
          mmsi: String(mmsi).trim(),
          start_time: voyageStart,
          end_time: voyageEnd,
          wanderingSegments: [],
          totalWanderingDurationMinutes: 0,
          totalWanderingDurationSeconds: 0,
          totalWanderingPointCount: 0,
          maxRegressMeters: 0,
          weightedRegressAccumulator: 0,
          weightedRegressWeight: 0,
          maxProjectionMeters: 0,
        });
      }

      const aggregate = aggregates.get(aggregateKey)!;
      const pointCount = parseNumberValue(row.point_count, 0);
      const durationMinutes = parseNumberValue(row.duration_minutes, 0);
      const durationSeconds = parseNumberValue(row.duration_seconds, 0);
      const maxRegressMeters = parseNumberValue(row.max_regress_meters, 0);
      const avgRegressMeters = parseNumberValue(row.avg_regress_meters, 0);
      const maxProjectionMeters = parseNumberValue(row.max_projection_meters, 0);
      const wanderingStart = parseFlexibleDate(row.wandering_start);
      const wanderingEnd = parseFlexibleDate(row.wandering_end);

      if (pointCount > 0 || durationSeconds > 0 || wanderingStart || wanderingEnd) {
        aggregate.wanderingSegments.push({
          wanderingStart,
          wanderingEnd,
          durationMinutes,
          durationSeconds,
          pointCount,
          maxRegressMeters,
          avgRegressMeters,
          maxProjectionMeters,
        });
      }

      aggregate.totalWanderingDurationMinutes += durationMinutes;
      aggregate.totalWanderingDurationSeconds += durationSeconds;
      aggregate.totalWanderingPointCount += pointCount;
      aggregate.maxRegressMeters = Math.max(aggregate.maxRegressMeters, maxRegressMeters);
      aggregate.maxProjectionMeters = Math.max(aggregate.maxProjectionMeters, maxProjectionMeters);
      aggregate.weightedRegressAccumulator += avgRegressMeters * Math.max(pointCount, 1);
      aggregate.weightedRegressWeight += Math.max(pointCount, 1);

      const turningInfo = parseTurningPointInfo(row.turning_point_info);
      if (turningInfo.turningPointIndex !== undefined) {
        aggregate.turningPointIndex = turningInfo.turningPointIndex;
      }
      if (turningInfo.turningPointTime) {
        aggregate.turningPointTime = turningInfo.turningPointTime;
      }
      if (turningInfo.maxTurningAngleDeg !== undefined) {
        aggregate.maxTurningAngleDeg = turningInfo.maxTurningAngleDeg;
      }

      importedRows++;
      if (importedRows >= maxRows) {
        truncated = true;
        break;
      }
    }

    const analyses: VoyageAnalysisResult[] = Array.from(aggregates.values()).map((aggregate) => ({
      voyage_id: aggregate.voyage_id,
      voyage_name: aggregate.voyage_name,
      mmsi: aggregate.mmsi,
      start_time: aggregate.start_time,
      end_time: aggregate.end_time,
      wanderingSegments: aggregate.wanderingSegments,
      totalWanderingDurationMinutes: aggregate.totalWanderingDurationMinutes,
      totalWanderingDurationSeconds: aggregate.totalWanderingDurationSeconds,
      totalWanderingPointCount: aggregate.totalWanderingPointCount,
      maxRegressMeters: aggregate.maxRegressMeters,
      avgRegressMeters:
        aggregate.weightedRegressWeight > 0
          ? aggregate.weightedRegressAccumulator / aggregate.weightedRegressWeight
          : 0,
      maxProjectionMeters: aggregate.maxProjectionMeters,
      turningPointIndex: aggregate.turningPointIndex,
      turningPointTime: aggregate.turningPointTime,
      maxTurningAngleDeg: aggregate.maxTurningAngleDeg,
    }));

    const berthsDerived: VoyageSegment[] = analyses.map((analysis) => ({
      voyage_id: analysis.voyage_id,
      voyage_name: analysis.voyage_name,
      mmsi: analysis.mmsi,
      start_time: analysis.start_time,
      end_time: analysis.end_time,
    }));

    if (analyses.length === 0) {
      throw new Error('没有解析出有效的徘徊分析结果。请检查是否包含 voyage_name、mmsi、voyage_start、voyage_end 等列。');
    }

    return {
      analyses,
      berthsDerived,
      importedRows,
      skippedRows,
      truncated,
    };
  };

  const parseCsvFile = async (file: File, type: ImportFileType): Promise<ParseResult> => {
    const reader = file.stream().getReader();
    const decoder = new TextDecoder('utf-8');
    const maxRows =
      type === 'berth'
        ? MAX_BERTH_IMPORT_ROWS
        : type === 'analysis'
          ? MAX_ANALYSIS_IMPORT_ROWS
          : MAX_POINT_IMPORT_ROWS;

    const pointRows: AISPoint[] = [];
    const berthRows: VoyageSegment[] = [];
    const analysisRows: Record<string, unknown>[] = [];
    let importedRows = 0;
    let skippedRows = 0;
    let rowIndex = 0;
    let truncated = false;
    let headers: string[] | null = null;
    let buffer = '';

    const processLine = (rawLine: string) => {
      if (!rawLine.trim()) return false;

      if (!headers) {
        headers = splitCsvLine(rawLine).map(normalizeColumnName);
        return false;
      }

      const row = buildRowObject(headers, splitCsvLine(rawLine));

      if (type === 'berth') {
        const parsed = parseBerthRow(row, rowIndex);
        if (parsed) {
          berthRows.push(parsed);
          importedRows++;
        } else {
          skippedRows++;
        }
      } else if (type === 'analysis') {
        analysisRows.push(row);
        importedRows++;
      } else {
        const parsed = parsePointRow(row, rowIndex);
        if (parsed) {
          pointRows.push(parsed);
          importedRows++;
        } else {
          skippedRows++;
        }
      }

      rowIndex++;
      if (importedRows >= maxRows) {
        truncated = true;
        return true;
      }

      return false;
    };

    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });

      const lines = buffer.split(/\r?\n/);
      buffer = done ? '' : (lines.pop() ?? '');

      for (const rawLine of lines) {
        if (processLine(rawLine)) {
          break;
        }
      }

      if (truncated || done) {
        break;
      }
    }

    if (!truncated && buffer.trim()) {
      processLine(buffer);
    }

    await reader.cancel().catch(() => {});

    if (!headers) {
      throw new Error('文件为空，或没有识别到表头。');
    }

    if (type === 'berth') {
      if (berthRows.length === 0) {
        throw new Error('没有解析出有效航段。请检查是否包含 mmsi、leg_uuid/voyage_id、leg_start_postime、leg_end_postime。');
      }
      return { berths: berthRows, importedRows, skippedRows, truncated };
    }

    if (type === 'analysis') {
      const analysisResult = parseAnalysisRows(analysisRows, maxRows);
      return {
        ...analysisResult,
        importedRows,
        skippedRows: skippedRows + analysisResult.skippedRows,
        truncated,
      };
    }

    if (pointRows.length === 0) {
      throw new Error('没有解析出有效 AIS 轨迹点。请检查是否包含 mmsi、postime、lon、lat、sog 等列。');
    }

    return { points: pointRows, importedRows, skippedRows, truncated };
  };

  const parseWorkbookFile = async (file: File, type: ImportFileType): Promise<ParseResult> => {
    const workbook = XLSX.read(await file.arrayBuffer(), {
      type: 'array',
      cellDates: true,
    });
    const firstSheetName = workbook.SheetNames[0];
    const worksheet = workbook.Sheets[firstSheetName];
    const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, { defval: '' });
    const maxRows =
      type === 'berth'
        ? MAX_BERTH_IMPORT_ROWS
        : type === 'analysis'
          ? MAX_ANALYSIS_IMPORT_ROWS
          : MAX_POINT_IMPORT_ROWS;

    if (json.length === 0) {
      throw new Error('工作表为空，没有可导入的数据。');
    }

    let importedRows = 0;
    let skippedRows = 0;
    let truncated = false;

    if (type === 'berth') {
      const berths: VoyageSegment[] = [];
      for (let i = 0; i < json.length; i++) {
        const parsed = parseBerthRow(json[i], i);
        if (parsed) {
          berths.push(parsed);
          importedRows++;
          if (importedRows >= maxRows) {
            truncated = true;
            break;
          }
        } else {
          skippedRows++;
        }
      }

      if (berths.length === 0) {
        throw new Error('没有解析出有效航段，请检查表头命名。');
      }

      return { berths, importedRows, skippedRows, truncated };
    }

    if (type === 'analysis') {
      const slice = json.slice(0, maxRows);
      importedRows = slice.length;
      truncated = json.length > maxRows;
      const analysisResult = parseAnalysisRows(slice, maxRows);
      return {
        ...analysisResult,
        importedRows,
        skippedRows: analysisResult.skippedRows,
        truncated,
      };
    }

    const points: AISPoint[] = [];
    for (let i = 0; i < json.length; i++) {
      const parsed = parsePointRow(json[i], i);
      if (parsed) {
        points.push(parsed);
        importedRows++;
        if (importedRows >= maxRows) {
          truncated = true;
          break;
        }
      } else {
        skippedRows++;
      }
    }

    if (points.length === 0) {
      throw new Error('没有解析出有效 AIS 轨迹点，请检查表头命名。');
    }

    return { points, importedRows, skippedRows, truncated };
  };

  const buildSuccessMessage = (
    type: ImportFileType,
    importedRows: number,
    skippedRows: number,
    truncated: boolean,
    file: File,
  ) => {
    const label =
      type === 'original'
        ? '原始 AIS'
        : type === 'cleaned'
          ? '清洗后 AIS'
          : type === 'analysis'
            ? '徘徊分析汇总'
            : '航段参考';

    let message = `成功导入 ${label} ${formatCount(importedRows)} 条记录。`;

    if (truncated) {
      const limit =
        type === 'berth'
          ? MAX_BERTH_IMPORT_ROWS
          : type === 'analysis'
            ? MAX_ANALYSIS_IMPORT_ROWS
            : MAX_POINT_IMPORT_ROWS;
      message += ` 文件较大（${formatSizeMb(file.size)} MB），为保证浏览器可用性，仅加载前 ${formatCount(limit)} 条。`;
    }

    if (skippedRows > 0) {
      message += ` 已跳过 ${formatCount(skippedRows)} 条无法识别的记录。`;
    }

    return message;
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>, type: ImportFileType) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const isCsv = file.name.toLowerCase().endsWith('.csv');
      const result = isCsv
        ? await parseCsvFile(file, type)
        : await parseWorkbookFile(file, type);

      const nextData: ImportedDataState = {
        berthCalls: importedDataRef.current.berthCalls,
        originalPoints: importedDataRef.current.originalPoints,
        cleanedPoints: importedDataRef.current.cleanedPoints,
        voyageAnalyses: importedDataRef.current.voyageAnalyses,
        originalCsvFile: importedDataRef.current.originalCsvFile,
        cleanedCsvFile: importedDataRef.current.cleanedCsvFile,
      };

      if (isCsv && (type === 'original' || type === 'cleaned')) {
        if (type === 'original') {
          nextData.originalCsvFile = file;
          nextData.originalPoints = [];
          importedDataRef.current.originalCsvFile = file;
          importedDataRef.current.originalPoints = [];
          setOriginalCount(0);
        } else {
          nextData.cleanedCsvFile = file;
          nextData.cleanedPoints = [];
          importedDataRef.current.cleanedCsvFile = file;
          importedDataRef.current.cleanedPoints = [];
          setCleanedCount(0);
        }

        onDataImported({
          originalPoints: nextData.originalPoints,
          berthCalls: nextData.berthCalls,
          importedCleanedPoints: nextData.cleanedPoints.length > 0 ? nextData.cleanedPoints : undefined,
          uploadedVoyageAnalyses: nextData.voyageAnalyses.length > 0 ? nextData.voyageAnalyses : undefined,
          originalCsvFile: nextData.originalCsvFile,
          cleanedCsvFile: nextData.cleanedCsvFile,
        });

        const label = type === 'original' ? '原始 AIS' : '清洗后 AIS';
        setSuccessMsg(
          `${label} CSV 已登记为流式数据源（${formatSizeMb(file.size)} MB）。后续会按当前选中航段即时解析，不再只截前 ${formatCount(MAX_POINT_IMPORT_ROWS)} 条。`,
        );
        return;
      }

      if ('analyses' in result) {
        nextData.voyageAnalyses = result.analyses;
        importedDataRef.current.voyageAnalyses = result.analyses;
        setAnalysisCount(result.analyses.length);
        if (nextData.berthCalls.length === 0) {
          nextData.berthCalls = result.berthsDerived;
          importedDataRef.current.berthCalls = result.berthsDerived;
          setBerthCount(result.berthsDerived.length);
        }
      } else if ('berths' in result) {
        nextData.berthCalls = result.berths;
        importedDataRef.current.berthCalls = result.berths;
        setBerthCount(result.berths.length);
      } else if (type === 'original') {
        nextData.originalPoints = result.points;
        nextData.originalCsvFile = undefined;
        importedDataRef.current.originalPoints = result.points;
        importedDataRef.current.originalCsvFile = undefined;
        setOriginalCount(result.points.length);
      } else {
        nextData.cleanedPoints = result.points;
        nextData.cleanedCsvFile = undefined;
        importedDataRef.current.cleanedPoints = result.points;
        importedDataRef.current.cleanedCsvFile = undefined;
        setCleanedCount(result.points.length);
      }

      onDataImported({
        originalPoints: nextData.originalPoints,
        berthCalls: nextData.berthCalls,
        importedCleanedPoints: nextData.cleanedPoints.length > 0 ? nextData.cleanedPoints : undefined,
        uploadedVoyageAnalyses: nextData.voyageAnalyses.length > 0 ? nextData.voyageAnalyses : undefined,
        originalCsvFile: nextData.originalCsvFile,
        cleanedCsvFile: nextData.cleanedCsvFile,
      });

      setSuccessMsg(
        buildSuccessMessage(
          type,
          result.importedRows,
          result.skippedRows,
          result.truncated,
          file,
        ),
      );
    } catch (err: any) {
      console.error(err);
      setErrorMsg(err.message || '导入失败，请检查文件格式、表头和数据内容。');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-4 gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5 font-mono uppercase tracking-wider">
            <Upload className="w-4 h-4 text-sky-600 animate-pulse" />
            SELF-SERVICE AIS LOADER / AIS DATA IMPORT
          </h3>
          <p className="text-xs text-slate-500">
            支持 CSV / XLSX。原始 AIS、航段、清洗结果和徘徊汇总结果都可以分别上传，供页面直接检索。
          </p>
        </div>

        {loading && (
          <div className="flex items-center gap-1 text-xs text-slate-500 font-mono">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
            <span>IMPORTING...</span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="border border-slate-200 rounded p-4 bg-slate-50/60 transition hover:border-sky-300">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5 font-mono">
              <FileCode className="w-3.5 h-3.5 text-sky-600" />
              1. 原始 AIS 轨迹
            </span>
            {originalCount > 0 ? (
              <span className="text-[10px] bg-sky-50 text-sky-700 border border-sky-200 font-semibold font-mono px-2 py-0.5 rounded">
                LOADED: {formatCount(originalCount)}
              </span>
            ) : (
              <span className="text-[10px] text-slate-400 font-mono">PENDING</span>
            )}
          </div>
          <p className="text-[10px] text-slate-500 mb-3 leading-relaxed">
            至少包含 <code>mmsi</code>, <code>postime</code>, <code>lon</code>, <code>lat</code>, <code>sog</code>。
          </p>
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(event) => handleFileUpload(event, 'original')}
            className="block w-full text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border file:border-slate-300 file:text-[10px] file:font-semibold file:bg-white file:text-slate-700 hover:file:bg-slate-50 cursor-pointer transition"
          />
        </div>

        <div className="border border-slate-200 rounded p-4 bg-slate-50/60 transition hover:border-amber-400">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5 font-mono">
              <FileCode className="w-3.5 h-3.5 text-amber-600" />
              2. 航段参考文件
            </span>
            {berthCount > 0 ? (
              <span className="text-[10px] bg-amber-50 text-amber-700 border border-amber-200 font-semibold font-mono px-2 py-0.5 rounded">
                LOADED: {formatCount(berthCount)}
              </span>
            ) : (
              <span className="text-[10px] text-slate-400 font-mono">PENDING</span>
            )}
          </div>
          <p className="text-[10px] text-slate-500 mb-3 leading-relaxed">
            用于划分航段。建议包含 <code>mmsi</code>, <code>leg_uuid</code>, <code>leg_start_postime</code>, <code>leg_end_postime</code>。
          </p>
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(event) => handleFileUpload(event, 'berth')}
            className="block w-full text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border file:border-slate-300 file:text-[10px] file:font-semibold file:bg-white file:text-slate-700 hover:file:bg-slate-50 cursor-pointer transition"
          />
        </div>

        <div className="border border-slate-200 rounded p-4 bg-slate-50/60 transition hover:border-emerald-400">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5 font-mono">
              <FileCode className="w-3.5 h-3.5 text-emerald-600" />
              3. 清洗后对照文件
            </span>
            {cleanedCount > 0 ? (
              <span className="text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold font-mono px-2 py-0.5 rounded">
                COMPARE: {formatCount(cleanedCount)}
              </span>
            ) : (
              <span className="text-[10px] text-slate-400 font-mono">OPTIONAL</span>
            )}
          </div>
          <p className="text-[10px] text-slate-500 mb-3 leading-relaxed">
            可选。不上传时，页面会直接使用内置轨迹清洗逻辑做对比。
          </p>
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(event) => handleFileUpload(event, 'cleaned')}
            className="block w-full text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border file:border-slate-300 file:text-[10px] file:font-semibold file:bg-white file:text-slate-700 hover:file:bg-slate-50 cursor-pointer transition"
          />
        </div>

        <div className="border border-slate-200 rounded p-4 bg-slate-50/60 transition hover:border-violet-400">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5 font-mono">
              <FileCode className="w-3.5 h-3.5 text-violet-600" />
              4. 徘徊结果汇总
            </span>
            {analysisCount > 0 ? (
              <span className="text-[10px] bg-violet-50 text-violet-700 border border-violet-200 font-semibold font-mono px-2 py-0.5 rounded">
                ANALYSIS: {formatCount(analysisCount)}
              </span>
            ) : (
              <span className="text-[10px] text-slate-400 font-mono">OPTIONAL</span>
            )}
          </div>
          <p className="text-[10px] text-slate-500 mb-3 leading-relaxed">
            直接提供航段徘徊起止、持续时间、点数和转折点信息。建议包含 <code>voyage_name</code>, <code>voyage_start</code>, <code>voyage_end</code>, <code>turning_point_info</code>。
          </p>
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(event) => handleFileUpload(event, 'analysis')}
            className="block w-full text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border file:border-slate-300 file:text-[10px] file:font-semibold file:bg-white file:text-slate-700 hover:file:bg-slate-50 cursor-pointer transition"
          />
        </div>
      </div>

      {errorMsg && (
        <div className="mt-3 p-2.5 bg-rose-50 border border-rose-200 rounded flex items-start gap-2 text-xs text-rose-800 font-mono">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <p>{errorMsg}</p>
        </div>
      )}

      {successMsg && (
        <div className="mt-3 p-2.5 bg-emerald-50 border border-emerald-200 rounded flex items-center gap-2 text-xs text-emerald-800 font-mono">
          <CheckCircle className="w-4 h-4 shrink-0" />
          <p>{successMsg}</p>
        </div>
      )}

      <div className="mt-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[10px] text-slate-550 font-mono tracking-wide uppercase">
        <span className="flex items-center gap-1">
          <HelpCircle className="w-3 h-3 text-sky-600" />
          Large CSV files are auto-capped for browser safety. Uploaded analysis files are treated as external ground truth metadata.
        </span>
        <span>
          ENGINE STATUS: <b className="text-sky-700">STREAM PARSER ONLINE</b>
        </span>
      </div>
    </div>
  );
}
