// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

struct KeyValue {
    string key;
    string value;
}

/// A web3:// site in resource-request mode (ERC-5219): `request` answers a status, a body and headers; a body may go on in the chunks ERC-7617 names.
contract ResourceSite {
    function resolveMode() external pure returns (bytes32) {
        return "5219";
    }

    function request(string[] memory resource, KeyValue[] memory params) external pure returns (uint16 statusCode, bytes memory body, KeyValue[] memory headers) {
        if (resource.length == 0) {
            return (200, bytes("<!doctype html><title>resource</title><h1>resource requests</h1><p>Read from a contract that answers request().</p>"), one("content-type", "text/html; charset=utf-8"));
        }
        bytes32 first = keccak256(bytes(resource[0]));
        if (first == keccak256("echo")) {
            bytes memory text = "params:";
            for (uint256 i = 0; i < params.length; i++) {
                text = bytes.concat(text, bytes(" "), bytes(params[i].key), bytes("="), bytes(params[i].value));
            }
            return (200, text, one("content-type", "text/plain; charset=utf-8"));
        }
        if (first == keccak256("teapot")) {
            return (418, bytes("short and stout"), one("content-type", "text/plain; charset=utf-8"));
        }
        if (first == keccak256("chunked")) {
            return chunk(resource.length > 1 ? resource[1] : "0");
        }
        return (404, bytes("There is nothing at this path."), one("content-type", "text/plain; charset=utf-8"));
    }

    /// Three chunks of one hundred letters each, `a`, `b` and `c`, the first two naming the next.
    function chunk(string memory index) internal pure returns (uint16, bytes memory, KeyValue[] memory) {
        bytes32 which = keccak256(bytes(index));
        if (which == keccak256("0")) return (200, letters(0x61), two("content-type", "text/plain; charset=utf-8", "web3-next-chunk", "/chunked/1"));
        if (which == keccak256("1")) return (200, letters(0x62), two("content-type", "text/plain; charset=utf-8", "web3-next-chunk", "/chunked/2"));
        return (200, letters(0x63), one("content-type", "text/plain; charset=utf-8"));
    }

    function letters(uint8 letter) internal pure returns (bytes memory text) {
        text = new bytes(100);
        for (uint256 i = 0; i < 100; i++) text[i] = bytes1(letter);
    }

    function one(string memory key, string memory value) internal pure returns (KeyValue[] memory list) {
        list = new KeyValue[](1);
        list[0] = KeyValue(key, value);
    }

    function two(string memory k1, string memory v1, string memory k2, string memory v2) internal pure returns (KeyValue[] memory list) {
        list = new KeyValue[](2);
        list[0] = KeyValue(k1, v1);
        list[1] = KeyValue(k2, v2);
    }
}
