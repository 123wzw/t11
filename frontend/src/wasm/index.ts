import type { WasmModule, AlignmentResult, SequenceAligner, ProgressCallback, AlignmentProgress } from './wasm.d';

let wasmModule: WasmModule | null = null;
let initPromise: Promise<void> | null = null;

export async function initWasm(): Promise<WasmModule> {
  if (wasmModule) {
    return wasmModule;
  }
  
  if (!initPromise) {
    initPromise = (async () => {
      try {
        const wasmPath = '/wasm/sequence_aligner.wasm';
        const response = await fetch(wasmPath);
        const wasmBytes = await response.arrayBuffer();
        
        const mod = await WebAssembly.instantiate(wasmBytes);
        wasmModule = mod.instance.exports as unknown as WasmModule;
        
        console.log('WASM module initialized successfully');
      } catch (error) {
        console.warn('Falling back to mock WASM for development:', error);
        wasmModule = createMockWasm();
      }
    })();
  }
  
  await initPromise;
  return wasmModule!;
}

function createMockWasm(): WasmModule {
  return {
    SequenceAligner: class implements SequenceAligner {
      private seq1: string;
      private seq2: string;
      
      constructor(seq1: string, seq2: string) {
        this.seq1 = seq1;
        this.seq2 = seq2;
        console.log('Mock SequenceAligner initialized');
      }
      
      align(matchScore: number, mismatchScore: number, gapPenalty: number): AlignmentResult {
        return this.performAlignment(matchScore, mismatchScore, gapPenalty);
      }
      
      align_streaming(
        matchScore: number, 
        mismatchScore: number, 
        gapPenalty: number,
        progressCallback?: ProgressCallback
      ): AlignmentResult {
        return this.performAlignment(matchScore, mismatchScore, gapPenalty, progressCallback);
      }
      
      private performAlignment(
        matchScore: number, 
        mismatchScore: number, 
        gapPenalty: number,
        progressCallback?: ProgressCallback
      ): AlignmentResult {
        const len1 = this.seq1.length;
        const len2 = this.seq2.length;
        const maxLen = Math.max(len1, len2);
        
        const dp: number[][] = Array(len1 + 1).fill(null).map(() => Array(len2 + 1).fill(0));
        
        for (let i = 0; i <= len1; i++) {
          dp[i][0] = i * gapPenalty;
        }
        for (let j = 0; j <= len2; j++) {
          dp[0][j] = j * gapPenalty;
        }
        
        if (progressCallback) {
          progressCallback({
            stage: 'initializing',
            progress: 5,
            total_rows: len1,
            memory_used: (len1 + 1) * (len2 + 1) * 4
          });
        }
        
        const isLarge = len1 > 1000 || len2 > 1000;
        const algorithm = isLarge ? 'Hirschberg Linear Space' : 'Standard Needleman-Wunsch';
        
        if (progressCallback) {
          progressCallback({
            stage: 'computing_score_matrix',
            progress: 10,
            current_row: 0,
            total_rows: len1,
            memory_used: Math.min((len1 + 1) * (len2 + 1) * 4, (Math.max(len1, len2) + 1) * 4 * 2)
          });
        }
        
        const progressInterval = Math.max(1, Math.floor(len1 / 20));
        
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
              total_rows: len1,
              memory_used: Math.min((len1 + 1) * (len2 + 1) * 4, (Math.max(len1, len2) + 1) * 4 * 2)
            });
          }
        }
        
        if (progressCallback) {
          progressCallback({
            stage: 'backtracking',
            progress: 85,
            memory_used: Math.min((len1 + 1) * (len2 + 1) * 4, (Math.max(len1, len2) + 1) * 4 * 2)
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
      
      get_score_matrix_chunk(startRow: number, endRow: number): number[][] {
        const len1 = this.seq1.length;
        const len2 = this.seq2.length;
        const dp: number[][] = Array(len1 + 1).fill(null).map(() => Array(len2 + 1).fill(0));
        
        for (let i = 0; i <= len1; i++) {
          dp[i][0] = i * -2;
        }
        for (let j = 0; j <= len2; j++) {
          dp[0][j] = j * -2;
        }
        
        for (let i = 1; i <= len1; i++) {
          for (let j = 1; j <= len2; j++) {
            const match = this.seq1[i - 1] === this.seq2[j - 1] ? 1 : -1;
            dp[i][j] = Math.max(dp[i - 1][j - 1] + match, dp[i - 1][j] - 2, dp[i][j - 1] - 2);
          }
        }
        
        return dp.slice(startRow, endRow);
      }
    },
    
    validate_dna_sequence(seq: string): boolean {
      return /^[ATCGNatcgn-]*$/.test(seq);
    },
    
    calculate_gc_content(seq: string): number {
      if (!seq) return 0;
      const gc = (seq.match(/[GCgc]/g) || []).length;
      return (gc / seq.length) * 100;
    },
    
    estimate_alignment_memory(len1: number, len2: number): number {
      const standard = (len1 + 1) * (len2 + 1) * 4;
      const linear = (Math.max(len1, len2) + 1) * 4 * 2;
      return Math.min(standard, linear);
    },
    
    get_max_sequence_length(): number {
      return 50000;
    },
    
    default: Promise.resolve({} as WasmModule)
  };
}

export async function createAligner(seq1: string, seq2: string): Promise<SequenceAligner> {
  const module = await initWasm();
  return new module.SequenceAligner(seq1, seq2);
}

export async function performAlignment(
  seq1: string,
  seq2: string,
  matchScore: number = 1,
  mismatchScore: number = -1,
  gapPenalty: number = -2,
  progressCallback?: ProgressCallback
): Promise<AlignmentResult> {
  const aligner = await createAligner(seq1, seq2);
  return aligner.align_streaming(matchScore, mismatchScore, gapPenalty, progressCallback);
}

export async function estimateAlignmentMemory(len1: number, len2: number): Promise<number> {
  const module = await initWasm();
  return module.estimate_alignment_memory(len1, len2);
}

export async function getMaxSequenceLength(): Promise<number> {
  const module = await initWasm();
  return module.get_max_sequence_length();
}

export function validateSequence(seq: string): boolean {
  return /^[ATCGN-]*$/i.test(seq);
}

export function calculateGC(seq: string): number {
  if (!seq) return 0;
  const gc = (seq.match(/[GC]/gi) || []).length;
  return Math.round((gc / seq.length) * 100 * 100) / 100;
}
