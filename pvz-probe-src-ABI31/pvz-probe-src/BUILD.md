# ABI 31 原生构建

`pvz-portable-abi31-source.tar.gz` 是与发布构建对应的完整源码快照。解压后可看到上游许可、CMake 配置和原生探针 `src/probe_api.cpp`。`pvz-probe.bundle` 保留基于 PvZ-Portable `0.1.25` 的探针补丁历史。

激活 Emscripten SDK 后，从解压目录执行以下命令。构建配置会按源码中的 CMake 规则获取依赖。

```sh
emcmake cmake -S . -B build-wasm -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build-wasm --parallel
```

运行时的 `pvz-portable.js` 与 `pvz-portable.wasm` 配套使用。5-10 的只读探针校验现有 WASM 的 SHA-256，避免在未验证的重新构建上使用固定内存布局。

| 发布文件 | SHA-256 |
| --- | --- |
| `pvz-portable.js` | `bb53c7a0b0d9bb80f99833b1c3b8cd38264d048a05f68fe79280c5cd01902039` |
| `pvz-portable.wasm` | `97f1a4e5e64d48520aa437c80fab52f67ec7cf60612c321fb14189eb380bfe33` |
