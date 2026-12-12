function chanceOfMatches(unknownDice, needed) {
  if (needed <= 0) return 1;
  if (needed > unknownDice) return 0;

  // A fair die has one matching face and five nonmatching faces.
  let probability = (5 / 6) ** unknownDice;
  let chance = 0;
  for (let matches = 1; matches <= unknownDice; matches += 1) {
    probability *= (unknownDice - matches + 1) / (5 * matches);
    if (matches >= needed) chance += probability;
  }
  return chance;
}

export function chooseTrainingMove({ ownDice, players, bid }, random = Math.random) {
  const totalDice = players.reduce((sum, player) => sum + player.diceCount, 0);
  const unknownDice = totalDice - ownDice.length;
  const knownMatches = face => ownDice.filter(die => die === face).length;
  const chanceOfBid = ({ count, face }) => chanceOfMatches(unknownDice, count - knownMatches(face));
  const raises = [];

  for (let face = 1; face <= 6; face += 1) {
    const minimum = bid ? bid.count + Number(face <= bid.face) : 1;
    const count = Math.max(minimum, knownMatches(face));
    if (count <= totalDice) raises.push({ type: 'bid', count, face });
  }

  if (bid) {
    const chance = chanceOfBid(bid);
    if (!raises.length || chance === 0 || random() < Math.max(0.05, 0.9 - chance * 1.15)) {
      return { type: 'challenge' };
    }
  }

  // Occasionally pick another legal raise to make the opponent less predictable.
  if (random() < 0.15) return raises[Math.floor(random() * raises.length)];

  raises.sort((a, b) => chanceOfBid(b) - chanceOfBid(a) || b.count - a.count);
  return raises[0];
}
