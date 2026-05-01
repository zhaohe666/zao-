'use strict';

const express  = require('express');
const http     = require('http');
const { WebSocketServer } = require('ws');
const StellarSdk = require('@stellar/stellar-sdk');
const bip39    = require('bip39');
const crypto   = require('crypto');
const path     = require('path');

const app    = express();
const server = http.createServer(app);
const wss    = new WebSocketServer({ server });

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ── stellar-sdk v10/v11/v12 compatibility ─────────────────────────────────────
const HorizonServer = (StellarSdk.Horizon && StellarSdk.Horizon.Server)
  ? StellarSdk.Horizon.Server
  : StellarSdk.Server;
const { Keypair, TransactionBuilder, Operation, Asset, Memo } = StellarSdk;

// ── SLIP-0010 Ed25519 key derivation (matches bip_utils.Bip32Ed25519Slip) ─────
function slip10Master(seed) {
  const I = crypto.createHmac('sha512', Buffer.from('ed25519 seed', 'utf8'))
    .update(seed).digest();
  return { key: I.slice(0, 32), chainCode: I.slice(32) };
}

function slip10HardenedChild(parent, index) {
  // All Ed25519 SLIP-0010 derivations must be hardened
  const data = Buffer.alloc(37);
  data[0] = 0x00;
  parent.key.copy(data, 1);
  data.writeUInt32BE((0x80000000 + index) >>> 0, 33);
  const I = crypto.createHmac('sha512', parent.chainCode).update(data).digest();
  return { key: I.slice(0, 32), chainCode: I.slice(32) };
}

function deriveKeypair(mnemonic) {
  const m = mnemonic.trim();
  if (!bip39.validateMnemonic(m)) throw new Error('无效的助记词');
  const seed = bip39.mnemonicToSeedSync(m); // 64 bytes, no passphrase
  let node = slip10Master(seed);
  node = slip10HardenedChild(node, 44);      // m/44'
  node = slip10HardenedChild(node, 314159);  // m/44'/314159'
  node = slip10HardenedChild(node, 0);       // m/44'/314159'/0'
  return Keypair.fromRawEd25519Seed(node.key);
}

// ── Horizon helpers ───────────────────────────────────────────────────────────
function parseServers(raw) {
  return raw.split('\n')
    .map(u => u.trim()).filter(Boolean)
    .map(u => u.startsWith('http') ? u : `http://${u}`)
    .map(u => new HorizonServer(u.replace(/\/+$/, ''), { allowHttp: true }));
}

async function serverAlive(servers) {
  try { await servers[0].ledgers().limit(1).call(); return true; }
  catch { return false; }
}

async function getClaimables(server, addr) {
  try {
    const res = await server.claimableBalances().claimant(addr).limit(200).call();
    return res.records || [];
  } catch { return []; }
}

function chooseClaimable(records, addr) {
  const now = new Date();
  // First pass: immediately claimable
  for (const c of records) {
    for (const cl of (c.claimants || [])) {
      if (cl.destination !== addr) continue;
      const pred = cl.predicate || {};
      if (pred.unconditional) return c;
      if (pred.not?.abs_before && new Date(pred.not.abs_before) <= now) return c;
    }
  }
  // Second pass: earliest future unlock
  let earliest = null;
  for (const c of records) {
    for (const cl of (c.claimants || [])) {
      if (cl.destination !== addr) continue;
      const t = cl.predicate?.not?.abs_before;
      if (t) {
        const dt = new Date(t);
        if (!earliest || dt < earliest.dt) earliest = { dt, c };
      }
    }
  }
  return earliest?.c || null;
}

async function buildSignedTx(servers, p, idx) {
  const srv = servers[idx % servers.length];
  try {
    const feeAcc = await srv.loadAccount(p.feeKp.publicKey());
    const maxTs  = p.scheduleTs
      ? Math.floor(p.scheduleTs + p.timeoutSec)
      : Math.floor(Date.now() / 1000 + p.timeoutSec);

    const txb = new TransactionBuilder(feeAcc, {
      fee: String(p.baseFee),
      networkPassphrase: 'Pi Network',
      timebounds: { minTime: 0, maxTime: maxTs },
    });

    txb.addOperation(Operation.claimClaimableBalance({
      balanceId: p.unlockId,
      source: p.claimantKp.publicKey(),
    }));

    txb.addOperation(Operation.payment({
      destination: p.destAddr,
      asset: Asset.native(),
      amount: p.amount,
      source: p.claimantKp.publicKey(),
    }));

    txb.addMemo(Memo.text(p.memoText || ''));

    const tx = txb.build();
    tx.sign(p.claimantKp);
    tx.sign(p.feeKp);
    return { feePayer: p.feeKp.publicKey(), tx };
  } catch { return null; }
}

async function submitTx(servers, prep, idx) {
  const srv = servers[idx % servers.length];
  try {
    const resp = await srv.submitTransaction(prep.tx);
    return { feePayer: prep.feePayer, success: true, hash: resp.hash };
  } catch (e) {
    let msg = e.message || String(e);
    if (e.response?.data?.extras?.result_codes) {
      msg = JSON.stringify(e.response.data.extras.result_codes);
    }
    return { feePayer: prep.feePayer, success: false, error: msg };
  }
}

// ── Timed burst ───────────────────────────────────────────────────────────────
async function waitUntil(ts, onTick) {
  return new Promise(resolve => {
    const tick = () => {
      const diff = ts - Date.now() / 1000;
      if (diff <= 0) { resolve(); return; }
      onTick(diff);
      setTimeout(tick, diff > 0.1 ? 40 : 1);
    };
    tick();
  });
}

async function burstSubmit(prebuilt, executeTs, servers, send) {
  const log = (t, c) => send({ type: 'log', text: t, color: c });
  const waitMs = (executeTs - Date.now() / 1000) * 1000;

  if (waitMs > 0) {
    log(`[定时器] 等待 ${(waitMs / 1000).toFixed(2)} 秒...`, 'warn');
    await waitUntil(executeTs, diff => send({ type: 'tick', diff }));
  } else {
    log('[定时器] 立即执行。', 'warn');
  }

  send({ type: 'fire' });
  log(`[行动] 爆发提交！${servers.length} 个服务器 × ${prebuilt.length} 笔交易`, 'ok');

  const results = await Promise.all(
    prebuilt.map((p, i) => submitTx(servers, p, i))
  );

  let ok = 0;
  for (const r of results) {
    if (r.success) ok++;
    log(
      `> ...${r.feePayer.slice(-5)}: ${r.success ? '成功' : '失败'}` +
      (r.hash  ? ` (${r.hash.slice(0, 8)})` : '') +
      (r.error ? ` — ${r.error.slice(0, 60)}` : ''),
      r.success ? 'ok' : 'err',
    );
  }
  log(`[完成] ${ok} / ${prebuilt.length} 成功。`, ok > 0 ? 'ok' : 'err');
}

// ── Per-wallet logic ──────────────────────────────────────────────────────────
async function processWallet(mnemonic, servers, feePairs, cfg, initialTs, send) {
  const log = (t, c) => send({ type: 'log', text: t, color: c });

  let kp;
  try { kp = deriveKeypair(mnemonic); }
  catch (e) { log(`无效的助记词: ${e.message}`, 'err'); return; }

  log(`\n[钱包] ${kp.publicKey()}`, 'ok');

  const records = await getClaimables(servers[0], kp.publicKey());
  const chosen  = chooseClaimable(records, kp.publicKey());
  if (!chosen) { log('没有找到可申领的余额', 'err'); return; }

  let executeTs = initialTs;

  if (cfg.autoDetect) {
    let detectedUtc = null;
    for (const cl of (chosen.claimants || [])) {
      if (cl.destination === kp.publicKey() && cl.predicate?.not?.abs_before) {
        detectedUtc = new Date(cl.predicate.not.abs_before);
        break;
      }
    }
    if (detectedUtc) {
      const cb = parseFloat(cfg.callBefore) || 0;
      const newTs = detectedUtc.getTime() / 1000 - cb;
      if (newTs > Date.now() / 1000) {
        executeTs = newTs;
        log(`[自动] 发现时间锁: ${detectedUtc.toLocaleString('zh-CN')}`, 'warn');
        send({ type: 'schedule', executeTs, label: detectedUtc.toLocaleString('zh-CN') });
      } else {
        executeTs = Date.now() / 1000;
        log('[自动] 时间锁已过期，立即执行。', 'ok');
      }
    } else {
      executeTs = Date.now() / 1000;
      log('[自动] 无时间锁，立即执行。', 'ok');
    }
  }

  const rawAmt = parseFloat(chosen.amount) - 1.0;
  if (!rawAmt || rawAmt <= 0) { log('金额无效（扣除 1 Pi 后为零）', 'err'); return; }
  const amount = rawAmt.toFixed(7);

  log(`[金额] ${chosen.amount} → 发送 ${amount} Pi  (ID: ${chosen.id.slice(0, 12)}...)`);
  log(`[准备] 为 ${feePairs.length} 个付费账户签名...`);

  const prebuilt = (await Promise.all(
    feePairs.map((fp, i) => buildSignedTx(servers, {
      unlockId: chosen.id, amount,
      claimantKp: kp, feeKp: fp,
      baseFee: cfg.baseFee, timeoutSec: 60,
      destAddr: cfg.destAddr, memoText: cfg.memo,
      scheduleTs: executeTs,
    }, i))
  )).filter(Boolean);

  log(`[就绪] ${prebuilt.length} 笔交易构建完成。`, 'ok');
  if (!prebuilt.length) { log('[警告] 没有成功构建的交易', 'warn'); return; }

  await burstSubmit(prebuilt, executeTs ?? Date.now() / 1000, servers, send);
}

// ── Orchestrator ──────────────────────────────────────────────────────────────
async function runClaim(cfg, send) {
  const log = (t, c) => send({ type: 'log', text: t, color: c });

  const servers = parseServers(cfg.horizonUrls);
  if (!servers.length) { log('[错误] 没有有效的 Horizon 服务器地址', 'err'); return; }

  log('[连接] 检测服务器...', 'warn');
  if (!await serverAlive(servers)) { log('[错误] 服务器连接失败', 'err'); return; }
  log(`[初始化] ${servers.length} 个服务器就绪。`, 'ok');

  const mnemonics = cfg.mnemonics.split('\n').map(m => m.trim()).filter(Boolean);
  const feeMnems  = cfg.feeMnemonics.split('\n').map(m => m.trim()).filter(Boolean);

  if (!mnemonics.length) { log('[错误] 申领助记词不能为空', 'err'); return; }
  if (!feeMnems.length)  { log('[错误] 付费钱包不能为空', 'err'); return; }

  let feePairs;
  try { feePairs = feeMnems.map(deriveKeypair); }
  catch (e) { log(`[错误] 付费钱包解析失败: ${e.message}`, 'err'); return; }

  log(`[信息] 申领钱包 ${mnemonics.length} 个，付费钱包 ${feePairs.length} 个。`, 'ok');

  let manualTs = null;
  if (!cfg.autoDetect) {
    try {
      const s  = cfg.schedule;
      const dt = new Date(s.year, s.month - 1, s.day, s.hour, s.min, s.sec);
      manualTs = dt.getTime() / 1000 - (parseFloat(cfg.callBefore) || 0);
      log(`[模式] 手动。目标时间: ${dt.toLocaleString('zh-CN')}`, 'ok');
      if (manualTs > Date.now() / 1000) {
        send({ type: 'schedule', executeTs: manualTs, label: dt.toLocaleString('zh-CN') });
      }
    } catch {
      manualTs = Date.now() / 1000;
      log('[模式] 时间解析失败，立即执行。', 'err');
    }
  }

  for (const m of mnemonics) {
    await processWallet(m, servers, feePairs, cfg, manualTs, send);
  }
}

// ── WebSocket handler ─────────────────────────────────────────────────────────
wss.on('connection', ws => {
  let running = false;
  const send = obj => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj)); };

  ws.on('message', async raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    if (msg.type === 'start' && !running) {
      running = true;
      send({ type: 'started' });
      try {
        await runClaim(msg.config, send);
      } catch (e) {
        send({ type: 'log', text: `[严重错误] ${e.message}`, color: 'err' });
      } finally {
        running = false;
        send({ type: 'done' });
      }
    }
  });
});

// ── Listen ────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`\n  PILEAKERS v5.3  →  http://localhost:${PORT}\n`);
});
