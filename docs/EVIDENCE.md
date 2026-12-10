# Evidence log

Every transaction a Holdfast script sends on Aevum testnet (chain 44005) is appended here with its explorer link.
Finality evidence (the exact RPC calls and results) lives in `evidence/*.json`.

| Time (UTC) | Type | Transaction | Note |
| --- | --- | --- | --- |
| 2026-12-10T12:22:55.974Z | deploy HoldfastEscrow | [0x5a89517a…](https://explorer-test.qday.info/tx/0x5a89517a3a454cf4a0207be1d000bebedccb910b770d06ee37f0ee2fd5232c71) | escrow 0xc25d924544cde3541abd5119cf7dd21cf7b68da0, block 5350340 |
| 2026-12-10T12:23:16.876Z | fund relayer 0.4 tQDAY | [0xc8aa8b0f…](https://explorer-test.qday.info/tx/0xc8aa8b0f0126516c448b6cbe28a98f6ff57419e211ad41a6087e5baaa860f5b2) |  |
| 2026-12-10T12:23:23.415Z | fund keeper 0.2 tQDAY | [0x4bc492ee…](https://explorer-test.qday.info/tx/0x4bc492ee470f68bf69ce0a5625e4bd8f30fb14562f78ec6ed0545c0d10a43f3a) |  |
| 2026-12-10T12:23:29.938Z | fund agent 0.3 tUSD8 | [0x6f81d9d5…](https://explorer-test.qday.info/tx/0x6f81d9d560cf2beedcd978045d7733e6fa3bb025b00878bafe2b217a587ab63a) |  |
| 2026-12-10T12:23:37.080Z | setPolicyWithSig (gasless, demo merchant) | [0x21a1e807…](https://explorer-test.qday.info/tx/0x21a1e807384741dfda92f6a526f1d28c04a7e52ea47fd0e2b87871310160c1a0) |  |
| 2026-12-10T12:24:28.397Z | demo drip | [0xb60de08e…](https://explorer-test.qday.info/tx/0xb60de08e9f53396d6320a6b772062afeb0f184c50c70c4817150fbf0b8f0c65f) | to burner 0xDc3f15E234445b29Bdad447a8d48231eFe1B0816 |
| 2026-12-10T12:24:45.872Z | payWithAuthorization (gasless) | [0xd3855ca5…](https://explorer-test.qday.info/tx/0xd3855ca5de8f714431061a33be1b4825a1f31fa716884bf9287d83be14636974) | payment 1 (drip burner), order 0x5f196f41… |
| 2026-12-10T12:25:25.123Z | fund payer (tUSD8 transfer) | [0x9cae45f6…](https://explorer-test.qday.info/tx/0x9cae45f64b77dd721b94061cd33ce02ecf00bce6d8b245fb20acdaae53900b85) | payment 2 payer 0x4f2d8eA969022F15e1B2198cB8588225b6A9eCEd |
| 2026-12-10T12:26:05.217Z | payWithAuthorization (gasless) | [0x012a3ba5…](https://explorer-test.qday.info/tx/0x012a3ba517040f51753b842d422dd56135698696abf5f1c21ca3e97a520bd043) | payment 2, order 0xb4c4591e… |
| 2026-12-10T12:26:18.278Z | fund payer (tUSD8 transfer) | [0x906e7af9…](https://explorer-test.qday.info/tx/0x906e7af930ba6b1a6a6ca71ba0b707b9f47508d6ddd94a875dbab4da8d3b651c) | payment 3 payer 0xE90686565319Dda1A6cCf68786d9A33c7824b1AC |
| 2026-12-10T12:34:52.553Z | setPolicyWithSig (gasless) | [0x07235c83…](https://explorer-test.qday.info/tx/0x07235c832b6e66b8bb63a1d09061de8fbfd6b5e3f4e89f80ac3a07274d044ed4) | smoke: merchant re-signs its policy |
| 2026-12-10T12:34:54.747Z | demo drip | [0xea620d5a…](https://explorer-test.qday.info/tx/0xea620d5a09835b9bee69e86d3a72ef959eea37d48e923bbc31bc56010508a817) | to burner 0x73b40ee400Be3DFACCfEa7b195902ccEBACfBfc4 |
| 2026-12-10T12:35:39.278Z | payWithAuthorization (gasless) | [0xcad1b076…](https://explorer-test.qday.info/tx/0xcad1b07683ee2b904e59b461c66383c756b02080edd5f1a51128b4af0494a146) | payment 1 (drip burner), order 0xdc226603… |
| 2026-12-10T12:35:50.789Z | fund payer (tUSD8 transfer) | [0xd06320a2…](https://explorer-test.qday.info/tx/0xd06320a29bb7a5f1689cf977c5fb948b2964d88018df2e7437a6d37b0aa5b144) | payment 2 payer 0xC88DCcf5273DCF87937F4b397C40188079f9C2A6 |
| 2026-12-10T12:36:03.105Z | payWithAuthorization (gasless) | [0xe82e67e0…](https://explorer-test.qday.info/tx/0xe82e67e0c558217462c4796d0020bcfb03ac32e1617105f880930b2d0fe18997) | payment 2, order 0x2b1f3e96… |
| 2026-12-10T12:36:20.981Z | fund payer (tUSD8 transfer) | [0x0d785d72…](https://explorer-test.qday.info/tx/0x0d785d72431c0f83000115af332301816641e9e2de90868611cf2947122f8cdd) | payment 3 payer 0xC0899785fcC46E34f9ae06E196c1C73D0dbbba50 |
| 2026-12-10T12:36:28.465Z | payWithAuthorization (gasless) | [0x509f9c7e…](https://explorer-test.qday.info/tx/0x509f9c7e1f1ebc491cb551b5eac6070078f1d597a36cb07115161c926766c9b2) | payment 3, order 0xf3d840b1… |
| 2026-12-10T12:36:41.339Z | fund payer (tUSD8 transfer) | [0x8f57e236…](https://explorer-test.qday.info/tx/0x8f57e236f969a3e4a344c96a873d13d3098a3b41d1158b78fe6c095904d72bb7) | payment 4 payer 0x487E5FeDa79284C718e081Fcac85D222eA994d57 |
| 2026-12-10T12:36:53.661Z | payWithAuthorization (gasless) | [0xe0a4615e…](https://explorer-test.qday.info/tx/0xe0a4615ec617185b3eb87f742b6ddf4de5957391629f853e5433c3dcbec0b0ba) | payment 4, order 0x65dec434… |
| 2026-12-10T12:37:11.603Z | fund payer (tUSD8 transfer) | [0xe6bf97c1…](https://explorer-test.qday.info/tx/0xe6bf97c10698a62fe9b13e9601c9d6cdf7929b6e9091e9380850ec2bbae83e71) | payment 5 payer 0xE7cC868e7BD83F13965683b2952e5bb52DBd8562 |
| 2026-12-10T12:37:23.550Z | payWithAuthorization (gasless) | [0x2a0d94bf…](https://explorer-test.qday.info/tx/0x2a0d94bf22e51f7c0116bfe538e09d99b33155f752775fe7f51e3ae9570e9d16) | payment 5, order 0xf01a7060… |
| 2026-12-10T12:37:37.422Z | fund payer (tUSD8 transfer) | [0x02465107…](https://explorer-test.qday.info/tx/0x02465107591b925ceccba4a61d54e629c50a71995ed8593a25446bf6def684f3) | payment 6 payer 0xDf0Ff9CD1D49B239fAd002b876a5eB6e03ddF0FB |
| 2026-12-10T12:37:44.935Z | payWithAuthorization (gasless) | [0x02b60c25…](https://explorer-test.qday.info/tx/0x02b60c25d6b18dee1bcc18d18e6a5ecd86b4b843e7bd4b209bf32f3f7bc36aaa) | payment 6, order 0x78d8f06a… |
| 2026-12-10T12:37:58.010Z | fund payer (tUSD8 transfer) | [0x29c304b8…](https://explorer-test.qday.info/tx/0x29c304b8649fcf87a0e3c8235cbabc5bddf72973cc004166ca0a23fbddff3828) | payment 7 payer 0xF859B76b2E61FBd29E01eF40eF4293266c056408 |
| 2026-12-10T12:38:01.686Z | payWithAuthorization (gasless) | [0xf96aeb63…](https://explorer-test.qday.info/tx/0xf96aeb63cfa800e6d505727998b8db1389f8ff1d5ebf218238abcf907f49c718) | payment 7, order 0xa12373bd… |
| 2026-12-10T12:38:23.826Z | fund payer (tUSD8 transfer) | [0xa76c645f…](https://explorer-test.qday.info/tx/0xa76c645f48769a0fe99691c408f1e3f4a99c1d891cbe4ec5db7a837f3fcb2140) | payment 8 payer 0x3523F6d7fe6e4cDa960B6A93Fa9caDD045B8086C |
| 2026-12-10T12:38:35.348Z | payWithAuthorization (gasless) | [0xb6b425ce…](https://explorer-test.qday.info/tx/0xb6b425ce986ddbcd09754f95ab06ec7967f47a170a29d5247b73b5f8b1e6a0a3) | payment 8, order 0x1c182861… |
| 2026-12-10T12:38:48.508Z | fund payer (tUSD8 transfer) | [0x6ddc48ce…](https://explorer-test.qday.info/tx/0x6ddc48ce7c290ed57e27c78c7dfde990ee4b82f60e9df57fcef2f2de82882842) | payment 9 payer 0x20dc23F24a7AaE2ecD1505b906fd446d36240fED |
| 2026-12-10T12:39:04.983Z | payWithAuthorization (gasless) | [0x3cc85d91…](https://explorer-test.qday.info/tx/0x3cc85d912a2298dd99aebde843ef05c72edca9cdb383b76f525f9aaac107ad01) | payment 9, order 0xaf429a27… |
| 2026-12-10T12:39:27.078Z | fund payer (tUSD8 transfer) | [0x83e36431…](https://explorer-test.qday.info/tx/0x83e3643125ac33cf1139db8cbfbb5c1a54f5c2d2fb38825e559ddf62e3946455) | payment 10 payer 0xF434Cab4cEc767b325De0ebB4746E647705336B0 |
| 2026-12-10T12:39:39.047Z | payWithAuthorization (gasless) | [0x78f4e17d…](https://explorer-test.qday.info/tx/0x78f4e17da3b4f62908c479f0b898f1883314e02d4cb62ff07bb7d11c7c0e9e2f) | payment 10, order 0xf6dada7b… |
| 2026-12-10T12:40:12.403Z | fund payer (tQDAY + tUSD8) | [0x1f72a4cf…](https://explorer-test.qday.info/tx/0x1f72a4cfd29f327aeadb35d01c75f31a7f3659aa2e9992a04a8da3da2ee6250d) | approve+pay payer 0x1538190B0992E1e4E827007EBBb19dc5c9E12Dc6 |
| 2026-12-10T12:40:27.798Z | approve | [0xc70b5357…](https://explorer-test.qday.info/tx/0xc70b53570e4a2102695fb978c7c5b4170282dd7f4f6b8a4c85eb72d2fa48676f) | approve+pay |
| 2026-12-10T12:40:33.800Z | pay (approve + pay) | [0x01cda33a…](https://explorer-test.qday.info/tx/0x01cda33a3a13e029d74f3324bf36e0842597b77d817659fa0214161f0ff4c1e3) | order 0x704631af… |
| 2026-12-10T12:40:44.999Z | refund | [0x97687d0b…](https://explorer-test.qday.info/tx/0x97687d0b396591f44c977d2ac97a800a9e615fbec6472359180985121a47e3ca) | order 0x704631af… |
| 2026-12-10T12:41:08.941Z | agent 402 payment (gasless) | [0xa895c339…](https://explorer-test.qday.info/tx/0xa895c3390f9a4bcfd1379481cbe3800e9142ac0a470565d9c08122a950cd21cd) | call 1/20, instant at PAID |
| 2026-12-10T12:41:45.109Z | agent 402 payment (gasless) | [0x1f873b3e…](https://explorer-test.qday.info/tx/0x1f873b3edfa6635169ccf459c70d4f33351ebf1e1b6056de69c6e235fbc1b9f0) | call 2/20, instant at PAID |
| 2026-12-10T12:42:28.993Z | agent 402 payment (gasless) | [0x6fe758e5…](https://explorer-test.qday.info/tx/0x6fe758e5a8326d8ba3090e3b32e93059e43fdb908f5b07990d57e28eb86de577) | call 3/20, pending at SUBMITTED |
| 2026-12-10T12:43:23.864Z | agent 402 payment (gasless) | [0x4d0cca8e…](https://explorer-test.qday.info/tx/0x4d0cca8e3bb780e635b5de2c92941065b14aba169e97aedc116973e998d5b91e) | call 5/20, instant at PAID |
| 2026-12-10T12:44:00.076Z | agent 402 payment (gasless) | [0x74958570…](https://explorer-test.qday.info/tx/0x74958570397ee69c994bd584cd9c76a231b810a76d200db2fc3706da84cb3e13) | call 6/20, instant at PAID |
| 2026-12-10T12:44:27.790Z | agent 402 payment (gasless) | [0xee8021c4…](https://explorer-test.qday.info/tx/0xee8021c43a529a49a23cf282c6fa69499e30647ac331ba1c9ef436f122fc248b) | call 7/20, instant at PAID |
