use wasm_bindgen::prelude::*;
use serde::{Serialize, Deserialize};
use std::cmp::min;

const MAX_SEQUENCE_LENGTH: usize = 50_000;
const MEMORY_WARNING_THRESHOLD: usize = 100_000_000;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = console)]
    fn log(s: &str);
    
    #[wasm_bindgen(js_namespace = console)]
    fn warn(s: &str);
    
    #[wasm_bindgen(js_namespace = console)]
    fn error(s: &str);
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct AlignmentResult {
    pub score: i32,
    pub aligned_seq1: String,
    pub aligned_seq2: String,
    pub match_positions: Vec<usize>,
    pub gap_positions1: Vec<usize>,
    pub gap_positions2: Vec<usize>,
    pub memory_used: usize,
    pub algorithm: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct AlignmentProgress {
    pub row: usize,
    pub col: usize,
    pub current_score: i32,
    pub percent_complete: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct MemoryInfo {
    pub estimated_bytes: usize,
    pub rows: usize,
    pub cols: usize,
    pub use_linear_space: bool,
    pub warning: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ChunkResult {
    pub chunk_index: usize,
    pub total_chunks: usize,
    pub start_row: usize,
    pub end_row: usize,
    pub data: Vec<i32>,
}

pub struct NeedlemanWunschLinear {
    seq1: Vec<u8>,
    seq2: Vec<u8>,
    match_score: i32,
    mismatch_score: i32,
    gap_penalty: i32,
    rows: usize,
    cols: usize,
    use_linear_space: bool,
}

impl NeedlemanWunschLinear {
    pub fn new(seq1: &str, seq2: &str) -> Result<Self, String> {
        let seq1_bytes = seq1.as_bytes().to_vec();
        let seq2_bytes = seq2.as_bytes().to_vec();
        
        let rows = seq1_bytes.len() + 1;
        let cols = seq2_bytes.len() + 1;
        
        if seq1_bytes.len() > MAX_SEQUENCE_LENGTH || seq2_bytes.len() > MAX_SEQUENCE_LENGTH {
            return Err(format!(
                "Sequence too long. Max length: {}, got seq1: {}, seq2: {}",
                MAX_SEQUENCE_LENGTH, seq1_bytes.len(), seq2_bytes.len()
            ));
        }
        
        let estimated_memory = rows * cols * 4;
        let use_linear_space = estimated_memory > MEMORY_WARNING_THRESHOLD;
        
        if use_linear_space {
            warn(&format!(
                "Large sequences detected ({}x{}), using linear space algorithm",
                seq1_bytes.len(), seq2_bytes.len()
            ));
        }
        
        Ok(NeedlemanWunschLinear {
            seq1: seq1_bytes,
            seq2: seq2_bytes,
            match_score: 1,
            mismatch_score: -1,
            gap_penalty: -2,
            rows,
            cols,
            use_linear_space,
        })
    }

    pub fn with_scoring(mut self, match_score: i32, mismatch_score: i32, gap_penalty: i32) -> Self {
        self.match_score = match_score;
        self.mismatch_score = mismatch_score;
        self.gap_penalty = gap_penalty;
        self
    }

    pub fn get_memory_info(&self) -> MemoryInfo {
        let estimated_bytes = if self.use_linear_space {
            self.cols * 4 * 2
        } else {
            self.rows * self.cols * 4
        };
        
        let warning = if self.rows > 20000 || self.cols > 20000 {
            Some(format!(
                "Large alignment matrix: {}x{}. Consider using shorter sequences.",
                self.rows, self.cols
            ))
        } else {
            None
        };
        
        MemoryInfo {
            estimated_bytes,
            rows: self.rows,
            cols: self.cols,
            use_linear_space: self.use_linear_space,
            warning,
        }
    }

    pub fn compute_linear<F>(&self, mut progress_callback: F) -> i32
    where
        F: FnMut(AlignmentProgress),
    {
        let n = self.seq1.len();
        let m = self.seq2.len();
        
        let mut prev = vec![0i32; m + 1];
        let mut curr = vec![0i32; m + 1];
        
        for j in 0..=m {
            prev[j] = self.gap_penalty * j as i32;
        }
        
        let total_ops = n * m;
        let mut ops_done = 0usize;
        
        for i in 1..=n {
            curr[0] = self.gap_penalty * i as i32;
            
            for j in 1..=m {
                let match_val = if self.seq1[i - 1] == self.seq2[j - 1] {
                    self.match_score
                } else {
                    self.mismatch_score
                };
                
                let diagonal = prev[j - 1] + match_val;
                let up = prev[j] + self.gap_penalty;
                let left = curr[j - 1] + self.gap_penalty;
                
                curr[j] = diagonal.max(up).max(left);
                
                ops_done += 1;
                if ops_done % 10000 == 0 {
                    let percent = (ops_done as f64 / total_ops as f64) * 100.0;
                    progress_callback(AlignmentProgress {
                        row: i,
                        col: j,
                        current_score: curr[j],
                        percent_complete: percent,
                    });
                }
            }
            
            std::mem::swap(&mut prev, &mut curr);
        }
        
        prev[m]
    }

    pub fn compute_standard<F>(&self, mut progress_callback: F) -> Vec<Vec<i32>>
    where
        F: FnMut(AlignmentProgress),
    {
        let n = self.seq1.len();
        let m = self.seq2.len();
        
        let mut dp = vec![vec![0i32; m + 1]; 2];
        
        for j in 0..=m {
            dp[0][j] = self.gap_penalty * j as i32;
        }
        
        let total_ops = n * m;
        let mut ops_done = 0usize;
        let mut full_matrix = Vec::new();
        
        if !self.use_linear_space {
            full_matrix = vec![vec![0i32; m + 1]; n + 1];
            for j in 0..=m {
                full_matrix[0][j] = dp[0][j];
            }
        }
        
        for i in 1..=n {
            let curr_row = i % 2;
            let prev_row = 1 - curr_row;
            
            dp[curr_row][0] = self.gap_penalty * i as i32;
            if !self.use_linear_space {
                full_matrix[i][0] = dp[curr_row][0];
            }
            
            for j in 1..=m {
                let match_val = if self.seq1[i - 1] == self.seq2[j - 1] {
                    self.match_score
                } else {
                    self.mismatch_score
                };
                
                let diagonal = dp[prev_row][j - 1] + match_val;
                let up = dp[prev_row][j] + self.gap_penalty;
                let left = dp[curr_row][j - 1] + self.gap_penalty;
                
                dp[curr_row][j] = diagonal.max(up).max(left);
                
                if !self.use_linear_space {
                    full_matrix[i][j] = dp[curr_row][j];
                }
                
                ops_done += 1;
                if ops_done % 50000 == 0 {
                    let percent = (ops_done as f64 / total_ops as f64) * 100.0;
                    progress_callback(AlignmentProgress {
                        row: i,
                        col: j,
                        current_score: dp[curr_row][j],
                        percent_complete: percent,
                    });
                }
            }
        }
        
        full_matrix
    }

    pub fn traceback_linear(&self) -> AlignmentResult {
        if self.use_linear_space {
            self.hirschberg()
        } else {
            let matrix = self.compute_standard(|_| {});
            self.traceback_standard(&matrix)
        }
    }

    fn hirschberg(&self) -> AlignmentResult {
        let n = self.seq1.len();
        let m = self.seq2.len();
        
        let (aligned1, aligned2) = self.hirschberg_recursive(0, n, 0, m);
        
        let mut match_positions = Vec::new();
        let mut gap_positions1 = Vec::new();
        let mut gap_positions2 = Vec::new();
        
        for (i, (c1, c2)) in aligned1.iter().zip(aligned2.iter()).enumerate() {
            if *c1 == *c2 && *c1 != b'-' {
                match_positions.push(i);
            }
            if *c1 == b'-' {
                gap_positions1.push(i);
            }
            if *c2 == b'-' {
                gap_positions2.push(i);
            }
        }
        
        let score = self.compute_score(&aligned1, &aligned2);
        
        AlignmentResult {
            score,
            aligned_seq1: String::from_utf8_lossy(&aligned1).to_string(),
            aligned_seq2: String::from_utf8_lossy(&aligned2).to_string(),
            match_positions,
            gap_positions1,
            gap_positions2,
            memory_used: self.cols * 4 * 2,
            algorithm: "Hirschberg".to_string(),
        }
    }

    fn hirschberg_recursive(&self, i1: usize, i2: usize, j1: usize, j2: usize) -> (Vec<u8>, Vec<u8>) {
        let n = i2 - i1;
        let m = j2 - j1;
        
        if n == 0 {
            let mut aligned1 = Vec::with_capacity(m);
            let mut aligned2 = Vec::with_capacity(m);
            for j in j1..j2 {
                aligned1.push(b'-');
                aligned2.push(self.seq2[j]);
            }
            return (aligned1, aligned2);
        }
        if m == 0 {
            let mut aligned1 = Vec::with_capacity(n);
            let mut aligned2 = Vec::with_capacity(n);
            for i in i1..i2 {
                aligned1.push(self.seq1[i]);
                aligned2.push(b'-');
            }
            return (aligned1, aligned2);
        }
        if n == 1 {
            return self.align_single_row(i1, j1, j2);
        }
        if m == 1 {
            return self.align_single_col(i1, i2, j1);
        }
        
        let mid = i1 + n / 2;
        
        let score_l = self.compute_score_row(i1, mid, j1, j2, true);
        let score_r = self.compute_score_row(mid, i2, j1, j2, false);
        
        let mut best_j = j1;
        let mut best_score = i32::MIN;
        
        for j in j1..=j2 {
            let total = score_l[j - j1] + score_r[j - j1];
            if total > best_score {
                best_score = total;
                best_j = j;
            }
        }
        
        let (mut left1, mut left2) = self.hirschberg_recursive(i1, mid, j1, best_j);
        let (mut right1, mut right2) = self.hirschberg_recursive(mid, i2, best_j, j2);
        
        left1.append(&mut right1);
        left2.append(&mut right2);
        
        (left1, left2)
    }

    fn align_single_row(&self, i: usize, j1: usize, j2: usize) -> (Vec<u8>, Vec<u8>) {
        let c = self.seq1[i];
        let m = j2 - j1;
        
        let mut dp = vec![0i32; m + 1];
        let mut prev = vec![0i8; m + 1];
        
        dp[0] = 0;
        for j in 1..=m {
            dp[j] = dp[j - 1] + self.gap_penalty;
            prev[j] = 1;
        }
        
        for j in 1..=m {
            let match_val = if c == self.seq2[j1 + j - 1] {
                self.match_score
            } else {
                self.mismatch_score
            };
            
            let diagonal = dp[j - 1] + match_val;
            let left = dp[j] + self.gap_penalty;
            
            if diagonal >= left {
                dp[j] = diagonal;
                prev[j] = 0;
            } else {
                dp[j] = left;
                prev[j] = 1;
            }
        }
        
        let mut aligned1 = Vec::with_capacity(m);
        let mut aligned2 = Vec::with_capacity(m);
        let mut j = m;
        
        while j > 0 {
            if prev[j] == 0 {
                aligned1.push(c);
                aligned2.push(self.seq2[j1 + j - 1]);
            } else {
                aligned1.push(b'-');
                aligned2.push(self.seq2[j1 + j - 1]);
            }
            j -= 1;
        }
        
        aligned1.reverse();
        aligned2.reverse();
        
        (aligned1, aligned2)
    }

    fn align_single_col(&self, i1: usize, i2: usize, j: usize) -> (Vec<u8>, Vec<u8>) {
        let c = self.seq2[j];
        let n = i2 - i1;
        
        let mut dp = vec![0i32; n + 1];
        let mut prev = vec![0i8; n + 1];
        
        dp[0] = 0;
        for i in 1..=n {
            dp[i] = dp[i - 1] + self.gap_penalty;
            prev[i] = 2;
        }
        
        for i in 1..=n {
            let match_val = if self.seq1[i1 + i - 1] == c {
                self.match_score
            } else {
                self.mismatch_score
            };
            
            let diagonal = dp[i - 1] + match_val;
            let up = dp[i] + self.gap_penalty;
            
            if diagonal >= up {
                dp[i] = diagonal;
                prev[i] = 0;
            } else {
                dp[i] = up;
                prev[i] = 2;
            }
        }
        
        let mut aligned1 = Vec::with_capacity(n);
        let mut aligned2 = Vec::with_capacity(n);
        let mut i = n;
        
        while i > 0 {
            if prev[i] == 0 {
                aligned1.push(self.seq1[i1 + i - 1]);
                aligned2.push(c);
            } else {
                aligned1.push(self.seq1[i1 + i - 1]);
                aligned2.push(b'-');
            }
            i -= 1;
        }
        
        aligned1.reverse();
        aligned2.reverse();
        
        (aligned1, aligned2)
    }

    fn compute_score_row(&self, i1: usize, i2: usize, j1: usize, j2: usize, forward: bool) -> Vec<i32> {
        let n = i2 - i1;
        let m = j2 - j1;
        
        let mut prev = vec![0i32; m + 1];
        let mut curr = vec![0i32; m + 1];
        
        if forward {
            for j in 0..=m {
                prev[j] = self.gap_penalty * j as i32;
            }
            
            for i in 0..n {
                curr[0] = prev[0] + self.gap_penalty;
                
                for j in 1..=m {
                    let match_val = if self.seq1[i1 + i] == self.seq2[j1 + j - 1] {
                        self.match_score
                    } else {
                        self.mismatch_score
                    };
                    
                    let diagonal = prev[j - 1] + match_val;
                    let up = prev[j] + self.gap_penalty;
                    let left = curr[j - 1] + self.gap_penalty;
                    
                    curr[j] = diagonal.max(up).max(left);
                }
                
                std::mem::swap(&mut prev, &mut curr);
            }
        } else {
            for j in 0..=m {
                prev[j] = self.gap_penalty * (m - j) as i32;
            }
            
            for i in (0..n).rev() {
                curr[m] = prev[m] + self.gap_penalty;
                
                for j in (0..m).rev() {
                    let match_val = if self.seq1[i1 + i] == self.seq2[j1 + j] {
                        self.match_score
                    } else {
                        self.mismatch_score
                    };
                    
                    let diagonal = prev[j + 1] + match_val;
                    let up = prev[j] + self.gap_penalty;
                    let left = curr[j + 1] + self.gap_penalty;
                    
                    curr[j] = diagonal.max(up).max(left);
                }
                
                std::mem::swap(&mut prev, &mut curr);
            }
        }
        
        prev
    }

    fn traceback_standard(&self, matrix: &[Vec<i32>]) -> AlignmentResult {
        let mut aligned1 = Vec::new();
        let mut aligned2 = Vec::new();
        let mut match_positions = Vec::new();
        let mut gap_positions1 = Vec::new();
        let mut gap_positions2 = Vec::new();
        
        let mut i = self.seq1.len();
        let mut j = self.seq2.len();
        
        while i > 0 || j > 0 {
            let current_score = matrix[i][j];
            
            if i > 0 && j > 0 {
                let match_val = if self.seq1[i - 1] == self.seq2[j - 1] {
                    self.match_score
                } else {
                    self.mismatch_score
                };
                
                if current_score == matrix[i - 1][j - 1] + match_val {
                    aligned1.push(self.seq1[i - 1]);
                    aligned2.push(self.seq2[j - 1]);
                    
                    let pos = aligned1.len() - 1;
                    if self.seq1[i - 1] == self.seq2[j - 1] {
                        match_positions.push(pos);
                    }
                    
                    i -= 1;
                    j -= 1;
                    continue;
                }
            }
            
            if i > 0 && current_score == matrix[i - 1][j] + self.gap_penalty {
                aligned1.push(self.seq1[i - 1]);
                aligned2.push(b'-');
                gap_positions2.push(aligned2.len() - 1);
                i -= 1;
                continue;
            }
            
            if j > 0 && current_score == matrix[i][j - 1] + self.gap_penalty {
                aligned1.push(b'-');
                aligned2.push(self.seq2[j - 1]);
                gap_positions1.push(aligned1.len() - 1);
                j -= 1;
            }
        }
        
        aligned1.reverse();
        aligned2.reverse();
        
        match_positions = match_positions.iter()
            .map(|p| aligned1.len() - 1 - p)
            .collect();
        match_positions.sort();
        
        gap_positions1 = gap_positions1.iter()
            .map(|p| aligned1.len() - 1 - p)
            .collect();
        gap_positions1.sort();
        
        gap_positions2 = gap_positions2.iter()
            .map(|p| aligned2.len() - 1 - p)
            .collect();
        gap_positions2.sort();
        
        let memory_used = self.rows * self.cols * 4;
        
        AlignmentResult {
            score: matrix[self.seq1.len()][self.seq2.len()],
            aligned_seq1: String::from_utf8_lossy(&aligned1).to_string(),
            aligned_seq2: String::from_utf8_lossy(&aligned2).to_string(),
            match_positions,
            gap_positions1,
            gap_positions2,
            memory_used,
            algorithm: "Standard".to_string(),
        }
    }

    fn compute_score(&self, aligned1: &[u8], aligned2: &[u8]) -> i32 {
        let mut score = 0i32;
        for (c1, c2) in aligned1.iter().zip(aligned2.iter()) {
            if *c1 == b'-' || *c2 == b'-' {
                score += self.gap_penalty;
            } else if *c1 == *c2 {
                score += self.match_score;
            } else {
                score += self.mismatch_score;
            }
        }
        score
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct StreamChunk {
    pub chunk_index: usize,
    pub total_chunks: usize,
    pub seq1_chunk: String,
    pub seq2_chunk: String,
    pub start_pos: usize,
    pub is_last: bool,
}

#[wasm_bindgen]
pub struct SequenceAligner {
    seq1: String,
    seq2: String,
    nw: Option<NeedlemanWunschLinear>,
    chunk_results: Vec<ChunkResult>,
}

#[wasm_bindgen]
impl SequenceAligner {
    #[wasm_bindgen(constructor)]
    pub fn new(seq1: &str, seq2: &str) -> Result<SequenceAligner, JsValue> {
        log(&format!(
            "Initializing aligner with sequences of length {} and {}",
            seq1.len(), seq2.len()
        ));
        
        match NeedlemanWunschLinear::new(seq1, seq2) {
            Ok(nw) => {
                let mem_info = nw.get_memory_info();
                log(&format!(
                    "Memory estimate: {} bytes ({} MB), algorithm: {}",
                    mem_info.estimated_bytes,
                    mem_info.estimated_bytes / 1024 / 1024,
                    if mem_info.use_linear_space { "Hirschberg" } else { "Standard" }
                ));
                
                if let Some(warning) = mem_info.warning {
                    warn(&warning);
                }
                
                Ok(SequenceAligner {
                    seq1: seq1.to_string(),
                    seq2: seq2.to_string(),
                    nw: Some(nw),
                    chunk_results: Vec::new(),
                })
            }
            Err(e) => {
                error(&e);
                Err(JsValue::from_str(&e))
            }
        }
    }

    #[wasm_bindgen]
    pub fn get_memory_info(&self) -> JsValue {
        if let Some(nw) = &self.nw {
            let info = nw.get_memory_info();
            serde_wasm_bindgen::to_value(&info).unwrap_or(JsValue::NULL)
        } else {
            JsValue::NULL
        }
    }

    pub fn align(&mut self, match_score: i32, mismatch_score: i32, gap_penalty: i32) -> Result<JsValue, JsValue> {
        log("Starting alignment...");
        
        if self.seq1.len() > MAX_SEQUENCE_LENGTH || self.seq2.len() > MAX_SEQUENCE_LENGTH {
            let msg = format!(
                "Sequence exceeds maximum length of {} (seq1: {}, seq2: {})",
                MAX_SEQUENCE_LENGTH, self.seq1.len(), self.seq2.len()
            );
            error(&msg);
            return Err(JsValue::from_str(&msg));
        }
        
        let nw = NeedlemanWunschLinear::new(&self.seq1, &self.seq2)
            .map_err(|e| JsValue::from_str(&e))?
            .with_scoring(match_score, mismatch_score, gap_penalty);
        
        let mut last_percent = 0.0;
        
        let _score = nw.compute_linear(|progress| {
            if progress.percent_complete - last_percent >= 5.0 {
                log(&format!(
                    "Alignment progress: {:.1}% (row={}, col={})",
                    progress.percent_complete, progress.row, progress.col
                ));
                last_percent = progress.percent_complete;
            }
        });
        
        let result = nw.traceback_linear();
        
        log(&format!(
            "Alignment complete. Score: {}, Algorithm: {}, Memory used: {} bytes",
            result.score, result.algorithm, result.memory_used
        ));
        
        self.nw = Some(nw);
        
        serde_wasm_bindgen::to_value(&result)
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn align_streaming(
        &mut self,
        match_score: i32,
        mismatch_score: i32,
        gap_penalty: i32
    ) -> Result<JsValue, JsValue> {
        self.align(match_score, mismatch_score, gap_penalty)
    }

    pub fn process_chunk(&mut self, chunk_data: JsValue) -> Result<JsValue, JsValue> {
        let chunk: StreamChunk = serde_wasm_bindgen::from_value(chunk_data)
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        
        log(&format!(
            "Processing chunk {}/{} ({} bytes)",
            chunk.chunk_index + 1, chunk.total_chunks,
            chunk.seq1_chunk.len() + chunk.seq2_chunk.len()
        ));
        
        if chunk.is_last {
            log("Last chunk received, starting full alignment");
            return self.align(1, -1, -2);
        }
        
        Ok(JsValue::from_bool(true))
    }

    pub fn get_score_matrix_chunk(&self, start_row: usize, end_row: usize) -> JsValue {
        if start_row >= end_row {
            return JsValue::NULL;
        }
        
        if let Some(nw) = &self.nw {
            if nw.use_linear_space {
                warn("Full matrix not available in linear space mode");
                return JsValue::NULL;
            }
            
            let chunk_size = 1000;
            let mut result = Vec::new();
            let mut current = start_row;
            
            while current < end_row {
                let chunk_end = min(current + chunk_size, end_row);
                
                let progress: Vec<i32> = (0..nw.cols).map(|j| {
                    if current == 0 {
                        nw.gap_penalty * j as i32
                    } else {
                        let i = current;
                        let match_val = if i > 0 && j > 0 && nw.seq1[i - 1] == nw.seq2[j - 1] {
                            nw.match_score
                        } else {
                            nw.mismatch_score
                        };
                        
                        if i > 0 && j > 0 {
                            match_val
                        } else if i > 0 {
                            nw.gap_penalty * i as i32
                        } else {
                            nw.gap_penalty * j as i32
                        }
                    }
                }).collect();
                
                result.push(ChunkResult {
                    chunk_index: result.len(),
                    total_chunks: ((end_row - start_row + chunk_size - 1) / chunk_size),
                    start_row: current,
                    end_row: chunk_end,
                    data: progress,
                });
                
                current = chunk_end;
            }
            
            serde_wasm_bindgen::to_value(&result).unwrap_or(JsValue::NULL)
        } else {
            JsValue::NULL
        }
    }
}

#[wasm_bindgen]
pub fn validate_dna_sequence(seq: &str) -> bool {
    seq.bytes().all(|c| matches!(c.to_ascii_uppercase(), b'A' | b'T' | b'C' | b'G' | b'N' | b'-'))
}

#[wasm_bindgen]
pub fn calculate_gc_content(seq: &str) -> f64 {
    if seq.is_empty() {
        return 0.0;
    }
    let gc_count = seq.bytes()
        .filter(|c| matches!(c.to_ascii_uppercase(), b'G' | b'C'))
        .count();
    gc_count as f64 / seq.len() as f64 * 100.0
}

#[wasm_bindgen]
pub fn estimate_alignment_memory(seq1_len: usize, seq2_len: usize) -> JsValue {
    let rows = seq1_len + 1;
    let cols = seq2_len + 1;
    let estimated_bytes = rows * cols * 4;
    let use_linear_space = estimated_bytes > MEMORY_WARNING_THRESHOLD;
    
    let actual_bytes = if use_linear_space {
        cols * 4 * 2
    } else {
        estimated_bytes
    };
    
    let info = MemoryInfo {
        estimated_bytes: actual_bytes,
        rows,
        cols,
        use_linear_space,
        warning: if seq1_len > MAX_SEQUENCE_LENGTH || seq2_len > MAX_SEQUENCE_LENGTH {
            Some(format!("Sequence too long. Maximum allowed: {}", MAX_SEQUENCE_LENGTH))
        } else if estimated_bytes > MEMORY_WARNING_THRESHOLD {
            Some(format!(
                "Large matrix detected ({}x{}), will use linear space algorithm",
                rows, cols
            ))
        } else {
            None
        },
    };
    
    serde_wasm_bindgen::to_value(&info).unwrap_or(JsValue::NULL)
}

#[wasm_bindgen]
pub fn get_max_sequence_length() -> usize {
    MAX_SEQUENCE_LENGTH
}
