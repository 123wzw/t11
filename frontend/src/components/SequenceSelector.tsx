import React from 'react';
import type { Sequence } from '../types';

interface SequenceSelectorProps {
  sequences: Sequence[];
  selectedIndices: [number, number] | null;
  onSelect: (indices: [number, number]) => void;
}

export const SequenceSelector: React.FC<SequenceSelectorProps> = ({
  sequences,
  selectedIndices,
  onSelect
}) => {
  const handleSelect = (index: number, position: 'first' | 'second') => {
    if (position === 'first') {
      if (selectedIndices && selectedIndices[1] !== index) {
        onSelect([index, selectedIndices[1]]);
      } else {
        onSelect([index, index + 1 < sequences.length ? index + 1 : 0]);
      }
    } else {
      if (selectedIndices && selectedIndices[0] !== index) {
        onSelect([selectedIndices[0], index]);
      }
    }
  };

  return (
    <div className="bg-slate-800/50 rounded-xl p-6 border border-slate-700">
      <h2 className="text-xl font-semibold text-slate-100 mb-4">选择比对序列</h2>
      
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {[0, 1].map((pos) => (
          <div key={pos}>
            <label className="block text-sm font-medium text-slate-300 mb-2">
              序列 {pos + 1}
            </label>
            <select
              value={selectedIndices ? selectedIndices[pos] : ''}
              onChange={(e) => handleSelect(parseInt(e.target.value), pos === 0 ? 'first' : 'second')}
              className="w-full px-4 py-3 bg-slate-900 border border-slate-600 rounded-lg text-slate-100 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
            >
              <option value="" disabled>请选择序列...</option>
              {sequences.map((seq, index) => (
                <option key={seq.id} value={index}>
                  {seq.name.length > 50 ? seq.name.slice(0, 50) + '...' : seq.name}
                </option>
              ))}
            </select>
            
            {selectedIndices && (
              <div className="mt-3 p-3 bg-slate-900/50 rounded-lg">
                {(() => {
                  const seq = sequences[selectedIndices[pos]];
                  return (
                    <>
                      <p className="text-xs text-slate-400 mb-1">
                        ID: <span className="text-slate-300">{seq.id}</span>
                      </p>
                      <p className="text-xs text-slate-400 mb-1">
                        长度: <span className="text-slate-300">{seq.length.toLocaleString()} bp</span>
                      </p>
                      <p className="text-xs text-slate-400">
                        GC 含量: <span className="text-blue-400">{seq.gc_content.toFixed(1)}%</span>
                      </p>
                    </>
                  );
                })()}
              </div>
            )}
          </div>
        ))}
      </div>
      
      {selectedIndices && (
        <div className="mt-6 p-4 bg-blue-900/20 border border-blue-800/50 rounded-lg">
          <p className="text-sm text-blue-300">
            已选择对 "{sequences[selectedIndices[0]].name}" 和 "{sequences[selectedIndices[1]].name}" 进行全局序列比对。
          </p>
        </div>
      )}
    </div>
  );
};
