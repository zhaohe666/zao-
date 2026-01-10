const StellarSdk = require('@stellar/stellar-sdk');

// 配置 Pi Network 节点和 Passphrase
// 注意：以下是 Pi Testnet 的配置。如果是主网，请更改为 Mainnet 配置。
// Pi Testnet Horizon: https://api.testnet.minepi.com
// Pi Mainnet Horizon: https://api.mainnet.minepi.com
// Pi Testnet Passphrase: 'Pi Testnet'
// Pi Mainnet Passphrase: 'Pi Network'

const HORIZON_URL = 'https://api.testnet.minepi.com'; // 默认使用测试网
const NETWORK_PASSPHRASE = 'Pi Testnet';

// 1. 初始化 Server
const server = new StellarSdk.Server(HORIZON_URL);

async function sendPiToMuxedAccount() {
    try {
        // 2. 配置发送方账户 (普通 Stellar 地址/账户)
        // 请在此处填入发送方的私钥 (Secret Key, 以 S 开头)
        const sourceSecretKey = 'SXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX'; 
        const sourceKeypair = StellarSdk.Keypair.fromSecret(sourceSecretKey);
        const sourcePublicKey = sourceKeypair.publicKey();

        console.log(`发送方地址: ${sourcePublicKey}`);

        // 3. 配置接收方 Muxed Account 地址 (以 M 开头)
        // Muxed Account 是 CAP-27 标准，包含一个基础地址和一个 ID
        const destinationMuxedAddress = 'MXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX';

        // 验证接收地址是否有效
        // 注意：Stellar SDK 会自动处理 M 地址的解析
        if (!destinationMuxedAddress.startsWith('M')) {
            console.warn('警告: 接收地址不是以 M 开头的 Muxed Account 地址。');
        }

        console.log(`正在加载发送方账户信息...`);
        const sourceAccount = await server.loadAccount(sourcePublicKey);

        console.log(`开始构建交易...`);
        
        // 4. 构建交易
        const transaction = new StellarSdk.TransactionBuilder(sourceAccount, {
            fee: StellarSdk.BASE_FEE, // 设置手续费，Pi Network 可能有特定费率，通常默认即可
            networkPassphrase: NETWORK_PASSPHRASE
        })
        .addOperation(StellarSdk.Operation.payment({
            destination: destinationMuxedAddress, // SDK 自动处理 Muxed Address
            asset: StellarSdk.Asset.native(), // Pi 是原生资产 (类似于 XLM)
            amount: '1.0', // 转账金额
        }))
        // 设置交易超时时间 (秒)
        .setTimeout(30) 
        .build();

        // 5. 签名交易
        transaction.sign(sourceKeypair);

        console.log(`提交交易中...`);

        // 6. 提交交易
        const result = await server.submitTransaction(transaction);

        console.log('交易成功!');
        console.log('Hash:', result.hash);
        console.log('Result link:', result._links.transaction.href);

    } catch (error) {
        console.error('交易失败!');
        if (error.response) {
            console.error('错误代码:', error.response.status);
            console.error('错误详情:', JSON.stringify(error.response.data, null, 2));
        } else {
            console.error(error.message);
        }
    }
}

sendPiToMuxedAccount();
