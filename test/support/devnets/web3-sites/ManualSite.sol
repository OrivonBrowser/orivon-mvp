// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// A web3:// site in manual mode (ERC-6860): the path and query arrive as raw calldata and the page goes back as ABI `bytes`.
contract ManualSite {
    function resolveMode() external pure returns (bytes32) {
        return "manual";
    }

    fallback(bytes calldata path) external returns (bytes memory) {
        bytes32 hash = keccak256(path);
        if (hash == keccak256("/")) return abi.encode(bytes("<!doctype html><title>manual</title><h1>manual mode</h1><p>Read from a contract that answers raw calldata.</p>"));
        if (hash == keccak256("/note.txt")) return abi.encode(bytes("a note from the contract"));
        if (hash == keccak256("/echo?a=1&b=two")) return abi.encode(bytes(string.concat("you asked for ", string(path))));
        revert("no such path");
    }
}
