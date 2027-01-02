import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomService } from '../server/api.js';

test('登录前的语音能力仅返回布尔值，停用立即生效，不设置身份或泄露配置', async t => {
  let available = true;
  const service = createRoomService({sofaAvailable:()=>available});
  t.after(()=>service.close());
  async function read(url) {
    const headers = {};
    const res = {statusCode:200, setHeader(key,value){headers[key]=value;},end(data){this.body=JSON.parse(data);}};
    await service.handle({method:'GET',url,headers:{}},res);
    assert.equal(headers['Cache-Control'],'no-store');
    assert.equal(headers['Set-Cookie'],undefined);
    return res;
  }
  assert.deepEqual((await read('/api/entry-options')).body,{sofaVoice:true});
  available = false;
  assert.deepEqual((await read('/api/entry-options')).body,{sofaVoice:false});
  assert.equal((await read('/api/me')).statusCode,401);
});
