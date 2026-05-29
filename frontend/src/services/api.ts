import type { ProcessedSequencesResponse, Sequence } from '../types';

const API_BASE_URL = '/api';

export async function uploadFastaFile(file: File): Promise<ProcessedSequencesResponse> {
  const formData = new FormData();
  formData.append('file', file);

  const response = await fetch(`${API_BASE_URL}/upload`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({ detail: 'Upload failed' }));
    throw new Error(errorData.detail || `HTTP error! status: ${response.status}`);
  }

  return response.json();
}

export async function checkHealth(): Promise<{ status: string; service: string }> {
  const response = await fetch(`${API_BASE_URL}/health`);
  if (!response.ok) {
    throw new Error('Backend service is not available');
  }
  return response.json();
}

export async function getExampleSequences(): Promise<{ sequences: Sequence[] }> {
  const response = await fetch(`${API_BASE_URL}/example`);
  if (!response.ok) {
    throw new Error('Failed to get example sequences');
  }
  return response.json();
}

export function validateFastaFile(file: File): boolean {
  const validExtensions = ['.fasta', '.fa', '.fna'];
  const fileName = file.name.toLowerCase();
  return validExtensions.some(ext => fileName.endsWith(ext));
}
