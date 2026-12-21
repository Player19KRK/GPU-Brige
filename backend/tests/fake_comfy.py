"""Network fixture. Serves a real test MP4 without loading a model."""
import asyncio
import os
from uuid import uuid4

from fastapi import FastAPI, Request, UploadFile, WebSocket
from fastapi.responses import FileResponse

app = FastAPI()
clients, graphs, active, history = {}, [], {}, {}
uploads, deleted, interrupted = [], [], []


@app.websocket("/ws")
async def socket(ws: WebSocket, clientId: str):
    await ws.accept()
    clients[clientId] = ws
    try:
        while (await ws.receive())["type"] != "websocket.disconnect":
            pass
    finally:
        clients.pop(clientId, None)


@app.get("/seen")
async def seen():
    return dict(graphs=graphs, uploads=uploads, deleted=deleted, interrupted=interrupted)


@app.post("/upload/image")
async def upload(image: UploadFile):
    uploads.append({"name": image.filename, "size": len(await image.read())})
    return {"name": image.filename, "subfolder": "studio_bridge"}


@app.get("/queue")
async def queue():
    return {"queue_running": [[0, pid] for pid in active], "queue_pending": []}


@app.post("/queue")
async def dequeue(req: Request):
    deleted.extend((await req.json())["delete"])
    return {}


@app.post("/interrupt")
async def interrupt(req: Request):
    pid = (await req.json())["prompt_id"]
    interrupted.append(pid)
    if pid in active:
        active.pop(pid).cancel()
    return {}


@app.post("/prompt")
async def prompt(req: Request):
    payload = await req.json()
    graph = payload["prompt"]
    graphs.append(graph)
    pid = uuid4().hex
    ws = clients[payload["client_id"]]

    async def execute():
        async def event(kind, **fields):
            await ws.send_json({"type": kind, "data": dict(fields, prompt_id=pid)})
        await event("execution_start")
        await event("executing", node="3")
        if graph["6"]["inputs"]["text"] == "hold":
            await asyncio.sleep(60)
        if graph["6"]["inputs"]["text"] == "fail":
            active.pop(pid)
            await event("execution_error", exception_message="mock sampler error")
            return
        for step in (1, 2):
            await event("progress", value=step, max=2)
            await asyncio.sleep(0.04)
        await event("executing", node="90")
        history[pid] = {"outputs": {"90": {"gifs": [{"filename": "demo.mp4", "type": "output", "subfolder": ""}]}},
                        "status": {"completed": True, "status_str": "success"}}
        active.pop(pid)
        await event("executing", node=None)

    active[pid] = asyncio.create_task(execute())
    return {"prompt_id": pid}


@app.get("/history/{pid}")
async def results(pid: str):
    return {pid: history[pid]} if pid in history else {}


@app.get("/view")
async def view(filename: str, type: str, subfolder: str):
    assert (filename, type, subfolder) == ("demo.mp4", "output", "")
    return FileResponse(os.environ["MOCK_VIDEO"])



@app.get("/object_info")
def objects():
    return {name: {} for name in ['CLIPTextEncode', 'KSampler', 'LoadImage', 'StudioPlaceholder', 'VHS_LoadVideo', 'VHS_VideoCombine']}
