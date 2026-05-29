import React, { useCallback, useState } from 'react';
import { FileUpload } from './components/FileUpload';
import { SequenceSelector } from './components/SequenceSelector';
import { ScoringConfig } from './components/ScoringConfig';
import { AlignmentCanvas } from './components/AlignmentCanvas';
import { useAlignmentState } from './hooks/useAlignmentState';

const App: React.FC = () => {
  const [isLargeFile, setIsLargeFile] = useState(false);
  
  const {
    state,
    handleUploadComplete,
    handleError,
    handleConfigChange,
    handleSequenceSelect,
    startAlignment,
    reset,
    resetToUploaded,
    setIsLoading
  } = useAlignmentState();

  const handleReset = useCallback(() => {
    setIsLargeFile(false);
    reset();
  }, [reset]);

  const handleResetToUploaded = useCallback(() => {
    resetToUploaded();
  }, [resetToUploaded]);

  const isBusy = ['uploading', 'connecting', 'receiving', 'aligning', 'rendering'].includes(state.status);
  const showResults = state.result !== null;

  const getStatusText = () => {
    switch (state.status) {
      case 'idle': return '等待上传文件';
      case 'uploading': return '正在上传和预处理文件...';
      case 'uploaded': return '文件处理完成，请选择序列并开始比对';
      case 'connecting': return '正在连接服务器...';
      case 'receiving': return `正在接收序列数据... ${state.progress}%`;
      case 'aligning': return `正在执行序列比对... ${state.progress}%`;
      case 'rendering': return `正在渲染结果... ${state.progress}%`;
      case 'complete': return '比对完成！';
      case 'error': return `错误: ${state.error}`;
      default: return '';
    }
  };

  const getStatusColor = () => {
    if (state.status === 'error') return 'text-red-400';
    if (state.status === 'complete') return 'text-green-400';
    if (isBusy) return 'text-blue-400';
    return 'text-slate-400';
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900">
      <header className="bg-slate-800/80 backdrop-blur-sm border-b border-slate-700 sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-gradient-to-br from-blue-500 to-purple-600 rounded-lg flex items-center justify-center">
                <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
                </svg>
              </div>
              <div>
                <h1 className="text-xl font-bold text-white">DNA 序列比对可视化系统</h1>
                <p className="text-xs text-slate-400">React + Rust (WASM) + FastAPI</p>
              </div>
            </div>
            
            <div className="flex items-center gap-4">
              <div className={`text-sm font-medium ${getStatusColor()}`}>
                {getStatusText()}
              </div>
              
              {state.status !== 'idle' && state.status !== 'uploading' && (
                <div className="flex items-center gap-2">
                  {state.status === 'complete' ? (
                    <button
                      onClick={handleResetToUploaded}
                      className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium rounded-lg transition-colors"
                    >
                      重新比对
                    </button>
                  ) : (
                    <button
                      onClick={handleReset}
                      className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 text-sm font-medium rounded-lg transition-colors"
                    >
                      重置
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
          
          {isBusy && (
            <div className="mt-3 h-1 bg-slate-700 rounded-full overflow-hidden">
              <div 
                className="h-full bg-gradient-to-r from-blue-500 to-purple-500 transition-all duration-300"
                style={{ width: `${state.progress || 100}%` }}
              />
            </div>
          )}
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {state.status === 'idle' || state.status === 'uploading' ? (
          <div className="py-12">
            <FileUpload
              onUploadComplete={handleUploadComplete}
              onError={handleError}
              isLoading={state.status === 'uploading'}
              setIsLoading={setIsLoading}
              isLargeFile={isLargeFile}
              setIsLargeFile={setIsLargeFile}
            />
          </div>
        ) : (
          <div className="space-y-6">
            <div className="bg-slate-800/50 rounded-xl p-4 border border-slate-700">
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <span className={`w-2 h-2 rounded-full ${state.wsStatus === 'connected' ? 'bg-green-500' : state.wsStatus === 'connecting' ? 'bg-yellow-500 animate-pulse' : 'bg-slate-500'}`} />
                  <span className="text-sm text-slate-400">
                    WebSocket: {state.wsStatus === 'connected' ? '已连接' : state.wsStatus === 'connecting' ? '连接中' : '未连接'}
                  </span>
                </div>
                
                {state.sequences.length > 0 && (
                  <div className="text-sm text-slate-400">
                    已加载 <span className="text-slate-200 font-medium">{state.sequences.length}</span> 条序列
                    {state.status === 'uploaded' && state.selectedIndices && (
                      <>
                        {' · '}
                        序列 1: <span className="text-blue-400">{state.sequences[state.selectedIndices[0]].length.toLocaleString()} bp</span>
                        {' · '}
                        序列 2: <span className="text-purple-400">{state.sequences[state.selectedIndices[1]].length.toLocaleString()} bp</span>
                      </>
                    )}
                    {state.result?.algorithm && (
                      <>
                        {' · '}
                        算法: <span className="text-green-400">{state.result.algorithm}</span>
                      </>
                    )}
                    {state.result?.memory_used && (
                      <>
                        {' · '}
                        内存: <span className="text-cyan-400">{(state.result.memory_used / 1024 / 1024).toFixed(2)} MB</span>
                      </>
                    )}
                  </div>
                )}
              </div>
              
              {isLargeFile && state.status === 'uploaded' && (
                <div className="mt-3 pt-3 border-t border-slate-700">
                  <div className="flex items-center gap-2 text-sm text-yellow-400">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span>大文件模式已启用 - 使用 Hirschberg 线性空间算法进行比对，内存占用降低 99% 以上</span>
                  </div>
                </div>
              )}
              
              {state.status === 'aligning' && (
                <div className="mt-3 pt-3 border-t border-slate-700">
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-sm text-blue-400">
                      <svg className="w-4 h-4 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                      </svg>
                      <span>{state.alignmentStage || '正在执行 Needleman-Wunsch 全局比对...'}</span>
                    </div>
                    
                    {state.useParallelAlignment && state.totalChunks && state.totalChunks > 0 && (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                          <span className="text-emerald-400">⚡ 并行模式</span>
                          <span className="text-slate-500">·</span>
                          <span>{state.workerCount || 0} 个 Worker</span>
                          <span className="text-slate-500">·</span>
                          <span>{state.completedChunks || 0}/{state.totalChunks} 分块</span>
                          <span className="text-slate-500">·</span>
                          <span>{state.activeWorkers || 0} 活跃</span>
                        </div>
                        
                        <div className="grid grid-cols-4 md:grid-cols-8 gap-1">
                          {Array.from({ length: Math.min(state.totalChunks ?? 0, 8) }).map((_, i) => {
                            const chunkId = i;
                            const progress = state.chunkProgress?.[chunkId] ?? 0;
                            const isComplete = (state.completedChunks ?? 0) > chunkId;
                            const isActive = progress > 0 && !isComplete;
                            return (
                              <div
                                key={chunkId}
                                className={`h-2 rounded transition-all duration-300 ${
                                  isComplete
                                    ? 'bg-emerald-500'
                                    : isActive
                                    ? 'bg-blue-500'
                                    : 'bg-slate-700'
                                }`}
                                style={{
                                  width: isActive ? `${progress}%` : isComplete ? '100%' : '10%'
                                }}
                              />
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {state.status === 'uploaded' && (
              <>
                <SequenceSelector
                  sequences={state.sequences}
                  selectedIndices={state.selectedIndices}
                  onSelect={handleSequenceSelect}
                />
                
                <ScoringConfig
                  config={state.config}
                  onChange={handleConfigChange}
                  disabled={isBusy}
                />
                
                <div className="flex justify-center">
                  <button
                    onClick={startAlignment}
                    disabled={!state.selectedIndices || isBusy}
                    className="px-8 py-4 bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 disabled:from-slate-600 disabled:to-slate-600 disabled:cursor-not-allowed text-white text-lg font-semibold rounded-xl shadow-lg shadow-blue-500/25 hover:shadow-blue-500/40 transition-all disabled:shadow-none"
                  >
                    开始全局序列比对
                  </button>
                </div>
              </>
            )}

            {(isBusy || showResults) && (
              <AlignmentCanvas
                result={state.result}
                seq1Name={state.selectedIndices ? state.sequences[state.selectedIndices[0]].name : ''}
                seq2Name={state.selectedIndices ? state.sequences[state.selectedIndices[1]].name : ''}
                isRendering={state.status === 'rendering'}
              />
            )}

            {state.status === 'error' && (
              <div className="bg-red-900/20 border border-red-800/50 rounded-xl p-6">
                <div className="flex items-start gap-4">
                  <div className="w-10 h-10 bg-red-500/20 rounded-lg flex items-center justify-center flex-shrink-0">
                    <svg className="w-5 h-5 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold text-red-400">处理出错</h3>
                    <p className="text-red-300 mt-1">{state.error}</p>
                    <button
                      onClick={handleReset}
                      className="mt-4 px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-sm font-medium rounded-lg transition-colors"
                    >
                      重新开始
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      <footer className="border-t border-slate-800 mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="text-center text-sm text-slate-500">
            <p>DNA 序列比对可视化系统 · 基于 Needleman-Wunsch 算法</p>
            <p className="mt-1">前端: React + TypeScript · 计算: Rust + WebAssembly · 后端: Python + FastAPI</p>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default App;
