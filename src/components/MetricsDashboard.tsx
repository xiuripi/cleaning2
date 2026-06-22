/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { CleaningMetrics } from '../types';
import { Trash2, Clock, Gauge, TrendingUp, AlertTriangle, Compass } from 'lucide-react';

interface MetricsDashboardProps {
  metrics: CleaningMetrics | null;
}

export default function MetricsDashboard({ metrics }: MetricsDashboardProps) {
  if (!metrics) {
    return (
      <div className="bg-slate-50 border border-dashed border-slate-200 rounded-xl p-8 text-center text-slate-500">
        <p className="text-sm">暂无当前航段量化效能数据，请选择或者导入航线</p>
      </div>
    );
  }

  // Format second durations into human-readable hours and minutes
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

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {/* 1. Deleted Wandering Points Card */}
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
            <p className="text-[9px] text-slate-500 mt-1 font-mono tracking-tight leading-tight whitespace-nowrap overflow-hidden text-ellipsis" title={`徘徊起止时间范围: \n从 ${formatTime(metrics.wanderingStartTime)} \n至 ${formatTime(metrics.wanderingEndTime)}`}>
              起止: {formatTime(metrics.wanderingStartTime)} ~ {formatTime(metrics.wanderingEndTime)}
            </p>
          ) : (
            <p className="text-[9px] text-slate-400 mt-1 font-mono leading-tight">起止时间: N/A</p>
          )}
        </div>
      </div>

      {/* 2. Trajectory Duration Compression Card */}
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
            <span className="text-[10px] font-semibold text-amber-600">
              已缩减
            </span>
          </div>
          <p className="text-[10px] text-amber-600 font-semibold mt-1">
            缩减时长: {formatDuration(savedSeconds)}
          </p>
          <p className="text-[9px] text-slate-400 mt-0.5 truncate font-mono" title={`原长: ${formatDuration(metrics.originalDurationSeconds)} \n现长: ${formatDuration(metrics.cleanedDurationSeconds)}`}>
            {formatDuration(metrics.originalDurationSeconds)} → {formatDuration(metrics.cleanedDurationSeconds)}
          </p>
        </div>
      </div>

      {/* 3. Average Speed Improvement Card */}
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
            <span className="text-[10px] font-semibold text-emerald-600">
              评估增幅
            </span>
          </div>
          <p className="text-[10px] text-slate-500 mt-1 truncate">
            {metrics.originalAvgSpeedKnots.toFixed(1)} kn → <span className="text-emerald-700 font-bold">{metrics.cleanedAvgSpeedKnots.toFixed(1)} kn</span>
          </p>
        </div>
      </div>

      {/* 4. Turning Point Detection Insights */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-xs transition hover:shadow-sm relative overflow-hidden group">
        <div className="flex items-center gap-2 mb-1.5 relative z-10">
          <div className="p-1.5 bg-blue-50 text-blue-600 rounded-md">
            <Compass className="w-4 h-4" />
          </div>
          <span className="text-[10px] font-bold text-slate-550 tracking-wide uppercase">航向角转折特征值</span>
        </div>
        <div className="relative z-10">
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-extrabold text-slate-800 font-mono">
              {metrics.maxTurningAngleDeg ? `${metrics.maxTurningAngleDeg.toFixed(1)}°` : "N/A"}
            </span>
            <span className="text-[10px] font-semibold text-blue-600">
              最大偏转
            </span>
          </div>
          <p className="text-[10px] text-slate-500 mt-1 truncate">
            拐点: <span className="font-mono font-semibold text-slate-700">{metrics.turningPointIndex !== undefined ? `#${metrics.turningPointIndex}` : "无"}</span> &bull; 弯度阈 45°
          </p>
        </div>
      </div>
    </div>
  );
}
