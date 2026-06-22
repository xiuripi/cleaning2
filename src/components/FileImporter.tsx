/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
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

export default function FileImporter({ onDataImported }: FileImporterProps) {
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [berthCount, setBerthCount] = useState<number>(0);
  const [originalCount, setOriginalCount] = useState<number>(0);
  const [cleanedCount, setCleanedCount] = useState<number>(0);

  // Keep tracks of temporary imported arrays
  let tempBerthCalls: VoyageSegment[] = [];
  let tempOriginalPoints: AISPoint[] = [];
  let tempCleanedPoints: AISPoint[] = [];

  // Helper to normalize JSON column names
  const normalizeKeys = (row: any) => {
    const normalized: any = {};
    for (const key in row) {
      if (Object.prototype.hasOwnProperty.call(row, key)) {
        normalized[key.trim().toLowerCase()] = row[key];
      }
    }
    return normalized;
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>, type: 'original' | 'berth' | 'cleaned') => {
    const file = e.target.files?.[0];
    if (!file) return;

    setLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const data = evt.target?.result;
        const workbook = XLSX.read(data, { type: 'binary', cellDates: true });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        const json: any[] = XLSX.utils.sheet_to_json(worksheet);

        if (json.length === 0) {
          throw new Error("工作表为空，未包含任何有效记录");
        }

        if (type === 'berth') {
          // Parse Berth Calls
          const parsedBerths: VoyageSegment[] = [];
          json.forEach((rawRow, i) => {
            const row = normalizeKeys(rawRow);
            // Required columns: mmsi, leg_uuid, leg_start_postime, leg_end_postime
            const mmsi = row.mmsi;
            const uuid = row.leg_uuid || row.voyage_id || row.id || `leg_${i}`;
            const startStr = row.leg_start_postime || row.start_time || row.start;
            const endStr = row.leg_end_postime || row.end_time || row.end;

            if (mmsi && startStr && endStr) {
              parsedBerths.push({
                mmsi: String(mmsi).trim(),
                voyage_id: String(uuid).trim(),
                start_time: new Date(startStr),
                end_time: new Date(endStr)
              });
            }
          });

          if (parsedBerths.length === 0) {
            throw new Error("未能解析出有效的航段数据。检查是否包含列：mmsi, leg_uuid (或 voyage_id), leg_start_postime, leg_end_postime");
          }

          tempBerthCalls = parsedBerths;
          setBerthCount(parsedBerths.length);
          setSuccessMsg(`成功导入 ${parsedBerths.length} 条航次航段划分记录！`);

        } else if (type === 'original' || type === 'cleaned') {
          // Parse AIS tracking points
          const parsedPoints: AISPoint[] = [];
          json.forEach((rawRow, i) => {
            const row = normalizeKeys(rawRow);
            // required columns: mmsi, postime, lon/longitude, lat/latitude, sog/speed
            const mmsi = row.mmsi;
            const timeVal = row.postime || row.time || row.date;
            const lon = row.lon ?? row.longitude ?? row.x;
            const lat = row.lat ?? row.latitude ?? row.y;
            const sog = row.sog ?? row.speed ?? row.sog_knots ?? 10.0;
            const cog = row.cog ?? row.course ?? 0;
            const heading = row.heading ?? 0;

            if (mmsi && timeVal && lon !== undefined && lat !== undefined) {
              parsedPoints.push({
                mmsi: String(mmsi).trim(),
                postime: new Date(timeVal),
                lon: parseFloat(lon),
                lat: parseFloat(lat),
                sog: parseFloat(sog),
                cog: parseFloat(cog),
                heading: parseFloat(heading),
                originalIndex: i
              });
            }
          });

          if (parsedPoints.length === 0) {
            throw new Error("未能解析出有效的轨迹点。请确认包含列名: mmsi, postime, lon/longitude, lat/latitude, SOG");
          }

          if (type === 'original') {
            tempOriginalPoints = parsedPoints;
            setOriginalCount(parsedPoints.length);
            setSuccessMsg(`成功导入 ${parsedPoints.length} 个原始轨迹位置点！`);
          } else {
            tempCleanedPoints = parsedPoints;
            setCleanedCount(parsedPoints.length);
            setSuccessMsg(`成功导入已清洗数据中 ${parsedPoints.length} 个对照对比点！`);
          }
        }

        // Trigger change to parent if we have enough files
        onDataImported({
          originalPoints: tempOriginalPoints.length > 0 ? tempOriginalPoints : [],
          berthCalls: tempBerthCalls.length > 0 ? tempBerthCalls : [],
          importedCleanedPoints: tempCleanedPoints.length > 0 ? tempCleanedPoints : undefined
        });

      } catch (err: any) {
        console.error(err);
        setErrorMsg(err.message || "解析此表格期间遇到错误，请核对列名和数据格式。");
      } finally {
        setLoading(false);
      }
    };

    reader.readAsBinaryString(file);
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-4 gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5 font-mono uppercase tracking-wider">
            <Upload className="w-4 h-4 text-sky-650 animate-pulse" />
            SELF-SERVICE AIS XLSX STREAM LOADER / 自助数据导入通道
          </h3>
          <p className="text-xs text-slate-500">直接上传由 Python、Excel 或 Pandas 导出的多源 AIS 比对表，实现毫秒级交叉比对绘图</p>
        </div>

        {loading && (
          <div className="flex items-center gap-1 text-xs text-slate-500 font-mono">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
            <span>EXCELLERATOR INITIATED... 解析中</span>
          </div>
        )}
      </div>

      {/* Grid of File Upload Slots */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Slot 1: Original AIS */}
        <div className="border border-slate-200 rounded p-4 bg-slate-50/60 relative group transition hover:border-sky-300">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5 font-mono">
              <FileCode className="w-3.5 h-3.5 text-sky-600" />
              1. 原始轨迹主数据
            </span>
            {originalCount > 0 ? (
              <span className="text-[10px] bg-sky-50 text-sky-700 border border-sky-200 font-semibold font-mono px-2 py-0.5 rounded">
                LOADED: {originalCount} ROWS
              </span>
            ) : (
              <span className="text-[10px] text-slate-400 font-mono">PENDING</span>
            )}
          </div>
          <p className="text-[10px] text-slate-500 mb-3 leading-relaxed">
            如 <code>ais_original_track.csv/xlsx</code>。首行需匹配 MMSI, POSTIME, LON, LAT 属性标签。
          </p>
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(e) => handleFileUpload(e, 'original')}
            className="block w-full text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border file:border-slate-300 file:text-[10px] file:font-semibold file:bg-white file:text-slate-700 hover:file:bg-slate-50 cursor-pointer transition"
          />
        </div>

        {/* Slot 2: Berth Calls */}
        <div className="border border-slate-200 rounded p-4 bg-slate-50/60 relative group transition hover:border-amber-400">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5 font-mono">
              <FileCode className="w-3.5 h-3.5 text-amber-600" />
              2. 港区航段参考标准
            </span>
            {berthCount > 0 ? (
              <span className="text-[10px] bg-amber-50 text-amber-700 border border-amber-200 font-semibold font-mono px-2 py-0.5 rounded">
                LOADED: {berthCount} SEGS
              </span>
            ) : (
              <span className="text-[10px] text-slate-400 font-mono">PENDING</span>
            )}
          </div>
          <p className="text-[10px] text-slate-500 mb-3 leading-relaxed">
            如 <code>berth_calls.csv/xlsx</code>。本段落用来作起始时间段截断，把长程AIS切分为独立船舶航航段。
          </p>
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(e) => handleFileUpload(e, 'berth')}
            className="block w-full text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border file:border-slate-300 file:text-[10px] file:font-semibold file:bg-white file:text-slate-700 hover:file:bg-slate-50 cursor-pointer transition"
          />
        </div>

        {/* Slot 3: Cleaned AIS (Optional) */}
        <div className="border border-slate-200 rounded p-4 bg-slate-50/60 relative group transition hover:border-emerald-400">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5 font-mono">
              <FileCode className="w-3.5 h-3.5 text-emerald-600" />
              3. 第三方已清洗对比 (可选)
            </span>
            {cleanedCount > 0 ? (
              <span className="text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-250 font-semibold font-mono px-2 py-0.5 rounded">
                COMPARE: {cleanedCount} ROWS
              </span>
            ) : (
              <span className="text-[10px] text-slate-400 font-mono">INTELLIGENT WASM</span>
            )}
          </div>
          <p className="text-[10px] text-slate-500 mb-3 leading-relaxed">
            装载现成清洗序列。如果不导入，本站将自动启用实时 Backtracking 状态回溯平滑滤波内核。
          </p>
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(e) => handleFileUpload(e, 'cleaned')}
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

      {/* Quick formatting hints */}
      <div className="mt-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[10px] text-slate-550 font-mono tracking-wide uppercase">
        <span className="flex items-center gap-1"><HelpCircle className="w-3 h-3 text-sky-600" /> 支持多源文件跨格式一键装载，极大节省重新计算时间成本。</span>
        <span>ENGINE STATUS: <b className="text-sky-700">ONLINE INTERPRETER</b></span>
      </div>
    </div>
  );
}
