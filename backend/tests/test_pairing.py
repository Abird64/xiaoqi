import socket
from types import SimpleNamespace

from xiaoqi import pairing


def test_pairing_hosts(monkeypatch):
    addresses = dict(eth='172.16.1.5', wlan='192.168.0.1', lo='127.0.0.1',
                     vpn='198.18.0.1', disabled='10.0.0.1')
    monkeypatch.setattr(pairing.psutil, 'net_if_stats', lambda: {
        key: SimpleNamespace(isup=key != 'disabled') for key in addresses})
    monkeypatch.setattr(pairing.psutil, 'net_if_addrs', lambda: {
        key: [SimpleNamespace(family=socket.AF_INET, address=ip)]
        for key, ip in addresses.items()})
    assert pairing.pairing_hosts('0.0.0.0') == ['192.168.0.1', '172.16.1.5']
    assert pairing.pairing_hosts('127.0.0.1') == []
    assert pairing.pairing_hosts('192.168.0.1') == ['192.168.0.1']
