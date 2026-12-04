(function (root, factory) {
  const game = factory();
  if (typeof module === "object" && module.exports) module.exports = game;
  if (root) root.ChaosGame = game;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const COLORS = ["coral", "blue", "yellow", "green"];

  function makeCard(color, face) {
    return { id: `${color}-${face}-${Math.random().toString(36).slice(2, 9)}`, color, face };
  }

  function createDeck() {
    const deck = [];
    COLORS.forEach((color) => {
      deck.push(makeCard(color, 0));
      for (let value = 1; value <= 9; value += 1) {
        deck.push(makeCard(color, value), makeCard(color, value));
      }
    });
    return deck;
  }

  function shuffle(cards, random) {
    const result = cards.slice();
    for (let i = result.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  function createGame(players, random) {
    if (!Array.isArray(players) || players.length !== 2) throw new Error("A game needs exactly two players.");
    if (players.some((player) => !player.id || !player.name)) throw new Error("Every player needs an id and name.");
    const rng = random || Math.random;
    const deck = shuffle(createDeck(), rng);
    const seated = players.map((player) => ({ id: player.id, name: player.name, hand: deck.splice(0, 7) }));
    const first = deck.shift();
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      players: seated,
      drawPile: deck,
      discardPile: [first],
      currentColor: first.color,
      currentPlayer: 0,
      direction: 1,
      status: "playing",
      winnerId: null
    };
  }

  function isPlayable(card, state) {
    return card.color === state.currentColor || card.face === state.discardPile[state.discardPile.length - 1].face;
  }

  function refillDrawPile(state) {
    if (state.drawPile.length > 0 || state.discardPile.length < 2) return;
    const top = state.discardPile.pop();
    state.drawPile = shuffle(state.discardPile, Math.random);
    state.discardPile = [top];
  }

  function drawCards(state, player, count) {
    for (let i = 0; i < count; i += 1) {
      refillDrawPile(state);
      if (state.drawPile.length === 0) break;
      player.hand.push(state.drawPile.pop());
    }
  }

  function playCard(state, playerId, cardId) {
    if (state.status !== "playing") throw new Error("This game has ended.");
    const player = state.players[state.currentPlayer];
    if (player.id !== playerId) throw new Error("It is not your turn.");
    const cardIndex = player.hand.findIndex((card) => card.id === cardId);
    if (cardIndex < 0) throw new Error("That card is not in your hand.");
    const card = player.hand[cardIndex];
    if (!isPlayable(card, state)) throw new Error("That card does not match the color or number.");

    player.hand.splice(cardIndex, 1);
    state.discardPile.push(card);
    state.currentColor = card.color;
    if (player.hand.length === 0) {
      state.status = "finished";
      state.winnerId = player.id;
      return state;
    }

    state.currentPlayer = (state.currentPlayer + 1) % state.players.length;
    return state;
  }

  function drawCard(state, playerId) {
    if (state.status !== "playing") throw new Error("This game has ended.");
    const player = state.players[state.currentPlayer];
    if (player.id !== playerId) throw new Error("It is not your turn.");
    drawCards(state, player, 1);
    state.currentPlayer = (state.currentPlayer + 1) % state.players.length;
    return state;
  }

  return { COLORS, createDeck, createGame, drawCard, isPlayable, playCard };
});
