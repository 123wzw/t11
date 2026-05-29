import React, { useEffect, useRef, useState, useCallback } from 'react';
import type { AlignmentResult, RenderOptions } from '../types';

interface AlignmentCanvasProps {
  result: AlignmentResult | null;
  seq1Name: string;
  seq2Name: string;
  isRendering: boolean;
}

const COLOR_SCHEMES = {
  classic: {
    A: '#22c55e',
    T: '#ef4444',
    C: '#3b82f6',
    G: '#f59e0b',
    N: '#6b7280',
    '-': '#374151',
    match: 'rgba(34, 197, 94, 0.3)',
    mismatch: 'rgba(239, 68, 68, 0.2)',
    gap: 'rgba(107, 114, 128, 0.3)'
  },
  heatmap: {
    A: '#fef3c7',
    T: '#fecaca',
    C: '#bfdbfe',
    G: '#fde68a',
    N: '#d1d5db',
    '-': '#4b5563',
    match: 'rgba(22, 163, 74, 0.4)',
    mismatch: 'rgba(220, 38, 38, 0.3)',
    gap: 'rgba(75, 85, 99, 0.4)'
  },
  rainbow: {
    A: '#06b6d4',
    T: '#ec4899',
    C: '#8b5cf6',
    G: '#f97316',
    N: '#6b7280',
    '-': '#374151',
    match: 'rgba(34, 197, 94, 0.3)',
    mismatch: 'rgba(239, 68, 68, 0.2)',
    gap: 'rgba(107, 114, 128, 0.3)'
  }
};

export const AlignmentCanvas: React.FC<AlignmentCanvasProps> = ({
  result,
  seq1Name,
  seq2Name,
  isRendering
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [options, setOptions] = useState<RenderOptions>({
    showMatches: true,
    showGaps: true,
    colorScheme: 'classic',
    fontSize: 12,
    charWidth: 14,
    charHeight: 20
  });
  const [scrollOffset, setScrollOffset] = useState(0);
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 400 });

  const drawAlignment = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !result) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { width, height } = canvasSize;
    const colors = COLOR_SCHEMES[options.colorScheme];
    const { charWidth, charHeight, fontSize } = options;
    
    ctx.clearRect(0, 0, width, height);
    ctx.font = `${fontSize}px 'Courier New', monospace`;
    ctx.textBaseline = 'top';

    const seq1 = result.aligned_seq1;
    const seq2 = result.aligned_seq2;
    const matchPositions = new Set(result.match_positions);
    const gapPositions1 = new Set(result.gap_positions1);
    const gapPositions2 = new Set(result.gap_positions2);
    
    const charsPerRow = Math.floor((width - 180) / charWidth);
    const totalRows = Math.ceil(Math.max(seq1.length, seq2.length) / charsPerRow);
    const rowHeight = charHeight * 4 + 30;
    
    const visibleRows = Math.floor((height - 60) / rowHeight);
    const maxOffset = Math.max(0, totalRows - visibleRows);
    const startRow = Math.min(scrollOffset, maxOffset);
    
    const headerY = 10;
    ctx.fillStyle = '#94a3b8';
    ctx.font = `bold ${fontSize}px sans-serif`;
    ctx.fillText('位置', 10, headerY);
    ctx.fillText(seq1Name.length > 20 ? seq1Name.slice(0, 20) + '...' : seq1Name, 80, headerY);
    ctx.fillText(seq2Name.length > 20 ? seq2Name.slice(0, 20) + '...' : seq2Name, 80, headerY + charHeight + 5);

    for (let row = startRow; row < Math.min(startRow + visibleRows + 1, totalRows); row++) {
      const startIdx = row * charsPerRow;
      const endIdx = Math.min(startIdx + charsPerRow, Math.max(seq1.length, seq2.length));
      const y = 50 + (row - startRow) * rowHeight;
      
      ctx.fillStyle = '#64748b';
      ctx.font = `${fontSize - 1}px 'Courier New', monospace`;
      ctx.fillText(`${startIdx + 1}-${endIdx}`, 10, y + 2);
      
      for (let i = startIdx; i < endIdx; i++) {
        const x = 80 + (i - startIdx) * charWidth;
        const char1 = seq1[i] || '-';
        const char2 = seq2[i] || '-';
        const isMatch = matchPositions.has(i);
        const isGap1 = gapPositions1.has(i);
        const isGap2 = gapPositions2.has(i);

        if (options.showMatches && isMatch) {
          ctx.fillStyle = colors.match;
          ctx.fillRect(x - 1, y - 2, charWidth - 1, charHeight * 2 + 6);
        } else if (options.showGaps && (isGap1 || isGap2)) {
          ctx.fillStyle = colors.gap;
          ctx.fillRect(x - 1, y - 2, charWidth - 1, charHeight * 2 + 6);
        }

        const upperChar1 = char1.toUpperCase() as keyof typeof colors;
        const upperChar2 = char2.toUpperCase() as keyof typeof colors;
        ctx.fillStyle = colors[upperChar1] || colors['N'];
        ctx.fillText(char1, x, y);
        
        ctx.fillStyle = colors[upperChar2] || colors['N'];
        ctx.fillText(char2, x, y + charHeight + 4);
        
        if (isMatch) {
          ctx.fillStyle = colors.match.replace('0.3', '1');
          ctx.fillText('|', x + charWidth / 2 - 3, y + charHeight * 2 + 4);
        } else if (isGap1 || isGap2) {
          ctx.fillStyle = '#6b7280';
          ctx.fillText(' ', x + charWidth / 2 - 3, y + charHeight * 2 + 4);
        } else {
          ctx.fillStyle = '#f59e0b';
          ctx.fillText('.', x + charWidth / 2 - 1, y + charHeight * 2 + 4);
        }
      }
      
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(80, y + charHeight * 3 + 15);
      ctx.lineTo(width - 20, y + charHeight * 3 + 15);
      ctx.stroke();
    }

    if (isRendering) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#fbbf24';
      ctx.font = 'bold 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('正在渲染比对结果...', width / 2, height / 2 - 10);
      ctx.textAlign = 'left';
    }
  }, [result, seq1Name, seq2Name, options, canvasSize, scrollOffset, isRendering]);

  useEffect(() => {
    const updateSize = () => {
      if (containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        setCanvasSize({
          width: Math.max(rect.width, 600),
          height: Math.max(rect.height, 400)
        });
      }
    };

    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  useEffect(() => {
    drawAlignment();
  }, [drawAlignment]);

  const handleScroll = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    if (!result) return;
    
    const charsPerRow = Math.floor((canvasSize.width - 180) / options.charWidth);
    const totalRows = Math.ceil(Math.max(
      result.aligned_seq1.length,
      result.aligned_seq2.length
    ) / charsPerRow);
    const visibleRows = Math.floor((canvasSize.height - 60) / (options.charHeight * 4 + 30));
    const maxOffset = Math.max(0, totalRows - visibleRows);
    
    setScrollOffset(prev => {
      const newOffset = prev + (e.deltaY > 0 ? 1 : -1);
      return Math.max(0, Math.min(newOffset, maxOffset));
    });
  }, [result, canvasSize, options.charWidth, options.charHeight]);

  if (!result) {
    return (
      <div className="bg-slate-800/50 rounded-xl p-6 border border-slate-700">
        <h2 className="text-xl font-semibold text-slate-100 mb-4">序列比对可视化</h2>
        <div className="flex items-center justify-center h-64 text-slate-500">
          <div className="text-center">
            <svg className="w-16 h-16 mx-auto mb-4 text-slate-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M9 17V7m0 10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h2a2 2 0 012 2m0 10a2 2 0 002 2h2a2 2 0 002-2M9 7a2 2 0 012-2h2a2 2 0 012 2m0 10V7m0 10a2 2 0 002 2h2a2 2 0 002-2V7a2 2 0 00-2-2h-2a2 2 0 00-2 2" />
            </svg>
            <p>上传 FASTA 文件并选择序列后开始比对</p>
          </div>
        </div>
      </div>
    );
  }

  const matchCount = result.match_positions.length;
  const totalLength = Math.max(result.aligned_seq1.length, result.aligned_seq2.length);
  const identity = ((matchCount / totalLength) * 100).toFixed(1);
  const gapCount = result.gap_positions1.length + result.gap_positions2.length;

  return (
    <div className="bg-slate-800/50 rounded-xl p-6 border border-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
        <h2 className="text-xl font-semibold text-slate-100">序列比对可视化</h2>
        
        <div className="flex flex-wrap gap-3">
          <select
            value={options.colorScheme}
            onChange={(e) => setOptions(prev => ({ ...prev, colorScheme: e.target.value as RenderOptions['colorScheme'] }))}
            className="px-3 py-2 bg-slate-900 border border-slate-600 rounded-lg text-sm text-slate-200 focus:ring-2 focus:ring-blue-500"
          >
            <option value="classic">经典配色</option>
            <option value="heatmap">热图配色</option>
            <option value="rainbow">彩虹配色</option>
          </select>
          
          <label className="flex items-center gap-2 text-sm text-slate-300">
            <input
              type="checkbox"
              checked={options.showMatches}
              onChange={(e) => setOptions(prev => ({ ...prev, showMatches: e.target.checked }))}
              className="w-4 h-4 rounded bg-slate-900 border-slate-600 text-blue-500 focus:ring-blue-500"
            />
            高亮匹配
          </label>
          
          <label className="flex items-center gap-2 text-sm text-slate-300">
            <input
              type="checkbox"
              checked={options.showGaps}
              onChange={(e) => setOptions(prev => ({ ...prev, showGaps: e.target.checked }))}
              className="w-4 h-4 rounded bg-slate-900 border-slate-600 text-blue-500 focus:ring-blue-500"
            />
            高亮空位
          </label>
        </div>
      </div>
      
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div className="bg-slate-900/50 rounded-lg p-4 border border-slate-700">
          <p className="text-xs text-slate-500 uppercase tracking-wider">比对得分</p>
          <p className="text-2xl font-bold text-blue-400">{result.score}</p>
        </div>
        <div className="bg-slate-900/50 rounded-lg p-4 border border-slate-700">
          <p className="text-xs text-slate-500 uppercase tracking-wider">序列同一性</p>
          <p className="text-2xl font-bold text-green-400">{identity}%</p>
        </div>
        <div className="bg-slate-900/50 rounded-lg p-4 border border-slate-700">
          <p className="text-xs text-slate-500 uppercase tracking-wider">匹配位点</p>
          <p className="text-2xl font-bold text-emerald-400">{matchCount}</p>
        </div>
        <div className="bg-slate-900/50 rounded-lg p-4 border border-slate-700">
          <p className="text-xs text-slate-500 uppercase tracking-wider">空位总数</p>
          <p className="text-2xl font-bold text-amber-400">{gapCount}</p>
        </div>
      </div>
      
      <div className="flex flex-wrap gap-3 mb-4">
        <div className="flex items-center gap-2">
          <div className="w-4 h-4 rounded" style={{ backgroundColor: COLOR_SCHEMES[options.colorScheme].A }} />
          <span className="text-xs text-slate-400">A</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-4 h-4 rounded" style={{ backgroundColor: COLOR_SCHEMES[options.colorScheme].T }} />
          <span className="text-xs text-slate-400">T</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-4 h-4 rounded" style={{ backgroundColor: COLOR_SCHEMES[options.colorScheme].C }} />
          <span className="text-xs text-slate-400">C</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-4 h-4 rounded" style={{ backgroundColor: COLOR_SCHEMES[options.colorScheme].G }} />
          <span className="text-xs text-slate-400">G</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-4 h-4 rounded" style={{ backgroundColor: COLOR_SCHEMES[options.colorScheme].N }} />
          <span className="text-xs text-slate-400">N</span>
        </div>
        <div className="flex items-center gap-2 ml-4">
          <div className="w-4 h-4 rounded" style={{ backgroundColor: COLOR_SCHEMES[options.colorScheme].match }} />
          <span className="text-xs text-slate-400">匹配</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-4 h-4 rounded" style={{ backgroundColor: COLOR_SCHEMES[options.colorScheme].gap }} />
          <span className="text-xs text-slate-400">空位</span>
        </div>
      </div>
      
      <div 
        ref={containerRef}
        className="relative bg-slate-900 rounded-lg border border-slate-700 overflow-hidden"
        style={{ minHeight: '450px' }}
        onWheel={handleScroll}
      >
        <canvas
          ref={canvasRef}
          width={canvasSize.width}
          height={canvasSize.height}
          className="block w-full"
        />
        
        {result && (
          <div className="absolute bottom-2 right-2 text-xs text-slate-500">
            使用鼠标滚轮滚动查看更多序列
          </div>
        )}
      </div>
    </div>
  );
};
