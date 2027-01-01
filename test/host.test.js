const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const hostSource = fs.readFileSync(path.join(__dirname, '..', 'tools', 'host.js'), 'utf8');

function loadHost(createSocket) {
  const timers = new Map();
  let timerId = 0;
  const noop = () => {};
  const sandbox = {
    require(name) {
      if (name === 'dgram') {
        return { createSocket };
      }
      if (name === 'fs') {
        return {
          readFileSync: () => Buffer.alloc(0),
          appendFileSync: noop,
          statSync: noop,
          existsSync: noop,
          createReadStream: noop,
        };
      }
      if (name === 'https') {
        return { createServer: () => ({ on: noop, listen: noop }) };
      }
      if (name === 'path') {
        return path;
      }
      if (name === 'util') {
        return {
          parseArgs: () => ({
            values: {
              ip: '127.0.0.1',
              root: '.',
              port: '443',
              'dns-port': '53',
              upstream: '192.0.2.1',
            },
          }),
        };
      }
      throw new Error(`unexpected require: ${name}`);
    },
    console: { log: noop, error: noop },
    process: { exit: noop },
    Buffer,
    URL,
    setTimeout(fn) {
      const id = ++timerId;
      timers.set(id, fn);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(hostSource, sandbox, { filename: 'tools/host.js' });
  return { sandbox, timers };
}

function dnsQuery(name, qtype, id = 0x1234) {
  const labels = name.split('.').map((label) => Buffer.concat([
    Buffer.from([label.length]),
    Buffer.from(label, 'ascii'),
  ]));
  const header = Buffer.alloc(12);
  header.writeUInt16BE(id, 0);
  header.writeUInt16BE(0x0100, 2);
  header.writeUInt16BE(1, 4);
  const question = Buffer.alloc(4);
  question.writeUInt16BE(qtype, 0);
  question.writeUInt16BE(1, 2);
  return Buffer.concat([header, ...labels, Buffer.from([0]), question]);
}

function makeDgramSocket() {
  const handlers = {};
  const socket = {
    closed: 0,
    handlers,
    on() {},
    bind() {},
    once(event, fn) {
      handlers[event] = fn;
    },
    send(message, port, address, callback) {
      socket.sendCallback = callback;
    },
    close() {
      if (socket.closed > 0) {
        const error = new Error('Socket is not running');
        error.code = 'ERR_SOCKET_DGRAM_NOT_RUNNING';
        throw error;
      }
      socket.closed += 1;
    },
  };
  return socket;
}

const udpServerSocket = { on() {}, bind() {} };

test('answers A queries for manuals.playstation hosts', async () => {
  const { sandbox } = loadHost(() => udpServerSocket);
  const query = dnsQuery('manuals.playstation.com', 1);
  const response = await sandbox.handleDnsQuery(query);
  assert.equal(response.readUInt16BE(0), 0x1234);
  assert.equal(response.readUInt16BE(2), 0x8580);
  assert.equal(response.readUInt16BE(6), 1);
  const answer = response.subarray(response.length - 16);
  assert.equal(answer.readUInt16BE(2), 1);
  assert.deepEqual([...answer.subarray(12)], [127, 0, 0, 1]);
});

for (const [label, qtype] of [['AAAA', 28], ['HTTPS', 65]]) {
  test(`returns NODATA for ${label} queries on manuals.playstation hosts`, async () => {
    const { sandbox } = loadHost(() => udpServerSocket);
    const query = dnsQuery('manuals.playstation.com', qtype);
    const response = await sandbox.handleDnsQuery(query);
    assert.equal(response.readUInt16BE(0), 0x1234);
    assert.equal(response.readUInt16BE(2), 0x8580);
    assert.equal(response.readUInt16BE(4), 1);
    assert.equal(response.readUInt16BE(6), 0);
    assert.equal(response.readUInt16BE(8), 0);
    assert.equal(response.readUInt16BE(10), 0);
    assert.ok(response.subarray(12).equals(query.subarray(12)));
  });
}

test('forward settles once when send callback and error both fire', async () => {
  const sockets = [];
  const { sandbox } = loadHost(() => {
    const socket = makeDgramSocket();
    sockets.push(socket);
    return socket;
  });
  const promise = sandbox.forward(dnsQuery('example.com', 1));
  const socket = sockets[1];
  socket.sendCallback(new Error('send failed'));
  assert.doesNotThrow(() => socket.handlers.error(new Error('socket error')));
  assert.equal(await promise, null);
  assert.equal(socket.closed, 1);
});

test('forward ignores a late send callback after the timeout', async () => {
  const sockets = [];
  const { sandbox, timers } = loadHost(() => {
    const socket = makeDgramSocket();
    sockets.push(socket);
    return socket;
  });
  const promise = sandbox.forward(dnsQuery('example.com', 1));
  const socket = sockets[1];
  timers.get(1)();
  assert.doesNotThrow(() => socket.sendCallback(new Error('late send error')));
  assert.equal(await promise, null);
  assert.equal(socket.closed, 1);
});
