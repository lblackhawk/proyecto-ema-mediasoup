import * as mediasoupClient from 'mediasoup-client';
import { io } from 'socket.io-client';

const socket = io(window.location.origin);

let device;
let producerTransport;
let consumerTransport;
let audioProducer;
let videoProducer;
let localStream;
let myName = '';

const btnJoin = document.getElementById('btnJoin');
const btnMic = document.getElementById('btnMic');
const btnCam = document.getElementById('btnCam');
const btnLeave = document.getElementById('btnLeave');
const btnSend = document.getElementById('btnSend');
const nameInput = document.getElementById('nameInput');
const lobby = document.getElementById('lobby');
const room = document.getElementById('room');
const videos = document.getElementById('videos-area');
const controls = document.getElementById('controls');
const chatInput = document.getElementById('chatInput');
const chatMessages = document.getElementById('chat-messages');

// CHAT
function addMessage(name, text, isMe = false) {
  const msg = document.createElement('div');
  msg.className = 'chat-msg';
  msg.style.alignSelf = isMe ? 'flex-end' : 'flex-start';
  msg.style.background = isMe ? '#1e40af' : '#0f172a';
  msg.innerHTML = '<span>' + name + '</span><br>' + text;
  chatMessages.appendChild(msg);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

btnSend.onclick = () => {
  const text = chatInput.value.trim();
  if (!text) return;
  socket.emit('chatMessage', { name: myName, text });
  addMessage('Tú', text, true);
  chatInput.value = '';
};

chatInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') btnSend.onclick();
});

socket.on('chatMessage', ({ name, text }) => {
  addMessage(name, text, false);
});

// JOIN
btnJoin.onclick = async () => {
  myName = nameInput.value.trim() || 'Usuario';
  socket.emit('setName', myName);
  lobby.style.display = 'none';
  room.style.display = 'flex';
  controls.style.display = 'flex';
  await start();
};

async function start() {
  localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
  addVideoBox('local', localStream, myName + ' (tú)', true);

  const rtpCapabilities = await new Promise(resolve => {
    socket.emit('getRouterRtpCapabilities', resolve);
  });

  device = new mediasoupClient.Device();
  await device.load({ routerRtpCapabilities: rtpCapabilities });

  await createProducerTransport();
  await createConsumerTransport();

  const existingProducers = await new Promise(resolve => {
    socket.emit('getProducers', resolve);
  });

  for (const p of existingProducers) {
    await consumeProducer(p.producerId, p.socketId, p.name);
  }
}

async function createProducerTransport() {
  const data = await new Promise(resolve => {
    socket.emit('createProducerTransport', resolve);
  });

  producerTransport = device.createSendTransport(data);

  producerTransport.on('connect', async ({ dtlsParameters }, callback) => {
    await new Promise(resolve => {
      socket.emit('connectProducerTransport', { dtlsParameters }, resolve);
    });
    callback();
  });

  producerTransport.on('produce', async ({ kind, rtpParameters }, callback) => {
    const { id } = await new Promise(resolve => {
      socket.emit('produce', { kind, rtpParameters }, resolve);
    });
    callback({ id });
  });

  const audioTrack = localStream.getAudioTracks()[0];
  const videoTrack = localStream.getVideoTracks()[0];

  audioProducer = await producerTransport.produce({ track: audioTrack });
  videoProducer = await producerTransport.produce({ track: videoTrack });
}

async function createConsumerTransport() {
  const data = await new Promise(resolve => {
    socket.emit('createConsumerTransport', resolve);
  });

  consumerTransport = device.createRecvTransport(data);

  consumerTransport.on('connect', async ({ dtlsParameters }, callback) => {
    await new Promise(resolve => {
      socket.emit('connectConsumerTransport', { dtlsParameters }, resolve);
    });
    callback();
  });
}

async function consumeProducer(producerId, socketId, userName = 'Usuario') {
  const data = await new Promise(resolve => {
    socket.emit('consume', { producerId, rtpCapabilities: device.rtpCapabilities }, resolve);
  });

  if (data.error) return;

  const consumer = await consumerTransport.consume({
    id: data.id,
    producerId: data.producerId,
    kind: data.kind,
    rtpParameters: data.rtpParameters
  });

  await new Promise(resolve => {
    socket.emit('resume', { consumerId: consumer.id }, resolve);
  });

  // Reutiliza la caja si ya existe para ese usuario
  let box = document.getElementById('peer_' + socketId);
  if (!box) {
    box = document.createElement('div');
    box.className = 'video-box';
    box.id = 'peer_' + socketId;
    box.innerHTML = '<video autoplay playsinline></video><p>' + userName + '</p>';
    videos.appendChild(box);
  }

  const video = box.querySelector('video');
  let stream = video.srcObject instanceof MediaStream ? video.srcObject : new MediaStream();
  stream.addTrack(consumer.track);
  video.srcObject = stream;
}

function addVideoBox(id, stream, label, muted = false) {
  const box = document.createElement('div');
  box.className = 'video-box';
  box.id = id;
  box.innerHTML = '<video autoplay playsinline></video><p>' + label + '</p>';
  const video = box.querySelector('video');
  video.srcObject = stream;
  video.muted = muted;
  videos.appendChild(box);
}

socket.on('newProducer', async ({ producerId, socketId, name }) => {
  if (device && consumerTransport) {
    await consumeProducer(producerId, socketId, name);
  }
});

socket.on('peerDisconnected', ({ socketId }) => {
  const box = document.getElementById('peer_' + socketId);
  if (box) box.remove();
});

btnMic.onclick = () => {
  if (audioProducer) {
    if (audioProducer.paused) {
      audioProducer.resume();
      btnMic.textContent = '🎙️ Silenciar';
    } else {
      audioProducer.pause();
      btnMic.textContent = '🎙️ Activar mic';
    }
  }
};

btnCam.onclick = () => {
  if (videoProducer) {
    if (videoProducer.paused) {
      videoProducer.resume();
      btnCam.textContent = '📷 Apagar cámara';
    } else {
      videoProducer.pause();
      btnCam.textContent = '📷 Encender cámara';
    }
  }
};

btnLeave.onclick = () => {
  socket.disconnect();
  location.reload();
};