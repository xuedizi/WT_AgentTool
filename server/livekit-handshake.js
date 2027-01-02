import { WebSocket } from 'ws';

// A generic SDK connection failure does not prove denial. Check the SFU's
// upgrade response with the same endpoint, including a fresh positive control.
export function handshake(url, value) {
  return new Promise((resolve,reject) => {
    const ws = new WebSocket(url+'/rtc?protocol=15', {
      headers:{Authorization:'Bearer '+value}, handshakeTimeout:5000
    });
    ws.once('unexpected-response', (_,res) => {
      res.destroy();
      resolve(res.statusCode);
    });
    ws.once('open', () => { ws.close(); resolve(101); });
    ws.on('error', () => reject(Error('SFU handshake failed')));
  });
}
