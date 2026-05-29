from fastapi import FastAPI, File, UploadFile, WebSocket, WebSocketDisconnect, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from Bio import SeqIO
from io import StringIO
import json
import asyncio
from typing import List, Optional, Dict, Union
import re
from protocol import Frame, FrameBuffer, FRAME_TYPE_SEQUENCE_CHUNK, FRAME_TYPE_CONFIG, FRAME_TYPE_STATUS, FRAME_TYPE_ERROR, FRAME_TYPE_CONTROL, FRAME_TYPE_JSON

app = FastAPI(title="DNA Sequence Alignment API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

class SequenceData(BaseModel):
    id: str
    name: str
    sequence: str
    length: int
    gc_content: float

class ProcessedSequences(BaseModel):
    sequences: List[SequenceData]
    original_count: int
    processed_count: int
    removed_count: int

class AlignmentConfig(BaseModel):
    match_score: int = 1
    mismatch_score: int = -1
    gap_penalty: int = -2
    stream_chunk_size: int = 100

VALID_NUCLEOTIDES = set('ATCGNatcgn')
AMBIGUITY_CODES = set('RYSWKMBDHVNryswkmbdhvn')

def parse_fasta(content: str) -> List[Dict]:
    sequences = []
    fasta_io = StringIO(content)
    
    try:
        for record in SeqIO.parse(fasta_io, "fasta"):
            sequences.append({
                "id": record.id,
                "name": record.description,
                "sequence": str(record.seq),
                "length": len(record.seq)
            })
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid FASTA format: {str(e)}")
    
    return sequences

def preprocess_sequence(sequence: str) -> Optional[str]:
    sequence = sequence.strip().upper()
    
    sequence = re.sub(r'[^ATCGN-]', 'N', sequence)
    
    sequence = re.sub(r'N{10,}', lambda m: '-' * len(m.group()), sequence)
    
    if len(sequence) < 10:
        return None
    
    return sequence

def calculate_gc_content(sequence: str) -> float:
    if not sequence:
        return 0.0
    gc_count = sum(1 for c in sequence if c in 'GC')
    return round(gc_count / len(sequence) * 100, 2)

def quality_check(sequence: str) -> dict:
    length = len(sequence)
    n_count = sequence.count('N')
    gap_count = sequence.count('-')
    atcg_count = sum(1 for c in sequence if c in 'ATCG')
    
    return {
        "length": length,
        "n_ratio": n_count / length if length > 0 else 0,
        "gap_ratio": gap_count / length if length > 0 else 0,
        "valid_ratio": atcg_count / length if length > 0 else 0,
        "is_valid": atcg_count / length > 0.5 if length > 0 else False
    }

@app.post("/api/upload", response_model=ProcessedSequences)
async def upload_fasta(file: UploadFile = File(...)):
    if not file.filename.endswith(('.fasta', '.fa', '.fna')):
        raise HTTPException(status_code=400, detail="File must be in FASTA format (.fasta, .fa, .fna)")
    
    content = await file.read()
    content_str = content.decode('utf-8', errors='replace')
    
    raw_sequences = parse_fasta(content_str)
    original_count = len(raw_sequences)
    
    if original_count == 0:
        raise HTTPException(status_code=400, detail="No sequences found in the file")
    
    if original_count < 2:
        raise HTTPException(status_code=400, detail="At least 2 sequences are required for alignment")
    
    processed_sequences = []
    removed_count = 0
    
    for seq in raw_sequences:
        processed = preprocess_sequence(seq["sequence"])
        if processed:
            quality = quality_check(processed)
            if quality["is_valid"]:
                processed_sequences.append(SequenceData(
                    id=seq["id"],
                    name=seq["name"],
                    sequence=processed,
                    length=len(processed),
                    gc_content=calculate_gc_content(processed)
                ))
            else:
                removed_count += 1
        else:
            removed_count += 1
    
    processed_count = len(processed_sequences)
    
    if processed_count < 2:
        raise HTTPException(
            status_code=400,
            detail=f"Not enough valid sequences after preprocessing. Need at least 2, got {processed_count}."
        )
    
    return ProcessedSequences(
        sequences=processed_sequences,
        original_count=original_count,
        processed_count=processed_count,
        removed_count=removed_count
    )

@app.websocket("/ws/align")
async def websocket_alignment(websocket: WebSocket):
    await websocket.accept()
    
    frame_buffer = FrameBuffer()
    use_binary_protocol = False
    
    async def send_frame(frame: Frame):
        if use_binary_protocol:
            await websocket.send_bytes(frame.encode())
        else:
            if frame.frame_type == FRAME_TYPE_SEQUENCE_CHUNK:
                data = json.loads(frame.payload.decode('utf-8'))
                await websocket.send_json({"type": "sequence_chunk", "data": data})
            elif frame.frame_type == FRAME_TYPE_CONFIG:
                data = json.loads(frame.payload.decode('utf-8'))
                await websocket.send_json({"type": "config", "data": data})
            elif frame.frame_type == FRAME_TYPE_STATUS:
                msg = frame.payload.decode('utf-8')
                await websocket.send_json({"type": "status", "message": msg})
            elif frame.frame_type == FRAME_TYPE_ERROR:
                msg = frame.payload.decode('utf-8')
                await websocket.send_json({"type": "error", "message": msg})
            elif frame.frame_type == FRAME_TYPE_CONTROL:
                data = json.loads(frame.payload.decode('utf-8'))
                control_type = data.get('control_type')
                if control_type == 'sequences_complete':
                    await websocket.send_json({
                        "type": "sequences_complete",
                        "message": data.get('data', {}).get('message', '')
                    })
                elif control_type == 'final_status':
                    await websocket.send_json({
                        "type": "final_status",
                        "message": data.get('data', {}).get('message', '')
                    })
                else:
                    await websocket.send_json(data)
    
    try:
        first_data = await websocket.receive()
        
        if first_data.get('bytes') is not None:
            use_binary_protocol = True
            print("Using binary protocol")
            frame_buffer.append(first_data['bytes'])
        elif first_data.get('text') is not None:
            use_binary_protocol = False
            print("Using text protocol (backward compatible)")
        
        config = None
        if use_binary_protocol:
            while not frame_buffer.has_frame() and frame_buffer.error is None:
                data = await websocket.receive_bytes()
                frame_buffer.append(data)
            
            if frame_buffer.error:
                raise Exception(f"Frame buffer error: {frame_buffer.error}")
            
            first_frame = frame_buffer.next_frame()
            if first_frame and first_frame.frame_type == FRAME_TYPE_JSON:
                config = first_frame.to_json()
        else:
            config_data = first_data.get('text', '{}')
            config = json.loads(config_data)
        
        if not config:
            raise Exception("Failed to receive configuration")
        
        sequences = config.get("sequences", [])
        alignment_config = AlignmentConfig(**config.get("config", {}))
        
        if len(sequences) < 2:
            error_frame = Frame.from_error("At least 2 sequences are required")
            await send_frame(error_frame)
            await websocket.close()
            return
        
        seq1 = sequences[0]["sequence"]
        seq2 = sequences[1]["sequence"]
        
        config_data = {
            "seq1_length": len(seq1),
            "seq2_length": len(seq2),
            "seq1_id": sequences[0]["id"],
            "seq2_id": sequences[1]["id"],
            "scoring": {
                "match": alignment_config.match_score,
                "mismatch": alignment_config.mismatch_score,
                "gap": alignment_config.gap_penalty
            },
            "binary_protocol": use_binary_protocol
        }
        await send_frame(Frame.from_config(config_data))
        
        await send_frame(Frame.from_status("Sending sequences for WASM processing..."))
        
        chunk_size = alignment_config.stream_chunk_size
        total_chunks = (len(seq1) + chunk_size - 1) // chunk_size + (len(seq2) + chunk_size - 1) // chunk_size
        chunk_idx = 0
        
        for i in range(0, len(seq1), chunk_size):
            chunk = seq1[i:i + chunk_size]
            chunk_idx += 1
            frame = Frame.from_sequence_chunk(
                sequence_index=0,
                start=i,
                end=min(i + chunk_size, len(seq1)),
                chunk=chunk,
                total_length=len(seq1)
            )
            await send_frame(frame)
            await asyncio.sleep(0.005)
        
        for i in range(0, len(seq2), chunk_size):
            chunk = seq2[i:i + chunk_size]
            chunk_idx += 1
            frame = Frame.from_sequence_chunk(
                sequence_index=1,
                start=i,
                end=min(i + chunk_size, len(seq2)),
                chunk=chunk,
                total_length=len(seq2)
            )
            await send_frame(frame)
            await asyncio.sleep(0.005)
        
        await send_frame(Frame.from_control('sequences_complete', {
            'message': 'All sequence data sent. Ready for WASM alignment.',
            'total_chunks': chunk_idx
        }))
        
        try:
            while True:
                message_data = None
                
                if use_binary_protocol:
                    while not frame_buffer.has_frame() and frame_buffer.error is None:
                        data = await websocket.receive_bytes()
                        frame_buffer.append(data)
                    
                    if frame_buffer.error:
                        raise Exception(f"Frame buffer error: {frame_buffer.error}")
                    
                    frame = frame_buffer.next_frame()
                    if not frame:
                        continue
                    
                    if frame.frame_type == FRAME_TYPE_JSON:
                        message_data = frame.to_json()
                    elif frame.frame_type == FRAME_TYPE_CONTROL:
                        message_data = json.loads(frame.payload.decode('utf-8'))
                else:
                    data = await websocket.receive_text()
                    message_data = json.loads(data)
                
                if not message_data:
                    continue
                
                msg_type = message_data.get("type")
                
                if msg_type == "alignment_result":
                    if use_binary_protocol:
                        await send_frame(Frame.from_control('alignment_ack', {
                            'message': 'Alignment result received successfully'
                        }))
                    else:
                        await websocket.send_json({
                            "type": "alignment_ack",
                            "message": "Alignment result received successfully"
                        })
                elif msg_type == "progress":
                    if use_binary_protocol:
                        await send_frame(Frame.from_control('progress_ack', {
                            'data': message_data.get("data")
                        }))
                    else:
                        await websocket.send_json({
                            "type": "progress_ack",
                            "data": message_data.get("data")
                        })
                elif msg_type == "complete":
                    if use_binary_protocol:
                        await send_frame(Frame.from_control('final_status', {
                            'message': 'Alignment process completed successfully'
                        }))
                    else:
                        await websocket.send_json({
                            "type": "final_status",
                            "message": "Alignment process completed successfully"
                        })
                    break
                elif msg_type == "error":
                    error_msg = message_data.get('message', 'Unknown error')
                    if use_binary_protocol:
                        await send_frame(Frame.from_control('error_ack', {
                            'message': f"Error: {error_msg}"
                        }))
                    else:
                        await websocket.send_json({
                            "type": "error_ack",
                            "message": f"Error: {error_msg}"
                        })
                    break
                    
        except WebSocketDisconnect:
            print("Client disconnected during alignment")
            
    except WebSocketDisconnect:
        print("Client disconnected")
    except Exception as e:
        print(f"WebSocket error: {str(e)}")
        try:
            error_frame = Frame.from_error(str(e))
            await send_frame(error_frame)
        except:
            pass
    finally:
        try:
            await websocket.close()
        except:
            pass

@app.get("/api/health")
async def health_check():
    return JSONResponse(content={"status": "healthy", "service": "DNA Alignment API"})

@app.get("/api/example")
async def get_example_sequences():
    examples = [
        {
            "id": "example1",
            "name": "Example Sequence 1",
            "sequence": "ATCGATCGATCGATCGATCG",
            "length": 20,
            "gc_content": 50.0
        },
        {
            "id": "example2", 
            "name": "Example Sequence 2",
            "sequence": "ATCGATCGATCGATCGAT",
            "length": 18,
            "gc_content": 50.0
        }
    ]
    return JSONResponse(content={"sequences": examples})

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
