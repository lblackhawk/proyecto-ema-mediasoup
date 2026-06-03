const express = require('express');
const http = require('http');
const socketIO = require('socket.io');
const mediasoup = require('mediasoup');

const app = express();
app.use(express.static('public/dist'));
app.get('/', (req, res) => {
  res.sendFile(__dirname + '/public/dist/index.html');
});

const server = http.createServer(app);
const io = socketIO(server, { cors: { origin: '*' } });

let worker;
let router;

const producers = new Map();
const consumers = new Map();
const transports = new Map();
const userNames = new Map();

(async () => {
  worker = await mediasoup.createWorker({
    rtcMinPort: 40000,
    rtcMaxPort: 49999
  });

  router = await worker.createRouter({
    mediaCodecs: [
      { kind: 'audio', mimeType: 'audio/opus', clockRate: 48000, channels: 2 },
      { kind: 'video', mimeType: 'video/VP8', clockRate: 90000 }
    ]
  });

  console.log('✅ mediasoup listo');
})();

async function createWebRtcTransport() {
  return await router.createWebRtcTransport({
    listenIps: [{ ip: '0.0.0.0', announcedIp: require('os').networkInterfaces()['Wi-Fi']?.find(i => i.family === 'IPv4')?.address || '127.0.0.1' }],
    enableUdp: true,
    enableTcp: true,
    preferUdp: true
  });
}

io.on('connection', socket => {
  console.log('✅ cliente conectado:', socket.id);

  // GUARDAR NOMBRE
  socket.on('setName', name => {
    userNames.set(socket.id, name);
  });

  // CHAT GRUPAL
  socket.on('chatMessage', ({ name, text }) => {
    socket.broadcast.emit('chatMessage', { name, text });
  });

  socket.on('getRouterRtpCapabilities', callback => {
    callback(router.rtpCapabilities);
  });

  socket.on('createProducerTransport', async callback => {
    const transport = await createWebRtcTransport();
    transports.set('producer_' + socket.id, transport);
    callback({
      id: transport.id,
      iceParameters: transport.iceParameters,
      iceCandidates: transport.iceCandidates,
      dtlsParameters: transport.dtlsParameters
    });
  });

  socket.on('connectProducerTransport', async ({ dtlsParameters }, callback) => {
    const transport = transports.get('producer_' + socket.id);
    await transport.connect({ dtlsParameters });
    callback();
  });

  socket.on('produce', async ({ kind, rtpParameters }, callback) => {
    const transport = transports.get('producer_' + socket.id);
    const producer = await transport.produce({ kind, rtpParameters });
    producers.set(socket.id + '_' + kind, producer);
    console.log('🎵 producer creado:', socket.id, kind);
    socket.broadcast.emit('newProducer', {
      producerId: producer.id,
      socketId: socket.id,
      kind,
      name: userNames.get(socket.id) || 'Usuario'
    });
    callback({ id: producer.id });
  });

  socket.on('createConsumerTransport', async callback => {
    const transport = await createWebRtcTransport();
    transports.set('consumer_' + socket.id, transport);
    callback({
      id: transport.id,
      iceParameters: transport.iceParameters,
      iceCandidates: transport.iceCandidates,
      dtlsParameters: transport.dtlsParameters
    });
  });

  socket.on('connectConsumerTransport', async ({ dtlsParameters }, callback) => {
    const transport = transports.get('consumer_' + socket.id);
    await transport.connect({ dtlsParameters });
    callback();
  });

  socket.on('consume', async ({ producerId, rtpCapabilities }, callback) => {
    if (!router.canConsume({ producerId, rtpCapabilities })) {
      return callback({ error: 'cannot consume' });
    }
    const transport = transports.get('consumer_' + socket.id);
    const consumer = await transport.consume({
      producerId,
      rtpCapabilities,
      paused: true
    });
    consumers.set(socket.id + '_' + consumer.id, consumer);
    console.log('🔊 consumer creado:', socket.id);
    callback({
      id: consumer.id,
      producerId,
      kind: consumer.kind,
      rtpParameters: consumer.rtpParameters
    });
  });

  socket.on('resume', async ({ consumerId }, callback) => {
    const consumer = consumers.get(socket.id + '_' + consumerId);
    if (consumer) await consumer.resume();
    callback();
  });

  socket.on('getProducers', callback => {
    const list = [];
    producers.forEach((producer, key) => {
      const [socketId, kind] = key.split('_');
      if (socketId !== socket.id) {
        list.push({
          producerId: producer.id,
          socketId,
          kind,
          name: userNames.get(socketId) || 'Usuario'
        });
      }
    });
    callback(list);
  });

  socket.on('disconnect', () => {
    console.log('❌ cliente desconectado:', socket.id);
    producers.forEach((producer, key) => {
      if (key.startsWith(socket.id)) { producer.close(); producers.delete(key); }
    });
    consumers.forEach((consumer, key) => {
      if (key.startsWith(socket.id)) { consumer.close(); consumers.delete(key); }
    });
    transports.forEach((transport, key) => {
      if (key.includes(socket.id)) { transport.close(); transports.delete(key); }
    });
    userNames.delete(socket.id);
    io.emit('peerDisconnected', { socketId: socket.id });
  });
});

server.listen(3000, () => {
  console.log('🚀 servidor en puerto 3000');
});