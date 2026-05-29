import React, { useCallback, useState, useEffect } from 'react';
import { uploadFastaFile, validateFastaFile } from '../services/api';
import type { ProcessedSequencesResponse } from '../types';

const LARGE_FILE_THRESHOLD = 5 * 1024 * 1024;
const WARN_FILE_THRESHOLD = 10 * 1024 * 1024;

interface FileUploadProps {
  onUploadComplete: (data: ProcessedSequencesResponse) => void;
  onError: (error: string) => void;
  isLoading: boolean;
  setIsLoading: (loading: boolean) => void;
  isLargeFile?: boolean;
  setIsLargeFile?: (large: boolean) => void;
}

export const FileUpload: React.FC<FileUploadProps> = ({
  onUploadComplete,
  onError,
  isLoading,
  setIsLoading,
  isLargeFile,
  setIsLargeFile
}) => {
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [fileWarning, setFileWarning] = useState<string | null>(null);

  useEffect(() => {
    if (selectedFile) {
      const size = selectedFile.size;
      if (size > WARN_FILE_THRESHOLD) {
        const sizeMB = (size / 1024 / 1024).toFixed(1);
        setFileWarning(`文件过大 (${sizeMB} MB)，处理可能需要较长时间。建议使用小于 10MB 的文件。`);
        setIsLargeFile?.(true);
      } else if (size > LARGE_FILE_THRESHOLD) {
        const sizeMB = (size / 1024 / 1024).toFixed(1);
        setFileWarning(`文件较大 (${sizeMB} MB)，已启用内存优化模式。`);
        setIsLargeFile?.(true);
      } else {
        setFileWarning(null);
        setIsLargeFile?.(false);
      }
    }
  }, [selectedFile, setIsLargeFile]);

  const handleFile = useCallback(async (file: File) => {
    if (!validateFastaFile(file)) {
      onError('请上传 FASTA 格式的文件 (.fasta, .fa, .fna)');
      return;
    }

    setSelectedFile(file);
    setIsLoading(true);
    setUploadProgress(0);

    try {
      const progressInterval = setInterval(() => {
        setUploadProgress(prev => {
          if (prev >= 90) {
            clearInterval(progressInterval);
            return prev;
          }
          return prev + 5;
        });
      }, 100);

      const result = await uploadFastaFile(file);
      
      clearInterval(progressInterval);
      setUploadProgress(100);
      
      setTimeout(() => {
        onUploadComplete(result);
        setUploadProgress(0);
      }, 300);
    } catch (error) {
      setUploadProgress(0);
      onError(error instanceof Error ? error.message : '文件上传失败');
    } finally {
      setIsLoading(false);
    }
  }, [onUploadComplete, onError, setIsLoading]);

  const handleDrag = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);

    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFile(e.dataTransfer.files[0]);
    }
  }, [handleFile]);

  const handleInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      handleFile(e.target.files[0]);
    }
  }, [handleFile]);

  return (
    <div className="w-full max-w-2xl mx-auto">
      <div
        className={`relative border-2 border-dashed rounded-xl p-12 text-center transition-all duration-300 ${
          dragActive
            ? 'border-blue-500 bg-blue-500/10'
            : 'border-slate-600 bg-slate-800/50 hover:border-slate-500 hover:bg-slate-800'
        }`}
        onDragEnter={handleDrag}
        onDragOver={handleDrag}
        onDragLeave={handleDrag}
        onDrop={handleDrop}
      >
        <input
          type="file"
          accept=".fasta,.fa,.fna"
          onChange={handleInputChange}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          disabled={isLoading}
        />
        
        <div className="flex flex-col items-center gap-4">
          <div className={`w-16 h-16 rounded-full flex items-center justify-center ${
            isLoading ? 'bg-blue-500/20 animate-pulse' : 'bg-slate-700'
          }`}>
            {isLoading ? (
              <svg className="w-8 h-8 text-blue-400 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
              </svg>
            ) : (
              <svg className="w-8 h-8 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
              </svg>
            )}
          </div>
          
          <div>
            <p className="text-lg font-medium text-slate-200">
              {isLoading ? '正在处理文件...' : '拖拽 FASTA 文件到这里'}
            </p>
            <p className="text-sm text-slate-400 mt-1">
              或点击选择文件，支持 .fasta, .fa, .fna 格式
            </p>
          </div>
          
          {selectedFile && (
            <div className="text-sm text-slate-400">
              已选择: <span className="text-slate-200">{selectedFile.name}</span>
              <span className="text-slate-500 ml-2">
                ({(selectedFile.size / 1024 / 1024).toFixed(2)} MB)
              </span>
            </div>
          )}
          
          {isLoading && uploadProgress > 0 && (
            <div className="w-full max-w-xs">
              <div className="flex justify-between text-xs text-slate-400 mb-1">
                <span>上传进度</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="w-full bg-slate-700 rounded-full h-2">
                <div 
                  className="bg-blue-500 h-2 rounded-full transition-all duration-200"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}
        </div>
      </div>
      
      {fileWarning && (
        <div className={`mt-4 p-4 rounded-lg border ${
          fileWarning.includes('过大') 
            ? 'bg-red-500/10 border-red-500/30 text-red-400' 
            : 'bg-yellow-500/10 border-yellow-500/30 text-yellow-400'
        }`}>
          <div className="flex items-start gap-3">
            {fileWarning.includes('过大') ? (
              <svg className="w-5 h-5 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            ) : (
              <svg className="w-5 h-5 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            )}
            <div>
              <p className="font-medium">{fileWarning.includes('过大') ? '警告' : '提示'}</p>
              <p className="text-sm mt-1 opacity-90">{fileWarning}</p>
            </div>
          </div>
        </div>
      )}
      
      <div className="mt-6 p-4 bg-slate-800/50 rounded-lg border border-slate-700">
        <h3 className="text-sm font-medium text-slate-300 mb-2">FASTA 文件格式说明</h3>
        <pre className="text-xs text-slate-400 bg-slate-900/50 p-3 rounded overflow-x-auto">
{`>sequence1
ATCGATCGATCGATCGATCG
>sequence2
ATCGATCGATCGATCGAT`}
        </pre>
      </div>
      
      <div className="mt-4 grid grid-cols-2 gap-4">
        <div className="p-3 bg-slate-800/50 rounded-lg border border-slate-700">
          <div className="flex items-center gap-2 text-sm text-slate-300 mb-1">
            <svg className="w-4 h-4 text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
            </svg>
            <span>内存安全</span>
          </div>
          <p className="text-xs text-slate-500">Hirschberg 线性空间算法，O(n) 空间复杂度</p>
        </div>
        <div className="p-3 bg-slate-800/50 rounded-lg border border-slate-700">
          <div className="flex items-center gap-2 text-sm text-slate-300 mb-1">
            <svg className="w-4 h-4 text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
            <span>传输可靠</span>
          </div>
          <p className="text-xs text-slate-500">二进制帧协议 + CRC32 校验，解决粘包拆包</p>
        </div>
      </div>
    </div>
  );
};
