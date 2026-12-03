/**
 * Solidity 解析器边界补测：modifier、用户定义值类型（`type X is …`）、
 * error 声明、receive/fallback 特殊函数与跨行块注释。
 *
 * 既有 Solidity 测试覆盖 contract/function/event/struct/constructor 主路径；
 * 本文件补齐 solidityPushContractMember 的成员分支与 solidityScan 的
 * 块注释跨行状态。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSymbols } from '../src/symbols.js'

test('Solidity：modifier 与 type…is 登记为合约成员', () => {
  const code = [
    'pragma solidity ^0.8.24;',
    'contract Guard {',
    '    address private owner;',
    '    modifier onlyOwner {',
    '        require(msg.sender == owner);',
    '        _;',
    '    }',
    '    type Wei is uint256;',
    '    error TransferFailed(address from);',
    '    receive() external payable { }',
    '    fallback() external { }',
    '}',
  ].join('\n')
  const symbols = extractSymbols(code, 'solidity')
  const byName = new Map(symbols.map(s => [s.name, s]))
  const modifier = byName.get('onlyOwner')
  assert.equal(modifier.kind, 'method', 'modifier 记为方法')
  assert.equal(modifier.parent, 'Guard')
  assert.equal(modifier.endLine, 7, 'modifier 体按花括号配平')
  const wei = byName.get('Wei')
  assert.equal(wei.kind, 'type', '用户定义值类型记 type')
  assert.equal(wei.parent, 'Guard')
  assert.equal(wei.endLine, 8, 'type…is 声明止于本行')
  const failed = byName.get('TransferFailed')
  assert.equal(failed.kind, 'type', 'error 与 event 同口径记 type')
  assert.equal(failed.parent, 'Guard')
  const receive = byName.get('receive')
  assert.equal(receive.kind, 'method')
  assert.equal(receive.parent, 'Guard')
  assert.equal(byName.get('fallback').kind, 'method')
})

test('Solidity：跨行块注释不破坏成员扫描', () => {
  const code = [
    'contract Vault {',
    '    /* 价值上限',
    '       说明：可调 */',
    '    uint256 public cap;',
    '    function deposit() external { }',
    '}',
  ].join('\n')
  const symbols = extractSymbols(code, 'solidity')
  const byName = new Map(symbols.map(s => [s.name, s]))
  assert.ok(byName.get('Vault'), '合约正常登记')
  assert.equal(byName.get('deposit').parent, 'Vault', '块注释后的成员正常归属')
  assert.ok(!byName.has('说明'), '注释内容不登记')
})
