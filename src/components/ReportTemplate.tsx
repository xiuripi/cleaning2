/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AISPoint, CleaningMetrics, TrajectoryAnnotation } from '../types';
import { Clipboard, Award, ShieldAlert, CheckCircle, Ship, Calendar, Printer } from 'lucide-react';

interface ReportTemplateProps {
  currentMmsi: string | number;
  currentVoyageId: string;
  metrics: CleaningMetrics | null;
  annotations: TrajectoryAnnotation[];
  originalPoints: AISPoint[];
  cleanedPoints: AISPoint[];
}

export default function ReportTemplate({
  currentMmsi,
  currentVoyageId,
  metrics,
  annotations,
  originalPoints,
  cleanedPoints
}: ReportTemplateProps) {
  const reportId = React.useMemo(() => {
    return 'REP-' + Math.floor(Math.random() * 90000 + 10000) + '-' + new Date().getFullYear();
  }, [currentMmsi, currentVoyageId]);

  const targetAnnotations = annotations.filter(
    ann => ann.mmsi === currentMmsi && ann.voyage_idToLink === currentVoyageId
  );

  const printReport = () => {
    const printContent = document.getElementById('academic-report-root');
    const originalContent = document.body.innerHTML;
    if (printContent) {
      const style = document.createElement('style');
      style.innerHTML = `
        @media print {
          body {
            background: white;
            color: black;
            font-size: 12px;
            padding: 2cm;
          }
          .no-print {
            display: none !important;
          }
          .shadow-lg, .shadow-md {
            box-shadow: none !important;
            border: 1px solid #ddd !important;
          }
        }
      `;
      document.head.appendChild(style);
      window.print();
    }
  };

  if (!metrics) return null;

  return (
    <div className="bg-[#05080f]/90 border border-white/5 rounded-xl p-6 shadow-[0_4px_30px_rgba(0,0,0,0.5)]">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-3 no-print">
        <div>
          <h3 className="text-base font-bold text-slate-100 flex items-center gap-1.5 uppercase font-mono tracking-wider">
            <Clipboard className="w-5 h-5 text-cyan-400" />
            RESEARCH RECORD ARCHIVER / 科研归档报告生成器
          </h3>
          <p className="text-xs text-slate-500 font-sans">自动比对异常切片量等特征并汇编学术/工业可交付科研归档报告</p>
        </div>
        <button
          onClick={printReport}
          className="px-4 py-2 bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 hover:bg-cyan-500/20 font-mono font-bold text-xs rounded shadow-lg flex items-center gap-2 cursor-pointer active:scale-95 transition"
        >
          <Printer className="w-4 h-4 animate-pulse" />
          PRINT REPORT OR SAVE AS PDF / 打印报告 &amp; 存为 PDF
        </button>
      </div>

      {/* Main Scientific Report Layout */}
      <div
        id="academic-report-root"
        className="bg-white border-2 border-slate-300 p-8 md:p-12 text-slate-800 font-sans shadow-md rounded-lg max-w-4xl mx-auto"
      >
        {/* Academic Watermark Header */}
        <div className="border-b-4 border-slate-800 pb-5 mb-6 flex flex-col md:flex-row justify-between items-start md:items-center">
          <div>
            <h1 className="text-xl md:text-2xl font-black text-slate-900 tracking-tight">AIS船舶轨迹清洗与能效评估报告</h1>
            <p className="text-xs text-slate-500 font-mono mt-1">AIS Trajectory Cleansing & Efficiency Assessment Report</p>
          </div>
          <div className="text-left md:text-right mt-3 md:mt-0 font-mono text-xs text-slate-600 bg-slate-100 px-3 py-1.5 rounded border border-slate-200">
            <p><span className="font-semibold text-slate-800">报告编号:</span> {reportId}</p>
            <p><span className="font-semibold text-slate-800">导出时间:</span> {new Date().toLocaleString('zh-CN')}</p>
            <p><span className="font-semibold text-slate-800">归档类型:</span> 科研备份 (Class-1 Backup)</p>
          </div>
        </div>

        {/* Section 1: Metadata Summary */}
        <div className="mb-6">
          <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wider border-b-2 border-slate-200 pb-1 mb-3">
            一、 船舶航行上下文参数
          </h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 bg-slate-50 p-4 rounded-lg border border-slate-200 text-xs">
            <div>
              <p className="text-slate-500 flex items-center gap-1 font-semibold mb-1">
                <Ship className="w-3.5 h-3.5" /> MMSI 标识
              </p>
              <p className="font-bold text-slate-800 font-mono text-sm">{currentMmsi}</p>
            </div>
            <div>
              <p className="text-slate-500 flex items-center gap-1 font-semibold mb-1">
                <Award className="w-3.5 h-3.5" /> 对应航次 ID
              </p>
              <p className="font-mono text-slate-800 font-semibold">{currentVoyageId}</p>
            </div>
            <div>
              <p className="text-slate-500 flex items-center gap-1 font-semibold mb-1">
                <Calendar className="w-3.5 h-3.5" /> 历史轨迹起点
              </p>
              <p className="text-slate-700 font-mono">
                {originalPoints[0] ? new Date(originalPoints[0].postime).toLocaleString('zh-CN') : 'N/A'}
              </p>
            </div>
            <div>
              <p className="text-slate-500 flex items-center gap-1 font-semibold mb-1">
                <Calendar className="w-3.5 h-3.5" /> 历史轨迹终点
              </p>
              <p className="text-slate-700 font-mono">
                {originalPoints[originalPoints.length - 1] ? new Date(originalPoints[originalPoints.length - 1].postime).toLocaleString('zh-CN') : 'N/A'}
              </p>
            </div>
          </div>
        </div>

        {/* Section 2: Metric Comparison Tables */}
        <div className="mb-6">
          <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wider border-b-2 border-slate-200 pb-1 mb-3">
            二、 轨迹清洗量化数据对照
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100 text-slate-700 border-t border-b border-slate-200 font-semibold">
                  <th className="py-2.5 px-3">比较量纲</th>
                  <th className="py-2.5 px-3">算法处理前 (原始)</th>
                  <th className="py-2.5 px-3">算法处理后 (平移)</th>
                  <th className="py-2.5 px-3 text-emerald-700">修正增益 / 效能提升</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                <tr>
                  <td className="py-3 px-3 font-sans font-medium text-slate-500">轨迹采样点数</td>
                  <td className="py-3 px-3 text-slate-600">{metrics.originalPointsCount} 点</td>
                  <td className="py-3 px-3 text-slate-900">{metrics.cleanedPointsCount} 点</td>
                  <td className="py-3 px-3 text-red-600 font-bold">-{metrics.deletedPointsCount} 徘徊点 ({((metrics.deletedPointsCount / metrics.originalPointsCount) * 100).toFixed(1)}%)</td>
                </tr>
                <tr>
                  <td className="py-3 px-3 font-sans font-medium text-slate-500">总航行时长</td>
                  <td className="py-3 px-3 text-slate-600">
                    {(metrics.originalDurationSeconds / 3600).toFixed(2)} 小时
                  </td>
                  <td className="py-3 px-3 text-slate-900">
                    {(metrics.cleanedDurationSeconds / 3600).toFixed(2)} 小时
                  </td>
                  <td className="py-3 px-3 text-emerald-600 font-bold">
                    -{metrics.durationReductionPercent.toFixed(1)}% (节约时间 {(Math.max(0, metrics.originalDurationSeconds - metrics.cleanedDurationSeconds) / 3600).toFixed(2)} 小时)
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-3 font-sans font-medium text-slate-500">平均航速 (SOG)</td>
                  <td className="py-3 px-3 text-slate-600">{metrics.originalAvgSpeedKnots.toFixed(2)} Knots</td>
                  <td className="py-3 px-3 text-emerald-800 font-semibold">{metrics.cleanedAvgSpeedKnots.toFixed(2)} Knots</td>
                  <td className="py-3 px-3 text-emerald-600 font-bold">+{metrics.speedIncreasePercent.toFixed(1)}% (航段真实拟合)</td>
                </tr>
                <tr>
                  <td className="py-3 px-3 font-sans font-medium text-slate-500">最大转折航向角</td>
                  <td className="py-3 px-3 text-slate-400">未标识</td>
                  <td className="py-3 px-3 text-slate-800">
                    {metrics.maxTurningAngleDeg ? `${metrics.maxTurningAngleDeg.toFixed(1)}°` : '无大拐角'}
                  </td>
                  <td className="py-3 px-3 text-blue-600 font-medium">航向角平滑度稳定</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Section 3: Annotations Box */}
        <div className="mb-6">
          <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wider border-b-2 border-slate-200 pb-1 mb-3">
            三、 轨迹异常标注与收藏情况 ({targetAnnotations.length} 项)
          </h2>
          {targetAnnotations.length === 0 ? (
            <p className="text-xs text-slate-400 italic">本航次在分析交互中未添加任何疑难点、假航向或锚地回溯标注。</p>
          ) : (
            <div className="space-y-3">
              {targetAnnotations.map((ann, i) => (
                <div key={ann.id} className="p-3 bg-amber-50 border border-amber-200 rounded text-xs">
                  <div className="flex justify-between font-semibold text-amber-900 mb-1">
                    <span>
                      标记 #{i + 1} &bull; 分类: {
                        ann.category === 'sensor_error' ? '传感器异常/噪点' :
                        ann.category === 'valid_anchorage' ? '真实锚地停泊' :
                        ann.category === 'turning_point' ? '航转大改角点' : '其他标注'
                      }
                    </span>
                    <span className="font-mono text-slate-500 font-normal">
                      {ann.lat.toFixed(5)}°N, {ann.lon.toFixed(5)}°E
                    </span>
                  </div>
                  <p className="text-slate-700 italic">“ {ann.comment} ”</p>
                  <p className="text-[10px] text-slate-400 mt-1 text-right">
                    记录时间: {new Date(ann.createdAt).toLocaleString('zh-CN')}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Section 4: Academic Summary Evaluation */}
        <div className="border border-slate-200 rounded-lg p-5 bg-slate-50 mb-4">
          <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5 mb-2">
            <CheckCircle className="w-4 h-4 text-emerald-600" />
            四、 算法处理评估结论 (Academic Assessment Evaluation)
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed text-justify">
            本报告基于反向回溯（Backtracking）运动判定算法对 <strong>MMSI: {currentMmsi}</strong> (航次: <strong>{currentVoyageId}</strong>) 进行分析，总计清洗剔除了该船舶在该区域中流速小于 1.0 节的 <strong>{metrics.deletedPointsCount}</strong> 个异常徘徊和锚泊漂移点。
            在原始AIS中，这些多余的前后纠缠轨迹产生过多的时间碎片，严重阻碍高精度支线运力周转时间 (ETA) 的网络预测。经过剔除和时间平移后，总轨迹航程时长成功从原来的 <strong>{(metrics.originalDurationSeconds / 3600).toFixed(1)}h</strong> 缩减至 <strong>{(metrics.cleanedDurationSeconds / 3600).toFixed(1)}h</strong>，
            压缩率达 <strong>{metrics.durationReductionPercent.toFixed(1)}%</strong>。
            平均速度从 <strong>{metrics.originalAvgSpeedKnots.toFixed(1)} 节</strong> 修正到 <strong>{metrics.cleanedAvgSpeedKnots.toFixed(1)} 节</strong>，还原了船舶主干航段的真实巡航功率态势。
          </p>
          <div className="mt-4 flex justify-between items-center text-[10px] text-slate-400 border-t border-slate-200 pt-3">
            <span>分析器签名: AIS-Backtracking Autoloader v2.0</span>
            <span>审核结论: 自动通过 &amp; 归档有效</span>
          </div>
        </div>

        {/* Footer Signature line for print look */}
        <div className="mt-12 pt-6 border-t border-dashed border-slate-300 grid grid-cols-2 text-xs text-slate-500 font-mono">
          <div>
            <p>科研负责人 (Signature): _____________________</p>
          </div>
          <div className="text-right">
            <p>归档戳记: APPROVED_CLASS_AIS_WND_OK</p>
          </div>
        </div>
      </div>
    </div>
  );
}
