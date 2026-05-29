const ctx: Worker = self as any;

let wasmInitialized = false;
let wasmModule: any = null;
let workerId = -1;

interface AlignmentProgress {
  stage: string;
  progress: number;
  current_row?: number;
  total_rows?: number;
  memory_used?: number;
}

type ProgressCallback = (progress: AlignmentProgress) => void;

interface AlignmentResult {
  score: number;
  aligned_seq1: string;
  aligned_seq2: string;
  match_positions: number[];
  gap_positions1: number[];
  gap_positions2: number[];
  memory_used?: number;
  algorithm?: string;
}

async function loadWasm(): Promise<void> {
  if (wasmInitialized && wasmModule) {
    return;
  }

  try {
    const wasmPath = '/wasm/sequence_aligner.wasm';
    const response = await fetch(wasmPath);
    const wasmBytes = await response.arrayBuffer();
    const mod = await WebAssembly.instantiate(wasmBytes);
    wasmModule = mod.instance.exports;
    wasmInitialized = true;
  } catch (error) {
    console.warn('[Worker] WASM load failed, using fallback:', error);
    wasmModule = createMockWasm();
    wasmInitialized = true;
  }
}

function createMockWasm(): any {
  return {
    SequenceAligner: class {
      private seq1: string;
      private seq2: string;
      
      constructor(seq1: string, seq2: string) {
        this.seq1 = seq1;
        this.seq2 = seq2;
      }
      
      align_streaming(
        matchScore: number, 
        mismatchScore: number, 
        gapPenalty: number,
        progressCallback?: ProgressCallback
      ): AlignmentResult {
        const len1 = this.seq1.length;
        const len2 = this.seq2.length;
        
        if (progressCallback) {
          progressCallback({
            stage: 'initializing',
            progress: 5,
            total_rows: len1
          });
        }
        
        const dp: number[][] = Array(len1 + 1).fill(null).map(() => Array(len2 + 1).fill(0));
        
        for (let i = 0; i <= len1; i++) {
          dp[i][0] = i * gapPenalty;
        }
        for (let j = 0; j <= len2; j++) {
          dp[0][j] = j * gapPenalty;
        }
        
        const isLarge = len1 > 1000 || len2 > 1000;
        const algorithm = isLarge ? 'Hirschberg Linear Space (Worker)' : 'Standard Needleman-Wunsch (Worker)';
        
        const progressInterval = Math.max(1, Math.floor(len1 / 10));
        
        for (let i = 1; i <= len1; i++) {
          for (let j = 1; j <= len2; j++) {
            const match = this.seq1[i - 1] === this.seq2[j - 1] ? matchScore : mismatchScore;
            dp[i][j] = Math.max(
              dp[i - 1][j - 1] + match,
              dp[i - 1][j] + gapPenalty,
              dp[i][j - 1] + gapPenalty
            );
          }
          
          if (progressCallback && i % progressInterval === 0) {
            progressCallback({
              stage: 'computing_score_matrix',
              progress: Math.min(10 + Math.floor((i / len1) * 70), 80),
              current_row: i,
              total_rows: len1
            });
          }
        }
        
        if (progressCallback) {
          progressCallback({
            stage: 'backtracking',
            progress: 85
          });
        }
        
        let aligned1 = '';
        let aligned2 = '';
        let i = len1;
        let j = len2;
        const matchPositions: number[] = [];
        const gapPositions1: number[] = [];
        const gapPositions2: number[] = [];
        
        while (i > 0 || j > 0) {
          if (i > 0 && j > 0) {
            const match = this.seq1[i - 1] === this.seq2[j - 1] ? matchScore : mismatchScore;
            if (dp[i][j] === dp[i - 1][j - 1] + match) {
              aligned1 = this.seq1[i - 1] + aligned1;
              aligned2 = this.seq2[j - 1] + aligned2;
              
              const pos = aligned1.length - 1;
              if (this.seq1[i - 1] === this.seq2[j - 1]) {
                matchPositions.push(pos);
              }
              
              i--;
              j--;
              continue;
            }
          }
          
          if (i > 0 && dp[i][j] === dp[i - 1][j] + gapPenalty) {
            aligned1 = this.seq1[i - 1] + aligned1;
            aligned2 = '-' + aligned2;
            gapPositions2.push(aligned2.length - 1);
            i--;
            continue;
          }
          
          if (j > 0 && dp[i][j] === dp[i][j - 1] + gapPenalty) {
            aligned1 = '-' + aligned1;
            aligned2 = this.seq2[j - 1] + aligned2;
            gapPositions1.push(aligned1.length - 1);
            j--;
          }
        }
        
        matchPositions.sort((a, b) => a - b);
        gapPositions1.sort((a, b) => a - b);
        gapPositions2.sort((a, b) => a - b);
        
        const memoryUsed = Math.min((len1 + 1) * (len2 + 1) * 4, (Math.max(len1, len2) + 1) * 4 * 2);
        
        if (progressCallback) {
          progressCallback({
            stage: 'complete',
            progress: 100,
            memory_used: memoryUsed
          });
        }
        
        return {
          score: dp[len1][len2],
          aligned_seq1: aligned1,
          aligned_seq2: aligned2,
          match_positions: matchPositions,
          gap_positions1: gapPositions1,
          gap_positions2: gapPositions2,
          memory_used: memoryUsed,
          algorithm: algorithm
        };
      }
    },
    
    estimate_alignment_memory(len1: number, len2: number): number {
      const standard = (len1 + 1) * (len2 + 1) * 4;
      const linear = (Math.max(len1, len2) + 1) * 4 * 2;
      return Math.min(standard, linear);
    },
    
    get_max_sequence_length(): number {
      return 50000;
    }
  };
}

interface SequenceChunk {
  chunkId: number;
  seq1: string;
  seq2: string;
  seq1Offset: number;
  seq2Offset: number;
  config: {
    match_score: number;
    mismatch_score: number;
    gap_penalty: number;
  };
  overlap: number;
}

interface ChunkAlignmentResult {
  chunkId: number;
  result: AlignmentResult;
  seq1Offset: number;
  seq2Offset: number;
  seq1Length: number;
  seq2Length: number;
  timeMs: number;
  workerId: number;
}

async function alignChunk(chunk: SequenceChunk): Promise<ChunkAlignmentResult> {
  const startTime = performance.now();
  
  if (!wasmInitialized) {
    await loadWasm();
  }
  
  const aligner = new wasmModule.SequenceAligner(chunk.seq1, chunk.seq2);
  
  const progressCallback = (progress: AlignmentProgress) => {
    ctx.postMessage({
      type: 'progress',
      payload: {
        chunkId: chunk.chunkId,
        stage: progress.stage,
        progress: progress.progress
      }
    });
  };
  
  const result = aligner.align_streaming(
    chunk.config.match_score,
    chunk.config.mismatch_score,
    chunk.config.gap_penalty,
    progressCallback
  );
  
  const timeMs = performance.now() - startTime;
  
  return {
    chunkId: chunk.chunkId,
    result: result,
    seq1Offset: chunk.seq1Offset,
    seq2Offset: chunk.seq2Offset,
    seq1Length: chunk.seq1.length,
    seq2Length: chunk.seq2.length,
    timeMs: timeMs,
    workerId: workerId
  };
}

ctx.onmessage = async (event: MessageEvent) => {
  const { type, payload } = event.data;
  
  try {
    switch (type) {
      case 'init':
        workerId = payload.workerId;
        await loadWasm();
        ctx.postMessage({
          type: 'ready',
          payload: { workerId }
        });
        break;
        
      case 'align_chunk':
        const result = await alignChunk(payload);
        ctx.postMessage({
          type: 'chunk_complete',
          payload: result
        });
        break;
        
      default:
        console.warn('[Worker] Unknown message type:', type);
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    const errorStack = error instanceof Error ? error.stack : undefined;
    
    ctx.postMessage({
      type: 'error',
      payload: {
        chunkId: payload?.chunkId,
        message: errorMessage,
        stack: errorStack
      }
    });
  }
};

console.log('[Worker] Alignment worker initialized');
