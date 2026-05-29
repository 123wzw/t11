import React from 'react';
import type { AlignmentConfig } from '../types';

interface ScoringConfigProps {
  config: AlignmentConfig;
  onChange: (config: AlignmentConfig) => void;
  disabled?: boolean;
}

export const ScoringConfig: React.FC<ScoringConfigProps> = ({
  config,
  onChange,
  disabled = false
}) => {
  const handleChange = (key: keyof AlignmentConfig, value: number) => {
    onChange({
      ...config,
      [key]: value
    });
  };

  return (
    <div className="bg-slate-800/50 rounded-xl p-6 border border-slate-700">
      <h2 className="text-xl font-semibold text-slate-100 mb-4">比对评分配置</h2>
      
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div>
          <label className="block text-sm font-medium text-slate-300 mb-2">
            匹配得分
          </label>
          <input
            type="number"
            value={config.match_score}
            onChange={(e) => handleChange('match_score', parseInt(e.target.value) || 0)}
            disabled={disabled}
            className="w-full px-4 py-3 bg-slate-900 border border-slate-600 rounded-lg text-slate-100 focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:opacity-50 disabled:cursor-not-allowed transition-all"
          />
          <p className="text-xs text-slate-500 mt-1">序列匹配时的奖励分</p>
        </div>
        
        <div>
          <label className="block text-sm font-medium text-slate-300 mb-2">
            错配罚分
          </label>
          <input
            type="number"
            value={config.mismatch_score}
            onChange={(e) => handleChange('mismatch_score', parseInt(e.target.value) || 0)}
            disabled={disabled}
            className="w-full px-4 py-3 bg-slate-900 border border-slate-600 rounded-lg text-slate-100 focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:opacity-50 disabled:cursor-not-allowed transition-all"
          />
          <p className="text-xs text-slate-500 mt-1">序列不匹配时的惩罚分</p>
        </div>
        
        <div>
          <label className="block text-sm font-medium text-slate-300 mb-2">
            空位罚分
          </label>
          <input
            type="number"
            value={config.gap_penalty}
            onChange={(e) => handleChange('gap_penalty', parseInt(e.target.value) || 0)}
            disabled={disabled}
            className="w-full px-4 py-3 bg-slate-900 border border-slate-600 rounded-lg text-slate-100 focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:opacity-50 disabled:cursor-not-allowed transition-all"
          />
          <p className="text-xs text-slate-500 mt-1">插入/删除空位的惩罚分</p>
        </div>
        
        <div>
          <label className="block text-sm font-medium text-slate-300 mb-2">
            流传输块大小
          </label>
          <input
            type="number"
            value={config.stream_chunk_size}
            onChange={(e) => handleChange('stream_chunk_size', parseInt(e.target.value) || 100)}
            disabled={disabled}
            min="10"
            max="1000"
            className="w-full px-4 py-3 bg-slate-900 border border-slate-600 rounded-lg text-slate-100 focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:opacity-50 disabled:cursor-not-allowed transition-all"
          />
          <p className="text-xs text-slate-500 mt-1">WebSocket 传输块大小</p>
        </div>
      </div>
      
      <div className="mt-6 p-4 bg-slate-900/50 rounded-lg border border-slate-700">
        <h3 className="text-sm font-medium text-slate-300 mb-2">Needleman-Wunsch 算法说明</h3>
        <p className="text-xs text-slate-400 leading-relaxed">
          Needleman-Wunsch 算法是一种全局序列比对算法，通过动态规划计算两条序列的最佳比对。
          算法使用打分矩阵来记录子问题的最优解，然后通过回溯得到最终的比对结果。
          默认配置：匹配 +1，错配 -1，空位 -2。
        </p>
      </div>
    </div>
  );
};
