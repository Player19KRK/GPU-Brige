import asyncio

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

router = APIRouter()


@router.websocket("/ws/events")
async def events(ws: WebSocket):
    await ws.accept()
    s = ws.app.state
    queue = s.hub.subscribe()

    async def send():
        await ws.send_json({"type": "system_status", "data": await s.monitor.status()})
        while True:
            event = await queue.get()
            if event is None:
                await ws.close(code=1013)
                return
            await ws.send_json(event)

    async def receive():
        while (await ws.receive())["type"] != "websocket.disconnect":
            pass

    tasks = [asyncio.create_task(coro()) for coro in (send, receive)]
    try:
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for task in done:
            task.result()
    except (WebSocketDisconnect, OSError):
        pass  # The peer closed its network connection.
    finally:
        s.hub.clients.discard(queue)
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
