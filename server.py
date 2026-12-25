import http.server,functools,os
H=http.server.SimpleHTTPRequestHandler
H.extensions_map.update({'.js':'text/javascript','.wasm':'application/wasm','.glb':'model/gltf-binary','.css':'text/css','.json':'application/json'})
class S(H):
    def end_headers(s):s.send_header('Cache-Control','no-cache');super().end_headers()
    def log_message(s,*a):pass
http.server.ThreadingHTTPServer.request_queue_size=128
print('Trang web dang chay: http://localhost:8090  (dong cua so nay de tat)')
http.server.ThreadingHTTPServer(('127.0.0.1',8090),functools.partial(S,directory=os.path.dirname(os.path.abspath(__file__)))).serve_forever()
