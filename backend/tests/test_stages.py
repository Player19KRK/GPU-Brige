import asyncio
import json
from unittest.mock import patch
import httpx
import pytest
from app.config import Settings
from app.services.comfy_client import ComfyClient
from app.services.vsr_graph import graph

@pytest.mark.parametrize('model', [None,'relayvsr','recavsr','flashvsr','seedvr2'])
def test_node_stages(tmp_path,model):
    async def check():
        client=ComfyClient(Settings())
        await client.http.aclose()
        flow=graph(model,'sample.mp4',1920,1080,1344,'test') if model else {
            name:dict(class_type=name) for name in ['KSamplerSelect','MiniMaxH3ReferenceToVideo',
                'SamplerCustomAdvanced','VAEDecodeAudio','VAEDecode','CreateVideo','SaveVideo']}
        events=[]
        def event(kind,**data):
            events.append(json.dumps(dict(type=kind,data=dict(prompt_id='p',**data))))
        event('execution_start')
        for key in flow:
            event('executing',node=key)
            event('progress',node=key,value=1,max=2)
        event('execution_success')
        async def handle(req):
            if req.url.path=='/prompt':return httpx.Response(200,json={'prompt_id':'p'})
            if req.url.path=='/history/p':return httpx.Response(200,json={'p':{'outputs':{'save':{'videos':[{'filename':'ok.mp4'}]}}}})
            assert req.url.path=='/view'
            return httpx.Response(200,content=b'demo')
        reports=[]
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle),base_url=client.url) as http:
            client.http=http
            with patch('app.services.comfy_client.connect') as connect:
                connect.return_value.__aenter__.return_value.recv.side_effect=events
                await client.render(flow,tmp_path/'sample.mp4',lambda pct,text:reports.append((pct,text)))
        messages=[t for _,t in reports]
        assert sum('1/2 步' in t for t in messages)==1
        assert '编码合成' in messages[-1]
        assert [pct for pct,_ in reports]==sorted(pct for pct,_ in reports)
        if model:
            assert '放大中' in messages and not any('渲染视频' in t for t in messages)
            if model in ('seedvr2','relayvsr'):assert '视频解码中' in messages
        else:
            assert messages[1:6]==['提示词与素材编码中','正在渲染视频画面...','正在渲染视频帧 (1/2 步)','音频解码中','视频解码中']
    asyncio.run(check())
