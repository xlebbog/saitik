const $ = (s) => document.querySelector(s);
const room = new URLSearchParams(location.search).get('room') || 'A7K2';
const channel = 'reelroom-' + room;
let bus = null;
try { bus = new BroadcastChannel(channel); } catch {}
let socket = null;
const seenMessages = new Set();
let timer = 0;
let timerId = null;
let stream = null;
let localVideoUrl = null;
const peerConnections = new Map();
const knownPeers = new Set();
const userId = sessionStorage.getItem('reelroom-user-id') || (() => { const id = (crypto.randomUUID?.() || `u-${Date.now()}-${Math.random().toString(16).slice(2)}`); sessionStorage.setItem('reelroom-user-id', id); return id; })();
const hostKey = `reelroom-host-${room}`;
let userName = sessionStorage.getItem('reelroom-user-name') || (() => { const isHost = !localStorage.getItem(hostKey); if (isHost) localStorage.setItem(hostKey, 'claimed'); const name = isHost ? 'маша' : `гость ${userId.slice(-3)}`; sessionStorage.setItem('reelroom-user-name', name); return name; })();
const popCounts = { [userId]: { name: userName, counts: {} } };
const popKinds = ['пчёлка','цветочек','яблочко','сердечко','искра','бабочка','грибочек'];
const comments = [];

function showToast(message) { const el = $('#toast'); el.textContent = message; el.classList.add('show'); clearTimeout(showToast.t); showToast.t = setTimeout(() => el.classList.remove('show'), 2600); }
function broadcast(payload) { const message = { ...payload, id: payload.id || `${userId}-${Date.now()}-${Math.random().toString(16).slice(2)}`, senderId: userId }; seenMessages.add(message.id); try { bus?.postMessage(message); } catch {} try { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); } catch {} }
function escapeHTML(value) { return String(value).replace(/[&<>'\"]/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','\"':'&quot;'}[char])); }
function renderChat() { const target=$('#chatMessages'); if (!target) return; target.innerHTML = comments.length ? comments.slice(-30).map(comment => `<div class="chat-message"><span class="chat-avatar">${escapeHTML(comment.name.slice(0,1).toUpperCase())}</span><div><b>${escapeHTML(comment.name)}</b><p>${escapeHTML(comment.text)}</p></div></div>`).join('') : '<div class="chat-empty">Напишите что-нибудь — это увидят все ✦</div>'; target.scrollTop=target.scrollHeight; }
function handleRealtime(data) { if (!data || data.senderId === userId || (data.id && seenMessages.has(data.id))) return; if (data.id) seenMessages.add(data.id); if (data.type === 'reaction') burst(data.emoji); if (data.type === 'reel') openReel(data.data, false); if (data.type === 'clear') { closeScreenPeers(); clearStage(false); } if (data.type === 'name') $('#roomTitle').textContent=data.name; if (data.type === 'hello') { knownPeers.add(data.senderId); broadcast({ type:'state', popCounts, comments }); if (stream) createPeer(data.senderId, true); } if (data.type === 'member-joined') { knownPeers.add(data.userId); if (stream) createPeer(data.userId, true); } if (data.type === 'member-left') { knownPeers.delete(data.userId); peerConnections.get(data.userId)?.close(); peerConnections.delete(data.userId); } if (data.type === 'signal') handleSignal(data); if (data.type === 'state') { Object.entries(data.popCounts || {}).forEach(([id, person]) => { if (id !== userId) popCounts[id] = person; }); (data.comments || []).forEach(comment => { if (!comments.some(existing => existing.id === comment.id)) comments.push(comment); }); } if (data.type === 'pop' && data.userId !== userId) popCounts[data.userId] = { name: data.name || 'гость', counts: data.counts || {} }; if (data.type === 'comment' && data.comment && !comments.some(existing => existing.id === data.comment.id)) comments.push(data.comment); renderPopStats(); renderChat(); }
function sendSignal(targetId, signal) { broadcast({ type:'signal', targetId, signal }); }
function createPeer(peerId, initiator) { if (peerConnections.has(peerId)) return peerConnections.get(peerId); const pc = new RTCPeerConnection({ iceServers:[{ urls:'stun:stun.l.google.com:19302' },{ urls:'stun:stun1.l.google.com:19302' }] }); pc.pendingCandidates=[]; peerConnections.set(peerId, pc); if (stream) stream.getTracks().forEach(track => pc.addTrack(track, stream)); pc.onicecandidate = event => { if (event.candidate) sendSignal(peerId, { candidate:event.candidate }); }; pc.ontrack = event => { const video=$('#screenVideo'); const remoteStream = video.srcObject instanceof MediaStream ? video.srcObject : new MediaStream(); if (![...remoteStream.getTracks()].some(track => track.id === event.track.id)) remoteStream.addTrack(event.track); video.srcObject=remoteStream; video.muted=true; video.autoplay=true; video.playsInline=true; video.controls=true; video.hidden=false; $('#emptyStage').hidden=true; $('#reelEmbed').hidden=true; $('#stageSource').textContent='SCREEN SHARE · REMOTE'; $('#nowPlaying').textContent='Экран участника · WebRTC'; $('#clearStage').hidden=false; video.onloadedmetadata=() => video.play().catch(() => showToast('Кадр получен — нажмите Play на видео')); video.play().catch(() => {}); showToast('Кадр экрана получен ✦'); }; pc.onconnectionstatechange = () => { if (pc.connectionState === 'connected') showToast('Соединение с участником установлено'); if (['failed','closed'].includes(pc.connectionState)) { pc.close(); peerConnections.delete(peerId); showToast('Видеосоединение оборвалось'); } }; if (initiator) pc.createOffer().then(offer => pc.setLocalDescription(offer).then(() => sendSignal(peerId, { description:pc.localDescription }))).catch(() => showToast('Не удалось создать видеосоединение')); return pc; }
async function handleSignal(data) { if (data.targetId !== userId || !data.signal) return; const pc = createPeer(data.senderId, false); if (data.signal.description) { await pc.setRemoteDescription(data.signal.description); for (const candidate of pc.pendingCandidates.splice(0)) { try { await pc.addIceCandidate(candidate); } catch {} } if (data.signal.description.type === 'offer') { const answer=await pc.createAnswer(); await pc.setLocalDescription(answer); sendSignal(data.senderId, { description:pc.localDescription }); } } if (data.signal.candidate) { if (pc.remoteDescription) { try { await pc.addIceCandidate(data.signal.candidate); } catch {} } else pc.pendingCandidates.push(data.signal.candidate); } }
function offerScreenToPeers() { knownPeers.forEach(peerId => { if (peerId !== userId) createPeer(peerId, true); }); }
function closeScreenPeers() { peerConnections.forEach(pc => pc.close()); peerConnections.clear(); }
function connectRealtime() { if (!window.WebSocket || location.protocol === 'file:') return; const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'; const host = location.hostname || 'localhost'; const localStatic = ['localhost','127.0.0.1'].includes(host) && location.port !== '8787'; const wsHost = localStatic ? `${host}:8787` : location.host; const url = `${protocol}//${wsHost}/ws?room=${encodeURIComponent(room)}&userId=${encodeURIComponent(userId)}`; try { socket = new WebSocket(url); socket.onopen = () => { $('#modeLabel').textContent = 'живая комната'; broadcast({ type:'hello', userId, name:userName }); }; socket.onmessage = event => { try { const data=JSON.parse(event.data); if (data.type === 'connected') { (data.members || []).forEach(id => knownPeers.add(id)); } else { handleRealtime(data); } } catch {} }; socket.onclose = () => { if ($('#modeLabel').textContent === 'живая комната') $('#modeLabel').textContent = 'локальная комната'; }; } catch {} }
function renderPopStats() { const target = $('#popStats'); if (!target) return; const members = Object.keys(popCounts).length; $('#memberCount').textContent = members; $('#peopleCount').textContent = `${members} / 8`; target.innerHTML = Object.values(popCounts).map(person => { const c = person.counts || {}; const total = popKinds.reduce((sum, kind) => sum + (c[kind] || 0), 0); const items = [['🐝','пч',c['пчёлка']],['🌸','цв',c['цветочек']],['🍎','яб',c['яблочко']],['💗','сер',c['сердечко']],['✨','иск',c['искра']],['🦋','баб',c['бабочка']],['🍄','гр',c['грибочек']]].filter(item => item[2]); return `<div class="pop-stat-row"><span class="pop-stat-name">${person.name === userName && person === popCounts[userId] ? 'вы' : person.name} <i>${total}</i></span><span class="pop-stat-items">${items.length ? items.map(item => `${item[0]} ${item[2]}`).join(' · ') : 'пока никто не лопнул'}</span></div>`; }).join(''); }
function recordPop(kind) { const record = popCounts[userId]; record.counts[kind] = (record.counts[kind] || 0) + 1; renderPopStats(); broadcast({ type:'pop', userId, name:userName, kind, counts: record.counts }); }
function setRoomUrl() { const url = `${location.origin}${location.pathname}?room=${room}`; navigator.clipboard?.writeText(url).then(() => showToast('Ссылка на комнату скопирована ✦')).catch(() => showToast(`Код комнаты: ${room}`)); }
function parseReel(value) { try { const u = new URL(value); if (!/instagram\.com$/i.test(u.hostname.replace(/^www\./,''))) return null; const match = u.pathname.match(/\/(reel|p|tv)\/([\w-]+)/i); return match ? { id: match[2], type: match[1].toLowerCase(), url: u.href } : null; } catch { return null; } }
function openReel(data, announce = true) { const embed = $('#reelEmbed'); embed.innerHTML = `<iframe title="Instagram Reel" src="https://www.instagram.com/${data.type}/${data.id}/embed" allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share" allowfullscreen></iframe>`; embed.hidden = false; $('#emptyStage').hidden = true; $('#screenVideo').hidden = true; $('#stageSource').textContent = 'INSTAGRAM EMBED'; $('#nowPlaying').textContent = `Instagram ${data.type === 'reel' ? 'Reel' : 'публикация'} · ${data.id}`; $('#clearStage').hidden = false; if (announce) broadcast({ type:'reel', data }); showToast('Reel добавлен в комнату ✦'); }
function clearStage(announce = true) { $('#reelEmbed').hidden = true; $('#reelEmbed').innerHTML=''; const video=$('#screenVideo'); video.hidden = true; video.pause(); video.removeAttribute('src'); video.srcObject=null; video.controls=false; if (localVideoUrl) { URL.revokeObjectURL(localVideoUrl); localVideoUrl=null; } $('#emptyStage').hidden = false; $('#stageSource').textContent = 'DEMO MODE'; $('#nowPlaying').textContent = 'Пока пусто — добавьте что-нибудь для просмотра'; $('#clearStage').hidden = true; if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; } closeScreenPeers(); if (announce) broadcast({ type:'clear' }); }
function openLocalVideo(file) { clearStage(false); localVideoUrl=URL.createObjectURL(file); const video=$('#screenVideo'); video.src=localVideoUrl; video.controls=true; video.hidden=false; $('#emptyStage').hidden=true; $('#stageSource').textContent='LOCAL VIDEO'; $('#nowPlaying').textContent=`${file.name} · только на этом устройстве`; $('#clearStage').hidden=false; video.play().catch(()=>{}); showToast('Видео открыто прямо на сайте ✦'); }
function burst(emoji, x = innerWidth/2, y = innerHeight/2) { const el = document.createElement('span'); el.className='burst'; el.textContent=emoji; el.style.left=`${x}px`; el.style.top=`${y}px`; el.style.setProperty('--x',`${Math.random()*160-80}px`); el.style.setProperty('--r',`${Math.random()*50-25}deg`); $('#burstLayer').append(el); setTimeout(()=>el.remove(),1200); }
function sendReaction(emoji, x, y) { burst(emoji,x,y); broadcast({ type:'reaction', emoji }); }
$('#roomCodeTop').textContent = room;
$('#copyTopRoom').addEventListener('click', setRoomUrl);
$('#shareRoom').addEventListener('click', setRoomUrl);
$('#inviteButton').addEventListener('click', setRoomUrl);
$('#addReel').addEventListener('click', () => { $('#urlError').hidden=true; $('#reelUrl').value=''; $('#reelDialog').showModal(); setTimeout(()=>$('#reelUrl').focus(),50); });
$('#uploadVideo').addEventListener('click', () => $('#videoFile').click());
$('#videoFile').addEventListener('change', e => { const file=e.target.files?.[0]; if (file) openLocalVideo(file); e.target.value=''; });
$('#loadReel').addEventListener('click', e => { const data=parseReel($('#reelUrl').value.trim()); if (!data) { e.preventDefault(); $('#urlError').hidden=false; return; } openReel(data); });
$('#clearStage').addEventListener('click', () => clearStage());
$('#shareScreen').addEventListener('click', async () => { if (!navigator.mediaDevices?.getDisplayMedia) { showToast('Демонстрация экрана не поддерживается этим браузером'); return; } try { stream = await navigator.mediaDevices.getDisplayMedia({ video:{ cursor:'always' }, audio:true }); const video=$('#screenVideo'); video.srcObject=stream; video.hidden=false; $('#emptyStage').hidden=true; $('#reelEmbed').hidden=true; $('#stageSource').textContent='SCREEN SHARE · LIVE'; $('#nowPlaying').textContent='Ваш экран · участники подключаются через WebRTC'; $('#clearStage').hidden=false; offerScreenToPeers(); showToast('Экран подключён к живой комнате ✦'); stream.getVideoTracks()[0].addEventListener('ended', () => clearStage(false)); } catch (err) { if (err.name !== 'AbortError') showToast('Разрешение на экран не получено'); } });
$('#renameRoom').addEventListener('click', () => { $('#roomName').value=$('#roomTitle').textContent; $('#nameDialog').showModal(); setTimeout(()=>$('#roomName').focus(),50); });
$('#saveName').addEventListener('click', e => { const name=$('#roomName').value.trim(); if (!name) { e.preventDefault(); return; } $('#roomTitle').textContent=name; broadcast({type:'name',name}); showToast('Название комнаты обновлено'); });
$('#joinRoomCode').textContent = room;
$('#joinName').value = sessionStorage.getItem('reelroom-user-name') || '';
$('#joinDialog form').addEventListener('submit', e => { const name=$('#joinName').value.trim(); if (!name) { e.preventDefault(); return; } userName=name; sessionStorage.setItem('reelroom-user-name', name); popCounts[userId].name=name; $('#myNameLabel').textContent=name; $('#myAvatar').textContent=name.slice(0,1).toUpperCase(); renderPopStats(); broadcast({ type:'hello', userId, name }); });
$('#chatForm').addEventListener('submit', e => { e.preventDefault(); const input=$('#commentInput'); const text=input.value.trim(); if (!text) return; const comment={ id:`comment-${userId}-${Date.now()}-${Math.random().toString(16).slice(2)}`, userId, name:userName, text, time:Date.now() }; comments.push(comment); renderChat(); broadcast({ type:'comment', comment }); input.value=''; input.focus(); });
$('#detailsButton').addEventListener('click', () => showToast('Живая комната работает через WebSocket + WebRTC; без сервера включается локальный режим.'));
document.querySelectorAll('#reactionGrid button').forEach(button => button.addEventListener('click', e => sendReaction(button.dataset.reaction, e.clientX, e.clientY)));
document.querySelectorAll('.pixel-sprite').forEach(sprite => sprite.addEventListener('click', e => {
  e.stopPropagation();
  if (sprite.classList.contains('popped')) return;
  const rect = sprite.getBoundingClientRect();
  const colors = ['#e8a7c7','#b89ce4','#f4c96b','#8fbb8e','#ed9fbf'];
  for (let i = 0; i < 9; i++) {
    const dot = document.createElement('span');
    dot.className = 'pixel-pop-dot';
    dot.style.left = `${rect.left + rect.width / 2}px`;
    dot.style.top = `${rect.top + rect.height / 2}px`;
    dot.style.background = colors[i % colors.length];
    dot.style.setProperty('--dx', `${Math.round(Math.cos(i * .7) * (22 + Math.random() * 28))}px`);
    dot.style.setProperty('--dy', `${Math.round(Math.sin(i * .7) * (22 + Math.random() * 28))}px`);
    document.body.append(dot);
    setTimeout(() => dot.remove(), 650);
  }
  sprite.classList.add('popped');
  showToast(`${sprite.dataset.kind} лопнуло ✦`);
  recordPop(sprite.dataset.kind);
  setTimeout(() => { sprite.classList.remove('popped'); sprite.style.animationDelay = `${-Math.random() * 20}s`; }, 780);
}));
document.querySelectorAll('.pixel-sprite').forEach(sprite => sprite.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sprite.click(); } }));
if (bus) { bus.onmessage = ({ data }) => handleRealtime(data); setTimeout(() => broadcast({ type:'hello', userId, name:userName }), 120); }
renderPopStats();
renderChat();
connectRealtime();
setInterval(() => { timer++; const m=String(Math.floor(timer/60)).padStart(2,'0'); const s=String(timer%60).padStart(2,'0'); $('#stageTimer').textContent=`${m}:${s}`; }, 1000);
window.addEventListener('load', () => { if (!bus) { $('#modeLabel').textContent='локальный режим'; } });
$('#joinDialog').showModal();
