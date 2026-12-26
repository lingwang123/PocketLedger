#!/usr/bin/env python3
"""小账本本地服务器。

用法：
    python serve.py                 # http://<局域网IP>:8765/
    python serve.py --port 9000
    python serve.py --cert cert.pem --key key.pem   # 可选 HTTPS

手机和电脑连接同一个 Wi-Fi，用手机浏览器打开打印出来的局域网地址即可。
"""

import argparse
import http.server
import os
import socket
import socketserver
import ssl
import sys
from functools import partial

ROOT = os.path.dirname(os.path.abspath(__file__))


class Handler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".webmanifest": "application/manifest+json",
        ".js": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


class ReusableTCPServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def get_lan_ips():
    ips = set()
    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith("127."):
                ips.add(ip)
    except OSError:
        pass
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("8.8.8.8", 80))
            ip = sock.getsockname()[0]
            if not ip.startswith("127."):
                ips.add(ip)
    except OSError:
        pass
    return sorted(ips)


def main():
    parser = argparse.ArgumentParser(description="小账本本地服务器")
    parser.add_argument("--port", type=int, default=8765, help="监听端口，默认 8765")
    parser.add_argument("--bind", default="0.0.0.0", help="监听地址，默认 0.0.0.0（允许手机访问）")
    parser.add_argument("--cert", help="可选：HTTPS 证书文件路径")
    parser.add_argument("--key", help="可选：HTTPS 私钥文件路径")
    args = parser.parse_args()

    if not os.path.isfile(os.path.join(ROOT, "index.html")):
        print("启动失败：没有在脚本所在目录找到 index.html")
        sys.exit(1)

    handler = partial(Handler, directory=ROOT)
    try:
        httpd = ReusableTCPServer((args.bind, args.port), handler)
    except OSError as exc:
        print(f"启动失败：端口 {args.port} 可能已被占用（{exc}）")
        sys.exit(1)

    scheme = "http"
    if args.cert and args.key:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(certfile=args.cert, keyfile=args.key)
        httpd.socket = context.wrap_socket(httpd.socket, server_side=True)
        scheme = "https"

    print("小账本已启动：")
    print(f"  本机：{scheme}://127.0.0.1:{args.port}/")
    lan_ips = get_lan_ips()
    if args.bind in ("0.0.0.0", "::", ""):
        for ip in lan_ips:
            print(f"  手机/局域网：{scheme}://{ip}:{args.port}/")
        if not lan_ips:
            print("  （没有检测到局域网 IP，请检查电脑是否连接了 Wi-Fi/网络）")
    else:
        print(f"  只在 {args.bind} 上监听；手机无法直接访问。")
    print()
    print("手机连接同一个 Wi-Fi 后，打开上面的局域网地址即可。")
    if scheme == "http":
        print("提示：普通 HTTP 下手机可以使用和“添加到主屏幕”，但真正的离线安装需要 HTTPS。")
    print("按 Ctrl+C 停止。")
    print()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
