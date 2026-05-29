import type {
  SequenceChunk,
  ChunkAlignmentResult,
  ChunkAlignmentConfig,
  ParallelAlignmentOptions,
  ParallelAlignmentProgress,
  ParallelAlignmentResult,
} from '../types/worker';
import type { AlignmentResult } from '../types';
import {
  DEFAULT_PARALLEL_OPTIONS,
  shouldUseParallelAlignment,
  calculateOptimalChunkSize,
} from '../types/worker';

import AlignmentWorker from 'worker-loader!../workers/alignment.worker';

type ProgressCallback = (progress: ParallelAlignmentProgress) => void;
type ChunkProgressCallback = (chunkId: number, stage: string, progress: number) => void;

export class ParallelAligner {
  private options: Required<ParallelAlignmentOptions>;
  private workers: Map<number, Worker> = new Map();
  private busyWorkers: Set<number> = new Set();
  private results: Map<number, ChunkAlignmentResult> = new Map();
  private chunkProgress: Map<number, number> = new Map();
  private taskQueue: SequenceChunk[] = [];
  private totalChunks = 0;
  private startTime = 0;
  private chunkTimes: number[] = [];
  private workerIdCounter = 0;
  private resolvePromise?: (result: ParallelAlignmentResult) => void;
  private rejectPromise?: (error: Error) => void;
  private progressCallback?: ProgressCallback;
  private chunkProgressCallback?: ChunkProgressCallback;
  private isCancelled = false;

  constructor(options?: ParallelAlignmentOptions) {
    this.options = {
      ...DEFAULT_PARALLEL_OPTIONS,
      ...options,
    };
  }

  private createWorker(): Worker {
    const worker = new AlignmentWorker();
    const workerId = this.workerIdCounter++;

    worker.onmessage = (event) => {
      this.handleWorkerMessage(workerId, event.data);
    };

    worker.onerror = (error) => {
      this.handleWorkerError(workerId, error);
    };

    this.workers.set(workerId, worker);

    worker.postMessage({
      type: 'init',
      payload: { workerId }
    });

    return worker;
  }

  private initWorkerPool(): void {
    const workerCount = Math.min(
      this.options.maxWorkers,
      navigator?.hardwareConcurrency || 4
    );

    console.log(`[ParallelAligner] Initializing ${workerCount} workers`);

    for (let i = 0; i < workerCount; i++) {
      this.createWorker();
    }
  }

  private handleWorkerMessage(workerId: number, message: any): void {
    if (this.isCancelled) return;

    const { type, payload } = message;

    switch (type) {
      case 'ready':
        this.busyWorkers.delete(workerId);
        this.processQueue();
        break;

      case 'progress':
        this.chunkProgress.set(payload.chunkId, payload.progress);
        this.chunkProgressCallback?.(payload.chunkId, payload.stage, payload.progress);
        this.emitProgress('aligning');
        break;

      case 'chunk_complete':
        this.handleChunkComplete(workerId, payload);
        break;

      case 'error':
        this.handleError(new Error(`Worker error: ${payload.message}`));
        break;
    }
  }

  private handleWorkerError(workerId: number, error: ErrorEvent): void {
    console.error(`[ParallelAligner] Worker ${workerId} error:`, error);
    this.busyWorkers.delete(workerId);
    
    const worker = this.workers.get(workerId);
    if (worker) {
      worker.terminate();
      this.workers.delete(workerId);
    }

    if (this.workers.size === 0) {
      this.handleError(new Error('All workers failed'));
    }
  }

  private handleChunkComplete(workerId: number, result: ChunkAlignmentResult): void {
    this.results.set(result.chunkId, result);
    this.chunkTimes.push(result.timeMs);
    this.busyWorkers.delete(workerId);

    console.log(`[ParallelAligner] Chunk ${result.chunkId} completed in ${result.timeMs.toFixed(1)}ms`);

    if (this.results.size === this.totalChunks) {
      this.mergeResults();
    } else {
      this.emitProgress('aligning');
      this.processQueue();
    }
  }

  private handleError(error: Error): void {
    this.cleanup();
    this.rejectPromise?.(error);
  }

  private processQueue(): void {
    if (this.taskQueue.length === 0) return;

    for (const [workerId, worker] of this.workers) {
      if (this.busyWorkers.has(workerId)) continue;
      if (this.taskQueue.length === 0) break;

      const chunk = this.taskQueue.shift()!;
      this.busyWorkers.add(workerId);

      worker.postMessage({
        type: 'align_chunk',
        payload: chunk
      });
    }
  }

  private splitSequence(
    seq1: string,
    seq2: string,
    config: ChunkAlignmentConfig
  ): SequenceChunk[] {
    const chunks: SequenceChunk[] = [];
    const chunkSize = calculateOptimalChunkSize(seq1.length, seq2.length, this.options);
    const overlap = this.options.overlap;

    console.log(`[ParallelAligner] Chunk size: ${chunkSize}, overlap: ${overlap}`);

    let chunkId = 0;
    let seq1Start = 0;
    let seq2Start = 0;

    while (seq1Start < seq1.length || seq2Start < seq2.length) {
      const seq1End = Math.min(seq1Start + chunkSize + overlap, seq1.length);
      const seq2End = Math.min(seq2Start + chunkSize + overlap, seq2.length);

      const chunk: SequenceChunk = {
        chunkId,
        seq1: seq1.slice(seq1Start, seq1End),
        seq2: seq2.slice(seq2Start, seq2End),
        seq1Offset: seq1Start,
        seq2Offset: seq2Start,
        config,
        overlap,
      };

      chunks.push(chunk);

      seq1Start += chunkSize;
      seq2Start += chunkSize;
      chunkId++;
    }

    console.log(`[ParallelAligner] Split into ${chunks.length} chunks`);
    return chunks;
  }

  private mergeChunkResults(
    results: ChunkAlignmentResult[]
  ): AlignmentResult {
    const sortedResults = results.sort((a, b) => a.chunkId - b.chunkId);

    let totalScore = 0;
    const alignedSeq1Parts: string[] = [];
    const alignedSeq2Parts: string[] = [];
    const matchPositions: number[] = [];
    const gapPositions1: number[] = [];
    const gapPositions2: number[] = [];

    let currentOffset = 0;

    for (let i = 0; i < sortedResults.length; i++) {
      const chunk = sortedResults[i];
      const result = chunk.result;
      
      let seq1Part = result.aligned_seq1;
      let seq2Part = result.aligned_seq2;
      let localMatchPositions = [...result.match_positions];
      let localGap1 = [...result.gap_positions1];
      let localGap2 = [...result.gap_positions2];

      if (i > 0 && i < sortedResults.length) {
        const overlap = this.options.overlap;
        if (seq1Part.length > overlap && seq2Part.length > overlap) {
          const trimStart = Math.floor(overlap / 2);
          const trimEnd = Math.floor(overlap / 2);
          
          seq1Part = seq1Part.slice(trimStart, seq1Part.length - trimEnd);
          seq2Part = seq2Part.slice(trimStart, seq2Part.length - trimEnd);
          
          localMatchPositions = localMatchPositions
            .filter(p => p >= trimStart && p < seq1Part.length + trimStart)
            .map(p => p - trimStart);
          
          localGap1 = localGap1
            .filter(p => p >= trimStart && p < seq1Part.length + trimStart)
            .map(p => p - trimStart);
          
          localGap2 = localGap2
            .filter(p => p >= trimStart && p < seq2Part.length + trimStart)
            .map(p => p - trimStart);
        }
      }

      totalScore += result.score;

      alignedSeq1Parts.push(seq1Part);
      alignedSeq2Parts.push(seq2Part);

      matchPositions.push(...localMatchPositions.map(p => p + currentOffset));
      gapPositions1.push(...localGap1.map(p => p + currentOffset));
      gapPositions2.push(...localGap2.map(p => p + currentOffset));

      currentOffset += Math.max(seq1Part.length, seq2Part.length);
    }

    const aligned_seq1 = alignedSeq1Parts.join('');
    const aligned_seq2 = alignedSeq2Parts.join('');

    const finalLength = Math.max(aligned_seq1.length, aligned_seq2.length);
    const finalMatchPositions = matchPositions.filter(p => p < finalLength);
    const finalGap1 = gapPositions1.filter(p => p < aligned_seq1.length);
    const finalGap2 = gapPositions2.filter(p => p < aligned_seq2.length);

    return {
      score: totalScore,
      aligned_seq1,
      aligned_seq2,
      match_positions: finalMatchPositions,
      gap_positions1: finalGap1,
      gap_positions2: finalGap2,
    };
  }

  private mergeResults(): void {
    this.emitProgress('merging');

    console.log('[ParallelAligner] Merging chunk results...');

    const results = Array.from(this.results.values());
    const mergedResult = this.mergeChunkResults(results);
    const totalTimeMs = performance.now() - this.startTime;

    const result: ParallelAlignmentResult = {
      result: {
        ...mergedResult,
        memory_used: this.estimateTotalMemory(),
        algorithm: `Parallel Hirschberg (${this.workers.size} workers)`,
      },
      totalChunks: this.totalChunks,
      totalTimeMs,
      workerCount: this.workers.size,
      chunkTimes: this.chunkTimes,
      algorithm: 'Parallel Needleman-Wunsch with Web Workers',
    };

    this.emitProgress('complete');
    this.cleanup();
    this.resolvePromise?.(result);
  }

  private estimateTotalMemory(): number {
    let total = 0;
    for (const result of this.results.values()) {
      total += result.result.memory_used || 0;
    }
    return total;
  }

  private emitProgress(stage: ParallelAlignmentProgress['stage']): void {
    const completed = this.results.size;
    const total = this.totalChunks;

    let currentProgress = 0;
    if (stage === 'splitting') currentProgress = 5;
    else if (stage === 'aligning') {
      const chunkProgressSum = Array.from(this.chunkProgress.values()).reduce((a, b) => a + b, 0);
      const avgChunkProgress = total > 0 ? chunkProgressSum / total : 0;
      currentProgress = 5 + Math.floor((completed / total) * 85) + Math.floor(avgChunkProgress / total * 85);
      currentProgress = Math.min(currentProgress, 90);
    }
    else if (stage === 'merging') currentProgress = 90;
    else if (stage === 'complete') currentProgress = 100;

    this.progressCallback?.({
      stage,
      totalChunks: total,
      completedChunks: completed,
      activeWorkers: this.busyWorkers.size,
      currentProgress,
      chunkProgress: new Map(this.chunkProgress),
    });
  }

  private cleanup(): void {
    for (const [_, worker] of this.workers) {
      worker.terminate();
    }
    this.workers.clear();
    this.busyWorkers.clear();
  }

  public async align(
    seq1: string,
    seq2: string,
    config: ChunkAlignmentConfig,
    progressCallback?: ProgressCallback,
    chunkProgressCallback?: ChunkProgressCallback
  ): Promise<ParallelAlignmentResult> {
    this.progressCallback = progressCallback;
    this.chunkProgressCallback = chunkProgressCallback;
    this.startTime = performance.now();
    this.isCancelled = false;

    this.results.clear();
    this.chunkProgress.clear();
    this.chunkTimes = [];

    if (!shouldUseParallelAlignment(seq1.length, seq2.length, this.options)) {
      console.log('[ParallelAligner] Sequences too short, falling back to direct alignment');
      return this.directAlignmentFallback(seq1, seq2, config);
    }

    return new Promise((resolve, reject) => {
      this.resolvePromise = resolve;
      this.rejectPromise = reject;

      try {
        this.emitProgress('splitting');

        const chunks = this.splitSequence(seq1, seq2, config);
        this.totalChunks = chunks.length;
        this.taskQueue = chunks;

        chunks.forEach((chunk) => {
          this.chunkProgress.set(chunk.chunkId, 0);
        });

        this.initWorkerPool();
      } catch (error) {
        this.handleError(error instanceof Error ? error : new Error('Unknown error'));
      }
    });
  }

  private async directAlignmentFallback(
    seq1: string,
    seq2: string,
    config: ChunkAlignmentConfig
  ): Promise<ParallelAlignmentResult> {
    const startTime = performance.now();

    this.initWorkerPool();

    return new Promise((resolve, reject) => {
      this.resolvePromise = resolve;
      this.rejectPromise = reject;

      const chunk: SequenceChunk = {
        chunkId: 0,
        seq1,
        seq2,
        seq1Offset: 0,
        seq2Offset: 0,
        config,
        overlap: 0,
      };

      this.totalChunks = 1;
      this.taskQueue = [chunk];
      this.chunkProgress.set(0, 0);

      setTimeout(() => this.processQueue(), 100);
    });
  }

  public cancel(): void {
    this.isCancelled = true;
    this.cleanup();
    this.rejectPromise?.(new Error('Alignment cancelled'));
  }

  public static shouldUseParallel(
    seq1Length: number,
    seq2Length: number,
    options?: ParallelAlignmentOptions
  ): boolean {
    return shouldUseParallelAlignment(seq1Length, seq2Length, options);
  }

  public static getOptimalChunkSize(
    seq1Length: number,
    seq2Length: number,
    options?: ParallelAlignmentOptions
  ): number {
    return calculateOptimalChunkSize(seq1Length, seq2Length, options);
  }
}

export function createParallelAligner(options?: ParallelAlignmentOptions): ParallelAligner {
  return new ParallelAligner(options);
}
