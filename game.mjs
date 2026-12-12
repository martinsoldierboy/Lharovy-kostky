const DICE_PER_PLAYER = 5;

const rollDie = () => Math.floor(Math.random() * 6) + 1;

function rollOff(players) {
  let candidates = [...players];
  while (candidates.length > 1) {
    const scores = candidates.map((player) => ({ player, score: rollDie() }));
    const highest = Math.max(...scores.map(({ score }) => score));
    candidates = scores.filter(({ score }) => score === highest).map(({ player }) => player);
  }
  return candidates[0];
}

function activePlayers(game) {
  return game.players.filter((player) => player.diceCount > 0);
}

function nextActivePlayer(game, playerId) {
  const start = game.players.findIndex((player) => player.id === playerId);
  for (let step = 1; step <= game.players.length; step += 1) {
    const player = game.players[(start + step) % game.players.length];
    if (player.diceCount > 0) return player;
  }
  return null;
}

function rollRound(game) {
  game.players.forEach((player) => {
    player.dice = player.diceCount > 0
      ? Array.from({ length: player.diceCount }, rollDie)
      : [];
  });
}

function startNextRound(game, starterId) {
  game.round += 1;
  game.bid = null;
  game.result = null;
  game.turnPlayerId = starterId;
  game.phase = 'turn';
  rollRound(game);
}

export function leaveGame(game, playerId) {
  if (game.phase === 'finished') return;

  const player = game.players.find((entry) => entry.id === playerId);
  if (!player || player.left) return;

  const wasActive = player.diceCount > 0;
  player.left = true;
  player.diceCount = 0;
  player.dice = [];
  if (!wasActive) return;

  const remaining = activePlayers(game);
  if (remaining.length === 1) {
    game.winnerId = remaining[0].id;
    game.bid = null;
    game.phase = 'finished';
    game.turnPlayerId = null;
    return;
  }
  if (game.phase === 'turn') {
    const starterId = game.turnPlayerId === playerId
      ? nextActivePlayer(game, playerId).id
      : game.turnPlayerId;
    startNextRound(game, starterId);
  }
}

export function startGame(playerIds) {
  if (!Array.isArray(playerIds) || playerIds.length < 2) {
    throw new Error('Hru mohou hrát alespoň dva hráči.');
  }
  if (new Set(playerIds).size !== playerIds.length || playerIds.some((id) => typeof id !== 'string' || !id)) {
    throw new Error('Každý hráč musí mít jedinečné ID.');
  }

  const players = playerIds.map((id) => ({ id, diceCount: DICE_PER_PLAYER, dice: [] }));
  const game = {
    phase: 'turn',
    round: 1,
    players,
    turnPlayerId: rollOff(players).id,
    bid: null,
    result: null,
    winnerId: null,
  };
  rollRound(game);
  return game;
}

function invalid(message) {
  throw new Error(message);
}

export function applyMove(game, playerId, move) {
  if (!game || !move || typeof move !== 'object') invalid('Neplatný tah.');

  if (move.type === 'advance') {
    if (game.phase !== 'reveal') invalid('Pokračovat lze pouze po odhalení kostek.');
    if (game.winnerId) {
      game.phase = 'finished';
      game.turnPlayerId = null;
      return;
    }
    const loserId = game.result.loserId;
    const loser = game.players.find((player) => player.id === loserId);
    const starter = loser && loser.diceCount > 0 ? loser : nextActivePlayer(game, loserId);
    if (!starter) invalid('Ve hře nezůstal žádný hráč.');
    startNextRound(game, starter.id);
    return;
  }

  if (game.phase !== 'turn') invalid('Teď není fáze sázení.');
  if (playerId !== game.turnPlayerId) invalid('Teď je na tahu jiný hráč.');
  const player = game.players.find((entry) => entry.id === playerId);
  if (!player || player.diceCount < 1) invalid('Vyřazený hráč nemůže hrát.');
  const active = activePlayers(game);

  if (move.type === 'bid') {
    const { count, face } = move;
    const maxDice = active.reduce((sum, entry) => sum + entry.diceCount, 0);
    if (!Number.isInteger(count) || count < 1 || count > maxDice) {
      invalid(`Počet musí být od 1 do ${maxDice}.`);
    }
    if (!Number.isInteger(face) || face < 1 || face > 6) invalid('Hodnota kostky musí být od 1 do 6.');
    if (game.bid && !(count > game.bid.count || (count === game.bid.count && face > game.bid.face))) {
      invalid('Nová sázka musí být vyšší než předchozí.');
    }
    game.bid = { playerId, count, face };
    game.turnPlayerId = nextActivePlayer(game, playerId).id;
    return;
  }

  if (move.type === 'challenge') {
    if (!game.bid) invalid('Nejprve musí někdo vsadit.');
    if (game.bid.playerId === playerId) invalid('Vlastní sázku nemůžeš zpochybnit.');
    const matchedCount = active.reduce(
      (sum, entry) => sum + entry.dice.filter((die) => die === game.bid.face).length,
      0,
    );
    const loserId = matchedCount < game.bid.count ? game.bid.playerId : playerId;
    const revealedDice = active.map((entry) => ({ id: entry.id, dice: [...entry.dice] }));
    const loser = game.players.find((entry) => entry.id === loserId);

    loser.diceCount -= 1;
    game.result = {
      bid: { ...game.bid },
      challengerId: playerId,
      matchedCount,
      loserId,
      revealedDice,
    };
    if (loser.diceCount === 0 && activePlayers(game).length === 1) {
      game.winnerId = activePlayers(game)[0].id;
    }
    game.phase = 'reveal';
    return;
  }

  invalid('Neznámý typ tahu.');
}

export function getGameView(game, playerId) {
  const player = game.players.find((entry) => entry.id === playerId);
  const reveal = game.phase === 'reveal' || game.phase === 'finished';
  return {
    phase: game.phase,
    round: game.round,
    turnPlayerId: game.turnPlayerId,
    players: game.players.map(({ id, diceCount, left }) => ({ id, diceCount, left: Boolean(left) })),
    ownDice: player ? [...player.dice] : [],
    bid: game.bid ? { ...game.bid } : null,
    result: reveal && game.result ? {
      bid: { ...game.result.bid },
      challengerId: game.result.challengerId,
      matchedCount: game.result.matchedCount,
      loserId: game.result.loserId,
      revealedDice: game.result.revealedDice.map(({ id, dice }) => ({ id, dice: [...dice] })),
    } : null,
    winnerId: game.winnerId,
  };
}
