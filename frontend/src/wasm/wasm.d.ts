export interface AlignmentProgress {
  stage: string;
  progress: number;
  current_row?: number;
  total_rows?: number;
  memory_used?: number;
}

export type ProgressCallback = (progress: AlignmentProgress) => void;

export interface AlignmentResult {
  score: number;
  aligned_seq1: string;
  aligned_seq2: string;
  match_positions: number[];
  gap_positions1: number[];
  gap_positions2: number[];
  memory_used?: number;
  algorithm?: string;
}

export interface SequenceAlignerClass {
  new (seq1: string, seq2: string): SequenceAligner;
}

export interface SequenceAligner {
  align(matchScore: number, mismatchScore: number, gapPenalty: number): AlignmentResult;
  align_streaming(
    matchScore: number, 
    mismatchScore: number, 
    gapPenalty: number,
    progressCallback?: ProgressCallback
  ): AlignmentResult;
  get_score_matrix_chunk(startRow: number, endRow: number): number[][];
}

export interface WasmModule {
  SequenceAligner: SequenceAlignerClass;
  validate_dna_sequence(seq: string): boolean;
  calculate_gc_content(seq: string): number;
  estimate_alignment_memory(len1: number, len2: number): number;
  get_max_sequence_length(): number;
  default: Promise<WasmModule>;
}

declare const wasmBindgen: {
  init: (path?: string) => Promise<WasmModule>;
};

export default wasmBindgen;
