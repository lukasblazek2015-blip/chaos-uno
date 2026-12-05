(function () {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const boardElement = $("#four-chess-board");
  const SEATS = FourPlayerChess.PLAYERS;
  const PIECES = {
    pawn: "♟",
    knight: "♞",
    bishop: "♝",
    rook: "♜",
    queen: "♛",
    king: "♚"
  };
  const inviteCode = new URLSearchParams(location.search).get("fourChess");
  let peer = null;
  let role = null;
  let game = null;
  let localSeat = null;
  let botTimer = null;
  let pendingMove = false;
  let selectedSquare = null;
  let legalTargets = [];
  let roomSettings = null;
  let connections = new Map();
  let assignedSeats = new Map();
  let invitePending = false;

  function profileName() {
    return window.ChaosClub.profile.username;
  }

  function setLobbyStatus(message, isError) {
    const status = $("#four-chess-lobby-status");
    status.textContent = message;
    status.classList.toggle("error", Boolean(isError));
  }

  function showScreen() {
    if (!window.ChaosClub.isSignedIn) return false;
    if (window.ChaosChessApp) window.ChaosChessApp.stop();
    $("#login-screen").classList.add("hidden");
    $("#games-screen").classList.add("hidden");
    $("#home-screen").classList.add("hidden");
    $("#game-screen").classList.add("hidden");
    $("#chess-screen").classList.add("hidden");
    $("#four-chess-screen").classList.remove("hidden");
    $("#manage-profile").classList.remove("hidden");
    window.scrollTo(0, 0);
    return true;
  }

  function resetRoom() {
    const previousPeer = peer;
    peer = null;
    role = null;
    game = null;
    localSeat = null;
    pendingMove = false;
    selectedSquare = null;
    legalTargets = [];
    roomSettings = null;
    connections.forEach((connection) => connection.close());
    connections = new Map();
    assignedSeats = new Map();
    clearTimeout(botTimer);
    botTimer = null;
    if (previousPeer) previousPeer.destroy();
    $("#four-chess-room-share").classList.add("hidden");
    $("#four-chess-invite-link").value = "";
    $("#four-chess-match").classList.add("hidden");
    $("#four-chess-lobby").classList.remove("hidden");
    boardElement.replaceChildren();
    $("#four-chess-last-move").textContent = "Make the first move.";
  }

  function leaveToLibrary() {
    resetRoom();
    $("#four-chess-screen").classList.add("hidden");
    $("#games-screen").classList.remove("hidden");
    $("#manage-profile").classList.remove("hidden");
    window.scrollTo(0, 0);
  }

  function createPeer(onReady) {
    if (typeof Peer === "undefined") {
      setLobbyStatus("PeerJS could not load. Check your internet connection and reload.", true);
      return null;
    }
    const nextPeer = new Peer();
    peer = nextPeer;
    nextPeer.on("error", (error) => {
      if (peer === nextPeer) setLobbyStatus(`Connection error: ${error.message || "could not connect"}`, true);
    });
    nextPeer.on("open", onReady);
    return nextPeer;
  }

  function inviteUrl(roomId) {
    const url = new URL(location.href);
    url.search = "";
    url.hash = "";
    url.searchParams.set("fourChess", roomId);
    return url.toString();
  }

  function showInvite(roomId) {
    $("#four-chess-invite-link").value = inviteUrl(roomId);
    $("#four-chess-room-share").classList.remove("hidden");
  }

  function getSeatsWithBots(botCount) {
    return SEATS.reduce((players, seat, index) => {
      if (index === 0) {
        players[seat] = { name: profileName(), bot: false };
      } else {
        players[seat] = { name: `Bot · ${seat}`, bot: index > 3 - botCount };
      }
      return players;
    }, {});
  }

  function startSoloGame() {
    if (!window.ChaosClub.isSignedIn) {
      setLobbyStatus("Sign in to play Four-Player Chess.", true);
      return;
    }
    resetRoom();
    role = "solo";
    localSeat = "north";
    game = FourPlayerChess.createGame(getSeatsWithBots(3));
    showMatch();
    render();
    scheduleBotTurn();
  }

  function startOnlineGame() {
    if (!roomSettings || role !== "host") return;
    const players = {};
    for (const seat of SEATS) {
      const humanConnection = [...assignedSeats.entries()].find((entry) => entry[1] === seat);
      if (seat === "north") {
        players[seat] = { name: profileName(), bot: false };
      } else if (humanConnection) {
        players[seat] = { name: humanConnection[0].playerName, bot: false };
      } else {
        players[seat] = { name: `Bot · ${seat}`, bot: true };
      }
    }
    game = FourPlayerChess.createGame(players);
    showMatch();
    render();
    broadcastState();
    scheduleBotTurn();
  }

  function showMatch() {
    $("#four-chess-lobby").classList.add("hidden");
    $("#four-chess-match").classList.remove("hidden");
  }

  function startHosting(invitees, botCount) {
    if (!window.ChaosClub.isSignedIn) {
      setLobbyStatus("Sign in to host a Four-Player Chess room.", true);
      return;
    }
    const recipients = Array.isArray(invitees) ? invitees : [];
    const bots = Number(botCount);
    if (!Number.isInteger(bots) || bots < 0 || bots > 3 ||
      recipients.length && recipients.length + bots !== 3 ||
      !recipients.length && bots > 2) {
      throw new Error("The host, invited friends, and bots must fill all four seats.");
    }
    resetRoom();
    role = "host";
    localSeat = "north";
    roomSettings = {
      humanCount: recipients.length ? recipients.length + 1 : SEATS.length - bots,
      botCount: bots
    };
    setLobbyStatus(`Opening a four-player room for ${recipients.length} friend${recipients.length === 1 ? "" : "s"} and ${bots} bot${bots === 1 ? "" : "s"}…`);
    const nextPeer = createPeer((roomId) => {
      if (peer !== nextPeer || role !== "host") return;
      showInvite(roomId);
      setLobbyStatus(recipients.length
        ? `Room ready. Waiting for ${recipients.length} invited friend${recipients.length === 1 ? "" : "s"}…`
        : `Room ready. Share the invite link with ${roomSettings.humanCount - 1} friend${roomSettings.humanCount === 2 ? "" : "s"}.`);
      nextPeer.on("connection", (connection) => attachConnection(connection, true));
      if (recipients.length) sendFriendInvites(recipients, roomId);
    });
    if (!nextPeer) role = null;
  }

  async function sendFriendInvites(recipients, roomId) {
    const createRequest = window.ChaosClub.createPlayRequest;
    if (typeof createRequest !== "function") {
      setLobbyStatus("Room ready, but friend requests are unavailable. Share the invite link instead.", true);
      return;
    }
    const results = await Promise.allSettled(
      recipients.map((username) => createRequest(username, roomId, "four-chess"))
    );
    if (role !== "host") return;
    const sent = results.filter((result) => result.status === "fulfilled").length;
    const errors = results
      .filter((result) => result.status === "rejected")
      .map((result) => result.reason instanceof Error ? result.reason.message : String(result.reason));
    if (sent === recipients.length) {
      setLobbyStatus(`Invites sent. Waiting for all ${recipients.length} friends to join.`);
    } else {
      setLobbyStatus(`Room ready; sent ${sent} of ${recipients.length} invites. ${errors.join("; ")}`, true);
    }
  }

  function attachConnection(connection, isHost) {
    connection.on("open", () => {
      if (!isHost) connection.send({ type: "hello", name: profileName() });
    });
    connection.on("data", (message) => {
      if (isHost) handleHostMessage(connection, message);
      else handleGuestMessage(message);
    });
    connection.on("close", () => {
      if (isHost) {
        assignedSeats.delete(connection);
        const seat = connection.playerSeat;
        if (seat) connections.delete(seat);
        if (!game) setLobbyStatus("A friend disconnected before the game started. Waiting for them to rejoin.", true);
        else setStatus(`${connection.playerName || "A player"} disconnected. The room host can end this game.`, true);
      } else {
        connections.delete("host");
        setLobbyStatus("The host disconnected. Leave the room to return to the lobby.", true);
        if (game) setStatus("The host disconnected. Leave the room to return to the lobby.", true);
      }
    });
    connection.on("error", (error) => setLobbyStatus(`Connection error: ${error.message}`, true));
  }

  function handleHostMessage(connection, message) {
    if (!message || typeof message !== "object") return;
    if (message.type === "hello" && role === "host" && !connection.playerSeat) {
      if (game) {
        connection.send({ type: "error", message: "This four-player game has already started." });
        connection.close();
        return;
      }
      const occupiedSeats = new Set([...assignedSeats.values()]);
      const seat = SEATS.slice(1, roomSettings.humanCount).find((candidate) => !occupiedSeats.has(candidate));
      if (!seat) {
        connection.send({ type: "error", message: "This four-player room is full." });
        connection.close();
        return;
      }
      connection.playerSeat = seat;
      connection.playerName = typeof message.name === "string" ? message.name.trim().slice(0, 18) || "Friend" : "Friend";
      assignedSeats.set(connection, seat);
      connections.set(seat, connection);
      connection.send({ type: "seat", seat });
      if (assignedSeats.size === roomSettings.humanCount - 1) startOnlineGame();
      else setLobbyStatus(`${assignedSeats.size + 1} of ${roomSettings.humanCount} people are connected.`);
      return;
    }
    if (message.type === "move" && game && connection.playerSeat) {
      if (game.turn !== connection.playerSeat) {
        connection.send({ type: "error", message: "It is not your turn." });
        return;
      }
      applyHostedMove(connection.playerSeat, message.from, message.to);
    }
  }

  function handleGuestMessage(message) {
    if (!message || typeof message !== "object") return;
    if (message.type === "seat" && SEATS.includes(message.seat)) {
      localSeat = message.seat;
      setLobbyStatus(`You are seated ${message.seat}. Waiting for the other players…`);
    } else if (message.type === "state") {
      if (!isValidGameState(message.game)) {
        setLobbyStatus("The host sent an invalid game state. Leave and rejoin the room.", true);
        return;
      }
      game = message.game;
      if (SEATS.includes(message.localSeat)) localSeat = message.localSeat;
      pendingMove = false;
      showMatch();
      render();
    } else if (message.type === "error") {
      setLobbyStatus(message.message, true);
      pendingMove = false;
      render();
    }
  }

  function isValidGameState(candidate) {
    return candidate &&
      Array.isArray(candidate.board) && candidate.board.length === FourPlayerChess.BOARD_SIZE &&
      candidate.board.every((row, rowIndex) => Array.isArray(row) && row.length === FourPlayerChess.BOARD_SIZE &&
        row.every((piece, col) => piece === null || (
          FourPlayerChess.isPlayable(rowIndex, col) &&
          piece && SEATS.includes(piece.seat) && FourPlayerChess.TYPES.includes(piece.type)
        ))) &&
      candidate.players && SEATS.every((seat) => candidate.players[seat] &&
        typeof candidate.players[seat].name === "string" &&
        typeof candidate.players[seat].eliminated === "boolean" &&
        typeof candidate.players[seat].bot === "boolean") &&
      SEATS.includes(candidate.turn) &&
      ["playing", "finished"].includes(candidate.status) &&
      Array.isArray(candidate.eliminated) && candidate.eliminated.every((seat) => SEATS.includes(seat)) &&
      Array.isArray(candidate.finishOrder) && candidate.finishOrder.every((seat) => SEATS.includes(seat));
  }

  function broadcastState() {
    if (!game) return;
    connections.forEach((connection, seat) => {
      if (connection.open) connection.send({ type: "state", game, localSeat: seat });
    });
  }

  function applyHostedMove(seat, from, to) {
    if (!game || role !== "host" && role !== "solo") return;
    try {
      game = FourPlayerChess.applyMove(game, from, to);
      selectedSquare = null;
      legalTargets = [];
      pendingMove = false;
      render();
      if (role === "host") broadcastState();
      scheduleBotTurn();
    } catch (error) {
      setStatus(`Move rejected: ${error.message}`, true);
      if (role === "host") broadcastState();
    }
  }

  function scheduleBotTurn() {
    clearTimeout(botTimer);
    botTimer = null;
    if (!game || game.status !== "playing" || !game.players[game.turn].bot) return;
    botTimer = setTimeout(playBotTurn, 550);
  }

  function playBotTurn() {
    botTimer = null;
    if (!game || game.status !== "playing" || !game.players[game.turn].bot) return;
    try {
      const move = FourPlayerChess.chooseBotMove(game);
      if (!move) throw new Error(`${game.turn} has no legal moves.`);
      applyHostedMove(game.turn, move.from, move.to);
    } catch (error) {
      setStatus(`Bot move failed: ${error.message}`, true);
    }
  }

  function setStatus(message, isError) {
    const status = $("#four-chess-status");
    status.textContent = message;
    status.classList.toggle("error", Boolean(isError));
  }

  function renderPlayers() {
    for (const seat of SEATS) {
      const card = $(`.four-chess-player[data-seat="${seat}"]`);
      const player = game.players[seat];
      card.querySelector("strong").textContent = player.name;
      const place = game.finishOrder.indexOf(seat);
      const eliminatedPlace = 4 - game.eliminated.indexOf(seat);
      const label = game.status === "finished"
        ? place === 0 ? "WINNER" : `${ordinal(place + 1)} PLACE`
        : player.eliminated ? `${ordinal(eliminatedPlace)} · OUT`
          : game.turn === seat ? seat === localSeat ? "YOUR TURN" : player.bot ? "BOT TURN" : "TO MOVE"
            : player.bot ? "BOT"
              : seat === localSeat ? "YOU"
                : "PLAYER";
      card.querySelector(".four-seat-turn").textContent = label;
      card.classList.toggle("active-player", game.status === "playing" && !player.eliminated && game.turn === seat);
      card.classList.toggle("eliminated-player", player.eliminated);
      card.classList.toggle("local-player", seat === localSeat);
    }
  }

  function ordinal(place) {
    if (place === 1) return "1ST";
    if (place === 2) return "2ND";
    if (place === 3) return "3RD";
    return `${place}TH`;
  }

  function renderStatus() {
    if (game.status === "finished") {
      const winner = game.winner ? game.players[game.winner].name : "Nobody";
      const places = game.finishOrder
        .map((seat, index) => `${index + 1}. ${game.players[seat].name}`)
        .join(" · ");
      setStatus(`${winner} wins! ${places}`);
      return;
    }
    const player = game.players[game.turn];
    if (game.players[game.turn].bot) {
      setStatus(`${player.name} is thinking…`);
    } else if (game.turn === localSeat) {
      setStatus(FourPlayerChess.isInCheck(game, localSeat)
        ? "You are in check. Make a legal escape."
        : `Your move from the ${localSeat} side.`);
    } else {
      setStatus(`${player.name} (${game.turn}) to move${FourPlayerChess.isInCheck(game, game.turn) ? " · IN CHECK" : ""}.`);
    }
  }

  function renderBoard() {
    const canMove = Boolean(game.status === "playing" && game.turn === localSeat && !pendingMove &&
      (role === "solo" || role === "host" || connections.get("host")?.open));
    const targets = new Set(legalTargets);
    const cells = [];
    for (let row = 0; row < FourPlayerChess.BOARD_SIZE; row += 1) {
      for (let col = 0; col < FourPlayerChess.BOARD_SIZE; col += 1) {
        if (!FourPlayerChess.isPlayable(row, col)) {
          cells.push('<span class="four-chess-void" aria-hidden="true"></span>');
          continue;
        }
        const square = FourPlayerChess.toSquare(row, col);
        const piece = game.board[row][col];
        const classes = ["four-chess-square", (row + col) % 2 ? "four-dark-square" : "four-light-square"];
        if (piece) classes.push("occupied-square");
        if (selectedSquare === square) classes.push("selected-square");
        if (targets.has(square)) classes.push("legal-square");
        if (game.lastMove && (square === game.lastMove.from || square === game.lastMove.to)) classes.push("last-square");
        if (piece && piece.type === "king" && FourPlayerChess.isInCheck(game, piece.seat)) classes.push("king-threatened");
        const label = piece ? `${piece.seat} player's ${piece.type}` : "empty";
        const token = piece
          ? `<span class="four-piece-token ${piece.seat}-piece" aria-hidden="true">${PIECES[piece.type]}</span>`
          : "";
        const fileLabel = row === 13 ? FourPlayerChess.FILES[col] : "";
        const rankLabel = col === 0 ? String(14 - row) : "";
        cells.push(`<button type="button" class="${classes.join(" ")}" data-square="${square}" data-file="${fileLabel}" data-rank="${rankLabel}" role="gridcell" aria-label="${square}, ${label}" aria-disabled="${!canMove}">${token}</button>`);
      }
    }
    boardElement.innerHTML = cells.join("");
  }

  function render() {
    if (!game) return;
    renderStatus();
    renderPlayers();
    renderBoard();
    if (game.lastMove) {
      $("#four-chess-last-move").textContent =
        `${game.players[game.lastMove.seat].name}: ${game.lastMove.from} → ${game.lastMove.to}${game.lastMove.capture ? " · capture" : ""}${game.lastMove.promotion ? ` · promoted to ${game.lastMove.promotion}` : ""}`;
    }
  }

  function selectSquare(square) {
    if (!game || pendingMove || game.status !== "playing" || game.turn !== localSeat ||
      !(role === "solo" || role === "host" || connections.get("host")?.open)) return;
    const piece = FourPlayerChess.pieceAt(game, square);
    if (selectedSquare && legalTargets.includes(square)) {
      requestMove(selectedSquare, square);
      return;
    }
    if (piece && piece.seat === localSeat) {
      selectedSquare = square;
      legalTargets = FourPlayerChess.getLegalMoves(game, square);
    } else {
      selectedSquare = null;
      legalTargets = [];
    }
    render();
  }

  function requestMove(from, to) {
    if (!game || game.turn !== localSeat) return;
    if (role === "solo" || role === "host") {
      applyHostedMove(localSeat, from, to);
    } else if (role === "guest" && connections.get("host")?.open) {
      pendingMove = true;
      connections.get("host").send({ type: "move", from, to });
      render();
    }
  }

  function hostOnlineGame() {
    const botCount = Number($("#four-chess-host-bots").value);
    startHosting([], botCount);
  }

  function joinRoom(roomId) {
    const code = String(roomId || $("#four-chess-room-code").value).trim();
    if (!code) {
      setLobbyStatus("Enter your friend's room code first.", true);
      return;
    }
    if (!showScreen()) {
      setLobbyStatus("Sign in to join Four-Player Chess.", true);
      return;
    }
    resetRoom();
    role = "guest";
    setLobbyStatus("Connecting to your friend's room…");
    const nextPeer = createPeer(() => {
      if (peer !== nextPeer || role !== "guest") return;
      const connection = nextPeer.connect(code, { reliable: true });
      connections.set("host", connection);
      attachConnection(connection, false);
    });
    if (!nextPeer) role = null;
  }

  async function copyInvite() {
    const input = $("#four-chess-invite-link");
    try {
      await navigator.clipboard.writeText(input.value);
      setLobbyStatus("Invite link copied. Send it to your friends.");
    } catch (error) {
      input.focus();
      input.select();
      setLobbyStatus("Select the invite link and copy it to share.");
    }
  }

  function openInviteRoom() {
    if (!inviteCode || invitePending || !window.ChaosClub.isSignedIn) return;
    invitePending = true;
    joinRoom(inviteCode);
  }

  $("#open-four-chess-game").addEventListener("click", () => {
    if (!showScreen()) return;
    resetRoom();
    setLobbyStatus("Play solo with bots or invite up to three friends.");
  });
  $("#back-from-four-chess").addEventListener("click", leaveToLibrary);
  $("#play-four-chess-bots").addEventListener("click", startSoloGame);
  $("#host-four-chess").addEventListener("click", hostOnlineGame);
  $("#join-four-chess").addEventListener("click", () => joinRoom());
  $("#four-chess-room-code").addEventListener("keydown", (event) => {
    if (event.key === "Enter") joinRoom();
  });
  $("#copy-four-chess-invite").addEventListener("click", copyInvite);
  $("#leave-four-chess").addEventListener("click", () => {
    resetRoom();
    setLobbyStatus("You left the game. Start a new table or join a friend.");
  });
  boardElement.addEventListener("click", (event) => {
    const square = event.target.closest("[data-square]");
    if (square) selectSquare(square.dataset.square);
  });
  window.addEventListener("chaos-club:profile-ready", openInviteRoom);
  window.FourChessApp = Object.freeze({
    stop: resetRoom,
    hostForFriends(invitees, botCount) {
      if (!Array.isArray(invitees) || invitees.length < 1 || invitees.length > 3) {
        throw new Error("Choose one to three friends for a four-player room.");
      }
      if (!showScreen()) throw new Error("Sign in before creating a Four-Player Chess room.");
      startHosting(invitees, botCount);
    },
    joinRoom
  });
  openInviteRoom();
})();
