from fastapi.testclient import TestClient
import pytest

from xiaoqi.config import Config
from xiaoqi.demo import demo_database
from xiaoqi.hub import now_ms
from xiaoqi.main import create_app


def test_classroom_isolated_and_replayable(tmp_path):
    db = demo_database(tmp_path, now_ms())
    with pytest.raises(FileExistsError):
        demo_database(tmp_path, now_ms())
    cfg = Config(db_path=db)
    with TestClient(create_app(cfg, sim=True)) as client:
        assert client.get('/api/health').json()['pose_source'] == 'sim'
        with client.websocket_connect('/ws') as ws:
            assert ws.receive_json()['phone']['steps'] == 1680
        days = client.get('/api/history/daily').json()['days']
        assert len(days)==7 and all(d['checks'] is None for d in days)
        assert sum(d['steps'] for d in days) < 30000
        assert sum(d['steps'] for d in days[1:]) + 6320 >= 30000
