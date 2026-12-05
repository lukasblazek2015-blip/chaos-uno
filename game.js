(function (root, factory) {
  const game = factory();
  if (typeof module === "object" && module.exports) module.exports = game;
  if (root) root.ChaosGame = game;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const COLORS = ["coral", "blue", "yellow", "green"];
  const WILD_CARDS = {
    wild: { symbol: "✦", label: "Pick a color" },
    wild4: { symbol: "+4", label: "Color chaos" }
  };
  const CARD_NAMES = {
    skip: "Stop",
    reverse: "Reverse",
    draw2: "Snack tax +2",
    wild: WILD_CARDS.wild.label,
    wild4: WILD_CARDS.wild4.label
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
    if (!Array.isArray(players) || players.length < 2 || players.length > 4) {
      throw new Error("A game needs two to four players.");
    }
    if (players.some((player) => !player.id || !player.name)) throw new Error("Every player needs an id and name.");
    const rng = random || Math.random;
    const deck = shuffle(createDeck(), rng);
    const seated = players.map((player) => ({
      id: player.id,
      name: player.name,
      isBot: Boolean(player.isBot),
      difficulty: player.isBot ? player.difficulty || "medium" : null,
      hand: deck.splice(0, 7)
    }));
    let first = deck.shift();
    while (!Number.isInteger(first.face)) {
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
      winnerId: null,
      finishOrder: []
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

  function advanceTurn(state, count) {
    if (!Array.isArray(state.finishOrder)) state.finishOrder = [];
    const length = state.players.length;
    for (let step = 0; step < count; step += 1) {
      let next = state.currentPlayer;
      let checked = 0;
      do {
        next = (next + state.direction + length) % length;
        checked += 1;
      } while (state.finishOrder.includes(state.players[next].id) && checked < length);
      state.currentPlayer = next;
    }
  }

  function playCard(state, playerId, cardId, chosenColor) {
    if (state.status !== "playing") throw new Error("This game has ended.");
    if (!Array.isArray(state.finishOrder)) state.finishOrder = [];
    const player = state.players[state.currentPlayer];
    if (player.id !== playerId) throw new Error("It is not your turn.");
    if (state.finishOrder.includes(playerId)) throw new Error("You have already finished this game.");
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
      state.finishOrder.push(player.id);
      if (!state.winnerId) state.winnerId = player.id;
      if (state.finishOrder.length === state.players.length) {
        state.status = "finished";
        return state;
      }
    }

    if (card.face === "reverse") {
      state.direction *= -1;
      advanceTurn(state, 1);
    } else if (card.face === "skip") {
      advanceTurn(state, 2);
    } else if (card.face === "draw2" || card.face === "wild4") {
      const penalty = card.face === "draw2" ? 2 : 4;
      let next = (state.currentPlayer + state.direction + state.players.length) % state.players.length;
      let checked = 0;
      while (state.finishOrder.includes(state.players[next].id) && checked < state.players.length) {
        next = (next + state.direction + state.players.length) % state.players.length;
        checked += 1;
      }
      drawCards(state, state.players[next], penalty);
      advanceTurn(state, 2);
    } else {
      advanceTurn(state, 1);
    }
    return state;
  }

  function drawCard(state, playerId) {
    if (state.status !== "playing") throw new Error("This game has ended.");
    const player = state.players[state.currentPlayer];
    if (player.id !== playerId) throw new Error("It is not your turn.");
    if (Array.isArray(state.finishOrder) && state.finishOrder.includes(playerId)) {
      throw new Error("You have already finished this game.");
    }
    drawCards(state, player, 1);
    advanceTurn(state, 1);
    return state;
  }

  function chooseBotAction(state, playerId, difficulty, random) {
    const player = state.players[state.currentPlayer];
    if (state.status !== "playing" || !player || player.id !== playerId) {
      throw new Error("It is not this bot's turn.");
    }
    if (Array.isArray(state.finishOrder) && state.finishOrder.includes(playerId)) {
      throw new Error("This bot has already finished the game.");
    }

    const rng = random || Math.random;
    const playable = player.hand.filter((card) => isPlayable(card, state));
    if (playable.length === 0) return { type: "draw" };

    const colorCounts = COLORS.reduce((counts, color) => {
      counts[color] = player.hand.filter((card) => card.color === color).length;
      return counts;
    }, {});
    const mostCommonColor = () => COLORS.reduce((best, color) =>
      colorCounts[color] > colorCounts[best] ? color : best, COLORS[0]);
    const chooseColor = () => {
      const counts = COLORS.map((color) => colorCounts[color]);
      const max = Math.max(...counts);
      const choices = COLORS.filter((color) => colorCounts[color] === max);
      return choices[Math.floor(rng() * choices.length)];
    };

    let card;
    if (difficulty === "easy") {
      card = playable[Math.floor(rng() * playable.length)];
    } else if (difficulty === "hard") {
      const nextIndex = (state.currentPlayer + state.direction + state.players.length) % state.players.length;
      const nextPlayer = state.players[nextIndex];
      const urgent = nextPlayer.hand.length <= 2;
      const colored = playable.filter((candidate) => candidate.color !== "wild");
      const pool = colored.length ? colored : playable;
      card = pool.reduce((best, candidate) => {
        const score = (candidate.face === "draw2" || candidate.face === "wild4" ? (urgent ? 100 : 12) : 0) +
          (candidate.face === "skip" || candidate.face === "reverse" ? (urgent ? 80 : 8) : 0) +
          (candidate.color !== "wild" ? colorCounts[candidate.color] : 0);
        const bestScore = (best.face === "draw2" || best.face === "wild4" ? (urgent ? 100 : 12) : 0) +
          (best.face === "skip" || best.face === "reverse" ? (urgent ? 80 : 8) : 0) +
          (best.color !== "wild" ? colorCounts[best.color] : 0);
        return score > bestScore ? candidate : best;
      }, pool[0]);
    } else {
      card = playable.reduce((best, candidate) => {
        const score = (candidate.face === "draw2" || candidate.face === "wild4" ? 8 : 0) +
          (candidate.face === "skip" || candidate.face === "reverse" ? 5 : 0) +
          (candidate.color !== "wild" ? colorCounts[candidate.color] : 0);
        const bestScore = (best.face === "draw2" || best.face === "wild4" ? 8 : 0) +
          (best.face === "skip" || best.face === "reverse" ? 5 : 0) +
          (best.color !== "wild" ? colorCounts[best.color] : 0);
        return score > bestScore ? candidate : best;
      }, playable[0]);
    }

    return {
      type: "play",
      cardId: card.id,
      color: card.face === "wild" || card.face === "wild4"
        ? (difficulty === "easy" ? chooseColor() : mostCommonColor())
        : undefined
    };
  }

  return { CARD_NAMES, COLORS, WILD_CARDS, chooseBotAction, createDeck, createGame, drawCard, isPlayable, playCard };
});
