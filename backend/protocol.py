import struct
import zlib
import json
from typing import Optional, Tuple, Any, Dict

MAGIC_NUMBER = 0x444E

FRAME_TYPE_JSON = 0x0001
FRAME_TYPE_SEQUENCE_CHUNK = 0x0002
FRAME_TYPE_CONFIG = 0x0003
FRAME_TYPE_STATUS = 0x0004
FRAME_TYPE_PROGRESS = 0x0005
FRAME_TYPE_ERROR = 0x0006
FRAME_TYPE_CONTROL = 0x0007

HEADER_SIZE = 8
CHECKSUM_SIZE = 4
MIN_FRAME_SIZE = HEADER_SIZE + CHECKSUM_SIZE

MAX_PAYLOAD_SIZE = 10 * 1024 * 1024


class Frame:
    def __init__(self, frame_type: int, payload: bytes):
        self.frame_type = frame_type
        self.payload = payload
    
    def encode(self) -> bytes:
        header = struct.pack('>HHI', MAGIC_NUMBER, self.frame_type, len(self.payload))
        checksum = zlib.crc32(header + self.payload) & 0xFFFFFFFF
        checksum_bytes = struct.pack('>I', checksum)
        return header + self.payload + checksum_bytes
    
    @staticmethod
    def decode(data: bytes) -> Tuple[Optional['Frame'], int, Optional[str]]:
        if len(data) < MIN_FRAME_SIZE:
            return None, 0, None
        
        offset = 0
        while offset <= len(data) - MIN_FRAME_SIZE:
            if len(data) - offset < HEADER_SIZE:
                break
            
            magic, frame_type, payload_len = struct.unpack('>HHI', data[offset:offset + HEADER_SIZE])
            
            if magic != MAGIC_NUMBER:
                offset += 1
                continue
            
            if payload_len > MAX_PAYLOAD_SIZE:
                return None, 0, f"Payload too large: {payload_len} bytes"
            
            total_frame_size = HEADER_SIZE + payload_len + CHECKSUM_SIZE
            
            if len(data) - offset < total_frame_size:
                return None, offset, None
            
            payload = data[offset + HEADER_SIZE:offset + HEADER_SIZE + payload_len]
            received_checksum = struct.unpack('>I', 
                data[offset + HEADER_SIZE + payload_len:offset + total_frame_size])[0]
            
            calculated_checksum = zlib.crc32(
                data[offset:offset + HEADER_SIZE] + payload) & 0xFFFFFFFF
            
            if received_checksum != calculated_checksum:
                return None, offset + 1, "Checksum mismatch"
            
            return Frame(frame_type, payload), offset + total_frame_size, None
        
        return None, offset, None
    
    def to_json(self) -> Any:
        if self.frame_type == FRAME_TYPE_JSON:
            return json.loads(self.payload.decode('utf-8'))
        return None
    
    @staticmethod
    def from_json(data: Any) -> 'Frame':
        payload = json.dumps(data).encode('utf-8')
        return Frame(FRAME_TYPE_JSON, payload)
    
    @staticmethod
    def from_sequence_chunk(
        sequence_index: int,
        start: int,
        end: int,
        chunk: str,
        total_length: int
    ) -> 'Frame':
        data = {
            'sequence_index': sequence_index,
            'start': start,
            'end': end,
            'chunk': chunk,
            'total_length': total_length
        }
        payload = json.dumps(data).encode('utf-8')
        return Frame(FRAME_TYPE_SEQUENCE_CHUNK, payload)
    
    @staticmethod
    def from_config(config_data: Dict[str, Any]) -> 'Frame':
        payload = json.dumps(config_data).encode('utf-8')
        return Frame(FRAME_TYPE_CONFIG, payload)
    
    @staticmethod
    def from_status(message: str) -> 'Frame':
        payload = message.encode('utf-8')
        return Frame(FRAME_TYPE_STATUS, payload)
    
    @staticmethod
    def from_error(message: str) -> 'Frame':
        payload = message.encode('utf-8')
        return Frame(FRAME_TYPE_ERROR, payload)
    
    @staticmethod
    def from_control(control_type: str, data: Optional[Dict[str, Any]] = None) -> 'Frame':
        payload = json.dumps({
            'control_type': control_type,
            'data': data or {}
        }).encode('utf-8')
        return Frame(FRAME_TYPE_CONTROL, payload)
    
    def get_type_name(self) -> str:
        type_names = {
            FRAME_TYPE_JSON: 'JSON',
            FRAME_TYPE_SEQUENCE_CHUNK: 'SEQUENCE_CHUNK',
            FRAME_TYPE_CONFIG: 'CONFIG',
            FRAME_TYPE_STATUS: 'STATUS',
            FRAME_TYPE_PROGRESS: 'PROGRESS',
            FRAME_TYPE_ERROR: 'ERROR',
            FRAME_TYPE_CONTROL: 'CONTROL',
        }
        return type_names.get(self.frame_type, f'UNKNOWN({self.frame_type})')


class FrameBuffer:
    def __init__(self):
        self.buffer = bytearray()
        self.frames: list[Frame] = []
        self.error: Optional[str] = None
    
    def append(self, data: bytes) -> None:
        self.buffer.extend(data)
        self._parse_frames()
    
    def _parse_frames(self) -> None:
        while True:
            frame, consumed, error = Frame.decode(bytes(self.buffer))
            
            if error:
                self.error = error
                self.buffer.clear()
                return
            
            if frame is None:
                if consumed > 0:
                    del self.buffer[:consumed]
                break
            
            self.frames.append(frame)
            del self.buffer[:consumed]
    
    def has_frame(self) -> bool:
        return len(self.frames) > 0
    
    def next_frame(self) -> Optional[Frame]:
        if self.frames:
            return self.frames.pop(0)
        return None
    
    def clear(self) -> None:
        self.buffer.clear()
        self.frames.clear()
        self.error = None
    
    def size(self) -> int:
        return len(self.buffer)
