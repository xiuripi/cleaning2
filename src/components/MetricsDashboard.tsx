/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { CleaningMetrics } from '../types';
import { Trash2, Clock, Gauge, AlertTriangle, Compass } from 'lucide-react';

interface MetricsDashboardProps {
  metrics: CleaningMetrics | null;
}

export default function MetricsDashboard({ metrics }: MetricsDashboardProps) {
  if (!metrics) {
    return (
      <div className="bg-slate-50 border border-dashed border-slate-200 rounded-xl p-8 text-center text-slate-500">
        <p className="text-sm">暂无当前航段量化数据，请选择或导入航段。</p>
      </div>
    );
  }

  const formatDuration = (seconds: number) => {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (hours === 0) return `${minutes}分钟`;
    return `${hours}小时 ${minutes}分钟`;
  };

  const formatTime = (date: Date) => {
    const d = new Date(date);
    const month = d.getMonth() + 1;
    const day = d.getDate();
    const hours = d.getHours().toString().padStart(2, '0');
    const minutes = d.getMinutes().toString().padStart(2, '0');
    return `${month}/${day} ${hours}:${minutes}`;
  };

  const savedSeconds = Math.max(0, metrics.originalDurationSeconds - metrics.cleanedDurationSeconds);
  const sourceHint =
    metrics.metricsSource === 'hybrid'
      ? '上传结果 + 页面校验'
      : metrics.metricsSource === 'uploaded_results'
        ? '上传结果文件'
        : '页面计算';

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-end">
        <span className="text-[10px] font-mono px-2.5 py-1 rounded border border-slate-200 bg-white text-slate-500">
          METRICS SOURCE: {sourceHint}
        </span>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-xs transition hover:shadow-sm relative overflow-hidden group">
          <div className="flex items-center gap-2 mb-1.5 relative z-10">
            <div className="p-1.5 bg-rose-50 text-rose-600 rounded-md">
              <Trash2 className="w-4 h-4" />
            </div>
            <span className="text-[10px] font-bold text-slate-550 tracking-wide uppercase">徘徊点数剔除</span>
          </div>
          <div className="relative z-10">
            <div className="flex items-baseline gap-1.5">
              <span className="text-xl font-extrabold text-slate-800 font-mono">
                {metrics.deletedPointsCount}
              </span>
              <span className="text-[10px] font-medium text-slate-400 font-mono">
                / {metrics.originalPointsCount} 点
              </span>
            </div>
            <p className="text-[10px] text-rose-600 mt-1 font-semibold flex items-center gap-1">
              <span>剔除占比: {((metrics.deletedPointsCount / (metrics.originalPointsCount || 1)) * 100).toFixed(1)}%</span>
            </p>
            {metrics.wanderingStartTime && metrics.wanderingEndTime ? (
              <p
                className="text-[9px] text-slate-500 mt-1 font-mono tracking-tight leading-tight whitespace-nowrap overflow-hidden text-ellipsis"
                title={`徘徊起止时间范围:\n从 ${formatTime(metrics.wanderingStartTime)}\n至 ${formatTime(metrics.wanderingEndTime)}`}
              >
                起止: {formatTime(metrics.wanderingStartTime)} ~ {formatTime(metrics.wanderingEndTime)}
              </p>
            ) : (
              <p className="text-[9px] text-slate-400 mt-1 font-mono leading-tight">起止时间: N/A</p>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-xs transition hover:shadow-sm relative overflow-hidden group">
          <div className="flex items-center gap-2 mb-1.5 relative z-10">
            <div className="p-1.5 bg-amber-50 text-amber-600 rounded-md">
              <Clock className="w-4 h-4" />
            </div>
            <span className="text-[10px] font-bold text-slate-550 tracking-wide uppercase">时段总长缩减</span>
          </div>
          <div className="relative z-10">
            <div className="flex items-baseline gap-1.5">
              <span className="text-xl font-extrabold text-slate-800 font-mono">
                {metrics.durationReductionPercent.toFixed(1)}%
              </span>
              <span className="text-[10px] font-semibold text-amber-600">已压缩</span>
            </div>
            <p className="text-[10px] text-amber-600 font-semibold mt-1">
              缩减时长: {formatDuration(savedSeconds)}
            </p>
            <p className="text-[9px] text-slate-400 mt-0.5 truncate font-mono">
              {formatDuration(metrics.originalDurationSeconds)} → {formatDuration(metrics.cleanedDurationSeconds)}
            </p>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-xs transition hover:shadow-sm relative overflow-hidden group">
          <div className="flex items-center gap-2 mb-1.5 relative z-10">
            <div className="p-1.5 bg-emerald-50 text-emerald-600 rounded-md">
              <Gauge className="w-4 h-4" />
            </div>
            <span className="text-[10px] font-bold text-slate-550 tracking-wide uppercase">平均航速提升</span>
          </div>
          <div className="relative z-10">
            <div className="flex items-baseline gap-1.5">
              <span className="text-xl font-extrabold text-slate-800 font-mono">
                +{metrics.speedIncreasePercent.toFixed(1)}%
              </span>
              <span className="text-[10px] font-semibold text-emerald-600">评估增幅</span>
            </div>
            <p className="text-[10px] text-slate-500 mt-1 truncate">
              {metrics.originalAvgSpeedKnots.toFixed(1)} kn →{' '}
              <span className="text-emerald-700 font-bold">{metrics.cleanedAvgSpeedKnots.toFixed(1)} kn</span>
            </p>
            <p className="text-[9px] text-slate-400 mt-1 font-mono">该卡仍由当前轨迹点计算</p>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-xs transition hover:shadow-sm relative overflow-hidden group">
          <div className="flex items-center gap-2 mb-1.5 relative z-10">
            <div className="p-1.5 bg-blue-50 text-blue-600 rounded-md">
              <Compass className="w-4 h-4" />
            </div>
            <span className="text-[10px] font-bold text-slate-550 tracking-wide uppercase">航向折点特征</span>
          </div>
          <div className="relative z-10">
            <div className="flex items-baseline gap-1.5">
              <span className="text-xl font-extrabold text-slate-800 font-mono">
                {metrics.maxTurningAngleDeg ? `${metrics.maxTurningAngleDeg.toFixed(1)}°` : 'N/A'}
              </span>
              <span className="text-[10px] font-semibold text-blue-600">最大偏转</span>
            </div>
            <p className="text-[10px] text-slate-500 mt-1 truncate">
              拐点: <span className="font-mono font-semibold text-slate-700">{metrics.turningPointIndex !== undefined ? `#${metrics.turningPointIndex}` : '无'}</span>
            </p>
            <p className="text-[9px] text-slate-400 mt-1 font-mono">
              {metrics.turningPointTime ? `Time: ${formatTime(metrics.turningPointTime)}` : 'Time: N/A'}
            </p>
          </div>
        </div>
      </div>

      {metrics.metricsSource === 'hybrid' && (
        <div className="text-[10px] text-slate-500 font-mono px-1">
          说明：起止时间、徘徊点数、转折点索引和转角优先来自上传的徘徊结果文件；速度相关项仍由当前轨迹点计算。
        </div>
      )}
    </div>
  );
}
