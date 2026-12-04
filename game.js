(function (root, factory) {
  const game = factory();
  if (typeof module === "object" && module.exports) module.exports = game;
  if (root) root.ChaosGame = game;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const COLORS = ["coral", "blue", "yellow", "green"];
  const ACTIONS = {
    skip: { symbol: "⊘", label: "Nope!" },
    reverse: { symbol: "↻", label: "Reverse your plans" },
    draw2: { symbol: "+2", label: "Snack tax +2" },
    wild: { symbol: "✦", label: "Choose your chaos" },
    wild4: { symbol: "+4", label: "Four more feelings" }
  };
  const CARD_NAMES = {
    skip: ACTIONS.skip.label,
    reverse: ACTIONS.reverse.label,
    draw2: ACTIONS.draw2.label,
    wild: ACTIONS.wild.label,
    wild4: ACTIONS.wild4.label
  };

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
      ["skip", "reverse", "draw2"].forEach((face) => {
        deck.push(makeCard(color, face), makeCard(color, face));
      });
    });
    for (let i = 0; i < 4; i += 1) {
      deck.push(makeCard("wild", "wild"), makeCard("wild", "wild4"));
    }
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
    let first = deck.shift();
    while (first.face === "wild" || first.face === "wild4") {
      deck.push(first);
      first = deck.shift();
    }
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
    return card.face === "wild" || card.face === "wild4" ||
      card.color === state.currentColor || card.face === state.discardPile[state.discardPile.length - 1].face;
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

  function nextPlayer(state, steps) {
    const count = state.players.length;
    state.currentPlayer = (state.currentPlayer + state.direction * steps + count * 2) % count;
  }

  function playCard(state, playerId, cardId, chosenColor) {
    if (state.status !== "playing") throw new Error("This game has ended.");
    const player = state.players[state.currentPlayer];
    if (player.id !== playerId) throw new Error("It is not your turn.");
    const cardIndex = player.hand.findIndex((card) => card.id === cardId);
    if (cardIndex < 0) throw new Error("That card is not in your hand.");
    const card = player.hand[cardIndex];
    if (!isPlayable(card, state)) throw new Error("That card does not match the color or number.");
    if ((card.face === "wild" || card.face === "wild4") && !COLORS.includes(chosenColor)) {
      throw new Error("Choose a color for your wild card.");
    }

    player.hand.splice(cardIndex, 1);
    state.discardPile.push(card);
    state.currentColor = card.face === "wild" || card.face === "wild4" ? chosenColor : card.color;
    if (player.hand.length === 0) {
      state.status = "finished";
      state.winnerId = player.id;
      return state;
    }

    if (card.face === "skip") nextPlayer(state, 2);
    else if (card.face === "reverse") {
      state.direction *= -1;
      nextPlayer(state, 1);
    } else if (card.face === "draw2" || card.face === "wild4") {
      const penalty = card.face === "draw2" ? 2 : 4;
      nextPlayer(state, 1);
      drawCards(state, state.players[state.currentPlayer], penalty);
      nextPlayer(state, 1);
    } else nextPlayer(state, 1);
    return state;
  }

  function drawCard(state, playerId) {
    if (state.status !== "playing") throw new Error("This game has ended.");
    const player = state.players[state.currentPlayer];
    if (player.id !== playerId) throw new Error("It is not your turn.");
    drawCards(state, player, 1);
    nextPlayer(state, 1);
    return state;
  }

  return { ACTIONS, CARD_NAMES, COLORS, createDeck, createGame, drawCard, isPlayable, playCard };
});
