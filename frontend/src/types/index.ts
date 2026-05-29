export interface Sequence {
  id: string;
  name: string;
  sequence: string;
  length: number;
  gc_content: number;
}

export interface ProcessedSequencesResponse {
  sequences: Sequence[];
  original_count: number;
  processed_count: number;
  removed_count: number;
}

export interface AlignmentConfig {
  match_score: number;
  mismatch_score: number;
  gap_penalty: number;
  stream_chunk_size: number;
}

export interface WebSocketMessage {
  type: string;
  data?: any;
  message?: string;
}

export interface SequenceChunkData {
  sequence_index: number;
  start: number;
  end: number;
  chunk: string;
  total_length: number;
}

export interface ConfigData {
  seq1_length: number;
  seq2_length: number;
  seq1_id: string;
  seq2_id: string;
  scoring: {
    match: number;
    mismatch: number;
    gap: number;
  };
}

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

export interface AlignmentState {
  status: 'idle' | 'uploading' | 'uploaded' | 'connecting' | 'receiving' | 'aligning' | 'rendering' | 'complete' | 'error';
  sequences: Sequence[];
  selectedIndices: [number, number] | null;
  config: AlignmentConfig;
  result: AlignmentResult | null;
  progress: number;
  error: string | null;
  wsStatus: 'disconnected' | 'connecting' | 'connected' | 'error';
  receivedChunks: {
    seq1: string;
    seq2: string;
  };
  memoryWarning?: string;
  isLargeFile?: boolean;
  totalBytes?: number;
  transferRate?: number;
  alignmentStage?: string;
  useParallelAlignment?: boolean;
  totalChunks?: number;
  completedChunks?: number;
  activeWorkers?: number;
  workerCount?: number;
  chunkProgress?: Record<number, number>;
}

export interface ScoringConfig {
  match: number;
  mismatch: number;
  gap: number;
}

export interface RenderOptions {
  showMatches: boolean;
  showGaps: boolean;
  colorScheme: 'classic' | 'heatmap' | 'rainbow';
  fontSize: number;
  charWidth: number;
  charHeight: number;
}
