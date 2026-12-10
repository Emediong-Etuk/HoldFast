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
