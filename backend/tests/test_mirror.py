import time
from unittest.mock import Mock

import numpy as np
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from xiaoqi.config import Config
from xiaoqi.main import create_app
from xiaoqi.vision import spot_check as sp

URL = 'ws://127.0.0.1:8000/mirror-preview'
HEADERS = {'origin': 'http://127.0.0.1:8000'}


def wait_for(condition):
    for _ in range(150):
        if condition():
            return
        time.sleep(.01)
    pytest.fail("camera worker timeout")


def test_preview_lifetime(monkeypatch, tmp_path):
    model = Mock(ok=True, infer_ms=1)
    model.infer.return_value = []
    for name in ('LWPoseEstimator', 'PostureClassifier'):
        monkeypatch.setattr(sp, name, lambda **kw: model)
    cap = Mock()
    cap.read.return_value = True, np.zeros((120, 160, 3), np.uint8)
    monkeypatch.setattr(sp.camera_util, 'open_capture', lambda *args: (cap, '', None))
    app = create_app(Config(db_path=tmp_path/'test.db', sitting_enabled=True))
    with TestClient(app, client=('127.0.0.1', 2000)) as client:
        wait_for(lambda: app.state.spot.rounds == 1)
        with client.websocket_connect(URL, headers=HEADERS) as ws:
            for _ in range(2):
                ws.send_text('frame')
                assert ws.receive_bytes().startswith(b'\xff\xd8')
            assert app.state.spot.rounds == 1
            with client.websocket_connect(URL, headers=HEADERS) as second:
                assert second.receive()['code'] == 4409
            assert client.post('/api/sitting/check').is_success
            wait_for(lambda: app.state.spot.rounds == 2)
            assert cap.release.call_count == 1
        wait_for(lambda: cap.release.call_count == 2)


def test_preview_denied(tmp_path):
    app = create_app(Config(db_path=tmp_path/'sim.db'), sim=True)
    with TestClient(app, client=('127.0.0.1', 2000)) as client:
        with pytest.raises(WebSocketDisconnect) as exc:
            with client.websocket_connect(URL, headers={'origin': 'http://example.org'}):
                pytest.fail()
        assert exc.value.code == 1008
        with client.websocket_connect(URL, headers=HEADERS) as ws:
            assert ws.receive()['code'] == 4403
