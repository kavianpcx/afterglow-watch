'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {allowedNavigation, serverOrigin}=require('./origin.cjs');

test('accepts a pasted HTTPS origin and trusted local HTTP',()=>{
  for (const [input, expected] of [
    ['https://watch.example.org/','https://watch.example.org'], [' http://localhost:8080 ','http://localhost:8080'],
    ['http://192.168.3.8:8080','http://192.168.3.8:8080'], ['http://172.26.3.9','http://172.26.3.9'],
    ['http://[::1]:8080','http://[::1]:8080'], ['https://[2001:db8::1]:9001','https://[2001:db8::1]:9001']
  ]) assert.equal(serverOrigin(input),expected);
});
test('normalizes bare IPv4 and IPv6 addresses to HTTPS without guessing a different port',()=>{
  for (const [input, expected] of [
    [' 203.0.113.24 ','https://203.0.113.24'],
    ['https://203.0.113.24/','https://203.0.113.24'],
    ['203.0.113.24:8443','https://203.0.113.24:8443'],
    ['127.0.0.1:18080','https://127.0.0.1:18080'],
    ['2001:db8::1','https://[2001:db8::1]'],
    ['[2001:db8::1]:8443','https://[2001:db8::1]:8443'],
    ['http://127.0.0.1:18080','http://127.0.0.1:18080']
  ]) assert.equal(serverOrigin(input),expected);
  for(const input of ['http://203.0.113.24','203.0.113.24:0','203.0.113.24:65536','203.0.113.24:',
    '203.0.113.24/room','203.0.113.24@evil.invalid','203.0.113.24?room=abc',
    '0177.0.0.1','127.1','203.0.113.999','[fe80::1%25eth0]:443'])
    assert.throws(()=>serverOrigin(input),input);
});
test('rejects credentials, redirects disguised as URLs, wrong schemes and public HTTP',()=>{
  for(const input of ['https://u:p@watch.example.org','https://watch.example.org/r','https://watch.example.org/?room=abc',
    'https://watch.example.org#abc','https:\\evil.example','https://watch%2eexample.org','https://foo. ex',
    'file:///etc/passwd','javascript:alert(1)','http://watch.example.org','http://172.32.0.1','http://localhost.example.org',
    '/localhost','https:///example.org',null,{},'https://a\tb.example']) assert.throws(()=>serverOrigin(input),String(input));
});
test('remote navigation permits only the authorized origin',()=>{
  assert.equal(allowedNavigation('https://watch.example.net/room','https://watch.example.net'),true);
  for(const input of ['https://watch.example.net:9999','http://watch.example.net','https://watch.example.net.evil.org',
    'file:///tmp/x','blob:https://watch.example.net/a','https://p@watch.example.net','https://another.example.net','data:text/html,test'])
    assert.equal(allowedNavigation(input,'https://watch.example.net'),false);
});
