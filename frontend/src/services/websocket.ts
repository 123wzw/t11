import type { Sequence, AlignmentConfig, WebSocketMessage, SequenceChunkData, ConfigData } from '../types';

const MAGIC_NUMBER = 0x444E;

const FRAME_TYPE_JSON = 0x0001;
const FRAME_TYPE_SEQUENCE_CHUNK = 0x0002;
const FRAME_TYPE_CONFIG = 0x0003;
const FRAME_TYPE_STATUS = 0x0004;
const FRAME_TYPE_PROGRESS = 0x0005;
const FRAME_TYPE_ERROR = 0x0006;
const FRAME_TYPE_CONTROL = 0x0007;

const HEADER_SIZE = 8;
const CHECKSUM_SIZE = 4;
const MIN_FRAME_SIZE = HEADER_SIZE + CHECKSUM_SIZE;
const MAX_PAYLOAD_SIZE = 10 * 1024 * 1024;

type MessageHandler = (message: WebSocketMessage) => void;
type ConnectionHandler = () => void;
type ErrorHandler = (error: Event) => void;
type BinaryFrameHandler = (frame: ParsedFrame) => void;

export interface ParsedFrame {
  frameType: number;
  payload: Uint8Array;
  typeName: string;
}

function crc32(data: Uint8Array): number {
  let crc = 0xFFFFFFFF;
  const table = new Uint32Array(256);
  
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c;
  }
  
  for (let i = 0; i < data.length; i++) {
    crc = table[(crc ^ data[i]) & 0xFF] ^ (crc >>> 8);
  }
  
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function getFrameTypeName(frameType: number): string {
  const names: Record<number, string> = {
    [FRAME_TYPE_JSON]: 'JSON',
    [FRAME_TYPE_SEQUENCE_CHUNK]: 'SEQUENCE_CHUNK',
    [FRAME_TYPE_CONFIG]: 'CONFIG',
    [FRAME_TYPE_STATUS]: 'STATUS',
    [FRAME_TYPE_PROGRESS]: 'PROGRESS',
    [FRAME_TYPE_ERROR]: 'ERROR',
    [FRAME_TYPE_CONTROL]: 'CONTROL',
  };
  return names[frameType] || `UNKNOWN(${frameType})`;
}

function encodeFrame(frameType: number, payload: Uint8Array): Uint8Array {
  const header = new DataView(new ArrayBuffer(HEADER_SIZE));
  header.setUint16(0, MAGIC_NUMBER, false);
  header.setUint16(2, frameType, false);
  header.setUint32(4, payload.length, false);
  
  const headerBytes = new Uint8Array(header.buffer);
  const checksumData = new Uint8Array(HEADER_SIZE + payload.length);
  checksumData.set(headerBytes, 0);
  checksumData.set(payload, HEADER_SIZE);
  
  const checksum = crc32(checksumData);
  const checksumView = new DataView(new ArrayBuffer(CHECKSUM_SIZE));
  checksumView.setUint32(0, checksum, false);
  
  const result = new Uint8Array(HEADER_SIZE + payload.length + CHECKSUM_SIZE);
  result.set(headerBytes, 0);
  result.set(payload, HEADER_SIZE);
  result.set(new Uint8Array(checksumView.buffer), HEADER_SIZE + payload.length);
  
  return result;
}

function encodeJsonFrame(data: any): Uint8Array {
  const jsonStr = JSON.stringify(data);
  const encoder = new TextEncoder();
  const payload = encoder.encode(jsonStr);
  return encodeFrame(FRAME_TYPE_JSON, payload);
}

function encodeSequenceChunkFrame(
  sequenceIndex: number,
  start: number,
  end: number,
  chunk: string,
  totalLength: number
): Uint8Array {
  const data = { sequence_index: sequenceIndex, start, end, chunk, total_length: totalLength };
  return encodeJsonFrame(data);
}

function decodeFrame(data: Uint8Array): { frame: ParsedFrame | null; consumed: number; error: string | null } {
  if (data.length < MIN_FRAME_SIZE) {
    return { frame: null, consumed: 0, error: null };
  }
  
  let offset = 0;
  
  while (offset <= data.length - MIN_FRAME_SIZE) {
    if (data.length - offset < HEADER_SIZE) {
      break;
    }
    
    const view = new DataView(data.buffer, data.byteOffset + offset);
    const magic = view.getUint16(0, false);
    
    if (magic !== MAGIC_NUMBER) {
      offset++;
      continue;
    }
    
    const frameType = view.getUint16(2, false);
    const payloadLen = view.getUint32(4, false);
    
    if (payloadLen > MAX_PAYLOAD_SIZE) {
      return { frame: null, consumed: 0, error: `Payload too large: ${payloadLen} bytes` };
    }
    
    const totalFrameSize = HEADER_SIZE + payloadLen + CHECKSUM_SIZE;
    
    if (data.length - offset < totalFrameSize) {
      return { frame: null, consumed: offset, error: null };
    }
    
    const headerAndPayload = data.slice(offset, offset + HEADER_SIZE + payloadLen);
    const receivedChecksum = view.getUint32(HEADER_SIZE + payloadLen, false);
    const calculatedChecksum = crc32(headerAndPayload);
    
    if (receivedChecksum !== calculatedChecksum) {
      console.warn(`Checksum mismatch at offset ${offset}, skipping byte`);
      return { frame: null, consumed: offset + 1, error: 'Checksum mismatch' };
    }
    
    const payload = data.slice(offset + HEADER_SIZE, offset + HEADER_SIZE + payloadLen);
    
    return {
      frame: {
        frameType,
        payload,
        typeName: getFrameTypeName(frameType)
      },
      consumed: offset + totalFrameSize,
      error: null
    };
  }
  
  return { frame: null, consumed: offset, error: null };
}

function parseJsonPayload(payload: Uint8Array): any {
  const decoder = new TextDecoder();
  const jsonStr = decoder.decode(payload);
  return JSON.parse(jsonStr);
}

class FrameBuffer {
  private buffer: Uint8Array = new Uint8Array(0);
  private frames: ParsedFrame[] = [];
  private error: string | null = null;
  
  append(data: Uint8Array | ArrayBuffer | Blob): Promise<void> {
    return new Promise((resolve, reject) => {
      if (data instanceof Blob) {
        const reader = new FileReader();
        reader.onload = () => {
          this.appendBytes(new Uint8Array(reader.result as ArrayBuffer));
          resolve();
        };
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(data);
      } else if (data instanceof ArrayBuffer) {
        this.appendBytes(new Uint8Array(data));
        resolve();
      } else {
        this.appendBytes(data);
        resolve();
      }
    });
  }
  
  private appendBytes(data: Uint8Array): void {
    const newBuffer = new Uint8Array(this.buffer.length + data.length);
    newBuffer.set(this.buffer, 0);
    newBuffer.set(data, this.buffer.length);
    this.buffer = newBuffer;
    this.parseFrames();
  }
  
  private parseFrames(): void {
    while (true) {
      const { frame, consumed, error } = decodeFrame(this.buffer);
      
      if (error) {
        this.error = error;
        this.buffer = new Uint8Array(0);
        return;
      }
      
      if (frame) {
        this.frames.push(frame);
      }
      
      if (consumed > 0) {
        this.buffer = this.buffer.slice(consumed);
      }
      
      if (!frame) {
        break;
      }
    }
  }
  
  hasFrame(): boolean {
    return this.frames.length > 0;
  }
  
  nextFrame(): ParsedFrame | null {
    return this.frames.shift() || null;
  }
  
  getError(): string | null {
    return this.error;
  }
  
  clear(): void {
    this.buffer = new Uint8Array(0);
    this.frames = [];
    this.error = null;
  }
  
  size(): number {
    return this.buffer.length;
  }
}

export class WebSocketManager {
  private ws: WebSocket | null = null;
  private messageHandlers: Set<MessageHandler> = new Set();
  private binaryFrameHandlers: Set<BinaryFrameHandler> = new Set();
  private openHandlers: Set<ConnectionHandler> = new Set();
  private closeHandlers: Set<ConnectionHandler> = new Set();
  private errorHandlers: Set<ErrorHandler> = new Set();
  private reconnectAttempts: number = 0;
  private maxReconnectAttempts: number = 3;
  private url: string;
  private useBinaryProtocol: boolean = true;
  private frameBuffer: FrameBuffer = new FrameBuffer();
  private initialConfigSent: boolean = false;

  constructor(url: string = '/ws/align', useBinary: boolean = true) {
    this.url = url;
    this.useBinaryProtocol = useBinary;
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${protocol}//${window.location.host}${this.url}`;
        
        this.ws = new WebSocket(wsUrl);
        this.ws.binaryType = 'arraybuffer';
        this.frameBuffer.clear();
        this.initialConfigSent = false;

        this.ws.onopen = () => {
          console.log('WebSocket connected, using binary protocol:', this.useBinaryProtocol);
          this.reconnectAttempts = 0;
          this.openHandlers.forEach(handler => handler());
          resolve();
        };

        this.ws.onmessage = async (event) => {
          try {
            if (typeof event.data === 'string') {
              this.useBinaryProtocol = false;
              const message: WebSocketMessage = JSON.parse(event.data);
              this.messageHandlers.forEach(handler => handler(message));
            } else {
              this.useBinaryProtocol = true;
              await this.frameBuffer.append(event.data);
              
              if (this.frameBuffer.getError()) {
                console.error('Frame buffer error:', this.frameBuffer.getError());
                this.frameBuffer.clear();
              }
              
              while (this.frameBuffer.hasFrame()) {
                const frame = this.frameBuffer.nextFrame();
                if (frame) {
                  this.binaryFrameHandlers.forEach(handler => handler(frame));
                  this.dispatchFrameAsMessage(frame);
                }
              }
            }
          } catch (e) {
            console.error('Failed to parse WebSocket message:', e);
          }
        };

        this.ws.onclose = (event) => {
          console.log('WebSocket closed:', event.code, event.reason);
          this.closeHandlers.forEach(handler => handler());
          
          if (this.reconnectAttempts < this.maxReconnectAttempts && event.code !== 1000) {
            this.reconnectAttempts++;
            console.log(`Reconnecting... attempt ${this.reconnectAttempts}`);
            setTimeout(() => this.connect().catch(reject), 1000 * this.reconnectAttempts);
          }
        };

        this.ws.onerror = (error) => {
          console.error('WebSocket error:', error);
          this.errorHandlers.forEach(handler => handler(error));
          reject(error);
        };
      } catch (error) {
        reject(error);
      }
    });
  }

  private dispatchFrameAsMessage(frame: ParsedFrame): void {
    let message: WebSocketMessage | null = null;
    
    try {
      switch (frame.frameType) {
        case FRAME_TYPE_JSON:
          message = parseJsonPayload(frame.payload);
          break;
          
        case FRAME_TYPE_SEQUENCE_CHUNK:
          const chunkData = parseJsonPayload(frame.payload);
          message = { type: 'sequence_chunk', data: chunkData };
          break;
          
        case FRAME_TYPE_CONFIG:
          const configData = parseJsonPayload(frame.payload);
          message = { type: 'config', data: configData };
          break;
          
        case FRAME_TYPE_STATUS:
          const statusMsg = new TextDecoder().decode(frame.payload);
          message = { type: 'status', message: statusMsg };
          break;
          
        case FRAME_TYPE_ERROR:
          const errorMsg = new TextDecoder().decode(frame.payload);
          message = { type: 'error', message: errorMsg };
          break;
          
        case FRAME_TYPE_CONTROL:
          const controlData = parseJsonPayload(frame.payload);
          const controlType = controlData.control_type;
          if (controlType === 'sequences_complete') {
            message = { 
              type: 'sequences_complete', 
              message: controlData.data?.message || '',
              data: controlData.data 
            };
          } else if (controlType === 'final_status') {
            message = { 
              type: 'final_status', 
              message: controlData.data?.message || '' 
            };
          } else if (controlType === 'alignment_ack') {
            message = { 
              type: 'alignment_ack', 
              message: controlData.data?.message || '' 
            };
          } else if (controlType === 'progress_ack') {
            message = { 
              type: 'progress_ack', 
              data: controlData.data?.data 
            };
          } else if (controlType === 'error_ack') {
            message = { 
              type: 'error_ack', 
              message: controlData.data?.message || '' 
            };
          } else {
            message = controlData;
          }
          break;
      }
      
      if (message) {
        this.messageHandlers.forEach(handler => handler(message!));
      }
    } catch (e) {
      console.error('Failed to dispatch frame:', e);
    }
  }

  disconnect(): void {
    if (this.ws) {
      this.ws.close(1000, 'Client disconnecting');
      this.ws = null;
    }
    this.frameBuffer.clear();
    this.initialConfigSent = false;
  }

  send(message: any): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('WebSocket is not connected');
    }
    
    if (this.useBinaryProtocol) {
      if (!this.initialConfigSent) {
        this.initialConfigSent = true;
        const frame = encodeJsonFrame(message);
        this.ws.send(frame);
        console.log('Sent initial config as binary frame');
      } else {
        const frame = encodeJsonFrame(message);
        this.ws.send(frame);
      }
    } else {
      this.ws.send(JSON.stringify(message));
    }
  }

  sendBytes(data: Uint8Array): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('WebSocket is not connected');
    }
    this.ws.send(data);
  }

  sendAlignmentConfig(sequences: Sequence[], selectedIndices: [number, number], config: AlignmentConfig): void {
    const selectedSequences = selectedIndices.map(i => sequences[i]);
    this.send({
      sequences: selectedSequences,
      config: config
    });
  }

  sendProgressUpdate(data: any): void {
    this.send({
      type: 'progress',
      data: data
    });
  }

  sendAlignmentResult(result: any): void {
    this.send({
      type: 'alignment_result',
      data: result
    });
  }

  sendComplete(): void {
    this.send({
      type: 'complete'
    });
  }

  sendError(message: string): void {
    this.send({
      type: 'error',
      message: message
    });
  }

  onMessage(handler: MessageHandler): () => void {
    this.messageHandlers.add(handler);
    return () => this.messageHandlers.delete(handler);
  }

  onBinaryFrame(handler: BinaryFrameHandler): () => void {
    this.binaryFrameHandlers.add(handler);
    return () => this.binaryFrameHandlers.delete(handler);
  }

  onOpen(handler: ConnectionHandler): () => void {
    this.openHandlers.add(handler);
    return () => this.openHandlers.delete(handler);
  }

  onClose(handler: ConnectionHandler): () => void {
    this.closeHandlers.add(handler);
    return () => this.closeHandlers.delete(handler);
  }

  onError(handler: ErrorHandler): () => void {
    this.errorHandlers.add(handler);
    return () => this.errorHandlers.delete(handler);
  }

  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  getReadyState(): number {
    return this.ws ? this.ws.readyState : WebSocket.CLOSED;
  }

  isUsingBinaryProtocol(): boolean {
    return this.useBinaryProtocol;
  }

  getBufferSize(): number {
    return this.frameBuffer.size();
  }
}

export function createWebSocketManager(useBinary: boolean = true): WebSocketManager {
  return new WebSocketManager('/ws/align', useBinary);
}

export interface WebSocketStreamProcessorCallbacks {
  onConfig?: (config: ConfigData & { binary_protocol?: boolean }) => void;
  onStatus?: (message: string) => void;
  onSequenceChunk?: (data: SequenceChunkData) => void;
  onSequencesComplete?: (message: string, data?: any) => void;
  onError?: (message: string) => void;
  onFinalStatus?: (message: string) => void;
}

export function processWebSocketStream(
  manager: WebSocketManager,
  callbacks: WebSocketStreamProcessorCallbacks
): () => void {
  const cleanup = manager.onMessage((message) => {
    switch (message.type) {
      case 'config':
        callbacks.onConfig?.(message.data as ConfigData & { binary_protocol?: boolean });
        break;
      case 'status':
        callbacks.onStatus?.(message.message || '');
        break;
      case 'sequence_chunk':
        callbacks.onSequenceChunk?.(message.data as SequenceChunkData);
        break;
      case 'sequences_complete':
        callbacks.onSequencesComplete?.(message.message || '', message.data);
        break;
      case 'error':
        callbacks.onError?.(message.message || 'Unknown error');
        break;
      case 'final_status':
        callbacks.onFinalStatus?.(message.message || '');
        break;
    }
  });

  return cleanup;
}

export const WebSocketProtocol = {
  MAGIC_NUMBER,
  FRAME_TYPE_JSON,
  FRAME_TYPE_SEQUENCE_CHUNK,
  FRAME_TYPE_CONFIG,
  FRAME_TYPE_STATUS,
  FRAME_TYPE_PROGRESS,
  FRAME_TYPE_ERROR,
  FRAME_TYPE_CONTROL,
  encodeFrame,
  encodeJsonFrame,
  encodeSequenceChunkFrame,
  decodeFrame,
  crc32,
};
