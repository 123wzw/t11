import type { AlignmentResult } from './index';

export interface ChunkAlignmentConfig {
  match_score: number;
  mismatch_score: number;
  gap_penalty: number;
}

export interface SequenceChunk {
  chunkId: number;
  seq1: string;
  seq2: string;
  seq1Offset: number;
  seq2Offset: number;
  config: ChunkAlignmentConfig;
  overlap: number;
}

export interface ChunkAlignmentResult {
  chunkId: number;
  result: AlignmentResult;
  seq1Offset: number;
  seq2Offset: number;
  seq1Length: number;
  seq2Length: number;
  timeMs: number;
  workerId: number;
}

export type WorkerMessageType = 
  | 'init'
  | 'align_chunk'
  | 'progress'
  | 'chunk_complete'
  | 'error'
  | 'ready';

export interface WorkerMessage {
  type: WorkerMessageType;
  payload?: any;
}

export interface WorkerInitMessage extends WorkerMessage {
  type: 'init';
  payload: {
    wasmUrl: string;
  };
}

export interface WorkerAlignMessage extends WorkerMessage {
  type: 'align_chunk';
  payload: SequenceChunk;
}

export interface WorkerProgressMessage extends WorkerMessage {
  type: 'progress';
  payload: {
    chunkId: number;
    stage: string;
    progress: number;
  };
}

export interface WorkerChunkCompleteMessage extends WorkerMessage {
  type: 'chunk_complete';
  payload: ChunkAlignmentResult;
}

export interface WorkerErrorMessage extends WorkerMessage {
  type: 'error';
  payload: {
    chunkId?: number;
    message: string;
    stack?: string;
  };
}

export interface WorkerReadyMessage extends WorkerMessage {
  type: 'ready';
  payload: {
    workerId: number;
  };
}

export interface ParallelAlignmentOptions {
  chunkSize?: number;
  overlap?: number;
  maxWorkers?: number;
  minChunkSize?: number;
}

export interface ParallelAlignmentProgress {
  stage: 'splitting' | 'aligning' | 'merging' | 'complete';
  totalChunks: number;
  completedChunks: number;
  activeWorkers: number;
  currentProgress: number;
  chunkProgress: Map<number, number>;
}

export interface ParallelAlignmentResult {
  result: AlignmentResult;
  totalChunks: number;
  totalTimeMs: number;
  workerCount: number;
  chunkTimes: number[];
  algorithm: string;
}

export interface ChunkTask {
  chunk: SequenceChunk;
  workerId: number;
  startTime?: number;
  completed?: boolean;
}

export interface WorkerPoolState {
  workers: Map<number, Worker>;
  busyWorkers: Set<number>;
  taskQueue: SequenceChunk[];
  results: Map<number, ChunkAlignmentResult>;
}

export interface MergedAlignmentState {
  alignedSeq1: string[];
  alignedSeq2: string[];
  matchPositions: number[];
  gapPositions1: number[];
  gapPositions2: number[];
  totalOffset: number;
}

export const DEFAULT_PARALLEL_OPTIONS: Required<ParallelAlignmentOptions> = {
  chunkSize: 5000,
  overlap: 200,
  maxWorkers: Math.min(navigator?.hardwareConcurrency || 4, 8),
  minChunkSize: 1000,
};

export const PARALLEL_THRESHOLD = 10000;

export function shouldUseParallelAlignment(
  seq1Length: number,
  seq2Length: number,
  options?: ParallelAlignmentOptions
): boolean {
  const maxLen = Math.max(seq1Length, seq2Length);
  const threshold = options?.minChunkSize || PARALLEL_THRESHOLD;
  return maxLen >= threshold;
}

export function calculateOptimalChunkSize(
  seq1Length: number,
  seq2Length: number,
  options?: ParallelAlignmentOptions
): number {
  const maxLen = Math.max(seq1Length, seq2Length);
  const maxWorkers = options?.maxWorkers || DEFAULT_PARALLEL_OPTIONS.maxWorkers;
  const minChunkSize = options?.minChunkSize || DEFAULT_PARALLEL_OPTIONS.minChunkSize;
  const preferredChunkSize = options?.chunkSize || DEFAULT_PARALLEL_OPTIONS.chunkSize;

  const chunksByWorkers = Math.ceil(maxLen / maxWorkers);
  
  return Math.max(minChunkSize, Math.min(preferredChunkSize, chunksByWorkers));
}
