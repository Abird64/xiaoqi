"""手机扫码配对只推荐已连接网卡上的局域网地址。"""
import ipaddress
import socket

import psutil

LAN = tuple(map(ipaddress.ip_network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))


def pairing_hosts(bind: str) -> list[str]:
    if bind != "0.0.0.0":
        try:
            ip = ipaddress.IPv4Address(bind)
        except ValueError:
            return []
        return [bind] if any(ip in network for network in LAN) else []

    try:
        stats = psutil.net_if_stats()
        interfaces = psutil.net_if_addrs()
    except (OSError, psutil.Error):
        return []
    hosts = []
    for name, addresses in interfaces.items():
        if name not in stats or not stats[name].isup:
            continue
        for addr in addresses:
            if addr.family != socket.AF_INET:
                continue
            ip = ipaddress.IPv4Address(addr.address)
            if any(ip in network for network in LAN):
                wireless = name.lower().startswith(("wl", "wi-fi", "wifi", "无线"))
                hosts.append((not wireless, str(ip)))
    return list(dict.fromkeys(host for _, host in sorted(hosts)))
