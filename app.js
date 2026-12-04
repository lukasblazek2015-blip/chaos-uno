(function () {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const homeScreen = $("#home-screen");
  const gameScreen = $("#game-screen");
  const nameInput = $("#player-name");
  const roomInput = $("#room-code");
  const homeMessage = $("#home-message");
  let peer = null;
  let connection = null;
  let game = null;
  let localPlayerId = null;
  let isHost = false;
  let pendingWildCardId = null;
  let recordedGames = readStore("chaos-club-recorded", []);

  function readStore(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value === null ? fallback : value;
    } catch (error) {
      return fallback;
    }
  }

  function playerName() {
    return nameInput.value.trim().slice(0, 18) || "Mystery Menace";
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  function setMessage(text) {
    homeMessage.textContent = text;
  }

  function showGame() {
    homeScreen.classList.add("hidden");
    gameScreen.classList.remove("hidden");
  }

  function showHome() {
    gameScreen.classList.add("hidden");
    homeScreen.classList.remove("hidden");
  }

  function fail(message) {
    setMessage(message);
    if (peer) peer.destroy();
    peer = null;
    connection = null;
    game = null;
    showHome();
  }

  function initPeer() {
    if (typeof Peer === "undefined") throw new Error("PeerJS could not load. Check your internet connection and try again.");
    peer = new Peer();
    peer.on("error", (error) => {
      fail(error.type === "peer-unavailable" ? "Room not found. Check the code and try again." : `Connection error: ${error.message}`);
    });
    return peer;
  }

  function startHosting() {
    if (typeof Peer === "undefined") {
      setMessage("PeerJS could not load. Check your internet connection and try again.");
      return;
    }
    isHost = true;
    localPlayerId = "host";
    setMessage("Creating your room…");
    const hostPeer = initPeer();
    hostPeer.on("open", (id) => {
      $("#active-room-code").textContent = id;
      $("#game-status").textContent = "Waiting for your friend to join…";
      showGame();
    });
    hostPeer.on("connection", (conn) => {
      if (connection) {
        conn.close();
        return;
      }
      connection = conn;
      conn.on("data", (message) => {
        if (message.type === "hello" && !game) {
          game = ChaosGame.createGame([
            { id: "host", name: playerName() },
            { id: "guest", name: String(message.name || "Friend").slice(0, 18) }
          ]);
          render();
          sendState();
        } else if (message.type === "action" && game) {
          applyAction("guest", message.action);
        }
      });
      conn.on("close", () => {
        connection = null;
        if (game && game.status === "playing") {
          $("#game-status").textContent = "Your friend disconnected. Leave the room to start again.";
        }
      });
    });
  }

  function joinRoom() {
    const roomId = roomInput.value.trim();
    if (!roomId) {
      setMessage("Ask your friend for their room code first.");
      return;
    }
    if (typeof Peer === "undefined") {
      setMessage("PeerJS could not load. Check your internet connection and try again.");
      return;
    }
    isHost = false;
    localPlayerId = "guest";
    setMessage("Joining your friend's room…");
    const guestPeer = initPeer();
    guestPeer.on("open", () => {
      connection = guestPeer.connect(roomId, { reliable: true });
      connection.on("open", () => {
        $("#active-room-code").textContent = roomId;
        $("#game-status").textContent = "Connected! Waiting for the host…";
        showGame();
        connection.send({ type: "hello", name: playerName() });
      });
      connection.on("data", (message) => {
        if (message.type === "state") {
          game = message.state;
          render();
          recordWin(game);
        }
      });
      connection.on("close", () => {
        fail("The host disconnected. Create or join another room.");
      });
    });
  }

  function publicState(forPlayerId) {
    return {
      id: game.id,
      players: game.players.map((player) => ({
        id: player.id,
        name: player.name,
        hand: player.id === forPlayerId ? player.hand : undefined
      })),
      cardCounts: game.players.map((player) => player.hand.length),
      topCard: game.discardPile[game.discardPile.length - 1],
      discardPile: [game.discardPile[game.discardPile.length - 1]],
      currentColor: game.currentColor,
      currentPlayer: game.players[game.currentPlayer].id,
      status: game.status,
      winnerId: game.winnerId
    };
  }

  function sendState() {
    if (!isHost || !connection || !game) return;
    connection.send({ type: "state", state: publicState("guest") });
  }

  function applyAction(playerId, action) {
    try {
      if (action.type === "play") ChaosGame.playCard(game, playerId, action.cardId, action.color);
      else if (action.type === "draw") ChaosGame.drawCard(game, playerId);
      else throw new Error("Unknown move.");
      render();
      sendState();
      recordWin(game);
    } catch (error) {
      if (playerId === localPlayerId) $("#game-status").textContent = error.message;
    }
  }

  function doAction(action) {
    if (isHost) applyAction(localPlayerId, action);
    else if (connection && connection.open) connection.send({ type: "action", action });
  }

  function cardMarkup(card, playable, disabled) {
    const special = typeof card.face !== "number";
    const label = special ? ChaosGame.CARD_NAMES[card.face] : `Number ${card.face}`;
    const face = special ? ({
      skip: '<span class="stop-word">STOP</span><span class="stop-sign">✋</span>',
      reverse: '<span class="action-symbol">↻</span>',
      draw2: '<span class="action-symbol">+2</span>',
      wild: '<span class="action-symbol">✦</span>',
      wild4: '<span class="action-symbol">+4</span>'
    })[card.face] : `<span class="number-face">${card.face}</span>`;
    return `<button class="playing-card ${card.color} ${special ? `special-card special-${card.face}` : ""} ${playable ? "playable" : ""}" data-card-id="${escapeHtml(card.id)}" ${disabled ? "disabled" : ""} aria-label="${escapeHtml(`${card.color} ${label}`)}">${face}${special ? `<small>${escapeHtml(label)}</small>` : ""}</button>`;
  }

  function animatePlayedCard(flight) {
    if (!flight || matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const target = $("#discard-pile .playing-card");
    if (!target) return;
    const destination = target.getBoundingClientRect();
    const clone = flight.card;
    clone.removeAttribute("id");
    clone.removeAttribute("data-card-id");
    clone.removeAttribute("disabled");
    clone.setAttribute("aria-hidden", "true");
    clone.tabIndex = -1;
    clone.style.cssText = `position:fixed;z-index:20;pointer-events:none;margin:0;left:${flight.rect.left}px;top:${flight.rect.top}px;width:${flight.rect.width}px;height:${flight.rect.height}px;transform-origin:top left;`;
    target.style.opacity = "0";
    document.body.appendChild(clone);

    const dx = destination.left - flight.rect.left;
    const dy = destination.top - flight.rect.top;
    const sx = destination.width / flight.rect.width;
    const sy = destination.height / flight.rect.height;
    let timer;
    const handleVisibility = () => {
      if (document.hidden) finish();
    };
    const finish = () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
      clone.remove();
      target.style.opacity = "";
    };
    document.addEventListener("visibilitychange", handleVisibility);
    timer = setTimeout(finish, 700);

    if (typeof clone.animate === "function") {
      clone.animate(
        [
          { transform: "translate(0, 0) scale(1)", opacity: 1 },
          { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0.9 }
        ],
        { duration: 480, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" }
      ).finished.then(finish, finish);
    } else {
      clone.style.transition = "transform 480ms cubic-bezier(0.2, 0.8, 0.2, 1)";
      requestAnimationFrame(() => {
        clone.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
      });
      setTimeout(finish, 520);
    }
  }

  function render() {
    if (!game) return;
    showGame();
    const players = game.players;
    const me = players.find((player) => player.id === localPlayerId);
    const opponent = players.find((player) => player.id !== localPlayerId);
    const currentId = isHost ? players[game.currentPlayer].id : game.currentPlayer;
    const isMyTurn = game.status === "playing" && currentId === localPlayerId;
    const opponentCount = isHost ? opponent.hand.length : game.cardCounts[players.indexOf(opponent)];
    const myHand = me.hand || [];
    const topCard = game.discardPile ? game.discardPile[game.discardPile.length - 1] : game.topCard;
    const currentColor = game.currentColor;
    const previousDiscard = $("#discard-pile .playing-card");
    let flight = null;
    if (previousDiscard && previousDiscard.dataset.cardId !== topCard.id) {
      const source = Array.from(document.querySelectorAll("[data-card-id]"))
        .find((element) => element.dataset.cardId === topCard.id) || $("#opponent-area .mini-back:last-child");
      if (source) flight = { card: source.cloneNode(true), rect: source.getBoundingClientRect() };
    }

    $("#opponent-area").classList.toggle("turn-active", currentId === opponent.id && game.status === "playing");
    $("#player-area").classList.toggle("turn-active", isMyTurn);
    $("#opponent-area").innerHTML = `<div class="opponent-meta ${currentId === opponent.id ? "active" : ""}">${escapeHtml(opponent.name)} · ${opponentCount} cards ${currentId === opponent.id ? "· OPPONENT'S TURN" : ""}</div><div class="opponent-cards">${Array.from({ length: Math.min(opponentCount, 12) }, () => '<span class="mini-back"></span>').join("")}</div>`;
    $("#player-area").innerHTML = `<div class="player-meta ${isMyTurn ? "active" : ""}">${escapeHtml(me.name)} · ${myHand.length} cards ${isMyTurn ? "· YOUR TURN" : ""}</div><div class="hand">${myHand.map((card) => cardMarkup(card, isMyTurn && ChaosGame.isPlayable(card, game), !isMyTurn)).join("")}</div>`;
    $("#discard-pile").innerHTML = cardMarkup(topCard, false, true);
    $("#current-color").innerHTML = `<span class="${currentColor}"></span>`;
    $("#draw-card").disabled = !isMyTurn;
    animatePlayedCard(flight);

    let status;
    if (game.status === "finished") {
      const winner = players.find((player) => player.id === game.winnerId);
      status = winner.id === localPlayerId ? "You win! Your friend is legally required to be dramatic about it." : `${winner.name} wins. Demand a rematch immediately.`;
      if (isHost) sendState();
      $("#game-status").className = "game-status game-over";
    } else if (!game.id) {
      status = "Connecting to your friend…";
      $("#game-status").className = "game-status";
    } else if (isMyTurn) {
      status = "YOUR TURN — Play a matching card or draw one";
      $("#game-status").className = "game-status your-turn";
    } else {
      status = `OPPONENT'S TURN — ${opponent.name} is choosing a card`;
      $("#game-status").className = "game-status waiting-turn";
    }
    $("#game-status").textContent = status;
  }

  function recordWin(state) {
    if (!state || state.status !== "finished" || state.winnerId !== localPlayerId || recordedGames.includes(state.id)) return;
    recordedGames.push(state.id);
    localStorage.setItem("chaos-club-recorded", JSON.stringify(recordedGames.slice(-100)));
    const score = readStore("chaos-club-score", { wins: 0 });
    score.wins += 1;
    score.name = playerName();
    localStorage.setItem("chaos-club-score", JSON.stringify(score));
    updateHighScore();
  }

  function updateHighScore() {
    const score = readStore("chaos-club-score", { wins: 0 });
    $("#high-score").textContent = score.wins ? `${escapeHtml(score.name || "You")} · ${score.wins} ${score.wins === 1 ? "win" : "wins"}` : "No wins yet. Time to make history.";
  }

  function inviteUrl() {
    const code = $("#active-room-code").textContent;
    return `${location.origin}${location.pathname}?join=${encodeURIComponent(code)}`;
  }

  function showRoomQr() {
    if (typeof QRCode === "undefined") {
      $("#game-status").textContent = "QR code could not load. Copy the invite link instead.";
      return;
    }

    const code = $("#active-room-code").textContent;
    const qrContainer = $("#room-qr");
    qrContainer.replaceChildren();
    $("#qr-room-code").textContent = code;
    new QRCode(qrContainer, {
      text: inviteUrl(),
      width: 220,
      height: 220,
      colorDark: "#16152a",
      colorLight: "#ffffff",
      correctLevel: QRCode.CorrectLevel.M
    });
    $("#qr-dialog").classList.remove("hidden");
    $("#close-qr").focus();
  }

  async function copyInvite() {
    const url = inviteUrl();
    try {
      await navigator.clipboard.writeText(url);
      $("#copy-room").textContent = "Copied!";
    } catch (error) {
      try {
        await navigator.clipboard.writeText(code);
        $("#copy-room").textContent = "Code copied!";
      } catch (copyError) {
        $("#game-status").textContent = `Share this room code with your friend: ${code}`;
      }
    }
  }

  function leaveRoom() {
    if (peer) peer.destroy();
    peer = null;
    connection = null;
    game = null;
    localPlayerId = null;
    isHost = false;
    $("#copy-room").textContent = "Copy invite link";
    setMessage("");
    showHome();
  }

  $("#create-room").addEventListener("click", startHosting);
  $("#join-room").addEventListener("click", joinRoom);
  $("#draw-card").addEventListener("click", () => doAction({ type: "draw" }));
  $("#leave-room").addEventListener("click", leaveRoom);
  $("#show-qr").addEventListener("click", showRoomQr);
  $("#close-qr").addEventListener("click", () => $("#qr-dialog").classList.add("hidden"));
  $("#qr-dialog").addEventListener("click", (event) => {
    if (event.target.id === "qr-dialog") $("#qr-dialog").classList.add("hidden");
  });
  $("#copy-room").addEventListener("click", copyInvite);
  $("#player-area").addEventListener("click", (event) => {
    const button = event.target.closest("[data-card-id]");
    if (!button || button.disabled) return;
    const card = game.players.find((player) => player.id === localPlayerId).hand.find((item) => item.id === button.dataset.cardId);
    if (!card) return;
    if (card.face === "wild" || card.face === "wild4") {
      pendingWildCardId = card.id;
      $("#color-picker").classList.remove("hidden");
    } else doAction({ type: "play", cardId: card.id });
  });
  $("#color-picker").addEventListener("click", (event) => {
    const choice = event.target.closest("[data-color]");
    if (!choice || !pendingWildCardId) return;
    doAction({ type: "play", cardId: pendingWildCardId, color: choice.dataset.color });
    pendingWildCardId = null;
    $("#color-picker").classList.add("hidden");
  });

  const joinParameter = new URLSearchParams(location.search).get("join");
  if (joinParameter) {
    roomInput.value = joinParameter;
    setMessage("Your friend invited you to a room. Add your name and tap Join.");
  }
  updateHighScore();
})();
