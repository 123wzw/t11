import { useState, useCallback, useRef, useEffect } from 'react';
import type { AlignmentState, Sequence, AlignmentConfig, AlignmentResult, ProcessedSequencesResponse } from '../types';
import type { AlignmentProgress } from '../wasm/wasm.d';
import type { ParallelAlignmentProgress } from '../types/worker';
import { WebSocketManager, processWebSocketStream } from '../services/websocket';
import { performAlignment, initWasm, estimateAlignmentMemory, getMaxSequenceLength } from '../wasm';
import { ParallelAligner } from '../services/parallel-aligner';

const initialState: AlignmentState = {
  status: 'idle',
  sequences: [],
  selectedIndices: null,
  config: {
    match_score: 1,
    mismatch_score: -1,
    gap_penalty: -2,
    stream_chunk_size: 100
  },
  result: null,
  progress: 0,
  error: null,
  wsStatus: 'disconnected',
  receivedChunks: {
    seq1: '',
    seq2: ''
  },
  memoryWarning: undefined,
  isLargeFile: false,
  alignmentStage: undefined,
  useParallelAlignment: false,
  totalChunks: 0,
  completedChunks: 0,
  activeWorkers: 0,
  workerCount: 0,
  chunkProgress: {}
};

export function useAlignmentState() {
  const [state, setState] = useState<AlignmentState>(initialState);
  const wsManagerRef = useRef<WebSocketManager | null>(null);
  const wasmInitializedRef = useRef(false);
  const parallelAlignerRef = useRef<ParallelAligner | null>(null);

  useEffect(() => {
    const init = async () => {
      try {
        await initWasm();
        wasmInitializedRef.current = true;
        console.log('WASM initialized');
      } catch (error) {
        console.warn('WASM initialization failed, using fallback:', error);
      }
    };
    init();
  }, []);

  const handleUploadComplete = useCallback((data: ProcessedSequencesResponse) => {
    setState(prev => ({
      ...prev,
      status: 'uploaded',
      sequences: data.sequences,
      selectedIndices: data.sequences.length >= 2 ? [0, 1] : null,
      error: null
    }));
  }, []);

  const handleError = useCallback((error: string) => {
    setState(prev => ({
      ...prev,
      status: 'error',
      error: error
    }));
  }, []);

  const handleConfigChange = useCallback((config: AlignmentConfig) => {
    setState(prev => ({
      ...prev,
      config
    }));
  }, []);

  const handleSequenceSelect = useCallback((indices: [number, number]) => {
    setState(prev => ({
      ...prev,
      selectedIndices: indices
    }));
  }, []);

  const startAlignment = useCallback(async () => {
    if (!state.selectedIndices || state.sequences.length < 2) {
      handleError('请先选择两条序列进行比对');
      return;
    }

    try {
      setState(prev => ({
        ...prev,
        status: 'connecting',
        wsStatus: 'connecting',
        progress: 0,
        error: null,
        result: null,
        receivedChunks: { seq1: '', seq2: '' }
      }));

      const wsManager = new WebSocketManager();
      wsManagerRef.current = wsManager;

      wsManager.onOpen(() => {
        setState(prev => ({ ...prev, wsStatus: 'connected' }));
      });

      wsManager.onClose(() => {
        setState(prev => ({ ...prev, wsStatus: 'disconnected' }));
      });

      wsManager.onError(() => {
        setState(prev => ({ ...prev, wsStatus: 'error' }));
      });

      await wsManager.connect();

      wsManager.sendAlignmentConfig(
        state.sequences,
        state.selectedIndices,
        state.config
      );

      let seq1Builder = '';
      let seq2Builder = '';
      let totalLength1 = 0;
      let totalLength2 = 0;

      const cleanup = processWebSocketStream(wsManager, {
        onConfig: (config) => {
          totalLength1 = config.seq1_length;
          totalLength2 = config.seq2_length;
          setState(prev => ({ ...prev, status: 'receiving' }));
        },
        
        onSequenceChunk: (data) => {
          if (data.sequence_index === 0) {
            seq1Builder += data.chunk;
          } else {
            seq2Builder += data.chunk;
          }
          
          const received = seq1Builder.length + seq2Builder.length;
          const total = totalLength1 + totalLength2;
          const progress = total > 0 ? Math.round((received / total) * 50) : 0;
          
          setState(prev => ({
            ...prev,
            progress,
            receivedChunks: {
              seq1: seq1Builder,
              seq2: seq2Builder
            }
          }));
        },
        
        onSequencesComplete: async () => {
          const useParallel = ParallelAligner.shouldUseParallel(seq1Builder.length, seq2Builder.length);
          
          setState(prev => ({ 
            ...prev, 
            status: 'aligning', 
            progress: 50,
            useParallelAlignment: useParallel,
            alignmentStage: useParallel ? '正在初始化并行比对...' : '正在初始化比对算法...'
          }));
          
          try {
            let result: AlignmentResult;
            
            if (useParallel) {
              console.log('[useAlignmentState] Using parallel alignment');
              
              const parallelAligner = new ParallelAligner();
              parallelAlignerRef.current = parallelAligner;
              
              const parallelProgressCallback = (progress: ParallelAlignmentProgress) => {
                const stageMessages: Record<string, string> = {
                  'splitting': '正在分割序列...',
                  'aligning': `正在并行比对 (${progress.completedChunks}/${progress.totalChunks} 分块)...`,
                  'merging': '正在合并比对结果...',
                  'complete': '比对完成'
                };
                
                const chunkProgressObj: Record<number, number> = {};
                progress.chunkProgress.forEach((value, key) => {
                  chunkProgressObj[key] = value;
                });
                
                setState(prev => ({
                  ...prev,
                  progress: progress.currentProgress,
                  alignmentStage: stageMessages[progress.stage] || progress.stage,
                  totalChunks: progress.totalChunks,
                  completedChunks: progress.completedChunks,
                  activeWorkers: progress.activeWorkers,
                  chunkProgress: chunkProgressObj
                }));
              };
              
              const parallelResult = await parallelAligner.align(
                seq1Builder,
                seq2Builder,
                {
                  match_score: state.config.match_score,
                  mismatch_score: state.config.mismatch_score,
                  gap_penalty: state.config.gap_penalty,
                },
                parallelProgressCallback
              );
              
              result = parallelResult.result;
              
              setState(prev => ({
                ...prev,
                workerCount: parallelResult.workerCount
              }));
              
            } else {
              console.log('[useAlignmentState] Using single-threaded alignment');
              
              const stageNames: Record<string, string> = {
                'initializing': '正在初始化比对算法...',
                'computing_score_matrix': '正在计算打分矩阵...',
                'backtracking': '正在回溯比对路径...',
                'complete': '比对完成'
              };
              
              const progressCallback = (progress: AlignmentProgress) => {
                const stage = stageNames[progress.stage] || progress.stage;
                const overallProgress = 50 + Math.floor(progress.progress * 0.4);
                
                setState(prev => ({
                  ...prev,
                  progress: overallProgress,
                  alignmentStage: stage,
                  memoryWarning: progress.memory_used && progress.memory_used > 100 * 1024 * 1024
                    ? `内存使用较高: ${(progress.memory_used / 1024 / 1024).toFixed(1)} MB`
                    : undefined
                }));
                
                if (progress.current_row && progress.total_rows) {
                  wsManager.sendProgressUpdate({
                    stage: progress.stage,
                    current_row: progress.current_row,
                    total_rows: progress.total_rows,
                    progress: progress.progress
                  });
                }
              };
              
              result = await performAlignment(
                seq1Builder,
                seq2Builder,
                state.config.match_score,
                state.config.mismatch_score,
                state.config.gap_penalty,
                progressCallback
              );
            }
            
            wsManager.sendAlignmentResult(result);
            wsManager.sendComplete();
            
            setState(prev => ({
              ...prev,
              status: 'rendering',
              progress: 90,
              result: result as AlignmentResult,
              alignmentStage: '正在渲染比对结果...',
              memoryWarning: undefined
            }));
            
            setTimeout(() => {
              setState(prev => ({
                ...prev,
                status: 'complete',
                progress: 100,
                alignmentStage: undefined
              }));
            }, 500);
            
          } catch (alignError) {
            const errorMsg = alignError instanceof Error ? alignError.message : '序列比对失败';
            wsManager.sendError(errorMsg);
            handleError(errorMsg);
          }
        },
        
        onError: (message) => {
          handleError(message);
        },
        
        onFinalStatus: () => {
          wsManager.disconnect();
        }
      });

      return () => {
        cleanup();
        wsManager.disconnect();
      };

    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : '连接服务器失败';
      handleError(errorMsg);
    }
  }, [state.selectedIndices, state.sequences, state.config, handleError]);

  const reset = useCallback(() => {
    if (wsManagerRef.current) {
      wsManagerRef.current.disconnect();
      wsManagerRef.current = null;
    }
    if (parallelAlignerRef.current) {
      parallelAlignerRef.current.cancel();
      parallelAlignerRef.current = null;
    }
    setState(initialState);
  }, []);

  const resetToUploaded = useCallback(() => {
    if (wsManagerRef.current) {
      wsManagerRef.current.disconnect();
      wsManagerRef.current = null;
    }
    if (parallelAlignerRef.current) {
      parallelAlignerRef.current.cancel();
      parallelAlignerRef.current = null;
    }
    setState(prev => ({
      ...initialState,
      sequences: prev.sequences,
      selectedIndices: prev.selectedIndices,
      status: 'uploaded'
    }));
  }, []);

  const setIsLoading = useCallback((loading: boolean) => {
    setState(prev => ({
      ...prev,
      status: loading ? 'uploading' : prev.status
    }));
  }, []);

  return {
    state,
    handleUploadComplete,
    handleError,
    handleConfigChange,
    handleSequenceSelect,
    startAlignment,
    reset,
    resetToUploaded,
    setIsLoading
  };
}
