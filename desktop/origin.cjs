'use strict';
const {isIPv4,isIPv6}=require('node:net');

function isPrivateHost(host) {
  if (host === 'localhost' || host === '[::1]') return true;
  const octets = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)
    ? host.split('.').map(Number) : [];
  if (octets.length !== 4 || octets.some(n => n > 255)) return false;
  const [a,b] = octets;
  return a === 10 || a === 127 || (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31);
}

// A bare IP is shorthand for HTTPS, never an instruction to retry over HTTP.
function withIPScheme(raw) {
  const match=raw.match(/^(\[[0-9a-f:.]+\]|[0-9]+(?:\.[0-9]+){3})(?::([1-9][0-9]{0,4}))?$/i);
  if(match){
    const [,host,port]=match;
    if((isIPv4(host)||(host.startsWith('[')&&isIPv6(host.slice(1,-1))))&&(!port||Number(port)<=65535)){
      return 'https://'+raw;
    }
  }else if(!raw.includes('%')&&isIPv6(raw))return 'https://['+raw+']';
  return raw;
}

function serverOrigin(input) {
  if (typeof input !== 'string' || input.length > 2200)
    throw Error('Enter a server address.');
  const raw = withIPScheme(input.trim());
  // Do not repair malformed separators, escaped hosts or hidden characters.
  if (!/^https?:\/\/[^\s\\/?#@%]+\/?$/i.test(raw) || /[\x00-\x1f\x7f]/.test(raw))
    throw Error('Enter an IP address or paste the server URL, with no room code, path, or password.');
  let u;
  try { u = new URL(raw); } catch { throw Error('This address is not valid.'); }
  if (u.username || u.password || u.search || u.hash || u.pathname !== '/' ||
      !['http:', 'https:'].includes(u.protocol))
    throw Error('Use the server address only.');
  if (u.protocol === 'http:' && !isPrivateHost(u.hostname))
    throw Error('Use HTTPS for an Internet server. HTTP is for a trusted local network only.');
  return u.origin;
}

function allowedNavigation(rawURL, origin) {
  try {
    const u = new URL(rawURL);
    return u.origin === origin && !u.username && !u.password &&
      ['https:','http:'].includes(u.protocol);
  } catch { return false; }
}

module.exports = {allowedNavigation, serverOrigin};
