/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { AISPoint, VoyageSegment } from '../types';
import { Upload, FileCode, CheckCircle, AlertTriangle, HelpCircle, Loader2 } from 'lucide-react';

interface FileImporterProps {
  onDataImported: (data: {
    originalPoints: AISPoint[];
    berthCalls: VoyageSegment[];
    importedCleanedPoints?: AISPoint[];
  }) => void;
}

type ImportFileType = 'original' | 'berth' | 'cleaned';

const MAX_POINT_IMPORT_ROWS = 150000;
const MAX_BERTH_IMPORT_ROWS = 50000;

export default function FileImporter({ onDataImported }: FileImporterProps) {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [berthCount, setBerthCount] = useState(0);
  const [originalCount, setOriginalCount] = useState(0);
  const [cleanedCount, setCleanedCount] = useState(0);

  const importedDataRef = useRef<{
    berthCalls: VoyageSegment[];
    originalPoints: AISPoint[];
    cleanedPoints: AISPoint[];
  }>({
    berthCalls: [],
    originalPoints: [],
    cleanedPoints: [],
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

  const parsePointRow = (rawRow: Record<string, unknown>, rowIndex: number): AISPoint | null => {
    const row = normalizeKeys(rawRow);

    const mmsi = row.mmsi;
    const timeVal = row.postime ?? row.time ?? row.timestamp ?? row.date;
    const lonVal = row.lon ?? row.longitude ?? row.lng ?? row.x;
    const latVal = row.lat ?? row.latitude ?? row.y;
    const sogVal = row.sog ?? row.speed ?? row.sog_knots ?? row.sog_kts ?? 0;
    const cogVal = row.cog ?? row.course ?? 0;
    const headingVal = row.heading ?? row.hdg ?? 0;

    if (mmsi === undefined || mmsi === null || String(mmsi).trim() === '') return null;
    if (timeVal === undefined || timeVal === null || String(timeVal).trim() === '') return null;
    if (lonVal === undefined || lonVal === null || latVal === undefined || latVal === null) return null;

    const postime = new Date(String(timeVal));
    const lon = Number(lonVal);
    const lat = Number(latVal);
    const sog = Number(sogVal);
    const cog = Number(cogVal);
    const heading = Number(headingVal);

    if (Number.isNaN(postime.getTime()) || !Number.isFinite(lon) || !Number.isFinite(lat)) {
      return null;
    }

    return {
      mmsi: String(mmsi).trim(),
      postime,
      lon,
      lat,
      sog: Number.isFinite(sog) ? sog : 0,
      cog: Number.isFinite(cog) ? cog : 0,
      heading: Number.isFinite(heading) ? heading : 0,
      originalIndex: rowIndex,
    };
  };

  const parseBerthRow = (rawRow: Record<string, unknown>, rowIndex: number): VoyageSegment | null => {
    const row = normalizeKeys(rawRow);

    const mmsi = row.mmsi;
    const voyageId = row.leg_uuid ?? row.voyage_id ?? row.id ?? `leg_${rowIndex}`;
    const startVal = row.leg_start_postime ?? row.start_time ?? row.start;
    const endVal = row.leg_end_postime ?? row.end_time ?? row.end;

    if (mmsi === undefined || mmsi === null || String(mmsi).trim() === '') return null;
    if (startVal === undefined || startVal === null || endVal === undefined || endVal === null) return null;

    const startTime = new Date(String(startVal));
    const endTime = new Date(String(endVal));

    if (Number.isNaN(startTime.getTime()) || Number.isNaN(endTime.getTime())) {
      return null;
    }

    return {
      mmsi: String(mmsi).trim(),
      voyage_id: String(voyageId).trim(),
      start_time: startTime,
      end_time: endTime,
    };
  };

  const parseCsvFile = async (file: File, type: ImportFileType) => {
    const reader = file.stream().getReader();
    const decoder = new TextDecoder('utf-8');
    const maxRows = type === 'berth' ? MAX_BERTH_IMPORT_ROWS : MAX_POINT_IMPORT_ROWS;

    const points: AISPoint[] = [];
    const berths: VoyageSegment[] = [];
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
          berths.push(parsed);
          importedRows++;
        } else {
          skippedRows++;
        }
      } else {
        const parsed = parsePointRow(row, rowIndex);
        if (parsed) {
          points.push(parsed);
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
      if (berths.length === 0) {
        throw new Error('没有解析出有效航段。请检查是否包含 mmsi、leg_uuid/voyage_id、leg_start_postime、leg_end_postime。');
      }

      return { berths, importedRows, skippedRows, truncated };
    }

    if (points.length === 0) {
      throw new Error('没有解析出有效 AIS 轨迹点。请检查是否包含 mmsi、postime、lon、lat、sog 等列。');
    }

    return { points, importedRows, skippedRows, truncated };
  };

  const parseWorkbookFile = async (file: File, type: ImportFileType) => {
    const workbook = XLSX.read(await file.arrayBuffer(), {
      type: 'array',
      cellDates: true,
    });
    const firstSheetName = workbook.SheetNames[0];
    const worksheet = workbook.Sheets[firstSheetName];
    const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, { defval: '' });
    const maxRows = type === 'berth' ? MAX_BERTH_IMPORT_ROWS : MAX_POINT_IMPORT_ROWS;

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
    const label = type === 'original'
      ? '原始 AIS'
      : type === 'cleaned'
        ? '清洗后 AIS'
        : '航段参考';

    let message = `成功导入 ${label} ${formatCount(importedRows)} 条记录。`;

    if (truncated) {
      const limit = type === 'berth' ? MAX_BERTH_IMPORT_ROWS : MAX_POINT_IMPORT_ROWS;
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

      const nextData = {
        berthCalls: importedDataRef.current.berthCalls,
        originalPoints: importedDataRef.current.originalPoints,
        cleanedPoints: importedDataRef.current.cleanedPoints,
      };

      if ('berths' in result) {
        nextData.berthCalls = result.berths;
        importedDataRef.current.berthCalls = result.berths;
        setBerthCount(result.berths.length);
      } else if (type === 'original') {
        nextData.originalPoints = result.points;
        importedDataRef.current.originalPoints = result.points;
        setOriginalCount(result.points.length);
      } else {
        nextData.cleanedPoints = result.points;
        importedDataRef.current.cleanedPoints = result.points;
        setCleanedCount(result.points.length);
      }

      onDataImported({
        originalPoints: nextData.originalPoints,
        berthCalls: nextData.berthCalls,
        importedCleanedPoints: nextData.cleanedPoints.length > 0 ? nextData.cleanedPoints : undefined,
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
            支持 CSV / XLSX。超大原始 CSV 会自动分段读取，并在必要时做安全截断，避免浏览器直接卡死。
          </p>
        </div>

        {loading && (
          <div className="flex items-center gap-1 text-xs text-slate-500 font-mono">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
            <span>IMPORTING...</span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="border border-slate-200 rounded p-4 bg-slate-50/60 relative group transition hover:border-sky-300">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5 font-mono">
              <FileCode className="w-3.5 h-3.5 text-sky-600" />
              1. 原始 AIS 轨迹
            </span>
            {originalCount > 0 ? (
              <span className="text-[10px] bg-sky-50 text-sky-700 border border-sky-200 font-semibold font-mono px-2 py-0.5 rounded">
                LOADED: {formatCount(originalCount)} ROWS
              </span>
            ) : (
              <span className="text-[10px] text-slate-400 font-mono">PENDING</span>
            )}
          </div>
          <p className="text-[10px] text-slate-500 mb-3 leading-relaxed">
            需要至少包含 <code>mmsi</code>, <code>postime</code>, <code>lon</code>, <code>lat</code>, <code>sog</code>。
          </p>
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(event) => handleFileUpload(event, 'original')}
            className="block w-full text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border file:border-slate-300 file:text-[10px] file:font-semibold file:bg-white file:text-slate-700 hover:file:bg-slate-50 cursor-pointer transition"
          />
        </div>

        <div className="border border-slate-200 rounded p-4 bg-slate-50/60 relative group transition hover:border-amber-400">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5 font-mono">
              <FileCode className="w-3.5 h-3.5 text-amber-600" />
              2. 航段参考文件
            </span>
            {berthCount > 0 ? (
              <span className="text-[10px] bg-amber-50 text-amber-700 border border-amber-200 font-semibold font-mono px-2 py-0.5 rounded">
                LOADED: {formatCount(berthCount)} SEGS
              </span>
            ) : (
              <span className="text-[10px] text-slate-400 font-mono">PENDING</span>
            )}
          </div>
          <p className="text-[10px] text-slate-500 mb-3 leading-relaxed">
            用于给轨迹切航段。建议包含 <code>mmsi</code>, <code>leg_uuid</code>, <code>leg_start_postime</code>, <code>leg_end_postime</code>。
          </p>
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(event) => handleFileUpload(event, 'berth')}
            className="block w-full text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border file:border-slate-300 file:text-[10px] file:font-semibold file:bg-white file:text-slate-700 hover:file:bg-slate-50 cursor-pointer transition"
          />
        </div>

        <div className="border border-slate-200 rounded p-4 bg-slate-50/60 relative group transition hover:border-emerald-400">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5 font-mono">
              <FileCode className="w-3.5 h-3.5 text-emerald-600" />
              3. 清洗后对照文件
            </span>
            {cleanedCount > 0 ? (
              <span className="text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold font-mono px-2 py-0.5 rounded">
                COMPARE: {formatCount(cleanedCount)} ROWS
              </span>
            ) : (
              <span className="text-[10px] text-slate-400 font-mono">OPTIONAL</span>
            )}
          </div>
          <p className="text-[10px] text-slate-500 mb-3 leading-relaxed">
            可选。如果不上传，页面会直接使用内置的轨迹清洗逻辑做对比。
          </p>
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(event) => handleFileUpload(event, 'cleaned')}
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
          Large CSV files are auto-capped at {formatCount(MAX_POINT_IMPORT_ROWS)} AIS rows per import.
        </span>
        <span>
          ENGINE STATUS: <b className="text-sky-700">STREAM PARSER ONLINE</b>
        </span>
      </div>
    </div>
  );
}
