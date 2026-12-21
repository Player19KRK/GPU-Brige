import asyncio


class Hub:
    def __init__(self):
        self.clients = set()

    def subscribe(self):
        queue = asyncio.Queue(maxsize=256)
        self.clients.add(queue)
        return queue

    def emit(self, kind, data):
        for queue in tuple(self.clients):
            if queue.full():
                # Disconnect a lagging browser so it can resynchronize through REST.
                self.clients.discard(queue)
                while not queue.empty():
                    queue.get_nowait()
                queue.put_nowait(None)
            else:
                queue.put_nowait({"type": kind, "data": data})
