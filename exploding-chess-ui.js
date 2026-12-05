(function () {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const boardElement = $("#chess-board");
  const BOARD_FILES = "abcdefgh";
  const chessInvite = new URLSearchParams(location.search).get("chess");
  let peer = null;
  let connection = null;
  let role = null;
  let game = null;
  let selectedSquare = null;
  let legalTargets = [];
  let pendingMove = false;
  let botTimer = null;
  let openingInvite = false;
  let lastAnimatedMoveKey = null;

  const PIECE_ART = {
    king: '<path d="M22 5h4v5h5v4h-5v4h-4v-4h-5v-4h5zM15 20h18l3 5H12zM14 28h20l3 9H11zM8 39h32v4H8z"/>',
    queen: '<path d="m10 15 7 7 7-13 7 13 7-7-3 17H13zM12 35h24v5H12z"/><circle cx="10" cy="12" r="3"/><circle cx="24" cy="7" r="3"/><circle cx="38" cy="12" r="3"/>',
    rook: '<path d="M11 9h7v6h4V9h5v6h4V9h7v12l-4 3v12H15V24l-4-3zM11 39h26v4H11z"/>',
    bishop: '<path d="M24 7c-7 6-10 11-8 17l5 5-6 8h18l-6-8 5-5c2-6-1-11-8-17zM12 40h24v4H12z"/><path class="piece-mark" d="m20 16 8 8m0-8-8 8"/>',
    knight: '<path d="M13 39h25v4H10v-8l8-8-4-7 3-10 10 5 8 8-3 11H17zM21 15l-2 6 8 5 5-2-7-7z"/>',
    pawn: '<circle cx="24" cy="14" r="7"/><path d="M17 23h14l4 12-5 4h8v5H10v-5h8l-5-4z"/>'
  };

  function profileName() {
    return window.ChaosClub.profile.username;
  }

  function setLobbyStatus(message, isError) {
    const status = $("#chess-lobby-status");
    status.textContent = message;
    status.classList.toggle("error", Boolean(isError));
  }

  function renderProfileName(element, username) {
    const name = String(username || "");
    element.replaceChildren(document.createTextNode(name));
    element.classList.remove("profile-name");
    if (name.trim().toLowerCase() !== "owner_luky") return;
    const crown = document.createElement("span");
    crown.className = "owner-crown";
    crown.setAttribute("role", "img");
    crown.setAttribute("aria-label", "Chaos Club owner");
    crown.title = "Chaos Club owner";
    crown.textContent = "👑";
    element.classList.add("profile-name");
    element.append(crown);
  }

  function showChessScreen() {
    if (!window.ChaosClub.isSignedIn) return false;
    $("#login-screen").classList.add("hidden");
    $("#games-screen").classList.add("hidden");
    $("#home-screen").classList.add("hidden");
    $("#game-screen").classList.add("hidden");
    $("#chess-screen").classList.remove("hidden");
    $("#manage-profile").classList.remove("hidden");
    window.scrollTo(0, 0);
    return true;
  }

  function resetRoom() {
    const previousConnection = connection;
    const previousPeer = peer;
    connection = null;
    peer = null;
    role = null;
    game = null;
    selectedSquare = null;
    legalTargets = [];
    pendingMove = false;
    clearTimeout(botTimer);
    botTimer = null;
    lastAnimatedMoveKey = null;
    if (previousConnection) previousConnection.close();
    if (previousPeer) previousPeer.destroy();
    $("#chess-room-share").classList.add("hidden");
    $("#chess-invite-link").value = "";
    $("#chess-match").classList.add("hidden");
    $("#chess-lobby").classList.remove("hidden");
    boardElement.replaceChildren();
    $("#chess-last-move").textContent = "Make the first move.";
  }

  function leaveToLibrary() {
    resetRoom();
    $("#chess-screen").classList.add("hidden");
    $("#games-screen").classList.remove("hidden");
    $("#manage-profile").classList.remove("hidden");
    window.scrollTo(0, 0);
  }

  function reportPeerError(activePeer, error) {
    if (peer !== activePeer) return;
    setLobbyStatus(`Connection error: ${error.message || "could not connect"}`, true);
  }

  function inviteUrl(roomId) {
    const url = new URL(location.href);
    url.search = "";
    url.hash = "";
    url.searchParams.set("chess", roomId);
    return url.toString();
  }

  function showInvite(roomId) {
    $("#chess-invite-link").value = inviteUrl(roomId);
    $("#chess-room-share").classList.remove("hidden");
  }

  function startHostedGame(opponentName) {
    game = ExplodingChess.createGame(profileName(), opponentName || "Friend");
    $("#chess-lobby").classList.add("hidden");
    $("#chess-match").classList.remove("hidden");
    render();
    if (connection && connection.open) connection.send({ type: "state", game });
  }

  function startBotGame() {
    if (!window.ChaosClub.isSignedIn) {
      setLobbyStatus("Sign in to play against the bot.", true);
      return;
    }
    resetRoom();
    role = "bot";
    game = ExplodingChess.createGame(profileName(), "Atomic Bot");
    $("#chess-lobby").classList.add("hidden");
    $("#chess-match").classList.remove("hidden");
    render();
  }

  function playBotTurn() {
    botTimer = null;
    if (!game || role !== "bot" || game.status !== "playing" || game.turn !== "black") return;
    try {
      const move = ExplodingChess.chooseBotMove(game);
      if (!move) {
        $("#chess-status").textContent = "Atomic Bot has no legal move.";
        return;
      }
      game = ExplodingChess.applyMove(game, move.from, move.to);
      render();
    } catch (error) {
      $("#chess-status").textContent = `The bot could not move: ${error.message}`;
    }
  }

  function isValidGameState(candidate) {
    return candidate &&
      Array.isArray(candidate.board) && candidate.board.length === 8 &&
      candidate.board.every((row) => Array.isArray(row) && row.length === 8 &&
        row.every((piece) => piece === null || (
          piece && ExplodingChess.COLORS.includes(piece.color) && ExplodingChess.TYPES.includes(piece.type)
        ))) &&
      candidate.players && typeof candidate.players.white === "string" &&
      typeof candidate.players.black === "string" &&
      ExplodingChess.COLORS.includes(candidate.turn) &&
      ["playing", "finished"].includes(candidate.status) &&
      Array.isArray(candidate.explosion);
  }

  function onGuestMessage(message) {
    if (!message || typeof message !== "object") return;
    if (message.type === "hello" && role === "host" && !game) {
      const guestName = typeof message.name === "string" ? message.name.trim().slice(0, 18) : "Friend";
      startHostedGame(guestName || "Friend");
      return;
    }
    if (message.type === "move" && role === "host" && game) {
      try {
        const piece = ExplodingChess.pieceAt(game, message.from);
        if (!piece || piece.color !== "black") throw new Error("It is not the guest's turn.");
        game = ExplodingChess.applyMove(game, message.from, message.to, message.promotion);
        render();
        if (connection && connection.open) connection.send({ type: "state", game });
      } catch (error) {
        setLobbyStatus(`Move rejected: ${error.message}`, true);
        if (connection && connection.open) connection.send({ type: "state", game });
      }
      return;
    }
    if (message.type === "state" && role === "guest") {
      if (!isValidGameState(message.game)) {
        setLobbyStatus("The host sent an invalid game state. Leave and rejoin the room.", true);
        return;
      }
      game = message.game;
      pendingMove = false;
      $("#chess-lobby").classList.add("hidden");
      $("#chess-match").classList.remove("hidden");
      render();
    }
  }

  function attachConnection(nextConnection, isHost) {
    connection = nextConnection;
    nextConnection.on("open", () => {
      if (connection !== nextConnection) return;
      setLobbyStatus(isHost ? "Friend connected. Starting the game…" : "Connected. Waiting for the host…");
      if (!isHost) nextConnection.send({ type: "hello", name: profileName() });
    });
    nextConnection.on("data", (message) => {
      if (connection === nextConnection) onGuestMessage(message);
    });
    nextConnection.on("close", () => {
      if (connection !== nextConnection) return;
      connection = null;
      setLobbyStatus("Your friend disconnected. Leave the room to start again.", true);
      if (game) render();
    });
    nextConnection.on("error", (error) => {
      if (connection === nextConnection) setLobbyStatus(`Connection error: ${error.message}`, true);
    });
  }

  function createPeer(onReady) {
    if (typeof Peer === "undefined") {
      setLobbyStatus("PeerJS could not load. Check your internet connection and reload.", true);
      return null;
    }
    const nextPeer = new Peer();
    peer = nextPeer;
    nextPeer.on("error", (error) => reportPeerError(nextPeer, error));
    nextPeer.on("open", onReady);
    return nextPeer;
  }

  function hostGame(invitees) {
    if (!window.ChaosClub.isSignedIn) {
      setLobbyStatus("Sign in to host a game.", true);
      return;
    }
    const recipients = Array.isArray(invitees) ? invitees : [];
    resetRoom();
    role = "host";
    setLobbyStatus(recipients.length ? "Opening a room for your friend…" : "Opening a room…");
    const nextPeer = createPeer((roomId) => {
      if (peer !== nextPeer || role !== "host") return;
      showInvite(roomId);
      setLobbyStatus(recipients.length
        ? "Room ready. Sending your friend a play request…"
        : "Room ready. Share the invite link and wait for your friend.");
      nextPeer.on("connection", (nextConnection) => {
        if (role !== "host" || connection) {
          nextConnection.close();
          return;
        }
        attachConnection(nextConnection, true);
      });
      if (recipients.length) {
        window.ChaosClub.createPlayRequest(recipients[0], roomId, "chess")
          .then(() => setLobbyStatus(`Exploding Chess invite sent to ${recipients[0]}.`))
          .catch((error) => setLobbyStatus(`Room ready, but the invite could not be sent: ${error.message}`, true));
      }
    });
    if (!nextPeer) role = null;
  }

  function hostForFriends(invitees) {
    if (!Array.isArray(invitees) || invitees.length !== 1) {
      throw new Error("Exploding Chess rooms need exactly one invited friend.");
    }
    if (!showChessScreen()) throw new Error("Sign in before creating a chess room.");
    hostGame(invitees);
  }

  function joinFriendRoom(roomId) {
    if (!showChessScreen()) {
      setLobbyStatus("Sign in before joining an Exploding Chess room.", true);
      return;
    }
    joinGame(roomId);
  }

  function joinGame(roomId) {
    const code = String(roomId || $("#chess-room-code").value).trim();
    if (!code) {
      setLobbyStatus("Enter your friend's room code first.", true);
      return;
    }
    if (!window.ChaosClub.isSignedIn) {
      setLobbyStatus("Sign in to join a game.", true);
      return;
    }
    resetRoom();
    role = "guest";
    $("#chess-room-code").value = code;
    setLobbyStatus("Connecting to your friend's room…");
    const nextPeer = createPeer(() => {
      if (peer !== nextPeer || role !== "guest") return;
      const nextConnection = nextPeer.connect(code, { reliable: true });
      attachConnection(nextConnection, false);
    });
    if (!nextPeer) role = null;
  }

  function localColor() {
    return role === "host" || role === "bot" ? "white" : role === "guest" ? "black" : null;
  }

  function render() {
    if (!game) return;
    const myColor = localColor();
    const turnName = game.players[game.turn];
    const checkedColor = game.status === "playing" && ExplodingChess.isAtomicCheck(game, game.turn)
      ? game.turn
      : null;
    if (game.status === "finished") {
      $("#chess-status").textContent = game.winner
        ? `${game.players[game.winner]} wins by ${game.endReason === "explosion" ? "exploding the king" : "checkmate"}.`
        : "Stalemate — the match is a draw.";
    } else if (role === "bot" && checkedColor === myColor) {
      $("#chess-status").textContent = "Check! Your king is threatened — make a legal escape.";
    } else if (role === "bot" && checkedColor) {
      $("#chess-status").textContent = "Atomic Bot's king is threatened and it is finding a safe move…";
    } else if (role === "bot") {
      $("#chess-status").textContent = game.turn === myColor ? "Your move (White)." : "Atomic Bot is thinking…";
    } else if (!connection || !connection.open) {
      $("#chess-status").textContent = "Your friend disconnected. Leave the game to start over.";
    } else if (checkedColor) {
      const kingName = checkedColor === myColor ? "Your king" : `${game.players[checkedColor]}'s king`;
      $("#chess-status").textContent = `${kingName} is in check — make a legal escape or remove the threat.`;
    } else {
      $("#chess-status").textContent = game.turn === myColor
        ? `Your move (${game.turn}).`
        : `${turnName}'s move (${game.turn}).`;
    }
    renderProfileName($("#chess-white-name"), game.players.white);
    renderProfileName($("#chess-black-name"), game.players.black);
    document.querySelectorAll(".chess-player-card").forEach((card) => {
      const active = game.status === "playing" && card.dataset.color === game.turn;
      card.classList.toggle("active-player", active);
      card.querySelector(".chess-turn-label").textContent = game.status === "finished"
        ? (game.winner === card.dataset.color ? "WINNER" : "MATCH ENDED")
        : (active ? "TO MOVE" : "STANDBY");
    });
    if (game.lastMove) {
      $("#chess-last-move").textContent = `${game.lastMove.capture ? "Blast" : "Move"}: ${game.lastMove.from} → ${game.lastMove.to}`;
    }
    const canMove = Boolean(game.status === "playing" && game.turn === myColor && !pendingMove &&
      (role === "bot" || (connection && connection.open)));
    const targetSet = new Set(legalTargets);
    const rowOrder = Array.from({ length: 8 }, (_, index) => myColor === "black" ? 7 - index : index);
    const colOrder = Array.from({ length: 8 }, (_, index) => myColor === "black" ? 7 - index : index);
    const moveKey = game.lastMove ? `${game.lastMove.from}:${game.lastMove.to}:${game.lastMove.capture}` : null;
    const moveAnimations = [];
    if (moveKey && moveKey !== lastAnimatedMoveKey && !game.lastMove.capture) {
      const from = ExplodingChess.parseSquare(game.lastMove.from);
      const to = ExplodingChess.parseSquare(game.lastMove.to);
      if (from && to) {
        const fromSquare = ExplodingChess.toSquare(from.row, from.col);
        const toSquare = ExplodingChess.toSquare(to.row, to.col);
        const origin = boardElement.querySelector(`[data-square="${fromSquare}"] .piece-token`);
        if (origin) {
          moveAnimations.push({ from: fromSquare, to: toSquare, rect: origin.getBoundingClientRect() });
          if (origin.classList.contains("king-piece") && Math.abs(to.col - from.col) === 2) {
            const direction = Math.sign(to.col - from.col);
            const rookFrom = ExplodingChess.toSquare(from.row, direction > 0 ? 7 : 0);
            const rookTo = ExplodingChess.toSquare(from.row, to.col - direction);
            const rook = boardElement.querySelector(`[data-square="${rookFrom}"] .piece-token`);
            if (rook) moveAnimations.push({ from: rookFrom, to: rookTo, rect: rook.getBoundingClientRect() });
          }
        }
      }
    }
    lastAnimatedMoveKey = moveKey;
    boardElement.innerHTML = rowOrder.map((rowIndex) => colOrder.map((colIndex) => {
      const piece = game.board[rowIndex][colIndex];
      const square = ExplodingChess.toSquare(rowIndex, colIndex);
      const classes = ["chess-square", (rowIndex + colIndex) % 2 ? "dark-square" : "light-square"];
      if (piece) classes.push("occupied-square");
      if (selectedSquare === square) classes.push("selected-square");
      if (targetSet.has(square)) classes.push("legal-square");
      if (game.lastMove && (square === game.lastMove.from || square === game.lastMove.to)) classes.push("last-square");
      if (piece && piece.type === "king" && piece.color === checkedColor) classes.push("king-threatened");
      if (game.explosion.includes(square)) {
        classes.push("blast-square");
        if (game.lastMove && game.lastMove.capture && square === game.lastMove.to) classes.push("blast-center");
      }
      const pieceLabel = piece
        ? `${piece.color} ${piece.type}${piece.type === "king" && piece.color === checkedColor ? ", in check" : ""}`
        : "empty";
      const figure = piece
        ? `<span class="piece-token ${piece.color}-piece ${piece.type}-piece" aria-hidden="true"><svg class="piece-figure" viewBox="0 0 48 48" focusable="false">${PIECE_ART[piece.type]}</svg></span>`
        : "";
      const blastFlash = classes.includes("blast-center")
        ? '<span class="blast-flash" aria-hidden="true"></span>'
        : "";
      const fileLabel = rowIndex === rowOrder[rowOrder.length - 1] ? BOARD_FILES[colIndex] : "";
      const rankLabel = colIndex === colOrder[0] ? String(8 - rowIndex) : "";
      return `<button type="button" class="${classes.join(" ")}" data-square="${square}" data-file="${fileLabel}" data-rank="${rankLabel}" role="gridcell" aria-label="${square}, ${pieceLabel}" aria-disabled="${!canMove}">${blastFlash}${figure}</button>`;
    }).join("")).join("");
    moveAnimations.forEach((move) => {
      const destination = boardElement.querySelector(`[data-square="${move.to}"] .piece-token`);
      if (!destination) return;
      const destinationRect = destination.getBoundingClientRect();
      destination.style.setProperty("--move-x", `${move.rect.left - destinationRect.left}px`);
      destination.style.setProperty("--move-y", `${move.rect.top - destinationRect.top}px`);
      destination.classList.add("moving-piece");
      const square = destination.closest(".chess-square");
      square.classList.add("animating-square");
      destination.addEventListener("animationend", () => square.classList.remove("animating-square"), { once: true });
    });
  }

  function requestMove(from, to) {
    if (!game || game.status !== "playing" || game.turn !== localColor()) return;
    if (role === "host") {
      try {
        game = ExplodingChess.applyMove(game, from, to);
        selectedSquare = null;
        legalTargets = [];
        render();
        if (connection && connection.open) connection.send({ type: "state", game });
      } catch (error) {
        setLobbyStatus(`Move rejected: ${error.message}`, true);
      }
    } else if (role === "bot") {
      try {
        game = ExplodingChess.applyMove(game, from, to);
        selectedSquare = null;
        legalTargets = [];
        render();
        if (game.status === "playing" && game.turn === "black") {
          botTimer = setTimeout(playBotTurn, 450);
        }
      } catch (error) {
        $("#chess-status").textContent = `Move rejected: ${error.message}`;
      }
    } else if (role === "guest" && connection && connection.open) {
      selectedSquare = null;
      legalTargets = [];
      pendingMove = true;
      connection.send({ type: "move", from, to, promotion: "queen" });
      render();
    }
  }

  function selectSquare(square) {
    if (!game || pendingMove || game.status !== "playing" || game.turn !== localColor() ||
      (role !== "bot" && (!connection || !connection.open))) return;
    const piece = ExplodingChess.pieceAt(game, square);
    if (selectedSquare && legalTargets.includes(square)) {
      requestMove(selectedSquare, square);
      return;
    }
    if (piece && piece.color === localColor()) {
      selectedSquare = square;
      legalTargets = ExplodingChess.getLegalMoves(game, square);
    } else {
      selectedSquare = null;
      legalTargets = [];
    }
    render();
  }

  async function copyInvite() {
    const input = $("#chess-invite-link");
    try {
      await navigator.clipboard.writeText(input.value);
      setLobbyStatus("Invite link copied. Send it to your friend.");
    } catch (error) {
      input.focus();
      input.select();
      setLobbyStatus("Select the invite link and copy it to share.");
    }
  }

  function openInviteRoom() {
    if (!chessInvite || openingInvite || !window.ChaosClub.isSignedIn) return;
    openingInvite = true;
    if (showChessScreen()) joinGame(chessInvite);
  }

  $("#open-chess-game").addEventListener("click", () => {
    if (!showChessScreen()) return;
    resetRoom();
    setLobbyStatus("A room starts when your friend joins.");
  });
  $("#back-from-chess").addEventListener("click", leaveToLibrary);
  $("#play-chess-bot").addEventListener("click", startBotGame);
  $("#host-chess").addEventListener("click", () => hostGame());
  $("#join-chess").addEventListener("click", () => joinGame());
  $("#chess-room-code").addEventListener("keydown", (event) => {
    if (event.key === "Enter") joinGame();
  });
  $("#copy-chess-invite").addEventListener("click", copyInvite);
  $("#leave-chess").addEventListener("click", () => {
    resetRoom();
    setLobbyStatus("You left the game. Host a new room or join a friend.");
  });
  boardElement.addEventListener("click", (event) => {
    const squareButton = event.target.closest("[data-square]");
    if (squareButton) selectSquare(squareButton.dataset.square);
  });
  window.addEventListener("chaos-club:profile-ready", openInviteRoom);
  window.ChaosChessApp = Object.freeze({
    stop: resetRoom,
    hostForFriends,
    joinRoom: joinFriendRoom
  });
  openInviteRoom();
})();
