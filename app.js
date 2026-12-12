(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const views = { home: $('#home'), lobby: $('#lobby'), game: $('#game') };
  const nicknameInput = $('#nickname');
  const codeInput = $('#room-code');
  const countInput = $('#bid-count');
  const faceInput = $('#bid-face');
  const sessionKey = 'lh-kostky-session';
  const nicknameKey = 'lh-kostky-nickname';
  const leaveButtons = [...document.querySelectorAll('[data-action="leave"]')];
  const bidSteppers = [...document.querySelectorAll('.bid-stepper')].map((stepper) => ({
    input: stepper.querySelector('input'),
    decrease: stepper.querySelector('[data-bid-step="-1"]'),
    increase: stepper.querySelector('[data-bid-step="1"]'),
  }));
  let token = '';
  let room;
  let view = 'home';
  let busy = false;
  let pollInFlight = false;

  function showView(name) {
    if (view === name) return;
    view = name;
    Object.entries(views).forEach(([key, element]) => { element.hidden = key !== name; });
    views[name].querySelector('h1').focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }

  function showError(name, message = '') {
    const element = $(`#${name}-error`);
    element.textContent = message;
    element.hidden = !message;
  }

  function setSession(nextToken) {
    token = nextToken;
    try {
      if (token) sessionStorage.setItem(sessionKey, token);
      else sessionStorage.removeItem(sessionKey);
    } catch { /* The current page can still play without storage. */ }
  }

  function resetRoom(message = '') {
    setSession('');
    room = null;
    showView('home');
    showError('home', message);
    updateButtons();
  }

  async function request(path, body, sessionToken = token) {
    const headers = {};
    if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`/api/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    const data = await response.json();
    if (!response.ok) {
      const error = new Error(data.error);
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function playerName(id) {
    return room.players.find((player) => player.id === id)?.nickname ?? 'Hráč';
  }

  function renderLobby() {
    const newCode = $('#display-code').textContent !== room.code;
    $('#display-code').textContent = room.code;
    if (newCode) $('#copy-code').textContent = 'Kopírovat kód';
    const list = $('#player-list');
    list.replaceChildren();
    for (const { id, nickname } of room.players) {
      const item = document.createElement('li');
      item.className = 'player';
      const label = document.createElement('span');
      label.className = 'player-name';
      label.textContent = id === room.you ? `${nickname} (ty)` : nickname;
      item.append(label);
      if (id === room.hostId) {
        const badge = document.createElement('span');
        badge.className = 'player-badge';
        badge.textContent = 'Hostitel';
        item.append(badge);
      }
      list.append(item);
    }

    const isHost = room.hostId === room.you;
    $('#player-count').textContent = `${room.players.length} / 6`;
    $('#start-game').hidden = !isHost;
    $('#lobby-hint').textContent = isHost
      ? 'Pošli kód ostatním. Hrát můžete ve 2 až 6 hráčích.'
      : 'Počkej, až hostitel spustí hru.';
  }

  function renderDice(container, values) {
    container.replaceChildren();
    for (const value of values) {
      const die = document.createElement('span');
      die.className = 'die';
      die.setAttribute('role', 'img');
      die.setAttribute('aria-label', `Kostka ${value}`);
      die.textContent = String(value);
      container.append(die);
    }
    if (!values.length) container.textContent = 'Žádné kostky';
  }

  function diceCountLabel(count) {
    if (count === 1) return 'kostka';
    if (count >= 2 && count <= 4) return 'kostky';
    return 'kostek';
  }

  function renderGame() {
    const game = room.game;
    const { bid, result } = game;
    const myTurn = game.phase === 'turn' && game.turnPlayerId === room.you;
    const isFinished = game.phase === 'finished';
    $('#game-round').textContent = room.training
      ? `Kolo ${game.round} · trénink proti počítači`
      : `Kolo ${game.round} · místnost ${room.code}`;
    const status = $('#game-status');
    if (isFinished) {
      status.textContent = game.winnerId === room.you ? 'Vyhráváš!' : `Vítězí ${playerName(game.winnerId)}.`;
    } else if (result) {
      status.textContent = `${playerName(result.challengerId)} zpochybnil/a sázku. Shodných kostek: ${result.matchedCount}. ${playerName(result.loserId)} ztrácí kostku.`;
    } else {
      status.textContent = myTurn ? 'Jsi na tahu.' : `Na tahu je ${playerName(game.turnPlayerId)}.`;
    }

    const displayedBid = bid ?? result?.bid;
    $('#current-bid').hidden = !displayedBid;
    $('#no-bid').hidden = Boolean(displayedBid);
    if (displayedBid) {
      $('#bid-amount').textContent = String(displayedBid.count);
      $('#bid-value').textContent = String(displayedBid.face);
      $('#bid-player').textContent = playerName(displayedBid.playerId);
    }

    const list = $('#game-players');
    list.replaceChildren();
    for (const { id, diceCount, left } of game.players) {
      const item = document.createElement('li');
      item.className = 'player';
      const name = document.createElement('span');
      name.className = 'player-name';
      name.textContent = id === room.you ? `${playerName(id)} (ty)` : playerName(id);
      const stock = document.createElement('span');
      stock.className = 'player-stock';
      const count = document.createElement('strong');
      count.textContent = String(diceCount);
      const label = document.createElement('span');
      label.textContent = left ? 'Opustil/a hru' : diceCount ? diceCountLabel(diceCount) : 'Vyřazen/a';
      stock.append(count, label);
      item.append(name, stock);
      list.append(item);
    }
    renderDice($('#own-dice'), game.ownDice);

    $('#reveal').hidden = !result;
    const revealList = $('#revealed-dice');
    revealList.replaceChildren();
    if (result) {
      for (const { id, dice } of result.revealedDice) {
        const item = document.createElement('li');
        item.className = 'player';
        const name = document.createElement('span');
        name.className = 'player-name';
        name.textContent = playerName(id);
        const values = document.createElement('div');
        values.className = 'dice-list revealed-values';
        renderDice(values, dice);
        item.append(name, values);
        revealList.append(item);
      }
    }

    const totalDice = game.players.reduce((sum, player) => sum + player.diceCount, 0);
    const canRaise = !(bid?.count === totalDice && bid.face === 6);
    $('#bid-form').hidden = !myTurn || !canRaise;
    $('#challenge').hidden = !myTurn || !bid;
    $('#advance').hidden = game.phase !== 'reveal';
    $('#advance').textContent = game.winnerId ? 'Zobrazit vítěze' : 'Další kolo';
    if (myTurn && canRaise) {
      countInput.max = totalDice;
      countInput.value = bid ? Math.min(totalDice, bid.count + (bid.face === 6 ? 1 : 0)) : 1;
      faceInput.value = bid && bid.face < 6 ? bid.face + 1 : 1;
    }
  }

  function updateBidSteppers() {
    for (const { input, decrease, increase } of bidSteppers) {
      input.disabled = busy;
      decrease.disabled = busy || input.valueAsNumber <= Number(input.min);
      increase.disabled = busy || input.valueAsNumber >= Number(input.max);
    }
  }

  function stepBidInput(input, direction) {
    const min = Number(input.min);
    const max = Number(input.max);
    const value = input.valueAsNumber;
    input.value = Number.isFinite(value)
      ? Math.min(max, Math.max(min, Math.round(value) + direction))
      : min;
    updateBidSteppers();
  }

  function updateButtons() {
    const selection = [
      $('#place-bid'), $('#challenge'), $('#advance'),
      ...leaveButtons,
    ];
    for (const button of selection) button.disabled = busy;
    const canEnter = !busy && !token;
    for (const id of ['#create-room', '#join-room', '#start-training']) $(id).disabled = !canEnter;
    $('#start-game').disabled = busy || !room || room.players.length < 2;
    updateBidSteppers();
  }

  function updateRoom(nextRoom) {
    if (room && nextRoom.version <= room.version) return;
    room = nextRoom;
    if (room.game) {
      showError('game');
      renderGame();
      showView('game');
    } else {
      renderLobby();
      showView('lobby');
    }
    updateButtons();
  }

  async function refresh() {
    if (!token || pollInFlight || busy) return;
    pollInFlight = true;
    const currentToken = token;
    try {
      const data = await request('state', undefined, currentToken);
      if (token !== currentToken) return;
      $('#connection-status').hidden = true;
      updateRoom(data);
    } catch (error) {
      if (token !== currentToken) return;
      if (error.status === 401) {
        resetRoom(error.message);
        $('#connection-status').hidden = true;
      } else {
        $('#connection-status').hidden = false;
      }
    } finally {
      pollInFlight = false;
    }
  }

  async function act(operation) {
    if (busy) return;
    const initialView = view;
    showError(initialView);
    busy = true;
    updateButtons();
    try {
      await operation();
      $('#connection-status').hidden = true;
    } catch (error) {
      if (error.status === 401) resetRoom(error.message);
      else showError(initialView, error.status ? error.message : 'Spojení se serverem se nezdařilo. Zkus to znovu.');
    } finally {
      busy = false;
      updateButtons();
    }
  }

  function enter(path, code) {
    return act(async () => {
      const nickname = nicknameInput.value.trim() || 'Kostkař';
      const response = await request(path, { nickname, code });
      setSession(response.token);
      try { localStorage.setItem(nicknameKey, nickname); } catch { /* Prefilling is optional. */ }
      updateRoom(response.room);
    });
  }

  function move(type, fields = {}) {
    return act(async () => updateRoom(await request('move', { type, version: room.version, ...fields })));
  }

  $('#create-room').addEventListener('click', () => enter('rooms'));
  $('#start-training').addEventListener('click', () => enter('training'));
  $('#join-form').addEventListener('submit', (event) => {
    event.preventDefault();
    enter('join', codeInput.value.trim());
  });
  $('#start-game').addEventListener('click', () => act(async () => updateRoom(await request('start', {}))));
  $('#bid-form').addEventListener('submit', (event) => {
    event.preventDefault();
    move('bid', { count: countInput.valueAsNumber, face: faceInput.valueAsNumber });
  });
  for (const { input, decrease, increase } of bidSteppers) {
    input.addEventListener('input', updateBidSteppers);
    decrease.addEventListener('click', () => stepBidInput(input, -1));
    increase.addEventListener('click', () => stepBidInput(input, 1));
  }
  $('#challenge').addEventListener('click', () => move('challenge'));
  $('#advance').addEventListener('click', () => move('advance'));

  for (const button of leaveButtons) {
    button.addEventListener('click', () => act(async () => {
      await request('leave', {});
      resetRoom();
    }));
  }

  $('#copy-code').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(room.code);
      $('#copy-code').textContent = 'Zkopírováno';
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents($('#display-code'));
      selection.removeAllRanges();
      selection.addRange(range);
      $('#copy-code').textContent = 'Kód je označený';
    }
  });

  try { nicknameInput.value = localStorage.getItem(nicknameKey) ?? ''; } catch { /* Prefilling is optional. */ }
  try { token = sessionStorage.getItem(sessionKey) ?? ''; } catch { /* Reconnecting requires storage. */ }
  updateButtons();
  if (token) refresh();
  window.setInterval(refresh, 1200);
})();
