# 影院三路放映校验台
放映组从不同本地通道接收节目、画面、声音和辅助提示。每条记录由归档分隔符和换行标示，使用 UTF-8 JSON。存在截断或坏行时，前面已收到的独立事件保留，并在可辨认的下一边界继续读取。每个节目有真实场次和时段，各路需要实际得到批准，过期、撤回和已知停用不能被算入就绪区间。

用 `npm test` 检查程序，`npm run acceptance` 可用纯本地合成数据走完异常尾、分路核定、签发和读回。清单使用 `channel` 和 `path`，只指向本地合成材料。时间以场务约定的观察分钟及节目播放刻度表示。

```sh
npm run build
node dist/src/main.js screen manifest.json 4096 SHOW-A 25
node dist/src/main.js focus manifest.json 1 SHOW-A 25 0 120
node dist/src/main.js issue manifest.json 4096 SHOW-A 25 0 55 8192 ready.json
node dist/src/main.js open ready.json
node dist/src/main.js audit manifest.json 4096 ready.json
```

馆内读回凭据中的字节额度是确切读过的物理事件正文。回执能 独立核对已发时段。原卷今日能否再次读取由另一项审验确定。
