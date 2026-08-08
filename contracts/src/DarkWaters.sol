// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {e, euint256, ebool, inco} from "@inco/lightning/src/Lib.sol";
import {DecryptionAttestation} from "@inco/lightning/src/lightning-parts/DecryptionAttester.types.sol";

/// @title Dark Waters — fully onchain 2-player Battleship on encrypted state
/// @notice Board state is an encrypted 64-bit bitmap (8x8 grid). Neither player nor
///         anyone reading the chain can see ship positions; only hit/miss results are
///         ever revealed, and only after a covalidator-attested decryption is verified.
contract DarkWaters {

    using e for euint256;
    using e for ebool;

    uint8 public constant GRID_SIZE = 8;
    uint8 public constant SHIP_CELLS = 9; // sizes 2 + 3 + 4
    uint256 public constant BOARD_MASK = 0xFFFFFFFFFFFFFFFF; // low 64 bits (8x8 grid)
    uint256 public constant TIMEOUT_BLOCKS = 300;

    enum Phase {
        WaitingForOpponent,
        PlacingShips,
        Playing,
        Finished
    }

    struct Game {
        address player1;
        address player2;
        address turn;
        address winner;
        Phase phase;
        uint256 lastActionBlock;
    }

    struct PendingShot {
        bool exists;
        address attacker;
        uint8 x;
        uint8 y;
        ebool isHit;
    }

    uint256 public nextGameId;
    mapping(uint256 => Game) public games;
    mapping(uint256 => mapping(address => euint256)) internal boards;
    mapping(uint256 => mapping(address => bool)) public boardCommitted;
    mapping(uint256 => mapping(address => bool)) public boardConfirmed;
    mapping(uint256 => mapping(address => ebool)) internal pendingBoardValid;
    mapping(uint256 => mapping(address => uint8)) public hitsTaken;
    mapping(uint256 => mapping(address => uint256)) public shotsFired;
    mapping(uint256 => PendingShot) internal pendingShot;

    event GameCreated(uint256 indexed gameId, address indexed player1);
    event GameJoined(uint256 indexed gameId, address indexed player2);
    event BoardCommitted(uint256 indexed gameId, address indexed player, bytes32 validHandle);
    event BoardConfirmed(uint256 indexed gameId, address indexed player);
    event ShotFired(uint256 indexed gameId, address indexed attacker, uint8 x, uint8 y, bytes32 resultHandle);
    event ShotResolved(uint256 indexed gameId, address indexed attacker, uint8 x, uint8 y, bool hit);
    event GameWon(uint256 indexed gameId, address indexed winner, bool byTimeout);

    error WrongPhase();
    error NotAPlayer();
    error AlreadyCommitted();
    error AlreadyConfirmed();
    error NotCommitted();
    error CellOutOfRange();
    error CellAlreadyFired();
    error ShotPending();
    error NoPendingShot();
    error FeeNotPaid();
    error TimeoutNotReached();
    error SelfTimeoutClaim();

    function createGame() external returns (uint256 gameId) {
        gameId = nextGameId++;
        Game storage g = games[gameId];
        g.player1 = msg.sender;
        g.phase = Phase.WaitingForOpponent;
        g.lastActionBlock = block.number;
        emit GameCreated(gameId, msg.sender);
    }

    function joinGame(uint256 gameId) external {
        Game storage g = games[gameId];
        require(g.phase == Phase.WaitingForOpponent, WrongPhase());
        require(msg.sender != g.player1, NotAPlayer());
        g.player2 = msg.sender;
        g.phase = Phase.PlacingShips;
        g.lastActionBlock = block.number;
        emit GameJoined(gameId, msg.sender);
    }

    /// @notice Commits an encrypted 8x8 ship bitmap. Fee-metered (one new encrypted input).
    /// @dev Ship-cell count is validated on encrypted data: popcount(board) must equal
    ///      SHIP_CELLS. That check is revealed (not the board itself) and must be
    ///      finalized via confirmBoard with the resulting attestation.
    function commitBoard(uint256 gameId, bytes calldata encryptedBitmap) external payable {
        Game storage g = games[gameId];
        require(g.phase == Phase.PlacingShips, WrongPhase());
        _requirePlayer(g);
        require(!boardCommitted[gameId][msg.sender], AlreadyCommitted());
        require(msg.value >= inco.getFee(), FeeNotPaid());

        euint256 board = e.newEuint256(encryptedBitmap, msg.sender);
        board = board.and(BOARD_MASK);
        board.allowThis();
        boards[gameId][msg.sender] = board;
        boardCommitted[gameId][msg.sender] = true;

        ebool valid = _popcount64(board).eq(uint256(SHIP_CELLS));
        valid.reveal();
        pendingBoardValid[gameId][msg.sender] = valid;

        g.lastActionBlock = block.number;
        emit BoardCommitted(gameId, msg.sender, ebool.unwrap(valid));
    }

    /// @notice The handle a player (or their frontend) must request an attested
    ///         decryption for after commitBoard, to then call confirmBoard.
    function pendingBoardValidHandle(uint256 gameId, address player) external view returns (bytes32) {
        return ebool.unwrap(pendingBoardValid[gameId][player]);
    }

    /// @notice The handle to request an attested decryption for after fire(), to
    ///         then call resolveFire.
    function pendingShotHandle(uint256 gameId) external view returns (bytes32) {
        return ebool.unwrap(pendingShot[gameId].isHit);
    }

    /// @notice Finalizes a board commit using the attested "ship count == 9" reveal.
    ///         Reverts if the attestation doesn't prove the board was valid.
    function confirmBoard(uint256 gameId, DecryptionAttestation calldata attestation, bytes[] calldata signatures)
        external
    {
        Game storage g = games[gameId];
        require(g.phase == Phase.PlacingShips, WrongPhase());
        _requirePlayer(g);
        require(boardCommitted[gameId][msg.sender], NotCommitted());
        require(!boardConfirmed[gameId][msg.sender], AlreadyConfirmed());

        e.requireEqual(pendingBoardValid[gameId][msg.sender], true, attestation, signatures);

        boardConfirmed[gameId][msg.sender] = true;
        g.lastActionBlock = block.number;
        emit BoardConfirmed(gameId, msg.sender);

        if (boardConfirmed[gameId][g.player1] && boardConfirmed[gameId][g.player2]) {
            g.phase = Phase.Playing;
            g.turn = g.player1;
        }
    }

    /// @notice Fires at (x, y) on the opponent's board. Computes hit/miss on encrypted
    ///         state and reveals only that ebool result — never the board.
    function fire(uint256 gameId, uint8 x, uint8 y) external {
        Game storage g = games[gameId];
        require(g.phase == Phase.Playing, WrongPhase());
        require(msg.sender == g.turn, NotAPlayer());
        require(x < GRID_SIZE && y < GRID_SIZE, CellOutOfRange());
        require(!pendingShot[gameId].exists, ShotPending());

        uint256 bit = uint256(1) << (y * GRID_SIZE + x);
        require(shotsFired[gameId][msg.sender] & bit == 0, CellAlreadyFired());
        shotsFired[gameId][msg.sender] |= bit;

        address opponent = _opponent(g, msg.sender);
        ebool isHit = boards[gameId][opponent].and(bit).ne(uint256(0));
        isHit.reveal();

        pendingShot[gameId] = PendingShot({exists: true, attacker: msg.sender, x: x, y: y, isHit: isHit});
        g.lastActionBlock = block.number;
        emit ShotFired(gameId, msg.sender, x, y, ebool.unwrap(isHit));
    }

    /// @notice Finalizes the pending shot using the attested hit/miss reveal, updates
    ///         state, and checks for a win. Callable by anyone once the result is public.
    function resolveFire(
        uint256 gameId,
        bool hit,
        DecryptionAttestation calldata attestation,
        bytes[] calldata signatures
    ) external {
        Game storage g = games[gameId];
        require(g.phase == Phase.Playing, WrongPhase());
        PendingShot memory shot = pendingShot[gameId];
        require(shot.exists, NoPendingShot());

        e.requireEqual(shot.isHit, hit, attestation, signatures);

        address defender = _opponent(g, shot.attacker);
        if (hit) {
            hitsTaken[gameId][defender] += 1;
        }
        delete pendingShot[gameId];
        emit ShotResolved(gameId, shot.attacker, shot.x, shot.y, hit);

        if (hitsTaken[gameId][defender] == SHIP_CELLS) {
            g.phase = Phase.Finished;
            g.winner = shot.attacker;
            emit GameWon(gameId, shot.attacker, false);
        } else {
            g.turn = defender;
        }
        g.lastActionBlock = block.number;
    }

    /// @notice Claims a win if the opponent has stalled past TIMEOUT_BLOCKS.
    function claimTimeout(uint256 gameId) external {
        Game storage g = games[gameId];
        require(g.phase == Phase.PlacingShips || g.phase == Phase.Playing, WrongPhase());
        _requirePlayer(g);
        require(block.number > g.lastActionBlock + TIMEOUT_BLOCKS, TimeoutNotReached());

        if (g.phase == Phase.Playing) {
            require(msg.sender != g.turn, SelfTimeoutClaim());
        } else {
            require(boardConfirmed[gameId][msg.sender], SelfTimeoutClaim());
        }

        g.phase = Phase.Finished;
        g.winner = msg.sender;
        emit GameWon(gameId, msg.sender, true);
    }

    function _opponent(Game storage g, address player) internal view returns (address) {
        return player == g.player1 ? g.player2 : g.player1;
    }

    function _requirePlayer(Game storage g) internal view {
        require(msg.sender == g.player1 || msg.sender == g.player2, NotAPlayer());
    }

    /// @dev SWAR popcount over the low 64 bits of an euint256, entirely on encrypted data.
    /// @dev The final `>> 56` isolates the top byte of a *64-bit* register: on the classic
    ///      uint64 CPU register this happens implicitly since bits beyond 63 don't exist, but
    ///      euint256 is 256 bits wide, so the high garbage from the multiply survives the shift
    ///      and must be masked off explicitly with `& 0xFF`.
    function _popcount64(euint256 x) internal returns (euint256) {
        x = x.sub(x.shr(uint256(1)).and(uint256(0x5555555555555555)));
        x = x.and(uint256(0x3333333333333333)).add(x.shr(uint256(2)).and(uint256(0x3333333333333333)));
        x = x.add(x.shr(uint256(4))).and(uint256(0x0f0f0f0f0f0f0f0f));
        x = x.mul(uint256(0x0101010101010101)).shr(uint256(56)).and(uint256(0xFF));
        return x;
    }

}
