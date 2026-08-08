// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IncoTest} from "@inco/lightning/src/test/IncoTest.sol";
import {ebool, inco} from "@inco/lightning/src/Lib.sol";
import {DecryptionAttestation} from "@inco/lightning/src/lightning-parts/DecryptionAttester.types.sol";
import {DarkWaters} from "../src/DarkWaters.sol";

contract DarkWatersTest is IncoTest {

    DarkWaters dw;

    // 9 cells: sizes 4 (row0, cols0-3), 3 (row2, cols0-2), 2 (row4, cols0-1)
    uint8[9] aliceShipCells = [0, 1, 2, 3, 16, 17, 18, 32, 33];
    // same shapes, shifted 4 columns right so they never collide with alice's cells
    uint8[9] bobShipCells = [4, 5, 6, 7, 20, 21, 22, 36, 37];
    // 8 cells on row 6 — guaranteed empty on both boards above, used for "miss" shots
    uint8[8] safeMissCells = [48, 49, 50, 51, 52, 53, 54, 55];

    function setUp() public override {
        super.setUp();
        dw = new DarkWaters();
        vm.deal(address(this), 1 ether);
        vm.deal(alice, 1 ether);
        vm.deal(bob, 1 ether);
    }

    // ============ helpers ============

    function _bitmapOf(uint8[9] memory cells) internal pure returns (uint256 bitmap) {
        for (uint256 i = 0; i < cells.length; i++) {
            bitmap |= (uint256(1) << cells[i]);
        }
    }

    function _xy(uint8 idx) internal pure returns (uint8 x, uint8 y) {
        x = idx % 8;
        y = idx / 8;
    }

    function _createAndJoin() internal returns (uint256 gameId) {
        vm.prank(alice);
        gameId = dw.createGame();
        vm.prank(bob);
        dw.joinGame(gameId);
    }

    function _commitAndConfirm(uint256 gameId, address player, uint256 boardBitmap) internal {
        bytes memory ct = fakePrepareEuint256Ciphertext(boardBitmap, player, address(dw));
        uint256 fee = inco.getFee();
        vm.prank(player);
        dw.commitBoard{value: fee}(gameId, ct);
        processAllOperations();

        bytes32 handle = dw.pendingBoardValidHandle(gameId, player);
        (DecryptionAttestation memory attestation, bytes[] memory signatures) =
            getDecryptionAttestation(player, HandleWithProof({handle: handle, proof: _emptyAllowanceProof()}));

        vm.prank(player);
        dw.confirmBoard(gameId, attestation, signatures);
    }

    function _setUpPlayingGame() internal returns (uint256 gameId) {
        gameId = _createAndJoin();
        _commitAndConfirm(gameId, alice, _bitmapOf(aliceShipCells));
        _commitAndConfirm(gameId, bob, _bitmapOf(bobShipCells));
    }

    function _fireAndResolve(uint256 gameId, address attacker, uint8 idx) internal returns (bool hit) {
        (uint8 x, uint8 y) = _xy(idx);
        vm.prank(attacker);
        dw.fire(gameId, x, y);
        processAllOperations();

        bytes32 handle = dw.pendingShotHandle(gameId);
        hit = getBoolValue(ebool.wrap(handle));

        (DecryptionAttestation memory attestation, bytes[] memory signatures) =
            getDecryptionAttestation(attacker, HandleWithProof({handle: handle, proof: _emptyAllowanceProof()}));

        dw.resolveFire(gameId, hit, attestation, signatures);
    }

    // ============ tests ============

    function testFullGameFlowToWin() public {
        uint256 gameId = _setUpPlayingGame();

        for (uint256 i = 0; i < aliceShipCells.length; i++) {
            bool hit = _fireAndResolve(gameId, alice, bobShipCells[i]);
            assertTrue(hit, "alice should hit every one of bob's ship cells");

            if (i < aliceShipCells.length - 1) {
                bool bobHit = _fireAndResolve(gameId, bob, safeMissCells[i]);
                assertFalse(bobHit, "bob should miss on empty cells");
            }
        }

        (,,, address winner, DarkWaters.Phase phase,) = dw.games(gameId);
        assertEq(uint8(phase), uint8(DarkWaters.Phase.Finished));
        assertEq(winner, alice);
        assertEq(dw.hitsTaken(gameId, bob), dw.SHIP_CELLS());
    }

    function testHitAndMissOnEncryptedBitmap() public {
        uint256 gameId = _setUpPlayingGame();

        bool hit = _fireAndResolve(gameId, alice, bobShipCells[0]);
        assertTrue(hit);
        assertEq(dw.hitsTaken(gameId, bob), 1);

        bool bobHit = _fireAndResolve(gameId, bob, safeMissCells[0]);
        assertFalse(bobHit);
        assertEq(dw.hitsTaken(gameId, alice), 0);
    }

    function testFireOutOfTurnReverts() public {
        uint256 gameId = _setUpPlayingGame();

        // alice goes first; bob firing now is out of turn
        vm.prank(bob);
        vm.expectRevert(DarkWaters.NotAPlayer.selector);
        dw.fire(gameId, 0, 0);
    }

    function testDoubleFireSameCellReverts() public {
        uint256 gameId = _setUpPlayingGame();

        uint8 target = safeMissCells[0];
        _fireAndResolve(gameId, alice, target); // alice's turn 1, then bob fires
        _fireAndResolve(gameId, bob, safeMissCells[1]); // bob's turn, back to alice

        (uint8 x, uint8 y) = _xy(target);
        vm.prank(alice);
        vm.expectRevert(DarkWaters.CellAlreadyFired.selector);
        dw.fire(gameId, x, y);
    }

    function testInvalidBoardCommitRejected() public {
        uint256 gameId = _createAndJoin();

        // only 8 ship cells instead of the required 9 (SHIP_CELLS)
        uint256 invalidBitmap = (uint256(1) << 0) | (uint256(1) << 1) | (uint256(1) << 2) | (uint256(1) << 3)
            | (uint256(1) << 16) | (uint256(1) << 17) | (uint256(1) << 18) | (uint256(1) << 32);

        bytes memory ct = fakePrepareEuint256Ciphertext(invalidBitmap, alice, address(dw));
        uint256 fee = inco.getFee();
        vm.prank(alice);
        dw.commitBoard{value: fee}(gameId, ct);
        processAllOperations();

        bytes32 handle = dw.pendingBoardValidHandle(gameId, alice);
        (DecryptionAttestation memory attestation, bytes[] memory signatures) =
            getDecryptionAttestation(alice, HandleWithProof({handle: handle, proof: _emptyAllowanceProof()}));

        vm.prank(alice);
        vm.expectRevert();
        dw.confirmBoard(gameId, attestation, signatures);
    }

    function testTimeoutClaim() public {
        uint256 gameId = _setUpPlayingGame();

        // it's alice's turn; too early to claim
        vm.prank(bob);
        vm.expectRevert(DarkWaters.TimeoutNotReached.selector);
        dw.claimTimeout(gameId);

        vm.roll(block.number + dw.TIMEOUT_BLOCKS() + 1);

        // alice stalled on her turn; bob claims the win
        vm.prank(bob);
        dw.claimTimeout(gameId);

        (,,, address winner, DarkWaters.Phase phase,) = dw.games(gameId);
        assertEq(uint8(phase), uint8(DarkWaters.Phase.Finished));
        assertEq(winner, bob);
    }

}
